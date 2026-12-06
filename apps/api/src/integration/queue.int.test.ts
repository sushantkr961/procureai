/**
 * The BullMQ queue against a real Redis (REDIS_URL, default localhost:6379).
 * Checks that transient failures are retried and permanent ones are not.
 */
import { afterAll, describe, expect, it } from "vitest";
import { Queue, type Worker } from "bullmq";
import { bullQueue, redisConnection, startWorker, type WorkflowJob } from "../workflow/queue";

// Separate queues so the tests never touch real workflow jobs, and so a worker
// left from one test cannot take the other test's jobs.
const QUEUE_NAME = "procureai-test-queue";
const DEFAULT_QUEUE_NAME = "procureai-test-queue-default";
import { StageError } from "../workflow/graph";

const connection = redisConnection(process.env.REDIS_URL ?? "redis://localhost:6379");
const workers: Worker[] = [];
const queues: { close(): Promise<void> }[] = [];

afterAll(async () => {
  await Promise.all(workers.map((w) => w.close()));
  await Promise.all(queues.map((q) => q.close()));
  for (const name of [QUEUE_NAME, DEFAULT_QUEUE_NAME]) {
    const admin = new Queue(name, { connection });
    await admin.obliterate({ force: true });
    await admin.close();
  }
});

const waitFor = async (check: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe("workflow queue", () => {
  it("retries transient failures and does not retry permanent ones", async () => {
    const attempts = new Map<string, number>();
    const done = new Set<string>();
    const failedForGood = new Set<string>();

    const worker = startWorker(
      connection,
      async (job: WorkflowJob) => {
      const id = job.kind === "run" ? job.runId : job.documentId;
      const n = (attempts.get(id) ?? 0) + 1;
      attempts.set(id, n);
      if (id === "flaky" && n < 2) throw new Error("Redis blip");
      if (id === "broken") throw new StageError("No quotation documents are attached", false);
      done.add(id);
      },
      2,
      QUEUE_NAME,
    );
    worker.on("failed", (job) => {
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) failedForGood.add(job.data.kind === "run" ? job.data.runId : "");
      if (job?.data.kind === "run" && job.data.runId === "broken") failedForGood.add("broken");
    });
    workers.push(worker);

    // Short backoff for the test.
    const queue = new Queue<WorkflowJob>(QUEUE_NAME, { connection });
    queues.push(queue);
    const opts = { attempts: 3, backoff: { type: "fixed" as const, delay: 100 } };
    await queue.add("run", { kind: "run", organizationId: "o", runId: "flaky", startedByRole: "PROCUREMENT_MANAGER" }, opts);
    await queue.add("run", { kind: "run", organizationId: "o", runId: "broken", startedByRole: "PROCUREMENT_MANAGER" }, opts);

    await waitFor(() => done.has("flaky") && failedForGood.has("broken"));
    expect(attempts.get("flaky")).toBe(2);
    expect(attempts.get("broken")).toBe(1); // UnrecoverableError: no retries
  });

  it("the default queue enqueues with retries configured", async () => {
    const q = bullQueue(connection, DEFAULT_QUEUE_NAME);
    queues.push(q);
    const seen: string[] = [];
    const worker = startWorker(
      connection,
      async (job) => {
        if (job.kind === "index_document") seen.push(job.documentId);
      },
      2,
      DEFAULT_QUEUE_NAME,
    );
    workers.push(worker);
    await q.enqueue({ kind: "index_document", organizationId: "o", documentId: "doc-1" });
    await waitFor(() => seen.includes("doc-1"));
  });
});
