/**
 * VM Management API.
 *
 * DB records track VM state (for UI display, audit, job tracking).
 * Actual libvirt operations are forwarded to the server agent at:
 *   POST /kvm/vms             — create VM
 *   GET  /kvm/vms             — list VMs
 *   GET  /kvm/vms/:name       — VM info
 *   POST /kvm/vms/:name/:action — start|stop|destroy|restart|suspend|resume
 *   DELETE /kvm/vms/:name     — remove VM + storage
 *   POST /kvm/vms/:name/snapshot
 *
 * Agent action mapping:
 *   "start"   → "start"
 *   "stop"    → "stop"
 *   "restart" → "restart"
 *   "delete"  → "destroy" (force-off), then DELETE /kvm/vms/:name
 */
import { Router, type IRouter } from "express";
import { db, vmsTable, backgroundJobsTable, serversTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import {
  requireAuth,
  requireRole,
  type AuthenticatedRequest,
} from "../../middlewares/auth";
import { logAuditEvent } from "../../lib/audit";
import { getOwnedServer, fetchAgent, sendAgentError } from "../../lib/agent-proxy";

const router: IRouter = Router();

function param(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? "" : v ?? "";
}

function serverId(req: AuthenticatedRequest): number {
  return parseInt(param(req.params.serverId), 10);
}
function vmId(req: AuthenticatedRequest): number {
  return parseInt(param(req.params.id), 10);
}

/**
 * OS variant translation table.
 * The mobile form sends { os, osVersion } (e.g. "ubuntu" + "22.04").
 * The agent expects a single libvirt osVariant string (e.g. "ubuntu22.04").
 * This table translates between the two and also acts as a safelist —
 * any unknown combination is rejected before a DB record is inserted.
 */
const OS_VARIANT_MAP: Record<string, Record<string, string>> = {
  ubuntu:     { "20.04": "ubuntu20.04", "22.04": "ubuntu22.04", "24.04": "ubuntu24.04" },
  debian:     { "10": "debian10", "11": "debian11", "12": "debian12" },
  centos:     { "7": "centos7", "8": "centos-stream8", "9": "centos-stream9" },
  rhel:       { "8": "rhel8", "9": "rhel9" },
  fedora:     { "37": "fedora37", "38": "fedora38", "39": "fedora39", "40": "fedora40" },
  almalinux:  { "8": "almalinux8", "9": "almalinux9" },
  rockylinux: { "8": "rockylinux8", "9": "rockylinux9" },
  alpine:     { "3.18": "alpinelinux3.18", "3.19": "alpinelinux3.19", "3.20": "alpinelinux3.20" },
};

/** Translate { os, osVersion } to the canonical libvirt osVariant string.
 *  Returns null when the combination is unsupported. */
function resolveOsVariant(os: string | undefined, osVersion: string | undefined): string | null {
  const osKey = (os ?? "ubuntu").toLowerCase();
  const verKey = osVersion ?? "";

  // Direct lookup in the translation table
  const mapped = OS_VARIANT_MAP[osKey]?.[verKey];
  if (mapped) return mapped;

  // Accept pre-formed variant strings (e.g. "ubuntu22.04", "generic")
  const alreadyFull = Object.values(OS_VARIANT_MAP)
    .flatMap((m) => Object.values(m))
    .concat(["generic"]);
  if (alreadyFull.includes(`${osKey}${verKey}`)) return `${osKey}${verKey}`;
  if (alreadyFull.includes(osKey)) return osKey;

  return null;
}

/** Map agent VM status strings to our DB enum */
function mapKvmState(state: string): "RUNNING" | "STOPPED" | "PAUSED" | "CRASHED" | "UNKNOWN" {
  const s = state.toLowerCase();
  if (s.includes("run")) return "RUNNING";
  if (s.includes("shut") || s.includes("off")) return "STOPPED";
  if (s.includes("paus") || s.includes("suspend")) return "PAUSED";
  if (s.includes("crash")) return "CRASHED";
  return "UNKNOWN";
}

// GET /api/servers/:serverId/vms
router.get(
  "/servers/:serverId/vms",
  requireAuth,
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const sid = serverId(req as AuthenticatedRequest);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }

    // Verify the requesting user owns this server before returning its VMs
    const [server] = await db
      .select({ id: serversTable.id })
      .from(serversTable)
      .where(and(eq(serversTable.id, sid), eq(serversTable.ownerId, user.sub)))
      .limit(1);
    if (!server) { res.status(404).json({ error: "Server not found" }); return; }

    const vms = await db
      .select()
      .from(vmsTable)
      .where(eq(vmsTable.serverId, sid));
    res.json(vms);
  },
);

