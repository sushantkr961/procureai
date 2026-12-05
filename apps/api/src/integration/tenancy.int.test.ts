/**
 * Integration tests against the real database (run: pnpm test:integration).
 * Needs the Docker infrastructure running and `pnpm db:seed` done.
 * Every record these tests create is deleted again at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { prismaSupplierService } from "../modules/suppliers/service";
import { prismaPurchaseRequestService, type Actor } from "../modules/purchase-requests/service";
import { HttpError } from "../lib/errors";

const prisma = new PrismaClient();
const suppliers = prismaSupplierService(prisma);
const prs = prismaPurchaseRequestService(prisma);

let orgA: string;
let orgB: string;
const actors: Record<string, Actor> = {};
const created: string[] = [];

async function actor(email: string): Promise<Actor> {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  return { id: u.id, role: u.role };
}

const expectStatus = async (p: Promise<unknown>, status: number) => {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof HttpError && e.status === status);
};

beforeAll(async () => {
  orgA = (await prisma.organization.findUniqueOrThrow({ where: { slug: "acme-steel" } })).id;
  orgB = (await prisma.organization.findUniqueOrThrow({ where: { slug: "nimbus-motors" } })).id;
  actors.employeeA = await actor("employee@acme-steel.test");
  actors.employee2A = await actor("employee2@acme-steel.test");
  actors.managerA = await actor("procurement@acme-steel.test");
  actors.approverA = await actor("approver@acme-steel.test");
  actors.managerB = await actor("procurement@nimbus-motors.test");
});

afterAll(async () => {
  if (created.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created } } });
    await prisma.approval.deleteMany({ where: { purchaseRequestId: { in: created } } });
    await prisma.purchaseRequest.deleteMany({ where: { id: { in: created } } });
  }
  await prisma.$disconnect();
});

describe("organization isolation", () => {
  it("supplier lists only contain the caller's organization", async () => {
    const page = await suppliers.list(orgA, { sort: "name", order: "asc" }, 1, 100);
    expect(page.total).toBe(10);
    const ids = page.items.map((s) => s.id);
    const foreign = await prisma.supplier.count({ where: { id: { in: ids }, organizationId: { not: orgA } } });
    expect(foreign).toBe(0);
  });

  it("another organization's supplier is not found, not forbidden", async () => {
    const foreign = await prisma.supplier.findFirstOrThrow({ where: { organizationId: orgB } });
    await expectStatus(suppliers.get(orgA, foreign.id), 404);
    await expectStatus(suppliers.update(orgA, actors.managerA!.id, foreign.id, { rating: 1 }), 404);
    await expectStatus(suppliers.compare(orgA, [foreign.id, foreign.id + "x"]), 404);
  });

  it("another organization's purchase request cannot be read or moved", async () => {
    const foreign = await prisma.purchaseRequest.findFirstOrThrow({ where: { organizationId: orgB, status: "SUBMITTED" } });
    await expectStatus(prs.get(orgA, actors.managerA!, foreign.id), 404);
    await expectStatus(prs.transition(orgA, actors.managerA!, foreign.id, { action: "start_review" }), 404);
  });

  it("an employee only sees their own requests", async () => {
    const page = await prs.list(orgA, actors.employeeA!, {}, 1, 100);
    expect(page.items.every((p) => p.requester.id === actors.employeeA!.id)).toBe(true);
    const othersRequest = await prisma.purchaseRequest.findFirstOrThrow({
      where: { organizationId: orgA, requesterId: { not: actors.employeeA!.id } },
    });
    await expectStatus(prs.get(orgA, actors.employeeA!, othersRequest.id), 404);
  });
});

describe("purchase request lifecycle against the database", () => {
  it("runs draft → approved with an approval record and audit trail", async () => {
    const pr = await prs.create(orgA, actors.employeeA!, {
      title: "Integration test request",
      department: "Maintenance",
      priority: "LOW",
      estimatedBudget: 1000,
      items: [{ name: "Test item", quantity: 1, unit: "pcs" }],
    });
    created.push(pr.id);
    expect(pr.number).toMatch(/^PR-\d{4}-\d{4}$/);
    expect(pr.availableActions).toEqual(["submit"]);

    await prs.transition(orgA, actors.employeeA!, pr.id, { action: "submit" });
    await prs.transition(orgA, actors.managerA!, pr.id, { action: "start_review" });
    await prs.transition(orgA, actors.managerA!, pr.id, { action: "send_for_approval" });

    // The employee cannot approve; another tenant cannot even see it.
    await expectStatus(prs.transition(orgA, actors.employeeA!, pr.id, { action: "approve" }), 403);
    await expectStatus(prs.transition(orgB, actors.managerB!, pr.id, { action: "reject", comment: "x" }), 404);

    const approved = await prs.transition(orgA, actors.approverA!, pr.id, { action: "approve", comment: "OK" });
    expect(approved.status).toBe("APPROVED");
    expect(approved.approvals).toHaveLength(1);
    expect(approved.approvals[0]!.decision).toBe("APPROVED");

    const trail = await prisma.auditLog.findMany({ where: { entityId: pr.id }, orderBy: { createdAt: "asc" } });
    expect(trail.map((t) => t.action)).toEqual([
      "pr.created",
      "pr.submit",
      "pr.start_review",
      "pr.send_for_approval",
      "pr.approve",
    ]);
  });

  it("only drafts can be edited, and only by the requester", async () => {
    const pr = await prs.create(orgA, actors.employeeA!, {
      title: "Edit rules test",
      department: "Maintenance",
      priority: "LOW",
      estimatedBudget: 500,
      items: [{ name: "Test item", quantity: 2, unit: "pcs" }],
    });
    created.push(pr.id);
    await expectStatus(prs.update(orgA, actors.managerA!, pr.id, { title: "Changed by manager" }), 403);
    const edited = await prs.update(orgA, actors.employeeA!, pr.id, { title: "Changed by requester" });
    expect(edited.title).toBe("Changed by requester");
    await prs.transition(orgA, actors.employeeA!, pr.id, { action: "submit" });
    await expectStatus(prs.update(orgA, actors.employeeA!, pr.id, { title: "Too late" }), 409);
  });
});
