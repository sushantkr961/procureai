import type { RequestHandler, Request } from "express";
import { can, type Permission } from "@procureai/shared";
import { AUTH_COOKIE, verifySession } from "./tokens";
import type { AuthUser, UserRepository } from "./types";
import { forbidden, unauthorized } from "../lib/errors";

/**
 * Reads the session cookie and loads the user fresh from the database
 * on every request, so a deactivated user or changed role takes effect
 * immediately instead of when the token expires.
 */
export function authenticate(users: UserRepository, jwtSecret: string): RequestHandler {
  return async (req, _res, next) => {
    try {
      const userId = verifySession(req.cookies?.[AUTH_COOKIE], jwtSecret);
      if (!userId) throw unauthorized();
      const user = await users.findById(userId);
      if (!user || !user.isActive) throw unauthorized();
      req.user = {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        organizationId: user.organizationId,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Route guard: the caller's role must hold the permission. */
export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!can(req.user.role, permission)) return next(forbidden());
    next();
  };
}

export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

/**
 * The organization every query must be scoped to.
 * Tenant-scoped routes call this; a user without an organization
 * (SUPER_ADMIN) cannot read tenant business data through them.
 */
export function tenantId(req: Request): string {
  const user = currentUser(req);
  if (!user.organizationId) throw forbidden("This action requires an organization account");
  return user.organizationId;
}