// GET /api/servers/:serverId/vms/:id
router.get(
  "/servers/:serverId/vms/:id",
  requireAuth,
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const sid = serverId(req as AuthenticatedRequest);
    const id = vmId(req as AuthenticatedRequest);
    if (isNaN(sid) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

    // Verify the requesting user owns this server before returning its VMs
    const [server] = await db
      .select({ id: serversTable.id })
      .from(serversTable)
      .where(and(eq(serversTable.id, sid), eq(serversTable.ownerId, user.sub)))
      .limit(1);
    if (!server) { res.status(404).json({ error: "Server not found" }); return; }

    const [vm] = await db
      .select()
      .from(vmsTable)
      .where(and(eq(vmsTable.id, id), eq(vmsTable.serverId, sid)))
      .limit(1);
    if (!vm) { res.status(404).json({ error: "VM not found" }); return; }
    res.json(vm);
  },
);

const CreateVmSchema = z.object({
  name: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/, "Name must be alphanumeric, hyphens, underscores only"),
  os: z.string().optional(),
  osVersion: z.string().optional(),
  cpuCount: z.number().int().min(1).max(64).default(2),
  ramMb: z.number().int().min(256).max(131072).default(2048),
  diskGb: z.number().int().min(5).max(10000).default(40),
  network: z.string().default("default"),
  autostart: z.boolean().default(false),
  isoPath: z.string().optional(),
});

