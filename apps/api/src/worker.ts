/** Standalone background worker: pnpm worker */
import { loadEnv } from "./config/env";
import { createContainer } from "./container";
import { startWorker } from "./workflow/queue";

const env = loadEnv();
const c = await createContainer(env);
const worker = startWorker(c.connection, c.handleJob, 4);
console.log(`procureai-worker started (AI provider: ${env.AI_PROVIDER})`);

const shutdown = async () => {
  await worker.close();
  await c.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
