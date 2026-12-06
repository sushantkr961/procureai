import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { makeUser, testApp, TEST_SECRET } from "../test/helpers";
import { AUTH_COOKIE, signSession } from "../auth/tokens";
import type { SupplierService } from "./suppliers/service";
import type { PurchaseRequestService } from "./purchase-requests/service";
import type { PlatformService } from "./platform/routes";

const users = [
  makeUser("employee-a", "EMPLOYEE", "org-a"),
  makeUser("manager-a", "PROCUREMENT_MANAGER", "org-a"),
  makeUser("approver-a", "APPROVER", "org-a"),
  makeUser("manager-b", "PROCUREMENT_MANAGER", "org-b"),
  makeUser("root", "SUPER_ADMIN", null),
];
const as = (id: string) => `${AUTH_COOKIE}=${signSession(id, TEST_SECRET, "1h")}`;
const emptyPage = { items: [], page: 1, pageSize: 20, total: 0 };

function supplierSpy() {
  return {
    list: vi.fn().mockResolvedValue(emptyPage),
    get: vi.fn().mockResolvedValue({ id: "s1" }),
    create: vi.fn().mockResolvedValue({ id: "s-new" }),
    update: vi.fn().mockResolvedValue({ id: "s1" }),
    compare: vi.fn().mockResolvedValue([]),
  } satisfies Record<keyof SupplierService, unknown>;
}

function prSpy() {
  return {
    list: vi.fn().mockResolvedValue(emptyPage),
    get: vi.fn().mockResolvedValue({ id: "pr1" }),
    create: vi.fn().mockResolvedValue({ id: "pr-new" }),
    update: vi.fn().mockResolvedValue({ id: "pr1" }),
    transition: vi.fn().mockResolvedValue({ id: "pr1", status: "SUBMITTED" }),
  } satisfies Record<keyof PurchaseRequestService, unknown>;
}

