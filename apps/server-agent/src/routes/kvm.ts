/**
 * KVM / libvirt VM management routes.
 *
 * Security:
 * - VM names are validated with a strict alphanumeric+hyphen+underscore regex.
 * - VM create uses spawn() with argument arrays (never shell string interpolation)
 *   so user-supplied fields (osVariant, network, isoPath) cannot inject shell commands.
 * - osVariant is validated against a strict allowlist of known libvirt OS variants.
 * - network is validated as alphanumeric+hyphen only.
 * - isoPath must be an absolute path with no shell-special characters.
 */
import { Router, type IRouter } from "express";
import { spawn } from "child_process";
import { runCommand } from "../lib/runner.js";
import { logger } from "../lib/logger.js";
import { z } from "zod";

const router: IRouter = Router();

// ─── Validation helpers ────────────────────────────────────────────────────────

function validateVmName(name: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(name) && name.length >= 1 && name.length <= 64;
}

/** Strict allowlist of libvirt osVariant strings accepted from the API. */
const ALLOWED_OS_VARIANTS = new Set([
  "ubuntu20.04", "ubuntu22.04", "ubuntu24.04",
  "debian10", "debian11", "debian12",
  "centos7", "centos-stream8", "centos-stream9",
  "rhel8", "rhel9",
  "fedora37", "fedora38", "fedora39", "fedora40",
  "almalinux8", "almalinux9",
  "rockylinux8", "rockylinux9",
  "alpinelinux3.18", "alpinelinux3.19", "alpinelinux3.20",
  "generic",
]);

function validateOsVariant(v: string): boolean {
  return ALLOWED_OS_VARIANTS.has(v);
}

function validateNetwork(n: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(n) && n.length >= 1 && n.length <= 64;
}

/**
 * Validate an ISO path: must be absolute, no shell metacharacters.
 * Only alphanumeric, hyphens, underscores, dots, and slashes.
 */
function validateIsoPath(p: string): boolean {
  return /^\/[a-zA-Z0-9_/.-]+\.iso$/.test(p);
}

// ─── Spawn helper (injection-safe) ────────────────────────────────────────────

/**
 * Spawn a process with argument arrays — NO shell interpolation.
 * The command and each argument are passed separately to execvp, preventing
 * any shell injection via user-supplied values.
 */
function spawnSafe(
  command: string,
  args: string[],
  options: { timeout?: number; cwd?: string } = {},
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    logger.info({ command, args }, "Executing command (spawn)");

    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, DEBIAN_FRONTEND: "noninteractive" },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      resolve({ stdout: "", stderr: "Command timed out", exitCode: 1 });
    }, options.timeout ?? 120_000);

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        exitCode: code ?? 0,
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ stdout: "", stderr: String(err), exitCode: 1 });
    });
  });
}

// ─── Routes ───────────────────────────────────────────────────────────────────

// GET /kvm/vms
router.get("/kvm/vms", async (_req, res): Promise<void> => {
  const listResult = await runCommand("virsh list --all");
  if (listResult.exitCode !== 0) {
    res.status(500).json({ error: listResult.stderr || "virsh list failed" });
    return;
  }

  const lines = listResult.stdout.split("\n").slice(2).filter((l) => l.trim());
  const vms = lines.map((line) => {
    const parts = line.trim().split(/\s+/);
    return {
      id: parts[0] === "-" ? null : parseInt(parts[0] ?? "-1", 10),
      name: parts[1] ?? "",
      state: parts.slice(2).join(" "),
    };
  }).filter((v) => v.name);

  res.json(vms);
});

// GET /kvm/vms/:name
router.get("/kvm/vms/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!validateVmName(name)) { res.status(400).json({ error: "Invalid VM name" }); return; }

  const [info, stats] = await Promise.all([
    runCommand(`virsh dominfo ${name}`),
    runCommand(`virsh domstats ${name}`),
  ]);

  if (info.exitCode !== 0) {
    res.status(404).json({ error: info.stderr || "VM not found" });
    return;
  }

  const parseKV = (output: string): Record<string, string> => {
    const result: Record<string, string> = {};
    output.split("\n").forEach((line) => {
      const [key, ...valueParts] = line.split(":");
      if (key && valueParts.length) result[key.trim()] = valueParts.join(":").trim();
    });
    return result;
  };

  res.json({ info: parseKV(info.stdout), stats: parseKV(stats.stdout) });
});

// POST /kvm/vms/:name/:action
router.post("/kvm/vms/:name/:action", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  const action = Array.isArray(req.params.action) ? req.params.action[0] : req.params.action;

  if (!validateVmName(name)) { res.status(400).json({ error: "Invalid VM name" }); return; }

  const actionMap: Record<string, string> = {
    start: `virsh start ${name}`,
    stop: `virsh shutdown ${name}`,
    destroy: `virsh destroy ${name}`,
    restart: `virsh reboot ${name}`,
    suspend: `virsh suspend ${name}`,
    resume: `virsh resume ${name}`,
  };

  if (!actionMap[action]) {
    res.status(400).json({ error: "Invalid action" }); return;
  }

  const result = await runCommand(actionMap[action]!);
  logger.info({ vm: name, action, exitCode: result.exitCode }, "KVM action executed");

  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr || "Command failed", raw: result.stdout });
    return;
  }
  res.json({ ok: true, vm: name, action });
});