// POST /api/servers/:serverId/vms
router.post(
  "/servers/:serverId/vms",
  requireAuth,
  requireRole("OWNER", "ADMIN", "OPERATOR"),
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const sid = serverId(req as AuthenticatedRequest);
    if (isNaN(sid)) { res.status(400).json({ error: "Invalid serverId" }); return; }

    // Verify ownership BEFORE creating any DB records to prevent bogus records
    // being inserted on another tenant's server
    const [ownedServer] = await db
      .select({ id: serversTable.id })
      .from(serversTable)
      .where(and(eq(serversTable.id, sid), eq(serversTable.ownerId, user.sub)))
      .limit(1);
    if (!ownedServer) { res.status(404).json({ error: "Server not found" }); return; }

    const parsed = CreateVmSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

    // Translate { os, osVersion } → agent osVariant and validate BEFORE any DB write
    // so an unsupported OS combination never creates orphaned CREATING/job records.
    const agentOsVariant = resolveOsVariant(parsed.data.os, parsed.data.osVersion);
    if (!agentOsVariant) {
      res.status(400).json({
        error: `Unsupported OS combination: os="${parsed.data.os ?? ""}" osVersion="${parsed.data.osVersion ?? ""}". ` +
               `Supported: ubuntu (20.04/22.04/24.04), debian (10/11/12), centos (7/8/9), ` +
               `rhel (8/9), fedora (37–40), almalinux (8/9), rockylinux (8/9), alpine (3.18/3.19/3.20).`,
      });
      return;
    }

    // Insert DB record (CREATING state) — OS is validated above
    const [vm] = await db
      .insert(vmsTable)
      .values({ ...parsed.data, serverId: sid, status: "CREATING" })
      .returning();

    const [job] = await db
      .insert(backgroundJobsTable)
      .values({
        type: "vm_create",
        serverId: sid,
        payload: { vmId: vm.id, ...parsed.data },
        triggeredBy: user.sub,
      })
      .returning();

    // Delegate creation to the agent
    try {
      const server = await getOwnedServer(sid, user.sub);
      const agentRes = await fetchAgent(server, "/kvm/vms", "POST", {
        name: parsed.data.name,
        os: parsed.data.os ?? "ubuntu",
        osVariant: agentOsVariant,
        cpus: parsed.data.cpuCount,
        ramMb: parsed.data.ramMb,
        diskGb: parsed.data.diskGb,
        network: parsed.data.network,
        isoPath: parsed.data.isoPath,
        autostart: parsed.data.autostart,
      });

      if (agentRes.ok) {
        // Mark VM as RUNNING and job as SUCCESS
        await Promise.all([
          db.update(vmsTable).set({ status: "RUNNING" }).where(eq(vmsTable.id, vm.id)),
          db
            .update(backgroundJobsTable)
            .set({ status: "SUCCESS", progress: 100, completedAt: new Date() })
            .where(eq(backgroundJobsTable.id, job.id)),
        ]);
      } else {
        const errBody = await agentRes.json().catch(() => ({})) as { error?: string };
        await Promise.all([
          db.update(vmsTable).set({ status: "UNKNOWN" }).where(eq(vmsTable.id, vm.id)),
          db
            .update(backgroundJobsTable)
            .set({ status: "FAILED", error: errBody.error ?? `Agent error ${agentRes.status}`, completedAt: new Date() })
            .where(eq(backgroundJobsTable.id, job.id)),
        ]);
      }
    } catch (proxyErr) {
      // Agent unreachable — mark as UNKNOWN but keep the DB record
      await db
        .update(backgroundJobsTable)
        .set({ status: "FAILED", error: String(proxyErr), completedAt: new Date() })
        .where(eq(backgroundJobsTable.id, job.id));
    }

    // Re-fetch to return latest status
    const [updated] = await db
      .select()
      .from(vmsTable)
      .where(eq(vmsTable.id, vm.id))
      .limit(1);

    await logAuditEvent({ userId: user.sub, serverId: sid, action: "vm.create", targetType: "vm", targetId: String(vm.id), req });
    res.status(201).json({ vm: updated ?? vm, jobId: job.id });
  },
);

// POST /api/servers/:serverId/vms/:id/:action
router.post(
  "/servers/:serverId/vms/:id/:action",
  requireAuth,
  requireRole("OWNER", "ADMIN", "OPERATOR"),
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const sid = serverId(req as AuthenticatedRequest);
    const id = vmId(req as AuthenticatedRequest);
    const action = param(req.params.action);

    if (isNaN(sid) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

    const validActions = ["start", "stop", "restart", "delete"];
    if (!validActions.includes(action)) {
      res.status(400).json({ error: `Invalid action. Must be one of: ${validActions.join(", ")}` });
      return;
    }

    const [vm] = await db
      .select()
      .from(vmsTable)
      .where(and(eq(vmsTable.id, id), eq(vmsTable.serverId, sid)))
      .limit(1);
    if (!vm) { res.status(404).json({ error: "VM not found" }); return; }

    // Determine agent action (delete = destroy then DELETE)
    const agentAction = action === "delete" ? "destroy" : action;
    const agentName = vm.libvirtName ?? vm.name;

    try {
      const server = await getOwnedServer(sid, user.sub);

      // Send action to agent
      const agentRes = await fetchAgent(server, `/kvm/vms/${encodeURIComponent(agentName)}/${agentAction}`, "POST");
      const agentBody = await agentRes.json().catch(() => ({})) as Record<string, unknown>;

      if (!agentRes.ok) {
        res.status(agentRes.status).json({ error: (agentBody.error as string) ?? `Agent error ${agentRes.status}` });
        return;
      }

      // For delete: call DELETE /kvm/vms/:name on the agent, then remove the DB
      // record ONLY on success.  If the agent fails (VM still running), mark the
      // VM as ERROR so the user can see it and retry — never silently discard.
      if (action === "delete") {
        const delRes = await fetchAgent(server, `/kvm/vms/${encodeURIComponent(agentName)}`, "DELETE");
        if (!delRes.ok) {
          await db.update(vmsTable).set({ status: "CRASHED" }).where(eq(vmsTable.id, id));
          res.status(delRes.status).json({
            error: `Agent failed to delete VM — marked as CRASHED so you can retry. Agent status: ${delRes.status}`,
          });
          return;
        }
        await db.delete(vmsTable).where(eq(vmsTable.id, id));
      } else {
        // Update DB status to reflect the new state
        const newStatus =
          action === "start" || action === "restart" ? "RUNNING" : "STOPPED";
        await db
          .update(vmsTable)
          .set({ status: newStatus })
          .where(eq(vmsTable.id, id));
      }
    } catch (err) {
      sendAgentError(res, err);
      return;
    }

    await logAuditEvent({ userId: user.sub, serverId: sid, action: `vm.${action}`, targetType: "vm", targetId: String(id), req });
    res.json({ ok: true, action, vmId: id });
  },
);

