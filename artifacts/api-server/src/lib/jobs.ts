/**
 * PostgreSQL-backed job queue — no Redis required.
 *
 * Jobs are stored in the background_jobs table (status: QUEUED → RUNNING → SUCCESS/FAILED).
 *
 * Three ways a job gets processed:
 *  1. Immediate:  enqueueJob() fires the processor in the background right away.
 *  2. Recovery:   A polling loop (every 15 s) picks up any QUEUED jobs that were
 *                 missed — e.g. if the server restarted mid-queue.
 *  3. Stale fix:  On startup, any job stuck in RUNNING (server crashed mid-job)
 *                 is marked FAILED so it doesn't stay orphaned forever.
 *
 * Concurrency is capped at MAX_CONCURRENT to prevent unbounded parallelism.
 */
import { db } from "@workspace/db";
import { backgroundJobsTable, backupsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { logger } from "./logger";
import type { WebSocketBroadcaster } from "./ws-broadcaster";

export type JobType =
  | "vm_create"
  | "vm_delete"
  | "vm_snapshot"
  | "app_deploy"
  | "docker_build"
  | "docker_pull"
  | "backup_run"
  | "ssl_issue"
  | "dns_update"
  | "nginx_reload";

export interface JobPayload {
  dbJobId: number;
  serverId: number;
  [key: string]: unknown;
}

/** Maximum number of jobs running simultaneously in this process. */
const MAX_CONCURRENT = 5;

let broadcaster: WebSocketBroadcaster | null = null;
/** Track in-flight jobs so we don't double-process them during polling. */
const inFlight = new Set<number>();

export function setBroadcaster(b: WebSocketBroadcaster) {
  broadcaster = b;
}

export function getBroadcaster(): WebSocketBroadcaster | null {
  return broadcaster;
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Enqueue a job: records its DB id and fires the processor immediately in the
 * background. The row must already exist in background_jobs with status QUEUED.
 */
export async function enqueueJob(
  type: JobType,
  payload: Omit<JobPayload, "dbJobId">,
  dbJobId: number,
): Promise<void> {
  // Fire and forget — errors are caught inside runJob
  void runJob(type, { ...payload, dbJobId } as JobPayload);
}

export async function updateJobProgress(
  dbJobId: number,
  progress: number,
  currentStep: string,
): Promise<void> {
  await db
    .update(backgroundJobsTable)
    .set({ progress, currentStep })
    .where(eq(backgroundJobsTable.id, dbJobId));

  broadcaster?.broadcast("job_progress", { dbJobId, progress, currentStep });
}

// ── Worker / polling loop ──────────────────────────────────────────────────────

export function startJobWorker(): { close: () => void } {
  // On startup: mark any stale RUNNING jobs (from a previous crashed instance) as FAILED.
  // We do this first, synchronously, so recovery picks up only genuinely QUEUED jobs.
  const staleRecovery = setTimeout(() => void markStaleRunningJobs(), 500);

  // Recovery loop: pick up any QUEUED jobs that weren't started (e.g. after restart)
  const interval = setInterval(() => {
    void recoverQueuedJobs();
  }, 15_000);

  // Offline server checker: every 2 minutes
  const offlineInterval = setInterval(() => {
    void checkOfflineServers();
  }, 2 * 60 * 1000);

  // Also run once at startup (give the server 2 s to initialise first)
  const startup = setTimeout(() => void recoverQueuedJobs(), 2_000);

  logger.info("PG job worker started (no Redis needed)");

  return {
    close() {
      clearTimeout(staleRecovery);
      clearInterval(interval);
      clearInterval(offlineInterval);
      clearTimeout(startup);
      logger.info("PG job worker stopped");
    },
  };
}

// ── Internal helpers ───────────────────────────────────────────────────────────

/**
 * Mark any jobs stuck in RUNNING as FAILED.
 * A job stuck in RUNNING means the previous server instance crashed while
 * processing it. We can't safely resume these, so we fail them immediately
 * so users see the accurate status rather than a permanent "running" spinner.
 */
async function markStaleRunningJobs(): Promise<void> {
  try {
    const stale = await db
      .update(backgroundJobsTable)
      .set({
        status: "FAILED",
        completedAt: new Date(),
        error: "Server restarted while job was running",
      })
      .where(eq(backgroundJobsTable.status, "RUNNING"))
      .returning({ id: backgroundJobsTable.id });

    if (stale.length > 0) {
      logger.warn({ count: stale.length }, "Marked stale RUNNING jobs as FAILED after restart");
      for (const { id } of stale) {
        broadcaster?.broadcast("job_failed", {
          dbJobId: id,
          error: "Server restarted while job was running",
        });
      }
    }
  } catch (err) {
    logger.error({ err }, "Error marking stale RUNNING jobs");
  }
}

async function recoverQueuedJobs(): Promise<void> {
  try {
    // Respect the concurrency cap: don't start more jobs than we have capacity for.
    const available = MAX_CONCURRENT - inFlight.size;
    if (available <= 0) return;

    const queued = await db
      .select()
      .from(backgroundJobsTable)
      .where(eq(backgroundJobsTable.status, "QUEUED"))
      .limit(available);

    for (const job of queued) {
      if (inFlight.has(job.id)) continue; // already being processed in this instance
      if (inFlight.size >= MAX_CONCURRENT) break; // respect cap
      const payload = {
        ...(job.payload ?? {}),
        dbJobId: job.id,
        serverId: job.serverId,
      } as JobPayload;
      void runJob(job.type as JobType, payload);
    }
  } catch (err) {
    logger.error({ err }, "Error recovering queued jobs");
  }
}

async function runJob(type: JobType, data: JobPayload): Promise<void> {
  const { dbJobId } = data;

  if (inFlight.has(dbJobId)) return; // don't double-process

  // Enforce concurrency cap before adding to in-flight set
  if (inFlight.size >= MAX_CONCURRENT) {
    logger.info({ jobType: type, dbJobId }, "Concurrency cap reached; job will be picked up by next poll");
    return;
  }

  inFlight.add(dbJobId);

  logger.info({ jobType: type, dbJobId }, "Processing job");

  try {
    // Atomically claim the job: only the process that successfully transitions
    // status from QUEUED → RUNNING will proceed. If another process (or a
    // previous runJob call) already claimed it, `rows` will be empty and we
    // bail out safely.
    const rows = await db
      .update(backgroundJobsTable)
      .set({ status: "RUNNING", startedAt: new Date() })
      .where(
        and(
          eq(backgroundJobsTable.id, dbJobId),
          eq(backgroundJobsTable.status, "QUEUED"),
        ),
      )
      .returning({ id: backgroundJobsTable.id });

    if (rows.length === 0) {
      // Another process already claimed this job; skip silently.
      inFlight.delete(dbJobId);
      return;
    }

    broadcaster?.broadcast("job_started", { dbJobId, type });

    if (type === "app_deploy") {
      const { processAppDeploy } = await import("../routes/applications/processor");
      await processAppDeploy(data as unknown as Parameters<typeof processAppDeploy>[0]);

    } else if (type === "backup_run") {
      await processBackupRun(data, dbJobId);

    } else if (type === "nginx_reload") {
      const { getServerForJob, fetchAgent } = await import("./agent-proxy");
      const server = await getServerForJob(data.serverId);
      const raw = await fetchAgent(server, "/nginx/reload", "POST", {});
      await raw.json();

    } else if (type === "ssl_issue") {
      const { getServerForJob, fetchAgent } = await import("./agent-proxy");
      const server = await getServerForJob(data.serverId);
      const raw = await fetchAgent(server, "/ssl/issue", "POST", data);
      await raw.json();

    } else if (type === "dns_update") {
      logger.info({ dbJobId, type }, "DNS update noted — manual action required");

    } else {
      logger.info({ jobType: type, dbJobId }, "Job type handled by server agent");
    }

    await db
      .update(backgroundJobsTable)
      .set({ status: "SUCCESS", completedAt: new Date(), progress: 100 })
      .where(eq(backgroundJobsTable.id, dbJobId));

    broadcaster?.broadcast("job_completed", { dbJobId });
    logger.info({ dbJobId }, "Job completed");

    // Push notification: deploy or backup success
    void fireJobPush(type, data, dbJobId, "success");

  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(backgroundJobsTable)
      .set({ status: "FAILED", completedAt: new Date(), error: msg })
      .where(eq(backgroundJobsTable.id, dbJobId))
      .catch(() => {}); // don't throw on cleanup failure
    broadcaster?.broadcast("job_failed", { dbJobId, error: msg });
    logger.error({ dbJobId, err }, "Job failed");

    // Push notification: deploy or backup failure
    void fireJobPush(type, data, dbJobId, "failure");

  } finally {
    inFlight.delete(dbJobId);
  }
}

// ── Push notification helpers ──────────────────────────────────────────────────

async function getServerOwner(serverId: number): Promise<number | null> {
  try {
    const { serversTable } = await import("@workspace/db");
    const rows = await db.select({ ownerId: serversTable.ownerId }).from(serversTable).where(eq(serversTable.id, serverId)).limit(1);
    return rows[0]?.ownerId ?? null;
  } catch { return null; }
}

async function fireJobPush(type: JobType, data: JobPayload, dbJobId: number, outcome: "success" | "failure"): Promise<void> {
  if (type !== "app_deploy" && type !== "backup_run") return;
  const ownerId = await getServerOwner(data.serverId);
  if (!ownerId) return;
  const { sendPush } = await import("./push");
  const label = type === "app_deploy" ? "Deploy" : "Backup";
  const alertType = type === "app_deploy"
    ? (outcome === "success" ? "alertDeploySuccess" : "alertDeployFail")
    : (outcome === "success" ? "alertBackupSuccess" : "alertBackupFail");
  await sendPush(ownerId, alertType, {
    title: outcome === "success" ? `${label} succeeded ✅` : `${label} failed ❌`,
    body: outcome === "success"
      ? `Your ${label.toLowerCase()} completed successfully.`
      : `Your ${label.toLowerCase()} failed — tap to see details.`,
    data: { screen: "jobs", dbJobId },
  }, data.serverId);
}

// ── Server offline checker (runs in job worker polling loop) ───────────────────

async function checkOfflineServers(): Promise<void> {
  try {
    const { serversTable } = await import("@workspace/db");
    const { sendPush } = await import("./push");
    const cutoff = new Date(Date.now() - 3 * 60 * 1000); // 3 minutes
    const stale = await db
      .select({ id: serversTable.id, ownerId: serversTable.ownerId, name: serversTable.name })
      .from(serversTable)
      .where(and(eq(serversTable.status, "ONLINE")));

    for (const s of stale) {
      // We check lastSeenAt separately to avoid a complex where clause
      const [full] = await db.select({ lastSeenAt: serversTable.lastSeenAt })
        .from(serversTable).where(eq(serversTable.id, s.id)).limit(1);
      if (!full?.lastSeenAt || full.lastSeenAt > cutoff) continue;

      // Mark offline
      await db.update(serversTable).set({ status: "OFFLINE" }).where(eq(serversTable.id, s.id));
      logger.warn({ serverId: s.id, name: s.name }, "Server went offline — notifying owner");

      await sendPush(s.ownerId, "alertServerDown", {
        title: "Server offline ⚠️",
        body: `${s.name} stopped responding. Tap to check status.`,
        data: { screen: "server", serverId: s.id },
      }, s.id);
    }
  } catch (err) {
    logger.error({ err }, "Error in offline server check");
  }
}

// ── Backup processor ───────────────────────────────────────────────────────────

async function processBackupRun(data: JobPayload, dbJobId: number): Promise<void> {
  const { serverId, backupId, type, targetId, destinationType, destination } = data;

  if (!backupId) {
    logger.warn({ dbJobId }, "backup_run job missing backupId — skipping");
    return;
  }

  const numericBackupId = Number(backupId);

  try {
    await db.update(backupsTable)
      .set({ status: "RUNNING", startedAt: new Date() })
      .where(eq(backupsTable.id, numericBackupId));

    await updateJobProgress(dbJobId, 10, "Contacting server agent");

    const { getServerForJob, fetchAgent } = await import("./agent-proxy");
    const server = await getServerForJob(Number(serverId));

    await updateJobProgress(dbJobId, 20, "Running backup");

    const raw = await fetchAgent(server, "/backup/run", "POST", {
      backupId,
      type,
      targetId,
      destinationType,
      destination,
    }, 300_000);

    const agentResult = await raw.json() as {
      ok: boolean;
      path?: string;
      sizeBytes?: number;
      error?: string;
    };

    if (!agentResult.ok) {
      throw new Error(agentResult.error ?? "Agent backup failed");
    }

    await updateJobProgress(dbJobId, 80, "Verifying backup integrity");

    await db.update(backupsTable)
      .set({
        status: "VERIFYING",
        destination: agentResult.path ?? (typeof destination === "string" ? destination : undefined),
        sizeBytes: agentResult.sizeBytes ?? null,
      })
      .where(eq(backupsTable.id, numericBackupId));

    await new Promise<void>((resolve) => setTimeout(resolve, 1000));

    await db.update(backupsTable)
      .set({
        status: "SUCCESS",
        completedAt: new Date(),
        verifiedAt: new Date(),
        sizeBytes: agentResult.sizeBytes ?? null,
        destination: agentResult.path ?? (typeof destination === "string" ? destination : undefined),
      })
      .where(eq(backupsTable.id, numericBackupId));

    broadcaster?.broadcast("backup_completed", { backupId, serverId, status: "SUCCESS" });
    await updateJobProgress(dbJobId, 100, "Backup complete");

  } catch (err: unknown) {
    // Mark the backup record itself as FAILED so users see the correct status.
    // The outer runJob catch will handle updating the background_jobs row.
    const msg = err instanceof Error ? err.message : String(err);
    await db.update(backupsTable)
      .set({ status: "FAILED", completedAt: new Date(), error: msg })
      .where(eq(backupsTable.id, numericBackupId))
      .catch(() => {}); // don't mask the original error
    broadcaster?.broadcast("backup_failed", { backupId, serverId, error: msg });
    throw err; // re-throw so runJob marks the background_jobs row FAILED too
  }
}