describe("/suppliers", () => {
  it("requires a session", async () => {
    const app = testApp(users, { suppliers: supplierSpy() as unknown as SupplierService });
    expect((await request(app).get("/suppliers")).status).toBe(401);
  });

  it("scopes every call to the caller's own organization", async () => {
    const suppliers = supplierSpy();
    const app = testApp(users, { suppliers: suppliers as unknown as SupplierService });
    await request(app).get("/suppliers?q=steel&minRating=4").set("Cookie", as("manager-b")).expect(200);
    expect(suppliers.list).toHaveBeenCalledWith("org-b", expect.objectContaining({ q: "steel", minRating: 4 }), 1, 20);
  });

  it("an employee cannot see or manage suppliers", async () => {
    const app = testApp(users, { suppliers: supplierSpy() as unknown as SupplierService });
    expect((await request(app).get("/suppliers").set("Cookie", as("employee-a"))).status).toBe(403);
    expect((await request(app).post("/suppliers").set("Cookie", as("employee-a")).send({ name: "X Ltd" })).status).toBe(403);
  });

  it("an approver can view but not create suppliers", async () => {
    const app = testApp(users, { suppliers: supplierSpy() as unknown as SupplierService });
    expect((await request(app).get("/suppliers").set("Cookie", as("approver-a"))).status).toBe(200);
    expect((await request(app).post("/suppliers").set("Cookie", as("approver-a")).send({ name: "X Ltd" })).status).toBe(403);
  });

  it("a super admin cannot read tenant suppliers through tenant routes", async () => {
    const app = testApp(users, { suppliers: supplierSpy() as unknown as SupplierService });
    expect((await request(app).get("/suppliers").set("Cookie", as("root"))).status).toBe(403);
  });

  it("validates supplier input", async () => {
    const suppliers = supplierSpy();
    const app = testApp(users, { suppliers: suppliers as unknown as SupplierService });
    const res = await request(app)
      .post("/suppliers")
      .set("Cookie", as("manager-a"))
      .send({ name: "A", rating: 9, email: "not-an-email" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(suppliers.create).not.toHaveBeenCalled();
  });

  it("creates a supplier with defaults applied", async () => {
    const suppliers = supplierSpy();
    const app = testApp(users, { suppliers: suppliers as unknown as SupplierService });
    await request(app).post("/suppliers").set("Cookie", as("manager-a")).send({ name: "Bharat Bearings" }).expect(201);
    expect(suppliers.create).toHaveBeenCalledWith(
      "org-a",
      "manager-a",
      expect.objectContaining({ name: "Bharat Bearings", rating: 3, categories: [] }),
    );
  });

  it("compares 2 to 5 distinct suppliers", async () => {
    const suppliers = supplierSpy();
    const app = testApp(users, { suppliers: suppliers as unknown as SupplierService });
    expect((await request(app).get("/suppliers/compare?ids=a").set("Cookie", as("manager-a"))).status).toBe(400);
    expect((await request(app).get("/suppliers/compare?ids=a,b,c,d,e,f").set("Cookie", as("manager-a"))).status).toBe(400);
    await request(app).get("/suppliers/compare?ids=a,b,a").set("Cookie", as("manager-a")).expect(200);
    expect(suppliers.compare).toHaveBeenCalledWith("org-a", ["a", "b"]);
  });
});

describe("/purchase-requests", () => {
  const validPr = {
    title: "Replacement bearings for line 2",
    department: "Maintenance",
    priority: "HIGH",
    estimatedBudget: 45000,
    items: [{ name: "Ball bearing 6205", quantity: 40, estimatedUnitPrice: 950 }],
  };

  it("an employee can raise a request", async () => {
    const prs = prSpy();
    const app = testApp(users, { purchaseRequests: prs as unknown as PurchaseRequestService });
    await request(app).post("/purchase-requests").set("Cookie", as("employee-a")).send(validPr).expect(201);
    expect(prs.create).toHaveBeenCalledWith(
      "org-a",
      { id: "employee-a", role: "EMPLOYEE" },
      expect.objectContaining({ title: validPr.title, items: [expect.objectContaining({ unit: "pcs" })] }),
    );
  });

  it("an approver cannot raise a request", async () => {
    const app = testApp(users, { purchaseRequests: prSpy() as unknown as PurchaseRequestService });
    expect((await request(app).post("/purchase-requests").set("Cookie", as("approver-a")).send(validPr)).status).toBe(403);
  });

  it("rejects a request with no items or a negative budget", async () => {
    const prs = prSpy();
    const app = testApp(users, { purchaseRequests: prs as unknown as PurchaseRequestService });
    const noItems = await request(app).post("/purchase-requests").set("Cookie", as("employee-a")).send({ ...validPr, items: [] });
    const negative = await request(app).post("/purchase-requests").set("Cookie", as("employee-a")).send({ ...validPr, estimatedBudget: -5 });
    expect(noItems.status).toBe(400);
    expect(negative.status).toBe(400);
    expect(prs.create).not.toHaveBeenCalled();
  });

  it("passes the viewer through so the service can limit employees to their own requests", async () => {
    const prs = prSpy();
    const app = testApp(users, { purchaseRequests: prs as unknown as PurchaseRequestService });
    await request(app).get("/purchase-requests?status=SUBMITTED").set("Cookie", as("employee-a")).expect(200);
    expect(prs.list).toHaveBeenCalledWith("org-a", { id: "employee-a", role: "EMPLOYEE" }, { status: "SUBMITTED" }, 1, 20);
  });

  it("rejects an unknown lifecycle action", async () => {
    const prs = prSpy();
    const app = testApp(users, { purchaseRequests: prs as unknown as PurchaseRequestService });
    const res = await request(app).post("/purchase-requests/pr1/transitions").set("Cookie", as("approver-a")).send({ action: "delete" });
    expect(res.status).toBe(400);
    expect(prs.transition).not.toHaveBeenCalled();
  });

  it("sends valid transitions to the service with the caller and tenant", async () => {
    const prs = prSpy();
    const app = testApp(users, { purchaseRequests: prs as unknown as PurchaseRequestService });
    await request(app)
      .post("/purchase-requests/pr1/transitions")
      .set("Cookie", as("approver-a"))
      .send({ action: "approve", comment: "Within budget" })
      .expect(200);
    expect(prs.transition).toHaveBeenCalledWith("org-a", { id: "approver-a", role: "APPROVER" }, "pr1", {
      action: "approve",
      comment: "Within budget",
    });
  });
});

describe("/platform (Super Admin)", () => {
  const platform = () => ({ organizations: vi.fn().mockResolvedValue([{ id: "org-a", name: "Org A", users: 3 }]) });

  it("the Super Admin sees organizations with counts", async () => {
    const svc = platform();
    const app = testApp(users, { platform: svc as unknown as PlatformService });
    const res = await request(app).get("/platform/organizations").set("Cookie", as("root")).expect(200);
    expect(res.body.organizations).toHaveLength(1);
    expect(svc.organizations).toHaveBeenCalledOnce();
  });

  it("no organization role can list organizations", async () => {
    const app = testApp(users, { platform: platform() as unknown as PlatformService });
    for (const id of ["employee-a", "manager-a", "approver-a"]) {
      expect((await request(app).get("/platform/organizations").set("Cookie", as(id))).status).toBe(403);
    }
  });

  it("the Super Admin cannot read an organization's business data", async () => {
    const app = testApp(users, { suppliers: supplierSpy() as unknown as SupplierService, purchaseRequests: prSpy() as unknown as PurchaseRequestService });
    expect((await request(app).get("/suppliers").set("Cookie", as("root"))).status).toBe(403);
    expect((await request(app).get("/purchase-requests").set("Cookie", as("root"))).status).toBe(403);
  });
});
