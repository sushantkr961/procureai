import bcrypt from "bcryptjs";
import type { Role } from "@procureai/shared";
import type { StoredUser, UserRepository } from "../auth/types";
import { createApp, type AppOptions } from "../app";

export const TEST_SECRET = "test-secret-at-least-16-chars";
export const TEST_PASSWORD = "Password@123";

// Hash once; bcrypt is intentionally slow.
const passwordHash = bcrypt.hashSync(TEST_PASSWORD, 4);

export function makeUser(id: string, role: Role, organizationId: string | null, extra: Partial<StoredUser> = {}): StoredUser {
  return {
    id,
    email: `${id}@example.test`,
    name: id,
    role,
    organizationId,
    passwordHash,
    isActive: true,
    ...extra,
  };
}

export function memoryUsers(users: StoredUser[]): UserRepository {
  return {
    findByEmail: async (email) => users.find((u) => u.email === email) ?? null,
    findById: async (id) => users.find((u) => u.id === id) ?? null,
  };
}

/** A service whose every method fails loudly unless a test overrides it. */
function unused<T extends object>(name: string): T {
  return new Proxy({} as T, {
    get: (_t, prop) => () => {
      throw new Error(`${name}.${String(prop)} was not expected to be called`);
    },
  });
}

export function testApp(users: StoredUser[], services: Partial<AppOptions["services"]> = {}) {
  return createApp({
    webOrigin: "http://localhost:3000",
    jwtSecret: TEST_SECRET,
    jwtExpiresIn: "1h",
    secureCookies: false,
    users: memoryUsers(users),
    services: {
      suppliers: services.suppliers ?? unused("suppliers"),
      purchaseRequests: services.purchaseRequests ?? unused("purchaseRequests"),
      workflows: services.workflows ?? unused("workflows"),
      documents: services.documents ?? unused("documents"),
      quotations: services.quotations ?? unused("quotations"),
      insights: services.insights ?? unused("insights"),
      assistant: services.assistant ?? unused("assistant"),
      purchaseOrders: services.purchaseOrders ?? unused("purchaseOrders"),
      platform: services.platform ?? unused("platform"),
    },
  });
}
