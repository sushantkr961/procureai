import { z } from "zod";

/**
 * The five roles from the brief. SUPER_ADMIN is platform-wide;
 * every other role belongs to exactly one organization (tenant).
 */
export const ROLES = [
  "SUPER_ADMIN",
  "ORG_ADMIN",
  "PROCUREMENT_MANAGER",
  "EMPLOYEE",
  "APPROVER",
] as const;

export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

/**
 * Permissions are checked on the API, never only in the UI.
 * Keeping the matrix in the shared package lets the web app hide
 * buttons with the same rules the API enforces.
 */
export const PERMISSIONS = {
  "org:manage": ["SUPER_ADMIN"],
  "users:manage": ["SUPER_ADMIN", "ORG_ADMIN"],
  "settings:manage": ["ORG_ADMIN"],
  "dashboard:view": ["SUPER_ADMIN", "ORG_ADMIN", "PROCUREMENT_MANAGER", "APPROVER"],
  "pr:create": ["EMPLOYEE", "PROCUREMENT_MANAGER", "ORG_ADMIN"],
  "pr:view_own": ["EMPLOYEE", "PROCUREMENT_MANAGER", "APPROVER", "ORG_ADMIN"],
  "pr:view_all": ["PROCUREMENT_MANAGER", "APPROVER", "ORG_ADMIN"],
  "pr:review": ["PROCUREMENT_MANAGER"],
  "pr:approve": ["APPROVER"],
  "supplier:view": ["PROCUREMENT_MANAGER", "APPROVER", "ORG_ADMIN"],
  "supplier:manage": ["PROCUREMENT_MANAGER", "ORG_ADMIN"],
  "document:upload": ["PROCUREMENT_MANAGER", "ORG_ADMIN", "EMPLOYEE"],
  "policy:manage": ["ORG_ADMIN", "PROCUREMENT_MANAGER"],
  "ai:run": ["PROCUREMENT_MANAGER"],
  "ai:approve_recommendation": ["APPROVER"],
  "po:create": ["PROCUREMENT_MANAGER"],
  "po:view": ["PROCUREMENT_MANAGER", "APPROVER", "ORG_ADMIN"],
  "observability:view": ["ORG_ADMIN", "PROCUREMENT_MANAGER"],
  "assistant:use": ["ORG_ADMIN", "PROCUREMENT_MANAGER", "APPROVER", "EMPLOYEE"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
