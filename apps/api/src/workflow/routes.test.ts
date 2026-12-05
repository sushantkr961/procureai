import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { makeUser, testApp, TEST_SECRET } from "../test/helpers";
import { AUTH_COOKIE, signSession } from "../auth/tokens";
import type { WorkflowService } from "./service";
import type { DocumentService } from "../modules/documents/service";
import type { InsightsService } from "../modules/insights/service";
import type { QuotationService } from "../modules/quotations/service";

const users = [
  makeUser("employee-a", "EMPLOYEE", "org-a"),
  makeUser("manager-a", "PROCUREMENT_MANAGER", "org-a"),
  makeUser("approver-a", "APPROVER", "org-a"),
  makeUser("admin-a", "ORG_ADMIN", "org-a"),
];
const as = (id: string) => `${AUTH_COOKIE}=${signSession(id, TEST_SECRET, "1h")}`;

const workflows = () => ({
  start: vi.fn().mockResolvedValue({ id: "run-1" }),
  get: vi.fn().mockResolvedValue({ id: "run-1" }),
  listForRequest: vi.fn().mockResolvedValue([]),
  decide: vi.fn().mockResolvedValue({ id: "run-1" }),
  confirmPurchaseOrder: vi.fn().mockResolvedValue({ id: "run-1" }),
  retry: vi.fn().mockResolvedValue({ id: "run-1" }),
});

describe("workflow routes", () => {
  it("only procurement can start the AI workflow", async () => {
    const svc = workflows();
    const app = testApp(users, { workflows: svc as unknown as WorkflowService });
    expect((await request(app).post("/purchase-requests/pr-1/workflows").set("Cookie", as("employee-a"))).status).toBe(403);
    expect((await request(app).post("/purchase-requests/pr-1/workflows").set("Cookie", as("approver-a"))).status).toBe(403);
    await request(app).post("/purchase-requests/pr-1/workflows").set("Cookie", as("manager-a")).expect(202);
    expect(svc.start).toHaveBeenCalledWith("org-a", { id: "manager-a", role: "PROCUREMENT_MANAGER" }, "pr-1");
  });

  it("validates approval decisions before they reach the workflow", async () => {
    const svc = workflows();
    const app = testApp(users, { workflows: svc as unknown as WorkflowService });
    const noComment = await request(app).post("/workflows/run-1/decision").set("Cookie", as("approver-a")).send({ decision: "reject" });
    expect(noComment.status).toBe(400);
    const bad = await request(app).post("/workflows/run-1/decision").set("Cookie", as("approver-a")).send({ decision: "auto-approve" });
    expect(bad.status).toBe(400);
    expect((await request(app).post("/workflows/run-1/decision").set("Cookie", as("manager-a")).send({ decision: "approve" })).status).toBe(403);
    expect(svc.decide).not.toHaveBeenCalled();
    await request(app).post("/workflows/run-1/decision").set("Cookie", as("approver-a")).send({ decision: "approve" }).expect(202);
  });

  it("only procurement confirms purchase orders", async () => {
    const app = testApp(users, { workflows: workflows() as unknown as WorkflowService });
    expect((await request(app).post("/workflows/run-1/confirm-purchase-order").set("Cookie", as("approver-a")).send({ confirm: true })).status).toBe(403);
    expect((await request(app).post("/workflows/run-1/confirm-purchase-order").set("Cookie", as("manager-a")).send({ confirm: "yes" })).status).toBe(400);
  });
});

describe("document upload route", () => {
  const docs = () => ({ upload: vi.fn().mockResolvedValue({ id: "d1" }), list: vi.fn().mockResolvedValue([]), download: vi.fn() });

  it("requires a file and a valid kind", async () => {
    const svc = docs();
    const app = testApp(users, { documents: svc as unknown as DocumentService });
    expect((await request(app).post("/documents").set("Cookie", as("manager-a")).field("kind", "QUOTATION")).status).toBe(400);
    const badKind = await request(app).post("/documents").set("Cookie", as("manager-a")).field("kind", "EXE").attach("file", Buffer.from("x"), "a.txt");
    expect(badKind.status).toBe(400);
    expect(svc.upload).not.toHaveBeenCalled();
  });

  it("passes the file and the caller to the service", async () => {
    const svc = docs();
    const app = testApp(users, { documents: svc as unknown as DocumentService });
    await request(app)
      .post("/documents")
      .set("Cookie", as("manager-a"))
      .field("kind", "QUOTATION")
      .field("purchaseRequestId", "pr-1")
      .attach("file", Buffer.from("# Quote"), "quote.md")
      .expect(201);
    const [org, actor, file, input] = svc.upload.mock.calls[0]!;
    expect([org, actor, file.originalname, input]).toEqual(["org-a", { id: "manager-a", role: "PROCUREMENT_MANAGER" }, "quote.md", { kind: "QUOTATION", purchaseRequestId: "pr-1" }]);
  });

  it("rejects files over 10 MB", async () => {
    const app = testApp(users, { documents: docs() as unknown as DocumentService });
    const res = await request(app).post("/documents").set("Cookie", as("manager-a")).field("kind", "POLICY").attach("file", Buffer.alloc(10 * 1024 * 1024 + 1, 97), "big.txt");
    expect(res.status).toBe(413);
  });
});

describe("dashboard, observability and settings", () => {
  const insights = () => ({ dashboard: vi.fn().mockResolvedValue({}), usage: vi.fn().mockResolvedValue({}), weights: vi.fn().mockResolvedValue({}), updateWeights: vi.fn() });

  it("employees cannot see the dashboard or AI usage", async () => {
    const app = testApp(users, { insights: insights() as unknown as InsightsService });
    expect((await request(app).get("/dashboard").set("Cookie", as("employee-a"))).status).toBe(403);
    expect((await request(app).get("/ai/usage").set("Cookie", as("employee-a"))).status).toBe(403);
    expect((await request(app).get("/dashboard").set("Cookie", as("manager-a"))).status).toBe(200);
  });

  it("only the org admin changes comparison weights, and they must add up to 1", async () => {
    const svc = insights();
    const app = testApp(users, { insights: svc as unknown as InsightsService });
    const body = { cost: 0.5, delivery: 0.2, paymentTerm: 0.1, performance: 0.2 };
    expect((await request(app).put("/settings/weights").set("Cookie", as("manager-a")).send(body)).status).toBe(403);
    expect((await request(app).put("/settings/weights").set("Cookie", as("admin-a")).send({ ...body, cost: 0.9 })).status).toBe(400);
    await request(app).put("/settings/weights").set("Cookie", as("admin-a")).send(body).expect(200);
    expect(svc.updateWeights).toHaveBeenCalledWith("org-a", "admin-a", body);
  });

  it("quotation corrections need a reason", async () => {
    const q = { listForRequest: vi.fn(), correct: vi.fn().mockResolvedValue({}) };
    const app = testApp(users, { quotations: q as unknown as QuotationService });
    expect((await request(app).patch("/quotations/q1").set("Cookie", as("manager-a")).send({ deliveryDays: 10 })).status).toBe(400);
    await request(app).patch("/quotations/q1").set("Cookie", as("manager-a")).send({ deliveryDays: 10, comment: "Confirmed by phone" }).expect(200);
    expect((await request(app).patch("/quotations/q1").set("Cookie", as("approver-a")).send({ deliveryDays: 10, comment: "x x x" })).status).toBe(403);
  });

  it("unknown paths are still 404, not 401", async () => {
    const app = testApp(users);
    expect((await request(app).get("/does-not-exist")).status).toBe(404);
  });
});
