/**
 * The full workflow against real Postgres: Prisma data layer + LangGraph
 * PostgresSaver checkpoints, with the mock AI provider (no API key needed).
 * Creates its own purchase request (a copy of the bearings demo) and removes
 * everything it created afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { prismaProcurementData } from "../workflow/prismaData";
import { buildWorkflowGraph, runWorkflow } from "../workflow/graph";
import { inlineQueue } from "../workflow/queue";
import { workflowService } from "../workflow/service";
import { indexDocument, pgRetriever } from "../rag/store";
import { testAi } from "../test/ai";
import type { ComparisonResult } from "../agents/comparison";

const prisma = new PrismaClient();
const { ai, usage } = testAi();
const checkpointer = PostgresSaver.fromConnString(process.env.DATABASE_URL!.split("?")[0]!, { schema: "langgraph" });
let orgId: string;
let prId: string;
const actors: Record<string, { id: string; role: "PROCUREMENT_MANAGER" | "APPROVER" | "EMPLOYEE" }> = {};

beforeAll(async () => {
  await checkpointer.setup();
  const org = await prisma.organization.findUniqueOrThrow({ where: { slug: "acme-steel" } });
  orgId = org.id;
  for (const [key, email] of [["pm", "procurement@acme-steel.test"], ["approver", "approver@acme-steel.test"], ["employee", "employee@acme-steel.test"]] as const) {
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    actors[key] = { id: u.id, role: u.role as "PROCUREMENT_MANAGER" };
  }
  // Policies must be indexed for the policy agent.
  for (const d of await prisma.document.findMany({ where: { organizationId: orgId, kind: "POLICY" } })) {
    await indexDocument(prisma, ai, orgId, d.id);
  }
  // Copy the demo request and its three quotation documents.
  const demo = await prisma.purchaseRequest.findFirstOrThrow({ where: { organizationId: orgId, title: "Bearings and housings for Line 2" }, include: { items: true, documents: true } });
  const pr = await prisma.purchaseRequest.create({
    data: {
      organizationId: orgId,
      number: `PR-TEST-${Date.now()}`,
      title: "Integration test: bearings",
      department: demo.department,
      status: "IN_REVIEW",
      estimatedBudget: demo.estimatedBudget,
      requesterId: actors.employee!.id,
      items: { create: demo.items.map((i) => ({ name: i.name, quantity: i.quantity, unit: i.unit, estimatedUnitPrice: i.estimatedUnitPrice })) },
    },
  });
  prId = pr.id;
  for (const d of demo.documents.filter((x) => x.kind === "QUOTATION")) {
    await prisma.document.create({
      data: { organizationId: orgId, purchaseRequestId: prId, kind: "QUOTATION", title: d.title, fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, storageKey: d.storageKey, textContent: d.textContent, uploadedById: actors.pm!.id },
    });
  }
});

afterAll(async () => {
  if (prId) {
    const runs = await prisma.workflowRun.findMany({ where: { purchaseRequestId: prId } });
    for (const r of runs) await checkpointer.deleteThread(r.threadId);
    const quotes = await prisma.quotation.findMany({ where: { purchaseRequestId: prId }, select: { id: true } });
    await prisma.purchaseOrder.deleteMany({ where: { purchaseRequestId: prId } });
    await prisma.approval.deleteMany({ where: { purchaseRequestId: prId } });
    const actions = await prisma.pendingAction.findMany({ where: { workflowRunId: { in: runs.map((r) => r.id) } }, select: { id: true } });
    await prisma.pendingAction.deleteMany({ where: { id: { in: actions.map((a) => a.id) } } });
    await prisma.aiUsageLog.deleteMany({ where: { workflowRunId: { in: runs.map((r) => r.id) } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [prId, ...runs.map((r) => r.id), ...quotes.map((q) => q.id), ...actions.map((a) => a.id)] } } });
    await prisma.workflowRun.deleteMany({ where: { purchaseRequestId: prId } });
    await prisma.quotation.deleteMany({ where: { purchaseRequestId: prId } });
    await prisma.document.deleteMany({ where: { purchaseRequestId: prId } });
    await prisma.purchaseRequest.delete({ where: { id: prId } });
  }
  await checkpointer.end();
  await prisma.$disconnect();
});

describe("workflow on Postgres", () => {
  it("extract → compare → policy → approve → confirm → purchase order", async () => {
    const data = prismaProcurementData(prisma);
    const retriever = pgRetriever(prisma, ai);
    const graph = buildWorkflowGraph({ data, ai, retriever }, checkpointer);
    const queue = inlineQueue(async (job) => (job.kind === "run" ? runWorkflow(graph, data, job) : null));
    const roleOf = async (id: string) => (await prisma.user.findUnique({ where: { id } }))?.role ?? null;
    const service = workflowService({ data, queue, retriever, roleOf });

    const started = await service.start(orgId, actors.pm!, prId);
    expect(queue.errors).toEqual([]);
    expect(started.status).toBe("AWAITING_APPROVAL");
    expect(started.stages.map((s) => [s.name, s.status])).toEqual([
      ["extract", "SUCCEEDED"],
      ["compare", "SUCCEEDED"],
      ["policy_check", "SUCCEEDED"],
      ["await_approval", "RUNNING"],
      ["draft_po", "PENDING"],
      ["confirm_po", "PENDING"],
    ]);
    const rec = (started.recommendation as ComparisonResult).recommended!;
    expect(rec.supplierName).toBe("Bharat Bearings Pvt Ltd");

    const quotes = await prisma.quotation.findMany({ where: { purchaseRequestId: prId }, include: { supplier: true } });
    expect(quotes).toHaveLength(3);
    const apex = quotes.find((q) => q.supplier.name.startsWith("Apex"))!;
    expect(Number(apex.total)).toBe(102542);
    expect(apex.suspiciousContent).toBe(true);
    const ganesh = quotes.find((q) => q.supplier.name.startsWith("Shree"))!;
    expect(ganesh.extractionIssues.join(" ")).toMatch(/does not match the calculated ₹71,272/);

    await service.decide(orgId, actors.approver!, started.id, { decision: "approve", comment: "OK" });
    const waiting = await service.get(orgId, actors.pm!, started.id);
    expect(waiting.allowedActions).toEqual(["confirm_po"]);
    expect(await prisma.purchaseOrder.count({ where: { purchaseRequestId: prId } })).toBe(0);

    const done = await service.confirmPurchaseOrder(orgId, actors.pm!, started.id, { confirm: true });
    expect(queue.errors).toEqual([]);
    expect(done.status).toBe("COMPLETED");
    const po = await prisma.purchaseOrder.findFirstOrThrow({ where: { purchaseRequestId: prId } });
    expect(Number(po.total)).toBe(82128);
    expect((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: prId } })).status).toBe("ORDERED");

    // The mock AI records usage in memory; every model call is tagged with the run id.
    const calls = usage.filter((u) => u.workflowRunId === started.id);
    expect(calls.length).toBeGreaterThan(3);
    expect([...new Set(calls.map((u) => u.agent))].sort()).toEqual(["comparison", "extraction", "policy"]);
  });
});
