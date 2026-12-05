import { describe, expect, it } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import type { Role } from "@procureai/shared";
import { buildWorkflowGraph, runWorkflow } from "./graph";
import { inlineQueue } from "./queue";
import { workflowService } from "./service";
import { askAssistant } from "./assistant";
import { memoryData } from "../test/memoryData";
import { seedPolicies, seedQuotation, testAi } from "../test/ai";
import { memoryRetriever } from "../rag/memory";
import type { ComparisonResult } from "../agents/comparison";

const ORG = "acme";
const users: Record<string, Role> = { "pm-1": "PROCUREMENT_MANAGER", "ap-1": "APPROVER", "ap-2": "APPROVER", "emp-1": "EMPLOYEE", "admin-1": "ORG_ADMIN" };
const as = (id: string) => ({ id, role: users[id]! });

async function setup() {
  const { data, state } = memoryData();
  const { ai } = testAi();
  const retriever = await memoryRetriever(ai, seedPolicies("acme-steel").map((p) => ({ organizationId: ORG, documentId: p.file, title: p.title, text: p.text })));
  state.requests.push({
    id: "pr-1", organizationId: ORG, number: "PR-2026-0018", title: "Bearings and housings for Line 2", department: "Maintenance", status: "IN_REVIEW", estimatedBudget: 90000, requesterId: "emp-1",
    items: [{ name: "Bearing", quantity: 40, unit: "pcs" }, { name: "Housing", quantity: 20, unit: "pcs" }, { name: "Grease", quantity: 10, unit: "tins" }],
  });
  const supplier = (id: string, name: string, rating: number, onTime: number) => ({ id, organizationId: ORG, name, contactName: null, email: null, categories: [], products: [], defaultPaymentTerm: null, rating, onTimeDeliveryRate: onTime, avgDeliveryDays: null, isActive: true });
  state.suppliers.push(supplier("s-bharat", "Bharat Bearings Pvt Ltd", 4.5, 0.96), supplier("s-ganesh", "Shree Ganesh Industrial Supplies", 3.2, 0.78), supplier("s-apex", "Apex Precision Components LLP", 3.9, 0.88));
  ["acme-bharat-bearings.md", "acme-shree-ganesh-industrial.md", "acme-apex-precision.md"].forEach((f, i) =>
    state.documents.push({ id: `doc-${i}`, organizationId: ORG, prId: "pr-1", title: f, text: seedQuotation(f) }),
  );
  const graph = buildWorkflowGraph({ data, ai, retriever }, new MemorySaver());
  const queue = inlineQueue(async (job) => (job.kind === "run" ? runWorkflow(graph, data, job) : null));
  const service = workflowService({ data, queue, retriever, roleOf: async (id) => users[id] ?? null });
  return { data, state, service, queue, ai, retriever };
}

describe("workflow service rules", () => {
  it("only procurement can start, only for a request in review with quotations, once at a time", async () => {
    const { service, state } = await setup();
    await expect(service.start(ORG, as("emp-1"), "pr-1")).rejects.toMatchObject({ status: 403 });
    await expect(service.start("nimbus", as("pm-1"), "pr-1")).rejects.toMatchObject({ status: 404 });

    state.requests[0]!.status = "SUBMITTED";
    await expect(service.start(ORG, as("pm-1"), "pr-1")).rejects.toMatchObject({ code: "INVALID_STATE" });
    state.requests[0]!.status = "IN_REVIEW";

    const run = await service.start(ORG, as("pm-1"), "pr-1");
    expect(run.status).toBe("AWAITING_APPROVAL");
    await expect(service.start(ORG, as("pm-1"), "pr-1")).rejects.toMatchObject({ code: "ALREADY_RUNNING" });
  });

  it("the approver sees the decide action; the requester and the manager do not", async () => {
    const { service } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    expect((await service.get(ORG, as("ap-1"), run.id)).allowedActions).toEqual(["decide"]);
    expect((await service.get(ORG, as("pm-1"), run.id)).allowedActions).toEqual([]);
  });

  it("enforces who can decide and how", async () => {
    const { service, state } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await expect(service.decide(ORG, as("pm-1"), run.id, { decision: "approve" })).rejects.toMatchObject({ status: 403 });
    await expect(service.decide("nimbus", as("ap-1"), run.id, { decision: "approve" })).rejects.toMatchObject({ status: 404 });

    // An approver who raised the request cannot approve it.
    state.requests[0]!.requesterId = "ap-2";
    await expect(service.decide(ORG, as("ap-2"), run.id, { decision: "approve" })).rejects.toMatchObject({ code: "SEGREGATION_OF_DUTIES" });
    state.requests[0]!.requesterId = "emp-1";

    // Choosing a different quotation than the AI is an override and needs a reason.
    const rec = (run.recommendation as ComparisonResult).recommended!;
    const other = state.quotations.find((q) => q.quotationId !== rec.quotationId)!.quotationId;
    await expect(service.decide(ORG, as("ap-1"), run.id, { decision: "approve", selectedQuotationId: other })).rejects.toMatchObject({ code: "COMMENT_REQUIRED" });
    await expect(service.decide(ORG, as("ap-1"), run.id, { decision: "approve", selectedQuotationId: "q-other-org" })).rejects.toMatchObject({ status: 404 });

    const after = await service.decide(ORG, as("ap-1"), run.id, { decision: "approve", selectedQuotationId: other, comment: "Faster delivery needed for shutdown" });
    expect((state.approvals[0] as { overrodeAi: boolean }).overrodeAi).toBe(true);
    expect(after.allowedActions).toEqual([]);
    expect(after.pendingAction?.status).toBe("PENDING");
    // A second decision is refused: the workflow is no longer waiting for one.
    await expect(service.decide(ORG, as("ap-1"), run.id, { decision: "reject", comment: "x" })).rejects.toMatchObject({ code: "NOT_WAITING" });
  });

  it("only procurement confirms the purchase order, and only once", async () => {
    const { service, state } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await service.decide(ORG, as("ap-1"), run.id, { decision: "approve" });
    await expect(service.confirmPurchaseOrder(ORG, as("ap-1"), run.id, { confirm: true })).rejects.toMatchObject({ status: 403 });
    expect((await service.get(ORG, as("pm-1"), run.id)).allowedActions).toEqual(["confirm_po"]);

    const done = await service.confirmPurchaseOrder(ORG, as("pm-1"), run.id, { confirm: true });
    expect(done.status).toBe("COMPLETED");
    expect(state.orders).toHaveLength(1);
    expect(state.requests[0]!.status).toBe("ORDERED");
    await expect(service.confirmPurchaseOrder(ORG, as("pm-1"), run.id, { confirm: true })).rejects.toMatchObject({ code: "NOT_WAITING" });
  });

  it("declining the purchase order completes the run without creating one", async () => {
    const { service, state } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await service.decide(ORG, as("ap-1"), run.id, { decision: "approve" });
    const done = await service.confirmPurchaseOrder(ORG, as("pm-1"), run.id, { confirm: false, comment: "Supplier asked to revise" });
    expect(done.status).toBe("COMPLETED");
    expect(state.orders).toHaveLength(0);
    expect(done.pendingAction?.status).toBe("REJECTED");
  });

  it("a failed run can be retried and continues where it stopped", async () => {
    const { service, state, queue } = await setup();
    state.failExtractionTimes = 1;
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    expect(run.status).toBe("FAILED");
    expect(queue.errors).toHaveLength(1);
    expect((await service.get(ORG, as("pm-1"), run.id)).allowedActions).toEqual(["retry"]);
    await expect(service.retry(ORG, as("ap-1"), run.id)).rejects.toMatchObject({ status: 403 });
    const retried = await service.retry(ORG, as("pm-1"), run.id);
    expect(retried.status).toBe("AWAITING_APPROVAL");
  });
});