// DELETE /api/servers/:serverId/vms/:id
router.delete(
  "/servers/:serverId/vms/:id",
  requireAuth,
  requireRole("OWNER", "ADMIN"),
  async (req, res): Promise<void> => {
    const user = (req as AuthenticatedRequest).user;
    const sid = serverId(req as AuthenticatedRequest);
    const id = vmId(req as AuthenticatedRequest);
    if (isNaN(sid) || isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }

    // Verify ownership BEFORE any mutation — never catch/swallow this check
    const [ownedServer] = await db
      .select({ id: serversTable.id })
      .from(serversTable)
      .where(and(eq(serversTable.id, sid), eq(serversTable.ownerId, user.sub)))
      .limit(1);
    if (!ownedServer) { res.status(404).json({ error: "Server not found" }); return; }

    const [vm] = await db
      .select()
      .from(vmsTable)
      .where(and(eq(vmsTable.id, id), eq(vmsTable.serverId, sid)))
      .limit(1);

    // Proxy DELETE to agent.  If the agent rejects the call, mark the VM as
    // ERROR and return a 502 — do not delete the DB record for a VM that may
    // still be running.  The caller can retry once the issue is resolved.
    // If the agent is unreachable/not-enrolled, still mark ERROR rather than
    // silently removing a record for a potentially running VM.
    if (vm) {
      try {
        const server = await getOwnedServer(sid, user.sub);
        const agentRes = await fetchAgent(server, `/kvm/vms/${encodeURIComponent(vm.libvirtName ?? vm.name)}`, "DELETE");
        if (!agentRes.ok) {
          await db.update(vmsTable).set({ status: "CRASHED" }).where(eq(vmsTable.id, id));
          res.status(502).json({
            error: `Agent failed to delete VM (status ${agentRes.status}) — VM marked as CRASHED. Retry or force-delete from the server.`,
          });
          return;
        }
      } catch (err) {
        // Agent unreachable, not enrolled, or SSRF-blocked — mark ERROR
        await db.update(vmsTable).set({ status: "CRASHED" }).where(eq(vmsTable.id, id));
        sendAgentError(res, err);
        return;
      }
    }

    await db.delete(vmsTable).where(and(eq(vmsTable.id, id), eq(vmsTable.serverId, sid)));
    await logAuditEvent({ userId: user.sub, serverId: sid, action: "vm.delete", targetType: "vm", targetId: String(id), req });
    res.sendStatus(204);
  },
);

export default router;
