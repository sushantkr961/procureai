/**
 * Database edge cases (run: pnpm test:integration after pnpm db:seed):
 * concurrent decisions, cross-organization identifiers, the Super Admin's
 * counts and the frozen approval history on purchase orders.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { prismaPurchaseRequestService, type Actor } from "../modules/purchase-requests/service";
import { prismaSupplierService } from "../modules/suppliers/service";
import { prismaPurchaseOrderService } from "../modules/purchase-orders/routes";
import { prismaPlatformService } from "../modules/platform/routes";
import { HttpError } from "../lib/errors";

const prisma = new PrismaClient();
const prs = prismaPurchaseRequestService(prisma);
const suppliers = prismaSupplierService(prisma);
const orders = prismaPurchaseOrderService(prisma);
const platform = prismaPlatformService(prisma);

let orgA: string;
let orgB: string;
const who: Record<string, Actor> = {};
const created: string[] = [];

const actor = async (email: string): Promise<Actor> => {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  return { id: u.id, role: u.role };
};

beforeAll(async () => {
  orgA = (await prisma.organization.findUniqueOrThrow({ where: { slug: "acme-steel" } })).id;
  orgB = (await prisma.organization.findUniqueOrThrow({ where: { slug: "nimbus-motors" } })).id;
  who.employee = await actor("employee@acme-steel.test");
  who.manager = await actor("procurement@acme-steel.test");
  who.approver = await actor("approver@acme-steel.test");
  who.approver2 = await actor("approver2@acme-steel.test");
});

afterAll(async () => {
  if (created.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created } } });
    await prisma.approval.deleteMany({ where: { purchaseRequestId: { in: created } } });
    await prisma.purchaseRequestItem.deleteMany({ where: { purchaseRequestId: { in: created } } });
    await prisma.purchaseRequest.deleteMany({ where: { id: { in: created } } });
  }
  await prisma.$disconnect();
});

async function awaitingApproval() {
  const pr = await prs.create(orgA, who.employee!, {
    title: "Edge-case test request", department: "Maintenance", priority: "LOW", estimatedBudget: 1000,
    items: [{ name: "Item", quantity: 1, unit: "pcs" }],
  });
  created.push(pr.id);
  await prs.transition(orgA, who.employee!, pr.id, { action: "submit" });
  await prs.transition(orgA, who.manager!, pr.id, { action: "start_review" });
  await prs.transition(orgA, who.manager!, pr.id, { action: "send_for_approval" });
  return pr.id;
}

describe("concurrency", () => {
  it("two approvers deciding at the same moment: exactly one wins, the other gets a conflict", async () => {
    const id = await awaitingApproval();
    const results = await Promise.allSettled([
      prs.transition(orgA, who.approver!, id, { action: "approve", comment: "ok" }),
      prs.transition(orgA, who.approver2!, id, { action: "reject", comment: "no" }),
    ]);
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]!.reason).toBeInstanceOf(HttpError);
    expect([409]).toContain((lost[0]!.reason as HttpError).status);
    // Only the winner's decision is recorded.
    expect(await prisma.approval.count({ where: { purchaseRequestId: id } })).toBe(1);
  });

  it("request numbers stay unique when several requests are raised at once", async () => {
    const many = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        prs.create(orgA, who.employee!, { title: `Parallel ${i}`, department: "Stores", priority: "LOW", estimatedBudget: 100, items: [{ name: "x", quantity: 1, unit: "pcs" }] }),
      ),
    );
    many.forEach((p) => created.push(p.id));
    expect(new Set(many.map((p) => p.number)).size).toBe(5);
  });
});

describe("identifiers from another organization", () => {
  it("comparing a mix of own and foreign suppliers is refused", async () => {
    const own = await prisma.supplier.findFirstOrThrow({ where: { organizationId: orgA } });
    const foreign = await prisma.supplier.findFirstOrThrow({ where: { organizationId: orgB } });
    await expect(suppliers.compare(orgA, [own.id, foreign.id])).rejects.toMatchObject({ status: 404 });
  });

  it("another organization's purchase order is not found", async () => {
    const foreign = await prisma.purchaseOrder.findFirstOrThrow({ where: { organizationId: orgB } });
    await expect(orders.get(orgA, foreign.id)).rejects.toMatchObject({ status: 404 });
  });

  it("purchase order lists only contain the caller's organization", async () => {
    const page = (await orders.list(orgA, {}, 1, 100)) as { items: { id: string }[] };
    const foreign = await prisma.purchaseOrder.count({ where: { id: { in: page.items.map((p) => p.id) }, organizationId: { not: orgA } } });
    expect(foreign).toBe(0);
  });
});

describe("purchase order approval history", () => {
  it("every issued order shows who approved it", async () => {
    const po = await prisma.purchaseOrder.findFirstOrThrow({ where: { organizationId: orgA, status: "ISSUED" } });
    const view = (await orders.get(orgA, po.id)) as { snapshot: { approvals: { approver: string; decision: string }[] } };
    expect(view.snapshot.approvals.length).toBeGreaterThan(0);
    expect(view.snapshot.approvals[0]!.approver).toBeTruthy();
  });
});

describe("Super Admin counts", () => {
  it("lists every organization with counts that match the database", async () => {
    const list = await platform.organizations();
    expect(list.map((o) => o.slug).sort()).toEqual(["acme-steel", "nimbus-motors", "orchid-pharma"]);
    const acme = list.find((o) => o.slug === "acme-steel")!;
    expect(acme.suppliers).toBe(await prisma.supplier.count({ where: { organizationId: orgA } }));
    expect(acme.users).toBe(await prisma.user.count({ where: { organizationId: orgA } }));
    expect(acme.activeUsers).toBeLessThanOrEqual(acme.users);
  });

  it("never includes business records, only numbers", async () => {
    const [first] = await platform.organizations();
    expect(Object.keys(first!).sort()).toEqual(
      ["activeUsers", "aiCalls30d", "aiFailures30d", "createdAt", "id", "name", "purchaseOrders", "purchaseRequests", "slug", "suppliers", "users"],
    );
  });
});
