import type { PrismaClient } from "@prisma/client";
import type { StoredUser, UserRepository } from "./types";

export function prismaUserRepository(prisma: PrismaClient): UserRepository {
  const select = {
    id: true,
    email: true,
    name: true,
    role: true,
    organizationId: true,
    passwordHash: true,
    isActive: true,
  } as const;

  return {
    findByEmail: (email) =>
      prisma.user.findUnique({ where: { email }, select }) as Promise<StoredUser | null>,
    findById: (id) => prisma.user.findUnique({ where: { id }, select }) as Promise<StoredUser | null>,
  };
}