// POST /kvm/vms — create a new VM
router.post("/kvm/vms", async (req, res): Promise<void> => {
  const Schema = z.object({
    name: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/, "Name must be alphanumeric, hyphens, underscores only"),
    os: z.string().default("ubuntu"),
    osVariant: z.string().default("ubuntu20.04"),
    cpus: z.number().int().min(1).max(64).default(2),
    ramMb: z.number().int().min(256).max(131072).default(2048),
    diskGb: z.number().int().min(5).max(10000).default(40),
    network: z.string().default("default"),
    isoPath: z.string().optional(),
    autostart: z.boolean().default(false),
  });

  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { name, cpus, ramMb, diskGb, network, osVariant, isoPath, autostart } = parsed.data;

  // ── Strict field validation (injection prevention) ──────────────────────────
  if (!validateOsVariant(osVariant)) {
    res.status(400).json({
      error: `Unsupported osVariant "${osVariant}". Allowed: ${[...ALLOWED_OS_VARIANTS].join(", ")}`,
    });
    return;
  }

  if (!validateNetwork(network)) {
    res.status(400).json({ error: "Invalid network name. Must be alphanumeric, hyphens, underscores." });
    return;
  }

  if (isoPath !== undefined && !validateIsoPath(isoPath)) {
    res.status(400).json({ error: "Invalid isoPath. Must be an absolute path ending in .iso with no special characters." });
    return;
  }
  // ───────────────────────────────────────────────────────────────────────────

  const diskPath = `/var/lib/libvirt/images/${name}.qcow2`;

  // Create disk image using spawn (argument array — no shell injection possible)
  const diskResult = await spawnSafe("qemu-img", [
    "create", "-f", "qcow2", diskPath, `${diskGb}G`,
  ]);

  if (diskResult.exitCode !== 0) {
    res.status(500).json({ error: `Failed to create disk: ${diskResult.stderr}` });
    return;
  }

  // Build virt-install args — each argument is a separate array element,
  // so user-supplied values (osVariant, network, isoPath) are never interpreted
  // by a shell regardless of their content.
  const virtArgs: string[] = [
    "--name", name,
    "--vcpus", String(cpus),
    "--memory", String(ramMb),
    "--disk", `path=${diskPath},format=qcow2`,
    "--os-variant", osVariant,
    "--network", `network=${network}`,
    "--graphics", "none",
    "--noautoconsole",
  ];

  if (isoPath) {
    virtArgs.push("--cdrom", isoPath);
  } else {
    virtArgs.push("--pxe");
  }

  // --autostart installs a libvirt autostart symlink so the VM starts on host boot
  if (autostart) {
    virtArgs.push("--autostart");
  }

  const result = await spawnSafe("virt-install", virtArgs, { timeout: 300_000 });
  logger.info({ vm: name, exitCode: result.exitCode }, "VM creation executed");

  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr || "VM creation failed", raw: result.stdout });
    return;
  }

  // Belt-and-suspenders: older libvirt versions may ignore --autostart in virt-install,
  // so also call virsh autostart explicitly. Best-effort only.
  if (autostart) {
    const autostartResult = await runCommand(`virsh autostart ${name}`);
    logger.info({ vm: name, exitCode: autostartResult.exitCode }, "virsh autostart called");
  }

  res.json({ ok: true, vm: name, diskPath, autostart });
});

// POST /kvm/vms/:name/snapshot
router.post("/kvm/vms/:name/snapshot", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!validateVmName(name)) { res.status(400).json({ error: "Invalid VM name" }); return; }

  const snapshotName = (req.body as { snapshotName?: string }).snapshotName;
  if (!snapshotName || !/^[a-zA-Z0-9_-]+$/.test(snapshotName)) {
    res.status(400).json({ error: "Invalid snapshot name" }); return;
  }

  const result = await runCommand(`virsh snapshot-create-as ${name} ${snapshotName}`);
  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr }); return;
  }
  res.json({ ok: true, vm: name, snapshot: snapshotName });
});

// DELETE /kvm/vms/:name
router.delete("/kvm/vms/:name", async (req, res): Promise<void> => {
  const name = Array.isArray(req.params.name) ? req.params.name[0] : req.params.name;
  if (!validateVmName(name)) { res.status(400).json({ error: "Invalid VM name" }); return; }

  // Destroy running VM first, then undefine
  await runCommand(`virsh destroy ${name}`);
  const result = await runCommand(`virsh undefine ${name} --remove-all-storage`);
  if (result.exitCode !== 0) {
    res.status(500).json({ error: result.stderr }); return;
  }
  res.json({ ok: true, vm: name });
});

export default router;
