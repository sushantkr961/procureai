import { loadEnv } from "./config/env";
import { createApp } from "./app";

const env = loadEnv();
const app = createApp({ webOrigin: env.WEB_ORIGIN });

app.listen(env.API_PORT, () => {
  console.log(`procureai-api listening on http://localhost:${env.API_PORT}`);
});
