import { describe, expect, it } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { can, PERMISSIONS, ROLES, type Permission } from "@procureai/shared";
import { makeUser, memoryUsers, testApp, TEST_PASSWORD, TEST_SECRET } from "../test/helpers";
import { AUTH_COOKIE, signSession } from "./tokens";
import { authenticate, requirePermission, tenantId } from "./middleware";
import { HttpError } from "../lib/errors";

const users = [
  makeUser("employee-a", "EMPLOYEE", "org-a"),
  makeUser("approver-a", "APPROVER", "org-a"),
  makeUser("manager-b", "PROCUREMENT_MANAGER", "org-b"),
  makeUser("root", "SUPER_ADMIN", null),
  makeUser("gone", "EMPLOYEE", "org-a", { isActive: false }),
];
const app = testApp(users);

const sessionCookie = (userId: string) => `${AUTH_COOKIE}=${signSession(userId, TEST_SECRET, "1h")}`;

describe("POST /auth/login", () => {
  it("logs in with the right password and sets an httpOnly cookie", async () => {
    const res = await request(app)
      .post("/auth/login")
      .send({ email: "EMPLOYEE-A@example.test", password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: "employee-a", role: "EMPLOYEE", organizationId: "org-a" });
    expect(res.body.user.passwordHash).toBeUndefined();
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toContain(AUTH_COOKIE);
    expect(cookie).toContain("HttpOnly");
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    const wrong = await request(app).post("/auth/login").send({ email: "employee-a@example.test", password: "nope" });
    const unknown = await request(app).post("/auth/login").send({ email: "nobody@example.test", password: "nope" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("refuses an inactive user", async () => {
    const res = await request(app).post("/auth/login").send({ email: "gone@example.test", password: TEST_PASSWORD });
    expect(res.status).toBe(401);
  });

  it("rejects a malformed body", async () => {
    const res = await request(app).post("/auth/login").send({ email: "not-an-email" });
    expect(res.status).toBe(400);
  });
});

describe("GET /auth/me", () => {
  it("returns the caller for a valid session", async () => {
    const res = await request(app).get("/auth/me").set("Cookie", sessionCookie("approver-a"));
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe("APPROVER");
  });

  it("rejects a missing, forged or expired token", async () => {
    expect((await request(app).get("/auth/me")).status).toBe(401);
    const forged = `${AUTH_COOKIE}=${signSession("approver-a", "some-other-secret-value", "1h")}`;
    expect((await request(app).get("/auth/me").set("Cookie", forged)).status).toBe(401);
    const expired = `${AUTH_COOKIE}=${signSession("approver-a", TEST_SECRET, "-1s")}`;
    expect((await request(app).get("/auth/me").set("Cookie", expired)).status).toBe(401);
  });

  it("rejects a valid token once the user is deactivated", async () => {
    const res = await request(app).get("/auth/me").set("Cookie", sessionCookie("gone"));
    expect(res.status).toBe(401);
  });
});

describe("role permissions on the API", () => {
  // A tiny app with one guarded route per permission under test.
  const guarded = (permission: Permission) => {
    const a = express();
    a.use(cookieParser());
    a.get("/x", authenticate(memoryUsers(users), TEST_SECRET), requirePermission(permission), (_req, res) => {
      res.json({ ok: true });
    });
    a.use((err: HttpError, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.status ?? 500).json({ code: err.code });
    });
    return a;
  };

  it("lets an approver approve but not an employee", async () => {
    const a = guarded("pr:approve");
    expect((await request(a).get("/x").set("Cookie", sessionCookie("approver-a"))).status).toBe(200);
    expect((await request(a).get("/x").set("Cookie", sessionCookie("employee-a"))).status).toBe(403);
  });

  it("does not let an employee create purchase orders", async () => {
    const a = guarded("po:create");
    expect((await request(a).get("/x").set("Cookie", sessionCookie("employee-a"))).status).toBe(403);
    expect((await request(a).get("/x").set("Cookie", sessionCookie("manager-b"))).status).toBe(200);
  });

  it("every permission is held by at least one role", () => {
    for (const permission of Object.keys(PERMISSIONS) as Permission[]) {
      expect(ROLES.some((role) => can(role, permission))).toBe(true);
    }
  });

  it("only approvers can approve or accept an AI recommendation", () => {
    const approvers = ROLES.filter((r) => can(r, "pr:approve") || can(r, "ai:approve_recommendation"));
    expect(approvers).toEqual(["APPROVER"]);
  });
});

describe("tenant scoping", () => {
  const reqFor = (id: string) => {
    const u = users.find((x) => x.id === id)!;
    return { user: { id: u.id, email: u.email, name: u.name, role: u.role, organizationId: u.organizationId } } as express.Request;
  };

  it("returns the caller's own organization", () => {
    expect(tenantId(reqFor("employee-a"))).toBe("org-a");
    expect(tenantId(reqFor("manager-b"))).toBe("org-b");
  });

  it("refuses tenant data access for a user with no organization", () => {
    expect(() => tenantId(reqFor("root"))).toThrow(HttpError);
  });
});
