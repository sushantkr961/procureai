/**
 * API edge cases: every protected route without a session, with the wrong
 * role, with bad input, and from another organization.
 */
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { makeUser, testApp, TEST_SECRET } from "../test/helpers";
import { AUTH_COOKIE, signSession } from "../auth/tokens";
import type { PurchaseOrderService } from "../modules/purchase-orders/routes";
import type { DocumentService } from "../modules/documents/service";
import type { WorkflowService } from "../workflow/service";
import type { InsightsService } from "../modules/insights/service";
import type { QuotationService } from "../modules/quotations/service";
import type { PlatformService } from "../modules/platform/routes";

const users = [
  makeUser("employee-a", "EMPLOYEE", "org-a"),
  makeUser("manager-a", "PROCUREMENT_MANAGER", "org-a"),
  makeUser("approver-a", "APPROVER", "org-a"),
  makeUser("admin-a", "ORG_ADMIN", "org-a"),
  makeUser("manager-b", "PROCUREMENT_MANAGER", "org-b"),
  makeUser("root", "SUPER_ADMIN", null),
  makeUser("gone", "PROCUREMENT_MANAGER", "org-a", { isActive: false }),
];
const as = (id: string) => `${AUTH_COOKIE}=${signSession(id, TEST_SECRET, "1h")}`;

const spies = () => ({
  purchaseOrders: { list: vi.fn().mockResolvedValue({ items: [] }), get: vi.fn().mockResolvedValue({ id: "po" }) },
  documents: { upload: vi.fn().mockResolvedValue({ id: "d" }), list: vi.fn().mockResolvedValue([]), download: vi.fn().mockResolvedValue({ fileName: "a.md", mimeType: "text/markdown", body: Buffer.from("x") }) },
  workflows: {
    start: vi.fn().mockResolvedValue({}), get: vi.fn().mockResolvedValue({}), listForRequest: vi.fn().mockResolvedValue([]),
    decide: vi.fn().mockResolvedValue({}), confirmPurchaseOrder: vi.fn().mockResolvedValue({}), retry: vi.fn().mockResolvedValue({}),
  },
  insights: { dashboard: vi.fn().mockResolvedValue({}), usage: vi.fn().mockResolvedValue({}), updateWeights: vi.fn().mockResolvedValue(undefined), weights: vi.fn().mockResolvedValue({}) },
  quotations: { listForRequest: vi.fn().mockResolvedValue([]), correct: vi.fn().mockResolvedValue({}) },
  platform: { organizations: vi.fn().mockResolvedValue([]) },
});
const app = (s = spies()) =>
  testApp(users, {
    purchaseOrders: s.purchaseOrders as unknown as PurchaseOrderService,
    documents: s.documents as unknown as DocumentService,
    workflows: s.workflows as unknown as WorkflowService,
    insights: s.insights as unknown as InsightsService,
    quotations: s.quotations as unknown as QuotationService,
    platform: s.platform as unknown as PlatformService,
  });

const PROTECTED: [string, string][] = [
  ["get", "/auth/me"], ["get", "/dashboard"], ["get", "/suppliers"], ["get", "/purchase-requests"], ["get", "/purchase-orders"],
  ["get", "/purchase-orders/po-1"], ["get", "/documents"], ["post", "/documents"], ["get", "/documents/d-1/file"],
  ["get", "/quotations/by-request/pr-1"], ["patch", "/quotations/q-1"], ["post", "/purchase-requests/pr-1/workflows"],
  ["get", "/workflows/run-1"], ["post", "/workflows/run-1/decision"], ["post", "/workflows/run-1/confirm-purchase-order"],
  ["post", "/workflows/run-1/retry"], ["post", "/assistant/ask"], ["get", "/ai/usage"], ["get", "/settings/weights"],
  ["put", "/settings/weights"], ["get", "/platform/organizations"],
];

