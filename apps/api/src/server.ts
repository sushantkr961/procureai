import { loadEnv } from "./config/env";
import { createApp } from "./app";
import { getPrisma } from "./lib/prisma";
import { prismaUserRepository } from "./auth/prismaUserRepository";

const env = loadEnv();
const app = createApp({
  webOrigin: env.WEB_ORIGIN,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  secureCookies: env.NODE_ENV === "production",
  users: prismaUserRepository(getPrisma()),
});

app.listen(env.API_PORT, () => {
  console.log(`procureai-api listening on http://localhost:${env.API_PORT}`);
});
