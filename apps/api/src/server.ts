import { loadEnv } from "./config/env";
import { createApp } from "./app";
import { getPrisma } from "./lib/prisma";
import { prismaUserRepository } from "./auth/prismaUserRepository";
import { prismaSupplierService } from "./modules/suppliers/service";
import { prismaPurchaseRequestService } from "./modules/purchase-requests/service";

const env = loadEnv();
const prisma = getPrisma();
const app = createApp({
  webOrigin: env.WEB_ORIGIN,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  secureCookies: env.NODE_ENV === "production",
  users: prismaUserRepository(prisma),
  services: {
    suppliers: prismaSupplierService(prisma),
    purchaseRequests: prismaPurchaseRequestService(prisma),
  },
});

app.listen(env.API_PORT, () => {
  console.log(`procureai-api listening on http://localhost:${env.API_PORT}`);
});
