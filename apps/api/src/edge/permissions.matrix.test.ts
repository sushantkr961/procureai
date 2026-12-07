/**
 * The full role × permission matrix, written out as the specification.
 * Any change to who can do what must change this table on purpose.
 */
import { describe, expect, it } from "vitest";
import { can, PERMISSIONS, ROLES, type Permission, type Role } from "@procureai/shared";

const S = "SUPER_ADMIN", A = "ORG_ADMIN", M = "PROCUREMENT_MANAGER", E = "EMPLOYEE", P = "APPROVER";

const SPEC: Record<Permission, Role[]> = {
  "org:manage": [S],
  "users:manage": [S, A],
  "settings:manage": [A],
  "dashboard:view": [S, A, M, P],
  "pr:create": [E, M, A],
  "pr:view_own": [E, M, P, A],
  "pr:view_all": [M, P, A],
  "pr:review": [M],
  "pr:approve": [P],
  "supplier:view": [M, P, A],
  "supplier:manage": [M, A],
  "document:upload": [M, A, E],
  "policy:manage": [A, M],
  "ai:run": [M],
  "ai:approve_recommendation": [P],
  "po:create": [M],
  "po:view": [M, P, A],
  "observability:view": [A, M],
  "assistant:use": [A, M, P, E],
};

describe("role × permission matrix", () => {
  it("the specification lists exactly the permissions the code defines", () => {
    expect(Object.keys(SPEC).sort()).toEqual(Object.keys(PERMISSIONS).sort());
  });

  for (const permission of Object.keys(SPEC) as Permission[]) {
    for (const role of ROLES) {
      const expected = SPEC[permission].includes(role);
      it(`${role} ${expected ? "has" : "does not have"} ${permission}`, () => {
        expect(can(role, permission)).toBe(expected);
      });
    }
  }

  it("segregation of duties: nobody both approves and creates purchase orders", () => {
    for (const role of ROLES) expect(can(role, "pr:approve") && can(role, "po:create")).toBe(false);
  });

  it("the Super Admin holds no tenant business permission", () => {
    for (const p of ["pr:view_own", "pr:view_all", "supplier:view", "po:view", "document:upload", "ai:run"] as Permission[]) {
      expect(can(S, p)).toBe(false);
    }
  });

  it("an unknown role is refused everything", () => {
    for (const p of Object.keys(PERMISSIONS) as Permission[]) expect(can("HACKER" as Role, p)).toBe(false);
  });
});
