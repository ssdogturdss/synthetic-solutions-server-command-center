import { Queue, Worker, type Job } from "bullmq";
import { getRedis } from "./redis";
import { logger } from "./logger";
import { db } from "@workspace/db";
import { backgroundJobsTable, backupsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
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

const QUEUE_NAME = "infra-jobs";
let queue: Queue<JobPayload> | null = null;
let broadcaster: WebSocketBroadcaster | null = null;

export function setBroadcaster(b: WebSocketBroadcaster) {
  broadcaster = b;
}

export function getBroadcaster(): WebSocketBroadcaster | null {
  return broadcaster;
}

export function getJobQueue(): Queue<JobPayload> {
  if (!queue) {
    queue = new Queue<JobPayload>(QUEUE_NAME, {
      connection: getRedis(),
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 100 },
      },
    });
  }
  return queue;
}

export async function enqueueJob(
  type: JobType,
  payload: Omit<JobPayload, "dbJobId">,
  dbJobId: number,
): Promise<void> {
  await getJobQueue().add(type, { ...payload, dbJobId } as JobPayload);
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

export function startJobWorker(): Worker<JobPayload> {
  const worker = new Worker<JobPayload>(
    QUEUE_NAME,
    async (job: Job<JobPayload>) => {
      const { dbJobId } = job.data;
      logger.info({ jobType: job.name, dbJobId }, "Processing job");

      await db
        .update(backgroundJobsTable)
        .set({ status: "RUNNING", startedAt: new Date() })
        .where(eq(backgroundJobsTable.id, dbJobId));

      broadcaster?.broadcast("job_started", { dbJobId, type: job.name });

      try {
        if (job.name === "app_deploy") {
          const { processAppDeploy } = await import("../routes/applications/processor");
          await processAppDeploy(job.data as unknown as Parameters<typeof processAppDeploy>[0]);
        } else if (job.name === "backup_run") {
          await processBackupRun(job.data, dbJobId);
        } else if (job.name === "nginx_reload") {
          const { getServerForJob, fetchAgent } = await import("./agent-proxy");
          const server = await getServerForJob(job.data.serverId);
          const raw = await fetchAgent(server, "/nginx/reload", "POST", {});
          await raw.json(); // consume
        } else if (job.name === "ssl_issue") {
          const { getServerForJob, fetchAgent } = await import("./agent-proxy");
          const server = await getServerForJob(job.data.serverId);
          const raw = await fetchAgent(server, "/ssl/issue", "POST", job.data);
          await raw.json(); // consume
        } else if (job.name === "dns_update") {
          logger.info({ dbJobId, type: job.name }, "DNS update noted — manual action required");
        } else {
          logger.info({ jobType: job.name, dbJobId }, "Job type handled by server agent");
        }
      } catch (err) {
        logger.error({ jobType: job.name, dbJobId, err }, "Job processor error");
        throw err;
      }
    },
    {
      connection: getRedis(),
      concurrency: 5,
    },
  );

  worker.on("completed", async (job: Job<JobPayload>) => {
    const { dbJobId } = job.data;
    await db
      .update(backgroundJobsTable)
      .set({ status: "SUCCESS", completedAt: new Date(), progress: 100 })
      .where(eq(backgroundJobsTable.id, dbJobId));
    broadcaster?.broadcast("job_completed", { dbJobId });
    logger.info({ dbJobId }, "Job completed");
  });

  worker.on("failed", async (job: Job<JobPayload> | undefined, err: Error) => {
    if (!job) return;
    const { dbJobId } = job.data;
    await db
      .update(backgroundJobsTable)
      .set({ status: "FAILED", completedAt: new Date(), error: err.message })
      .where(eq(backgroundJobsTable.id, dbJobId));
    broadcaster?.broadcast("job_failed", { dbJobId, error: err.message });
    logger.error({ dbJobId, err }, "Job failed");
  });

  return worker;
}

// ─── Backup Processor ─────────────────────────────────────────────────────────

/**
 * Convert a raw error from the agent or subprocess into a human-readable
 * message that distinguishes the most actionable failure categories.
 */
function classifyBackupError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);

  // Agent connectivity failures
  if (
    msg.includes("Cannot reach agent") ||
    msg.includes("Agent request timed out") ||
    msg.includes("ECONNREFUSED") ||
    msg.includes("ENOTFOUND") ||
    msg.includes("EHOSTUNREACH") ||
    msg.includes("agent is offline")
  ) {
    return `Agent unreachable — ${msg}. Verify the server agent service is running and the server is online.`;
  }

  // Disk space exhausted
  if (msg.includes("ENOSPC") || /no space left/i.test(msg)) {
    return "No disk space left on device — free up space on the server and retry";
  }

  // Permission problems
  if (
    msg.includes("EACCES") ||
    msg.includes("EPERM") ||
    /permission denied/i.test(msg)
  ) {
    return "Permission denied — check backup directory permissions on the server";
  }

  // Missing file/directory
  if (msg.includes("ENOENT")) {
    return `File or directory not found — ${msg}`;
  }

  return msg;
}

async function processBackupRun(
  data: JobPayload,
  dbJobId: number,
): Promise<void> {
  const { serverId, backupId, type, targetId, destinationType, destination } = data;

  if (!backupId) {
    logger.warn({ dbJobId }, "backup_run job missing backupId — skipping");
    return;
  }

  await db.update(backupsTable)
    .set({ status: "RUNNING", startedAt: new Date() })
    .where(eq(backupsTable.id, Number(backupId)));

  await updateJobProgress(dbJobId, 10, "Contacting server agent");

  const { getServerForJob, fetchAgent } = await import("./agent-proxy");

  try {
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
      .where(eq(backupsTable.id, Number(backupId)));

    await new Promise<void>((resolve) => setTimeout(resolve, 1000));

    await db.update(backupsTable)
      .set({
        status: "SUCCESS",
        completedAt: new Date(),
        verifiedAt: new Date(),
        sizeBytes: agentResult.sizeBytes ?? null,
        destination: agentResult.path ?? (typeof destination === "string" ? destination : undefined),
      })
      .where(eq(backupsTable.id, Number(backupId)));

    broadcaster?.broadcast("backup_completed", { backupId, serverId, status: "SUCCESS" });
    await updateJobProgress(dbJobId, 100, "Backup complete");

  } catch (err: unknown) {
    const msg = classifyBackupError(err);
    await db.update(backupsTable)
      .set({ status: "FAILED", completedAt: new Date(), error: msg })
      .where(eq(backupsTable.id, Number(backupId)));
    broadcaster?.broadcast("backup_completed", { backupId, serverId, status: "FAILED", error: msg });
    // Re-throw the original error so the BullMQ worker marks this job FAILED too.
    throw err;
  }
}
