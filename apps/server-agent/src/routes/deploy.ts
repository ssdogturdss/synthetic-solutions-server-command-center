/**
 * Application deployment handler.
 *
 * Supported source types:
 *  - docker  — pull image and run as named container
 *  - git / github — clone → Dockerfile build → run as named container
 *
 * TWO-PHASE ATOMIC REDEPLOY
 * ─────────────────────────
 * The agent side handles ONLY the container lifecycle. Atomicity across
 * NGINX and the container swap is orchestrated by the processor (API server):
 *
 *  Phase 1 — POST /deploy
 *    Build or pull source, start new container as `{finalName}-next`, run
 *    health check. Old container is NOT touched. Returns nextContainerName,
 *    finalContainerName, and hostPort to the processor.
 *
 *  Phase 2a — POST /deploy/finalize (processor calls AFTER NGINX confirmed live)
 *    Stop + rm old finalName container, rename {finalName}-next → finalName.
 *
 *  Phase 2b — POST /deploy/abort/:nextName (processor calls on NGINX failure)
 *    Stop + rm the candidate container. Old container continues serving.
 *
 * This means a failed NGINX write/reload leaves the old container running and
 * the old NGINX config restored (agent write route handles that rollback).
 *
 * PORT MODEL
 * ──────────
 * docker run --publish 0:containerPort lets the OS assign the host port
 * atomically. docker port <name> <containerPort> reads it back.
 * If preferredHostPort is given, the old container must be stopped first
 * to free its port binding before the preferred port can be reused —
 * therefore preferred-port reuse is performed in the finalize step, not here.
 *
 * CONTAINER NAMING
 * ────────────────
 * Names include the application ID:  synthetic-app-{appId}-{sanitizedName}
 * Candidate:                         synthetic-app-{appId}-{sanitizedName}-next
 *
 * SECURITY
 * ────────
 * • All commands via streamCommand (spawn — no shell).
 * • Docker image references validated with DOCKER_IMAGE_RE.
 * • Git URLs validated (https/http only, no shell metacharacters).
 */

import { Router, type IRouter } from "express";
import { mkdir, access, rm, realpath, chown } from "fs/promises";
import { join } from "path";
import { streamCommand } from "../lib/runner.js";
import { logger } from "../lib/logger.js";
import { z } from "zod";

const router: IRouter = Router();

const APPS_DIR = "/var/lib/synthetic-agent/apps";
const HEALTH_CHECK_TIMEOUT_MS = 30_000;
const HEALTH_CHECK_INTERVAL_MS = 2_000;

const DOCKER_IMAGE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,255}$/;

function validateDockerImage(image: string): void {
  if (!DOCKER_IMAGE_RE.test(image)) {
    throw Object.assign(new Error(`Invalid Docker image reference: ${image}`), { status: 400 });
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function sanitizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-{2,}/g, "-").slice(0, 32);
}

function makeContainerName(appId: number, name: string): string {
  return `synthetic-app-${appId}-${sanitizeName(name)}`;
}

async function dirExists(path: string): Promise<boolean> {
  try { await access(path); return true; } catch { return false; }
}

/** Read the host port Docker assigned to a container. Returns null on failure. */
async function getDockerHostPort(containerName: string, containerPort: number): Promise<number | null> {
  const lines: string[] = [];
  const code = await streamCommand(
    "docker",
    ["port", containerName, String(containerPort)],
    (l) => lines.push(l),
    { timeout: 10_000 },
  );
  if (code !== 0) return null;
  for (const line of lines) {
    const match = /:(\d+)$/.exec(line.trim());
    if (match) {
      const port = parseInt(match[1]!, 10);
      if (port > 0 && port < 65536) return port;
    }
  }
  return null;
}

async function healthCheck(hostPort: number): Promise<boolean> {
  const deadline = Date.now() + HEALTH_CHECK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const code = await streamCommand(
      "curl",
      ["--max-time", "3", "-sf", `http://localhost:${hostPort}/`],
      () => {},
      { timeout: 5_000 },
    );
    if (code === 0) return true;
    await new Promise((r) => setTimeout(r, HEALTH_CHECK_INTERVAL_MS));
  }
  return false;
}

async function isContainerPresent(containerName: string): Promise<boolean> {
  const code = await streamCommand(
    "docker",
    ["inspect", "--format", "{{.State.Running}}", containerName],
    () => {},
    { timeout: 10_000 },
  );
  return code === 0;
}

