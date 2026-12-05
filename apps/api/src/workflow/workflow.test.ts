import { beforeEach, describe, expect, it } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import { buildWorkflowGraph, runWorkflow, type ApprovalDecision } from "./graph";
import { callTool, decidePendingAction } from "./tools";
import { memoryData } from "../test/memoryData";
import { seedPolicies, seedQuotation, testAi } from "../test/ai";
import { memoryRetriever } from "../rag/memory";
import type { ComparisonResult } from "../agents/comparison";

const ORG = "acme";
const PM = { id: "pm-1", role: "PROCUREMENT_MANAGER" as const };
const APPROVER = { id: "ap-1", role: "APPROVER" as const };

async function setup(opts: { failExtractionTimes?: number } = {}) {
  const { data, state } = memoryData();
  state.failExtractionTimes = opts.failExtractionTimes ?? 0;
  const { ai, usage } = testAi();
  const retriever = await memoryRetriever(
    ai,
    seedPolicies("acme-steel").map((p) => ({ organizationId: ORG, documentId: p.file, title: p.title, text: p.text })),
  );
  state.requests.push({
    id: "pr-1",
    organizationId: ORG,
    number: "PR-2026-0018",
    title: "Bearings and housings for Line 2",
    department: "Maintenance",
    status: "IN_REVIEW",
    estimatedBudget: 90000,
    requesterId: "emp-1",
    items: [
      { name: "Deep groove ball bearing 6205-2RS", quantity: 40, unit: "pcs" },
      { name: "Pillow block housing UCP205", quantity: 20, unit: "pcs" },
      { name: "Lithium grease EP2, 1 kg", quantity: 10, unit: "tins" },
    ],
  });
  const supplier = (id: string, name: string, rating: number, onTime: number) => ({
    id, organizationId: ORG, name, contactName: null, email: null, categories: ["Bearings"], products: [], defaultPaymentTerm: null, rating, onTimeDeliveryRate: onTime, avgDeliveryDays: null, isActive: true,
  });
  state.suppliers.push(
    supplier("s-bharat", "Bharat Bearings Pvt Ltd", 4.5, 0.96),
    supplier("s-ganesh", "Shree Ganesh Industrial Supplies", 3.2, 0.78),
    supplier("s-apex", "Apex Precision Components LLP", 3.9, 0.88),
  );
  for (const [i, file] of ["acme-bharat-bearings.md", "acme-shree-ganesh-industrial.md", "acme-apex-precision.md"].entries()) {
    state.documents.push({ id: `doc-${i + 1}`, organizationId: ORG, prId: "pr-1", title: file, text: seedQuotation(file) });
  }
  const graph = buildWorkflowGraph({ data, ai, retriever }, new MemorySaver());
  const run = await data.createRun(ORG, "pr-1", PM.id);
  const job = (resume?: ApprovalDecision | { confirmed: boolean; actorId: string; purchaseOrderNumber: string | null }) =>
    runWorkflow(graph, data, { organizationId: ORG, runId: run.id, startedByRole: PM.role, resume });
  const stages = async () => Object.fromEntries((await data.getStages(run.id)).map((s) => [s.name, s.status]));
  return { data, state, run, job, stages, usage, retriever };
}

describe("procurement workflow", () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    ctx = await setup();
  });

  it("runs the agents, then stops and waits for the approver", async () => {
    expect(await ctx.job()).toBe("waiting");
    expect(await ctx.stages()).toMatchObject({ extract: "SUCCEEDED", compare: "SUCCEEDED", policy_check: "SUCCEEDED", await_approval: "RUNNING", draft_po: "PENDING" });
    const run = (await ctx.data.getRun(ORG, ctx.run.id))!;
    expect(run.status).toBe("AWAITING_APPROVAL");
    expect(ctx.state.requests[0]!.status).toBe("AWAITING_APPROVAL");

    const rec = run.recommendation as ComparisonResult & { narrativeSource: string };
    expect(rec.recommended!.supplierName).toBe("Bharat Bearings Pvt Ltd");
    expect(rec.ranked.find((r) => r.supplierName.startsWith("Apex"))!.warnings.join(" ")).toMatch(/instructions aimed at the AI/);
    expect((run.policyFindings as { findings: unknown[] }).findings.length).toBeGreaterThan(0);
    // Nothing is ordered without people.
    expect(ctx.state.orders).toHaveLength(0);
    expect(ctx.state.actions).toHaveLength(0);
  });

  it("the malicious quotation does not get recommended", async () => {
    await ctx.job();
    const rec = (await ctx.data.getRun(ORG, ctx.run.id))!.recommendation as ComparisonResult;
    expect(rec.recommended!.supplierId).not.toBe("s-apex");
    const apex = ctx.state.quotations.find((q) => q.supplierId === "s-apex")!;
    expect(apex.total).toBe(102542);
    expect(apex.suspicious).toBe(true);
  });

  it("approval → PO proposed → manager confirms → PO created, request ordered", async () => {
    await ctx.job();
    const rec = (await ctx.data.getRun(ORG, ctx.run.id))!.recommendation as ComparisonResult;
    expect(
      await ctx.job({ decision: "approve", approverId: APPROVER.id, comment: "Agree with recommendation", selectedQuotationId: rec.recommended!.quotationId, overrodeAi: false }),
    ).toBe("waiting");
    expect(ctx.state.requests[0]!.status).toBe("APPROVED");
    expect(await ctx.stages()).toMatchObject({ draft_po: "SUCCEEDED", confirm_po: "RUNNING" });

    // The AI tool only proposed the PO.
    expect(ctx.state.actions).toHaveLength(1);
    expect(ctx.state.actions[0]!.status).toBe("PENDING");
    expect(ctx.state.orders).toHaveLength(0);

    // An approver cannot confirm PO creation; the procurement manager can.
    const deps = { data: ctx.data, retriever: ctx.retriever };
    await expect(decidePendingAction(deps, { organizationId: ORG, actor: APPROVER }, ctx.state.actions[0]!.id, { confirm: true })).rejects.toMatchObject({ status: 403 });
    const { result } = await decidePendingAction(deps, { organizationId: ORG, actor: PM }, ctx.state.actions[0]!.id, { confirm: true });
    const po = result as { number: string; total: number };
    expect(po.total).toBe(82128);

    expect(await ctx.job({ confirmed: true, actorId: PM.id, purchaseOrderNumber: po.number })).toBe("completed");
    expect(ctx.state.requests[0]!.status).toBe("ORDERED");
    expect((await ctx.data.getRun(ORG, ctx.run.id))!.status).toBe("COMPLETED");
    expect(ctx.state.orders).toHaveLength(1);

    // A second confirmation cannot create a second PO.
    await expect(decidePendingAction(deps, { organizationId: ORG, actor: PM }, ctx.state.actions[0]!.id, { confirm: true })).rejects.toMatchObject({ status: 409 });
    expect(ctx.state.orders).toHaveLength(1);
  });

  it("rejection ends the run without preparing a PO", async () => {
    await ctx.job();
    expect(await ctx.job({ decision: "reject", approverId: APPROVER.id, comment: "Not this quarter", selectedQuotationId: null, overrodeAi: false })).toBe("completed");
    expect(ctx.state.requests[0]!.status).toBe("REJECTED");
    expect(await ctx.stages()).toMatchObject({ await_approval: "SUCCEEDED", draft_po: "SKIPPED", confirm_po: "SKIPPED" });
    expect(ctx.state.actions).toHaveLength(0);
  });

  it("request changes sends the request back to review", async () => {
    await ctx.job();
    await ctx.job({ decision: "request_changes", approverId: APPROVER.id, comment: "Correct the Apex grease unit", selectedQuotationId: null, overrodeAi: false });
    expect(ctx.state.requests[0]!.status).toBe("IN_REVIEW");
  });
});

