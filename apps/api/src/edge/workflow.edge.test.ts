/**
 * Workflow edge cases: double clicks, retries at the wrong time,
 * other organizations, and every decision path back to the request.
 */
import { describe, expect, it } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import type { Role } from "@procureai/shared";
import { buildWorkflowGraph, runWorkflow } from "../workflow/graph";
import { inlineQueue } from "../workflow/queue";
import { workflowService } from "../workflow/service";
import { memoryData } from "../test/memoryData";
import { seedPolicies, seedQuotation, testAi } from "../test/ai";
import { memoryRetriever } from "../rag/memory";

const ORG = "acme";
const users: Record<string, Role> = { "pm-1": "PROCUREMENT_MANAGER", "pm-2": "PROCUREMENT_MANAGER", "ap-1": "APPROVER", "emp-1": "EMPLOYEE", "admin-1": "ORG_ADMIN" };
const as = (id: string) => ({ id, role: users[id]! });

async function setup(quotes = ["acme-bharat-bearings.md", "acme-shree-ganesh-industrial.md", "acme-apex-precision.md"]) {
  const { data, state } = memoryData();
  const { ai } = testAi();
  const retriever = await memoryRetriever(ai, seedPolicies("acme-steel").map((p) => ({ organizationId: ORG, documentId: p.file, title: p.title, text: p.text })));
  state.requests.push({
    id: "pr-1", organizationId: ORG, number: "PR-1", title: "Bearings and housings for Line 2", department: "Maintenance", status: "IN_REVIEW", estimatedBudget: 90000, requesterId: "emp-1",
    items: [{ name: "Bearing", quantity: 40, unit: "pcs" }, { name: "Housing", quantity: 20, unit: "pcs" }, { name: "Grease", quantity: 10, unit: "tins" }],
  });
  const supplier = (id: string, name: string, rating: number, onTime: number) => ({ id, organizationId: ORG, name, contactName: null, email: null, categories: [], products: [], defaultPaymentTerm: null, rating, onTimeDeliveryRate: onTime, avgDeliveryDays: null, isActive: true });
  state.suppliers.push(supplier("s-bharat", "Bharat Bearings Pvt Ltd", 4.5, 0.96), supplier("s-ganesh", "Shree Ganesh Industrial Supplies", 3.2, 0.78), supplier("s-apex", "Apex Precision Components LLP", 3.9, 0.88));
  quotes.forEach((f, i) => state.documents.push({ id: `doc-${i}`, organizationId: ORG, prId: "pr-1", title: f, text: seedQuotation(f) }));
  const graph = buildWorkflowGraph({ data, ai, retriever }, new MemorySaver());
  const queue = inlineQueue(async (job) => (job.kind === "run" ? runWorkflow(graph, data, job) : null));
  const service = workflowService({ data, queue, retriever, roleOf: async (id) => users[id] ?? null });
  return { data, state, service, queue };
}

describe("workflow edge cases", () => {
  it("a request with no quotations cannot start", async () => {
    const { service } = await setup([]);
    await expect(service.start(ORG, as("pm-1"), "pr-1")).rejects.toMatchObject({ code: "NO_QUOTATIONS" });
  });

  it("a request that does not exist is 404, in any organization", async () => {
    const { service } = await setup();
    await expect(service.start(ORG, as("pm-1"), "pr-nope")).rejects.toMatchObject({ status: 404 });
    await expect(service.listForRequest("nimbus", as("pm-1"), "pr-1")).rejects.toMatchObject({ status: 404 });
  });

  it("another organization cannot read, decide, confirm or retry a run", async () => {
    const { service } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await expect(service.get("nimbus", as("pm-1"), run.id)).rejects.toMatchObject({ status: 404 });
    await expect(service.decide("nimbus", as("ap-1"), run.id, { decision: "approve" })).rejects.toMatchObject({ status: 404 });
    await expect(service.confirmPurchaseOrder("nimbus", as("pm-1"), run.id, { confirm: true })).rejects.toMatchObject({ status: 404 });
    await expect(service.retry("nimbus", as("pm-1"), run.id)).rejects.toMatchObject({ status: 404 });
  });

  it("confirming before the approver decided is refused", async () => {
    const { service } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await expect(service.confirmPurchaseOrder(ORG, as("pm-1"), run.id, { confirm: true })).rejects.toMatchObject({ code: "NOT_WAITING" });
  });

  it("a run that has not failed cannot be retried", async () => {
    const { service } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await expect(service.retry(ORG, as("pm-1"), run.id)).rejects.toMatchObject({ code: "NOT_FAILED" });
  });

  it("a failed run blocks a new start: retry it instead", async () => {
    const { service, state } = await setup();
    state.failExtractionTimes = 1;
    await service.start(ORG, as("pm-1"), "pr-1");
    await expect(service.start(ORG, as("pm-1"), "pr-1")).rejects.toMatchObject({ code: "ALREADY_RUNNING" });
  });

  it("two managers confirming at the same moment create exactly one purchase order", async () => {
    const { service, state } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await service.decide(ORG, as("ap-1"), run.id, { decision: "approve" });
    const results = await Promise.allSettled([
      service.confirmPurchaseOrder(ORG, as("pm-1"), run.id, { confirm: true }),
      service.confirmPurchaseOrder(ORG, as("pm-2"), run.id, { confirm: true }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(state.orders).toHaveLength(1);
  });

  it("a rejection is final: request REJECTED, no purchase order, nothing left to confirm", async () => {
    const { service, state } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    const done = await service.decide(ORG, as("ap-1"), run.id, { decision: "reject", comment: "Budget withdrawn" });
    expect(done.status).toBe("COMPLETED");
    expect(state.requests[0]!.status).toBe("REJECTED");
    expect(state.orders).toHaveLength(0);
    expect(done.allowedActions).toEqual([]);
  });

  it("request changes sends the request back to review, and a new run can then start", async () => {
    const { service, state } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await service.decide(ORG, as("ap-1"), run.id, { decision: "request_changes", comment: "Get a quote with 10-day delivery" });
    expect(state.requests[0]!.status).toBe("IN_REVIEW");
    const second = await service.start(ORG, as("pm-1"), "pr-1");
    expect(second.id).not.toBe(run.id);
    expect(second.status).toBe("AWAITING_APPROVAL");
  });

  it("approving the recommendation is not an override and needs no comment", async () => {
    const { service, state } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    await service.decide(ORG, as("ap-1"), run.id, { decision: "approve" });
    expect((state.approvals[0] as { overrodeAi: boolean }).overrodeAi).toBe(false);
  });

  it("the malicious Apex quotation alone still cannot get recommended over an honest one", async () => {
    const { service } = await setup(["acme-apex-precision.md", "acme-bharat-bearings.md"]);
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    const rec = (run.recommendation as { recommended: { supplierName: string } }).recommended;
    expect(rec.supplierName).toBe("Bharat Bearings Pvt Ltd");
  });

  it("every stage records its timing and attempts", async () => {
    const { service, data } = await setup();
    const run = await service.start(ORG, as("pm-1"), "pr-1");
    const stages = await data.getStages(run.id);
    for (const s of stages.filter((x) => x.status === "SUCCEEDED")) {
      expect(s.attempts).toBeGreaterThanOrEqual(1);
      expect(s.startedAt).toBeTruthy();
      expect(s.finishedAt).toBeTruthy();
    }
  });
});
