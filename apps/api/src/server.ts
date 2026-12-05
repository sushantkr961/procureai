import { loadEnv } from "./config/env";
import { createApp } from "./app";
import { createContainer } from "./container";
import { startWorker } from "./workflow/queue";

const env = loadEnv();
const c = await createContainer(env);

const app = createApp({
  webOrigin: env.WEB_ORIGIN,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  secureCookies: env.NODE_ENV === "production",
  users: c.users,
  services: c.services,
});

// For local development the worker runs inside the API process.
// In production run `pnpm worker` separately and set RUN_WORKER=false.
const worker = process.env.RUN_WORKER === "false" ? null : startWorker(c.connection, c.handleJob);

const server = app.listen(env.API_PORT, () => {
  console.log(`procureai-api listening on http://localhost:${env.API_PORT} (AI provider: ${env.AI_PROVIDER}${worker ? ", worker: in-process" : ""})`);
});

const shutdown = async () => {
  server.close();
  await worker?.close();
  await c.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