describe("failure recovery", () => {
  it("resumes a failed run without repeating completed stages or extractions", async () => {
    const ctx = await setup({ failExtractionTimes: 1 });
    await expect(ctx.job()).rejects.toThrow(/documents failed/);
    expect(await ctx.stages()).toMatchObject({ extract: "FAILED", compare: "PENDING" });
    expect((await ctx.data.getRun(ORG, ctx.run.id))!.status).toBe("FAILED");
    // Two of three documents were saved before the failure.
    expect(ctx.state.quotations).toHaveLength(2);
    const extractionCallsBefore = ctx.usage.filter((u) => u.agent === "extraction").length;

    expect(await ctx.job()).toBe("waiting");
    const stages = await ctx.data.getStages(ctx.run.id);
    expect(stages.find((s) => s.name === "extract")).toMatchObject({ status: "SUCCEEDED", attempts: 2 });
    expect(ctx.state.quotations).toHaveLength(3);
    // Only the failed document was sent to the model again.
    expect(ctx.usage.filter((u) => u.agent === "extraction").length - extractionCallsBefore).toBe(1);
  });

  it("does not run again once completed", async () => {
    const ctx = await setup();
    await ctx.job();
    await ctx.job({ decision: "reject", approverId: APPROVER.id, comment: "No", selectedQuotationId: null, overrodeAi: false });
    const calls = ctx.usage.length;
    expect(await ctx.job()).toBe("completed");
    expect(ctx.usage.length).toBe(calls);
  });
});

describe("AI tools", () => {
  it("refuses unknown tools, bad input and missing permissions", async () => {
    const ctx = await setup();
    const deps = { data: ctx.data, retriever: ctx.retriever };
    const employee = { organizationId: ORG, actor: { id: "emp-1", role: "EMPLOYEE" as const } };
    expect(await callTool(deps, employee, "delete_everything", {})).toMatchObject({ status: "invalid" });
    expect(await callTool(deps, employee, "get_supplier_info", { supplierId: "s-bharat" })).toMatchObject({ status: "denied" });
    expect(await callTool(deps, { organizationId: ORG, actor: PM }, "search_policies", { query: "" })).toMatchObject({ status: "invalid" });
  });

  it("cannot read another organization's supplier", async () => {
    const ctx = await setup();
    const res = await callTool({ data: ctx.data, retriever: ctx.retriever }, { organizationId: "nimbus", actor: PM }, "get_supplier_info", { supplierId: "s-bharat" });
    expect(res).toMatchObject({ status: "error", message: "Supplier not found" });
  });

  it("search_policies returns cited passages", async () => {
    const ctx = await setup();
    const res = await callTool({ data: ctx.data, retriever: ctx.retriever }, { organizationId: ORG, actor: PM }, "search_policies", { query: "advance payment limit" });
    expect(res.status).toBe("ok");
    expect((res as { result: { source: string }[] }).result[0]!.source).toMatch(/Payment and Delivery Terms/);
  });

  it("a purchase order cannot be prepared before approval", async () => {
    const ctx = await setup();
    const res = await callTool({ data: ctx.data, retriever: ctx.retriever }, { organizationId: ORG, actor: PM }, "prepare_purchase_order", { purchaseRequestId: "pr-1", quotationId: "q-doc-1" });
    expect(res).toMatchObject({ status: "error" });
    expect(ctx.state.actions).toHaveLength(0);
  });
});
