import { Queue, UnrecoverableError, Worker, type ConnectionOptions } from "bullmq";
import type { Role } from "@procureai/shared";
import { AiError } from "../ai/types";
import { StageError, type ApprovalDecision, type PoConfirmation } from "./graph";

/**
 * Workflow jobs run in a background worker, never inside an HTTP request.
 * BullMQ retries failed jobs with exponential backoff; stages that already
 * succeeded are skipped on retry, so only the failed work is repeated.
 */

export type WorkflowJob =
  | { kind: "run"; organizationId: string; runId: string; startedByRole: Role; resume?: ApprovalDecision | PoConfirmation }
  | { kind: "index_document"; organizationId: string; documentId: string };

export interface JobQueue {
  enqueue(job: WorkflowJob): Promise<void>;
  close(): Promise<void>;
}

export type JobHandler = (job: WorkflowJob) => Promise<unknown>;

export const QUEUE_NAME = "procureai-workflows";

/** Errors that a retry cannot fix are not retried. */
export function isPermanent(err: unknown): boolean {
  if (err instanceof StageError) return !err.retryable;
  if (err instanceof AiError) return !err.retryable;
  return false;
}

export function redisConnection(url: string): ConnectionOptions {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    ...(u.password && { password: decodeURIComponent(u.password) }),
    ...(u.username && { username: decodeURIComponent(u.username) }),
    maxRetriesPerRequest: null,
  };
}

export function bullQueue(connection: ConnectionOptions, name = QUEUE_NAME): JobQueue {
  const queue = new Queue<WorkflowJob>(name, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: 200,
      removeOnFail: 500,
    },
  });
  return {
    async enqueue(job) {
      await queue.add(job.kind, job);
    },
    close: () => queue.close(),
  };
}

export function startWorker(connection: ConnectionOptions, handler: JobHandler, concurrency = 2, name = QUEUE_NAME): Worker<WorkflowJob> {
  const worker = new Worker<WorkflowJob>(
    name,
    async (job) => {
      try {
        return await handler(job.data);
      } catch (err) {
        if (isPermanent(err)) throw new UnrecoverableError(err instanceof Error ? err.message : String(err));
        throw err;
      }
    },
    { connection, concurrency },
  );
  worker.on("failed", (job, err) => {
    // Metadata only; never document content.
    console.error(`[worker] job ${job?.id} (${job?.name}) attempt ${job?.attemptsMade} failed: ${err.message}`);
  });
  return worker;
}

/** Runs jobs immediately in-process. Used by tests. */
export function inlineQueue(handler: JobHandler): JobQueue & { jobs: WorkflowJob[]; errors: unknown[] } {
  const jobs: WorkflowJob[] = [];
  const errors: unknown[] = [];
  return {
    jobs,
    errors,
    async enqueue(job) {
      jobs.push(job);
      try {
        await handler(job);
      } catch (err) {
        errors.push(err);
      }
    },
    async close() {},
  };
}
