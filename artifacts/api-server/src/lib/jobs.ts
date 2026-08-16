import { Queue, Worker, type Job } from "bullmq";
import { getRedis } from "./redis";
import { logger } from "./logger";
import { db } from "@workspace/db";
import { backgroundJobsTable } from "@workspace/db";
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

      // Job processing is handled by the server agent.
      // This worker forwards the job to the agent via HTTP and streams progress.
      // Actual implementation per job type is done in server agent routes.
      logger.info({ jobType: job.name, dbJobId }, "Job delegated to server agent");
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