describe("assistant tool calling", () => {
  it("searches policies and answers with sources", async () => {
    const { data, retriever, ai } = await setup();
    const res = await askAssistant(ai, { data, retriever }, { organizationId: ORG, actor: as("emp-1") }, "What is the maximum advance payment allowed by policy?");
    expect(res.steps).toEqual([{ tool: "search_policies", status: "ok" }]);
    expect(res.sources.join(" ")).toMatch(/Payment and Delivery Terms/);
  });

  it("refuses tools the user's role cannot use, even if the model asks", async () => {
    const { data, retriever } = await setup();
    const { ai } = testAi({
      assistant: (req) =>
        req.prompt.includes("Tool results so far")
          ? { type: "answer", tool: null, inputJson: null, answer: "You do not have permission.", sources: [] }
          : { type: "tool", tool: "get_supplier_info", inputJson: '{"supplierId":"s-bharat"}', answer: null, sources: [] },
    });
    const res = await askAssistant(ai, { data, retriever }, { organizationId: ORG, actor: as("emp-1") }, "Tell me about Bharat");
    expect(res.steps[0]).toMatchObject({ tool: "get_supplier_info", status: "denied" });
  });

  it("a data-modifying tool only creates a pending action", async () => {
    const { data, retriever, state } = await setup();
    state.requests[0]!.status = "APPROVED";
    state.quotations.push({ quotationId: "q-1", organizationId: ORG, prId: "pr-1", documentId: null, supplierId: "s-bharat", supplierName: "Bharat Bearings Pvt Ltd", total: 82128, deliveryDays: 7, paymentTerms: "Net 45", advancePaymentPercent: 0, supplierRating: 4.5, onTimeDeliveryRate: 0.96, itemsCovered: 3, itemsRequested: 3, suspicious: false, issues: [] });
    const { ai } = testAi({
      assistant: (req) =>
        req.prompt.includes("Tool results so far")
          ? { type: "answer", tool: null, inputJson: null, answer: "A purchase order is ready for your confirmation.", sources: [] }
          : { type: "tool", tool: "prepare_purchase_order", inputJson: '{"purchaseRequestId":"pr-1","quotationId":"q-1"}', answer: null, sources: [] },
    });
    const res = await askAssistant(ai, { data, retriever }, { organizationId: ORG, actor: as("pm-1") }, "Create the PO");
    expect(res.pendingActions).toHaveLength(1);
    expect(state.orders).toHaveLength(0);
  });

  it("stops after the tool budget even if the model keeps calling tools", async () => {
    const { data, retriever } = await setup();
    const { ai } = testAi({ assistant: () => ({ type: "tool", tool: "search_policies", inputJson: '{"query":"advance payment"}', answer: null, sources: [] }) });
    const res = await askAssistant(ai, { data, retriever }, { organizationId: ORG, actor: as("pm-1") }, "loop forever");
    expect(res.steps).toHaveLength(4);
  });
});