/** Stop and remove a container, ignoring errors. */
async function cleanupContainer(containerName: string): Promise<void> {
  await streamCommand("docker", ["stop", containerName], () => {}, { timeout: 30_000 });
  await streamCommand("docker", ["rm", containerName], () => {}, { timeout: 15_000 });
}

// ── Phase 1: Build + start candidate ──────────────────────────────────────────

// The single safe data root for all template/app bind mounts.
// All volume host paths must be equal to this prefix or a sub-path of it.
// Using a single root (not a list) prevents the /home traversal class of attacks.
const SAFE_DATA_ROOT = "/opt/data";

/**
 * Validate a proposed host path for a bind mount:
 *  1. Must be absolute, no null bytes, no shell metacharacters.
 *  2. Must be strictly under SAFE_DATA_ROOT (before and after symlink resolution).
 *  3. Directory is created (mkdir -p) before realpath so resolution succeeds.
 *  4. Resolved real path is re-checked against SAFE_DATA_ROOT to defeat symlinks.
 */
async function validateAndNormalizeHostPath(rawPath: string): Promise<string> {
  if (!rawPath || typeof rawPath !== "string") throw new Error("Volume hostPath must be a non-empty string");
  const p = rawPath.trim();
  if (!p.startsWith("/")) throw new Error(`Volume hostPath must be absolute: ${p}`);
  if (p.includes("..")) throw new Error(`Volume hostPath must not contain '..': ${p}`);
  if (/[\x00;<>|&$`'"\\]/.test(p)) throw new Error(`Volume hostPath contains disallowed characters: ${p}`);

  // Pre-check: syntactic containment before mkdir
  const underRoot = p === SAFE_DATA_ROOT || p.startsWith(`${SAFE_DATA_ROOT}/`);
  if (!underRoot) {
    throw new Error(
      `Volume hostPath '${p}' is outside the allowed data root '${SAFE_DATA_ROOT}'. ` +
      `Paths must be under ${SAFE_DATA_ROOT}/<app-name>.`,
    );
  }

  // Create directory so realpath can resolve it
  await mkdir(p, { recursive: true });

  // Post-resolution check: defeat symlinks that escape the root
  let resolved: string;
  try {
    resolved = await realpath(p);
  } catch {
    throw new Error(`Could not resolve volume hostPath '${p}'`);
  }
  const resolvedUnderRoot = resolved === SAFE_DATA_ROOT || resolved.startsWith(`${SAFE_DATA_ROOT}/`);
  if (!resolvedUnderRoot) {
    // Remove the directory we just created to avoid leaving a footprint
    await rm(p, { recursive: true, force: true }).catch(() => {});
    throw new Error(
      `Volume hostPath '${p}' resolves to '${resolved}' which is outside '${SAFE_DATA_ROOT}'. ` +
      "Symlinks that escape the data root are not permitted.",
    );
  }

  return resolved;
}

function validateContainerPath(rawPath: string): string {
  if (!rawPath || typeof rawPath !== "string") throw new Error("Volume containerPath must be a non-empty string");
  const p = rawPath.trim();
  if (!p.startsWith("/")) throw new Error(`Volume containerPath must be absolute: ${p}`);
  if (p.includes("..")) throw new Error(`Volume containerPath must not contain '..': ${p}`);
  if (/[\x00;<>|&$`'"\\]/.test(p)) throw new Error(`Volume containerPath contains disallowed characters: ${p}`);
  return p;
}

const ENV_KEY_RE = /^[A-Z_][A-Z0-9_]*$/i;

function buildEnvArgs(envVars: Record<string, string>): string[] {
  const args: string[] = [];
  const entries = Object.entries(envVars);
  if (entries.length > 64) throw new Error("Too many env vars (max 64)");
  for (const [k, v] of entries) {
    if (!ENV_KEY_RE.test(k)) throw new Error(`Invalid env var key: ${k}`);
    if (v.includes("\x00")) throw new Error(`Env var ${k} contains null bytes`);
    // Pass each env var as a separate spawn argument — no shell expansion possible
    args.push("--env", `${k}=${v}`);
  }
  return args;
}

interface DeployVolume {
  hostPath: string;
  containerPath: string;
}

interface DeployPayload {
  appId: number;
  deploymentId: number;
  name: string;
  source: {
    type: "github" | "git" | "docker" | "zip";
    url?: string;
    repo?: string;
    branch?: string;
    image?: string;
    /** Environment variables injected into the container at runtime. */
    envVars?: Record<string, string>;
    /** Host ↔ container bind mounts. Host paths must be under SAFE_DATA_ROOT. */
    volumes?: DeployVolume[];
    /**
     * UID/GID to chown bind-mount directories to before container start.
     * Sourced from the trusted template registry via the API server —
     * never from raw client input. Required when the container's runtime
     * user is not root (e.g. grafana=472, node=1000, www-data=33).
     */
    dataOwner?: { uid: number; gid: number };
  };
  deploymentType: string;
  containerPort?: number;
}

interface DeployResult {
  ok: boolean;
  /** Temporary container name (will be renamed to finalContainerName in finalize). */
  nextContainerName?: string;
  /** Final/stable container name for NGINX config references. */
  finalContainerName?: string;
  /** Host port Docker allocated for the candidate container. */
  hostPort?: number;
  error?: string;
}

async function runDeploy(payload: DeployPayload): Promise<DeployResult> {
  const { appId, name, source } = payload;
  const containerPort = (payload.containerPort && payload.containerPort > 0 && payload.containerPort < 65536)
    ? payload.containerPort
    : 3000;

  const finalName = makeContainerName(appId, name);
  const nextName  = `${finalName}-next`;

  await mkdir(APPS_DIR, { recursive: true });
  const appDir = join(APPS_DIR, finalName);

  // Clean up any stale candidate from a previous failed deploy
  if (await isContainerPresent(nextName)) {
    await cleanupContainer(nextName);
  }

  // ── Env var args ──────────────────────────────────────────────────────────
  let envArgs: string[] = [];
  if (source.envVars && Object.keys(source.envVars).length > 0) {
    try {
      envArgs = buildEnvArgs(source.envVars);
    } catch (err) {
      return { ok: false, error: `Invalid env vars: ${(err as Error).message}` };
    }
  }

  // ── Volume mount args ─────────────────────────────────────────────────────
  let volumeArgs: string[] = [];
  if (source.volumes && source.volumes.length > 0) {
    if (source.volumes.length > 16) {
      return { ok: false, error: "Too many volume mounts (max 16)" };
    }
    for (const vol of source.volumes) {
      let hostPath: string;
      let containerPath: string;
      try {
        // validateAndNormalizeHostPath is async: creates dir + resolves symlinks
        hostPath = await validateAndNormalizeHostPath(vol.hostPath);
        containerPath = validateContainerPath(vol.containerPath);
      } catch (err) {
        return { ok: false, error: `Invalid volume: ${(err as Error).message}` };
      }

      // Set correct ownership so non-root container users can write their data.
      // dataOwner comes from the trusted template registry — schema-validated above.
      if (source.dataOwner) {
        try {
          await chown(hostPath, source.dataOwner.uid, source.dataOwner.gid);
          logger.debug({ hostPath, ...source.dataOwner }, "Set bind-mount directory ownership");
        } catch (err) {
          // Non-fatal: log and continue — the container may still work if the
          // image uses a volume init entrypoint or runs as root.
          logger.warn({ err, hostPath, ...source.dataOwner }, "chown of bind-mount directory failed");
        }
      }

      volumeArgs.push("--volume", `${hostPath}:${containerPath}`);
    }
  }

  // Common docker run args — always use OS port assignment here.
  // The preferred-port rebind (if any) is handled during finalize AFTER the
  // old container is stopped and its port binding is released.
  const baseRunArgs = [
    "-d",
    "--restart", "unless-stopped",
    "--publish", `0:${containerPort}`,
    "--label", `synthetic.app=${finalName}`,
    ...envArgs,
    ...volumeArgs,
  ];

  try {
    if (source.type === "docker") {
      const image = source.image ?? "nginx:latest";
      try { validateDockerImage(image); } catch (err) {
        return { ok: false, error: (err as Error).message };
      }

      const pullLog: string[] = [];
      const pullCode = await streamCommand(
        "docker", ["pull", image],
        (line) => pullLog.push(line),
        { timeout: 300_000 },
      );
      if (pullCode !== 0) {
        return { ok: false, error: `docker pull failed:\n${pullLog.slice(-5).join("\n")}` };
      }

      const runLog: string[] = [];
      const runCode = await streamCommand(
        "docker",
        ["run", "--name", nextName, ...baseRunArgs, image],
        (line) => runLog.push(line),
        { timeout: 30_000 },
      );
      if (runCode !== 0) {
        return { ok: false, error: `docker run failed:\n${runLog.slice(-5).join("\n")}` };
      }

    } else if (source.type === "git" || source.type === "github") {
      const repoUrl = source.url ?? source.repo ?? "";
      if (!repoUrl) return { ok: false, error: "No repository URL provided" };
      const branch = source.branch ?? "main";

      if (!/^https?:\/\/[^\s;|&<>$`]+$/.test(repoUrl)) {
        return { ok: false, error: "Invalid repository URL" };
      }

      if (await dirExists(appDir)) {
        await rm(appDir, { recursive: true, force: true });
      }

      const cloneLog: string[] = [];
      const cloneCode = await streamCommand(
        "git",
        ["clone", repoUrl, "--branch", branch, "--depth", "1", appDir],
        (line) => cloneLog.push(line),
        { timeout: 120_000 },
      );
      if (cloneCode !== 0) {
        return { ok: false, error: `git clone failed:\n${cloneLog.slice(-5).join("\n")}` };
      }

      const buildLog: string[] = [];
      const buildCode = await streamCommand(
        "docker",
        ["build", "-t", nextName, appDir],
        (line) => buildLog.push(line),
        { timeout: 600_000 },
      );
      if (buildCode !== 0) {
        return { ok: false, error: `docker build failed:\n${buildLog.slice(-10).join("\n")}` };
      }

      const runLog: string[] = [];
      const runCode = await streamCommand(
        "docker",
        ["run", "--name", nextName, ...baseRunArgs, nextName],
        (line) => runLog.push(line),
        { timeout: 30_000 },
      );
      if (runCode !== 0) {
        return { ok: false, error: `docker run failed:\n${runLog.slice(-5).join("\n")}` };
      }

    } else {
      return { ok: false, error: `Unsupported source type: ${String(source.type)}` };
    }

    // Read back OS-assigned host port for the candidate
    const hostPort = await getDockerHostPort(nextName, containerPort);
    if (!hostPort) {
      await cleanupContainer(nextName);
      return { ok: false, finalContainerName: finalName, error: "Could not determine assigned host port" };
    }

    // Health check on candidate (old container untouched)
    const healthy = await healthCheck(hostPort);
    if (!healthy) {
      const logsLines: string[] = [];
      await streamCommand("docker", ["logs", "--tail", "50", nextName], (l) => logsLines.push(l), { timeout: 10_000 });
      await cleanupContainer(nextName);
      return {
        ok: false,
        finalContainerName: finalName,
        hostPort,
        error: `Health check failed — candidate logs:\n${logsLines.join("\n")}`,
      };
    }

    logger.info({ nextName, finalName, hostPort }, "Candidate healthy — awaiting finalize");
    return { ok: true, nextContainerName: nextName, finalContainerName: finalName, hostPort };

  } catch (err) {
    await cleanupContainer(nextName).catch(() => {});
    logger.error({ err, finalName }, "Deploy phase-1 error");
    return { ok: false, error: String(err) };
  }
}

// ── Routes ─────────────────────────────────────────────────────────────────────

// uid/gid are OS user IDs — constrain to the realistic range to prevent
// integer overflow or clearly-invalid inputs.
const UidGidSchema = z.object({
  uid: z.number().int().min(0).max(65535),
  gid: z.number().int().min(0).max(65535),
});

const DeploySchema = z.object({
  appId: z.number().int(),
  deploymentId: z.number().int(),
  name: z.string().min(1).max(64),
  source: z.object({
    type: z.enum(["github", "git", "docker", "zip"]),
    url: z.string().optional(),
    repo: z.string().optional(),
    branch: z.string().optional(),
    image: z.string().optional(),
    envVars: z.record(z.string()).optional(),
    volumes: z.array(z.object({
      hostPath: z.string(),
      containerPath: z.string(),
    })).optional(),
    dataOwner: UidGidSchema.optional(),
  }),
  deploymentType: z.string().default("docker"),
  containerPort: z.number().int().optional().default(3000),
});

/** Phase 1: build candidate, health-check, return without swapping. */
router.post("/deploy", async (req, res): Promise<void> => {
  const parsed = DeploySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  logger.info({ appId: parsed.data.appId, name: parsed.data.name }, "Deploy phase 1 start");
  const result = await runDeploy(parsed.data);
  res.status(result.ok ? 200 : 500).json(result);
});

const FinalizeSchema = z.object({
  nextName:  z.string().min(1).regex(/^synthetic-app-\d+-[a-z0-9-]+-next$/),
  finalName: z.string().min(1).regex(/^synthetic-app-\d+-[a-z0-9-]+$/),
});

/**
 * Phase 2a: swap — called by processor after NGINX is confirmed live.
 * Stops + removes old finalName container, renames nextName → finalName.
 */
router.post("/deploy/finalize", async (req, res): Promise<void> => {
  const parsed = FinalizeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message }); return;
  }
  const { nextName, finalName } = parsed.data;

  // Stop and remove the old container (best-effort; may not exist on first deploy)
  if (await isContainerPresent(finalName)) {
    await cleanupContainer(finalName);
  }

  const renameCode = await streamCommand(
    "docker", ["rename", nextName, finalName],
    () => {},
    { timeout: 10_000 },
  );
  if (renameCode !== 0) {
    res.status(500).json({ error: `docker rename failed — candidate still running as ${nextName}` }); return;
  }
  logger.info({ finalName }, "Deploy finalized — candidate promoted");
  res.json({ ok: true, containerName: finalName });
});

/**
 * Phase 2b: abort — called by processor when NGINX update fails.
 * Stops + removes the candidate; old container continues serving.
 */
router.post("/deploy/abort/:nextName", async (req, res): Promise<void> => {
  const name = req.params["nextName"] ?? "";
  if (!name || !/^synthetic-app-\d+-[a-z0-9-]+-next$/.test(name)) {
    res.status(400).json({ error: "Invalid candidate container name" }); return;
  }
  await cleanupContainer(name);
  logger.info({ name }, "Deploy aborted — candidate removed, prior container untouched");
  res.json({ ok: true });
});

// Container lifecycle routes (for app-level start/stop/restart from the UI)
const CONTAINER_RE = /^synthetic-app-\d+-[a-z0-9-]+$/;

router.post("/deploy/:containerName/stop", async (req, res): Promise<void> => {
  const name = req.params["containerName"] ?? "";
  if (!name || !CONTAINER_RE.test(name)) { res.status(400).json({ error: "Invalid container name" }); return; }
  const log: string[] = [];
  const code = await streamCommand("docker", ["stop", name], (l) => log.push(l), { timeout: 30_000 });
  if (code !== 0) { res.status(500).json({ error: log.join("\n") }); return; }
  res.json({ ok: true, containerName: name });
});

router.post("/deploy/:containerName/start", async (req, res): Promise<void> => {
  const name = req.params["containerName"] ?? "";
  if (!name || !CONTAINER_RE.test(name)) { res.status(400).json({ error: "Invalid container name" }); return; }
  const log: string[] = [];
  const code = await streamCommand("docker", ["start", name], (l) => log.push(l), { timeout: 30_000 });
  if (code !== 0) { res.status(500).json({ error: log.join("\n") }); return; }
  res.json({ ok: true, containerName: name });
});

router.post("/deploy/:containerName/restart", async (req, res): Promise<void> => {
  const name = req.params["containerName"] ?? "";
  if (!name || !CONTAINER_RE.test(name)) { res.status(400).json({ error: "Invalid container name" }); return; }
  const log: string[] = [];
  const code = await streamCommand("docker", ["restart", name], (l) => log.push(l), { timeout: 60_000 });
  if (code !== 0) { res.status(500).json({ error: log.join("\n") }); return; }
  res.json({ ok: true, containerName: name });
});

/** Remove a container (for application delete). */
router.delete("/deploy/:containerName", async (req, res): Promise<void> => {
  const name = req.params["containerName"] ?? "";
  if (!name || !CONTAINER_RE.test(name)) { res.status(400).json({ error: "Invalid container name" }); return; }
  await streamCommand("docker", ["stop", name], () => {}, { timeout: 30_000 });
  const rmCode = await streamCommand("docker", ["rm", name], () => {}, { timeout: 15_000 });
  if (rmCode !== 0) { res.status(500).json({ error: "docker rm failed" }); return; }
  res.json({ ok: true, containerName: name });
});

router.get("/deploy/:containerName/status", async (req, res): Promise<void> => {
  const name = req.params["containerName"] ?? "";
  if (!name || !CONTAINER_RE.test(name)) { res.status(400).json({ error: "Invalid container name" }); return; }
  const lines: string[] = [];
  const code = await streamCommand("docker", ["inspect", name], (l) => lines.push(l), { timeout: 10_000 });
  if (code !== 0) { res.status(404).json({ error: "Container not found" }); return; }
  try {
    const info = JSON.parse(lines.join("")) as Array<{ State?: { Running?: boolean; Status?: string } }>;
    const state = info[0]?.State;
    res.json({ containerName: name, running: state?.Running, status: state?.Status });
  } catch {
    res.status(500).json({ error: "Could not parse container info" });
  }
});

export default router;
