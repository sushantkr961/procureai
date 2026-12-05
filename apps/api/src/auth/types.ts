import type { Role } from "@procureai/shared";

/** What the API knows about the caller on every authenticated request. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** null only for SUPER_ADMIN */
  organizationId: string | null;
}

/** A user row as the auth layer needs it. */
export interface StoredUser extends AuthUser {
  passwordHash: string;
  isActive: boolean;
}

/**
 * Small interface so auth can be tested without a database.
 * The real implementation is backed by Prisma.
 */
export interface UserRepository {
  findByEmail(email: string): Promise<StoredUser | null>;
  findById(id: string): Promise<StoredUser | null>;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