describe("authentication on every protected route", () => {
  it.each(PROTECTED)("%s %s without a session → 401", async (method, path) => {
    const res = await (request(app()) as unknown as Record<string, (p: string) => request.Test>)[method]!(path);
    expect(res.status).toBe(401);
  });

  it.each(PROTECTED)("%s %s with a deactivated user → 401", async (method, path) => {
    const res = await (request(app()) as unknown as Record<string, (p: string) => request.Test>)[method]!(path).set("Cookie", as("gone"));
    expect(res.status).toBe(401);
  });

  it("a token signed with another secret is refused", async () => {
    const forged = `${AUTH_COOKIE}=${signSession("admin-a", "some-other-secret-1234567", "1h")}`;
    expect((await request(app()).get("/auth/me").set("Cookie", forged)).status).toBe(401);
  });

  it("a token for a user that does not exist is refused", async () => {
    expect((await request(app()).get("/auth/me").set("Cookie", as("nobody"))).status).toBe(401);
  });

  it("errors never leak stack traces", async () => {
    const s = spies();
    s.purchaseOrders.list.mockRejectedValue(new Error("db password is hunter2"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await request(app(s)).get("/purchase-orders").set("Cookie", as("manager-a"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|at .*\.ts/);
  });
});

describe("purchase orders", () => {
  it("employees cannot see purchase orders; manager, approver and admin can", async () => {
    expect((await request(app()).get("/purchase-orders").set("Cookie", as("employee-a"))).status).toBe(403);
    for (const id of ["manager-a", "approver-a", "admin-a"]) {
      expect((await request(app()).get("/purchase-orders").set("Cookie", as(id))).status).toBe(200);
    }
  });

  it("the status filter only accepts real statuses", async () => {
    expect((await request(app()).get("/purchase-orders?status=PAID").set("Cookie", as("manager-a"))).status).toBe(400);
    const s = spies();
    await request(app(s)).get("/purchase-orders?status=ISSUED&page=2&pageSize=5").set("Cookie", as("manager-a")).expect(200);
    expect(s.purchaseOrders.list).toHaveBeenCalledWith("org-a", { status: "ISSUED" }, 2, 5);
  });

  it("paging is bounded", async () => {
    expect((await request(app()).get("/purchase-orders?page=0").set("Cookie", as("manager-a"))).status).toBe(400);
    expect((await request(app()).get("/purchase-orders?pageSize=100000").set("Cookie", as("manager-a"))).status).toBe(400);
  });

  it("a detail request is scoped to the caller's organization", async () => {
    const s = spies();
    await request(app(s)).get("/purchase-orders/po-9").set("Cookie", as("manager-b")).expect(200);
    expect(s.purchaseOrders.get).toHaveBeenCalledWith("org-b", "po-9");
  });

  it("the Super Admin cannot open purchase orders", async () => {
    expect((await request(app()).get("/purchase-orders").set("Cookie", as("root"))).status).toBe(403);
  });
});

describe("documents", () => {
  it("an approver cannot upload anything", async () => {
    const res = await request(app()).post("/documents").set("Cookie", as("approver-a")).field("kind", "SUPPORTING").field("purchaseRequestId", "pr-1").attach("file", Buffer.from("x"), "a.md");
    expect(res.status).toBe(403);
  });

  it("an unknown kind is refused before the service", async () => {
    const s = spies();
    const res = await request(app(s)).post("/documents").set("Cookie", as("manager-a")).field("kind", "INVOICE").attach("file", Buffer.from("x"), "a.md");
    expect(res.status).toBe(400);
    expect(s.documents.upload).not.toHaveBeenCalled();
  });

  it("a historical contract can be uploaded without a request", async () => {
    const s = spies();
    await request(app(s)).post("/documents").set("Cookie", as("admin-a")).field("kind", "CONTRACT").attach("file", Buffer.from("# c"), "c.md").expect(201);
    expect(s.documents.upload).toHaveBeenCalledWith("org-a", { id: "admin-a", role: "ORG_ADMIN" }, expect.objectContaining({ originalname: "c.md" }), { kind: "CONTRACT" });
  });

  it("titles over 200 characters are refused", async () => {
    const res = await request(app()).post("/documents").set("Cookie", as("manager-a")).field("kind", "POLICY").field("title", "x".repeat(201)).attach("file", Buffer.from("# p"), "p.md");
    expect(res.status).toBe(400);
  });

  it("only one file per upload", async () => {
    const res = await request(app()).post("/documents").set("Cookie", as("manager-a")).field("kind", "POLICY").attach("file", Buffer.from("a"), "a.md").attach("file", Buffer.from("b"), "b.md");
    expect(res.status).toBe(400);
  });

  it("downloads are attachments with nosniff, and the file name cannot break the header", async () => {
    const s = spies();
    s.documents.download.mockResolvedValue({ fileName: 'evil".html', mimeType: "text/markdown", body: Buffer.from("<script>") });
    const res = await request(app(s)).get("/documents/d-1/file").set("Cookie", as("manager-a")).expect(200);
    expect(res.headers["content-disposition"]).toBe('attachment; filename="evil.html"');
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
});

describe("workflow decisions", () => {
  it.each([
    [{}, "no decision"],
    [{ decision: "maybe" }, "unknown decision"],
    [{ decision: "approve", comment: "x".repeat(2001) }, "comment too long"],
  ])("refuses %o (%s)", async (body) => {
    const s = spies();
    const res = await request(app(s)).post("/workflows/run-1/decision").set("Cookie", as("approver-a")).send(body);
    expect(res.status).toBe(400);
    expect(s.workflows.decide).not.toHaveBeenCalled();
  });

  it("the manager and the employee cannot decide", async () => {
    for (const id of ["manager-a", "employee-a"]) {
      expect((await request(app()).post("/workflows/run-1/decision").set("Cookie", as(id)).send({ decision: "approve" })).status).toBe(403);
    }
  });

  it("the approver cannot confirm a purchase order or retry a run", async () => {
    expect((await request(app()).post("/workflows/run-1/confirm-purchase-order").set("Cookie", as("approver-a")).send({ confirm: true })).status).toBe(403);
    expect((await request(app()).post("/workflows/run-1/retry").set("Cookie", as("approver-a"))).status).toBe(403);
  });
});

describe("settings and AI usage", () => {
  it.each([
    [{ cost: 0.5, delivery: 0.5, paymentTerm: 0.5, performance: 0 }, "adds up to 1.5"],
    [{ cost: -0.1, delivery: 0.6, paymentTerm: 0.3, performance: 0.2 }, "negative"],
    [{ cost: 1 }, "missing fields"],
    [{ cost: "0.4", delivery: 0.25, paymentTerm: 0.15, performance: 0.2 }, "string number"],
  ])("refuses weights %o (%s)", async (body) => {
    const s = spies();
    expect((await request(app(s)).put("/settings/weights").set("Cookie", as("admin-a")).send(body)).status).toBe(400);
    expect(s.insights.updateWeights).not.toHaveBeenCalled();
  });

  it("the manager can read but not change weights", async () => {
    expect((await request(app()).get("/settings/weights").set("Cookie", as("manager-a"))).status).toBe(200);
    expect((await request(app()).put("/settings/weights").set("Cookie", as("manager-a")).send({ cost: 0.4, delivery: 0.25, paymentTerm: 0.15, performance: 0.2 })).status).toBe(403);
  });

  it("the usage window is limited to 1–90 days", async () => {
    for (const d of ["0", "91", "abc"]) expect((await request(app()).get(`/ai/usage?days=${d}`).set("Cookie", as("admin-a"))).status).toBe(400);
    const s = spies();
    await request(app(s)).get("/ai/usage").set("Cookie", as("admin-a")).expect(200);
    expect(s.insights.usage).toHaveBeenCalledWith("org-a", 7);
  });

  it("the approver cannot see AI usage", async () => {
    expect((await request(app()).get("/ai/usage").set("Cookie", as("approver-a"))).status).toBe(403);
  });
});

describe("platform", () => {
  it("the org admin cannot list organizations", async () => {
    expect((await request(app()).get("/platform/organizations").set("Cookie", as("admin-a"))).status).toBe(403);
  });
});
