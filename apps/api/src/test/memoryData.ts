import { randomUUID } from "node:crypto";
import type { PurchaseRequestStatus } from "@procureai/shared";
import type {
  PendingActionRecord,
  ProcurementData,
  RequestInfo,
  RunRecord,
  StageRecord,
  SupplierProfile,
} from "../workflow/data";
import { STAGES } from "../workflow/data";
import type { QuoteFacts } from "../agents/comparison";

/** In-memory ProcurementData for workflow tests. Mirrors the Prisma rules, including tenant scoping. */
export function memoryData() {
  const state = {
    requests: [] as (RequestInfo & { organizationId: string })[],
    suppliers: [] as (SupplierProfile & { organizationId: string })[],
    documents: [] as { id: string; organizationId: string; prId: string; title: string; text: string }[],
    quotations: [] as (QuoteFacts & { organizationId: string; prId: string; documentId: string | null })[],
    runs: [] as RunRecord[],
    stages: new Map<string, StageRecord[]>(),
    approvals: [] as unknown[],
    actions: [] as PendingActionRecord[],
    orders: [] as { id: string; number: string; organizationId: string; prId: string; quotationId: string; total: number; snapshot: unknown }[],
    audit: [] as { orgId: string; action: string; entityId: string }[],
    weights: { cost: 0.4, delivery: 0.25, paymentTerm: 0.15, performance: 0.2 },
    failExtractionTimes: 0,
  };

  const data: ProcurementData = {
    async getRequest(orgId, prId) {
      return state.requests.find((r) => r.id === prId && r.organizationId === orgId) ?? null;
    },
    async setRequestStatus(orgId, prId, status: PurchaseRequestStatus) {
      const r = state.requests.find((x) => x.id === prId && x.organizationId === orgId);
      if (r) r.status = status;
    },
    async quotationDocuments(orgId, prId) {
      return state.documents
        .filter((d) => d.organizationId === orgId && d.prId === prId)
        .map((d) => ({ id: d.id, title: d.title, text: d.text, quotationId: state.quotations.find((q) => q.documentId === d.id)?.quotationId ?? null }));
    },
    async supplierDirectory(orgId) {
      return state.suppliers.filter((s) => s.organizationId === orgId).map((s) => ({ id: s.id, name: s.name }));
    },
    async getSupplier(orgId, id) {
      return state.suppliers.find((s) => s.id === id && s.organizationId === orgId) ?? null;
    },
    async saveExtraction(orgId, prId, documentId, outcome) {
      if (state.failExtractionTimes > 0) {
        state.failExtractionTimes--;
        throw new Error("Simulated database outage");
      }
      if (!outcome.matchedSupplier) return null;
      const s = state.suppliers.find((x) => x.id === outcome.matchedSupplier!.id)!;
      const id = `q-${documentId}`;
      state.quotations.push({
        quotationId: id,
        organizationId: orgId,
        prId,
        documentId,
        supplierId: s.id,
        supplierName: s.name,
        total: outcome.computed?.total ?? null,
        deliveryDays: outcome.extraction.deliveryDays,
        paymentTerms: outcome.extraction.paymentTerms,
        advancePaymentPercent: outcome.extraction.advancePaymentPercent,
        supplierRating: s.rating,
        onTimeDeliveryRate: s.onTimeDeliveryRate,
        itemsCovered: outcome.extraction.items.length,
        itemsRequested: 0,
        suspicious: outcome.suspicious,
        issues: outcome.issues,
      });
      return id;
    },
    async quotationFacts(orgId, prId, itemsRequested) {
      return state.quotations
        .filter((q) => q.organizationId === orgId && q.prId === prId)
        .map(({ organizationId: _o, prId: _p, documentId: _d, ...q }) => ({ ...q, itemsRequested, itemsCovered: Math.min(q.itemsCovered, itemsRequested) }));
    },
    async weights() {
      return state.weights;
    },
    async createRun(orgId, prId, startedById) {
      const run: RunRecord = { id: randomUUID(), organizationId: orgId, purchaseRequestId: prId, status: "QUEUED", threadId: randomUUID(), startedById, recommendation: null, policyFindings: null, error: null, attempts: 0 };
      state.runs.push(run);
      state.stages.set(run.id, STAGES.map((name) => ({ name, status: "PENDING", attempts: 0, output: null, error: null })));
      return run;
    },
    async activeRun(orgId, prId) {
      return state.runs.find((r) => r.organizationId === orgId && r.purchaseRequestId === prId && ["QUEUED", "RUNNING", "AWAITING_APPROVAL", "FAILED"].includes(r.status)) ?? null;
    },
    async listRuns(orgId, prId) {
      return state.runs.filter((r) => r.organizationId === orgId && r.purchaseRequestId === prId);
    },
    async getRun(orgId, runId) {
      return state.runs.find((r) => r.id === runId && r.organizationId === orgId) ?? null;
    },
    async updateRun(runId, patch) {
      const r = state.runs.find((x) => x.id === runId)!;
      const { completed: _c, ...rest } = patch;
      Object.assign(r, rest);
    },
    async getStages(runId) {
      return structuredClone(state.stages.get(runId) ?? []);
    },
    async saveStage(runId, name, patch) {
      const s = state.stages.get(runId)!.find((x) => x.name === name)!;
      const { started, finished, ...rest } = patch;
      Object.assign(s, rest);
      // Same as the Prisma version: stamp start and finish times.
      if (started) Object.assign(s, { startedAt: new Date().toISOString(), finishedAt: null });
      if (finished) s.finishedAt = new Date().toISOString();
    },
    async recordApproval(input) {
      state.approvals.push(input);
    },
    async createPendingAction(input) {
      const a: PendingActionRecord = { ...input, id: randomUUID(), status: "PENDING", decidedById: null, comment: null, result: null };
      state.actions.push(a);
      return a;
    },
    async getPendingAction(orgId, id) {
      return state.actions.find((a) => a.id === id && a.organizationId === orgId) ?? null;
    },
    async decidePendingAction(orgId, id, patch) {
      const a = state.actions.find((x) => x.id === id && x.organizationId === orgId);
      if (!a || a.status !== "PENDING") return false;
      Object.assign(a, patch);
      return true;
    },
    async setPendingActionResult(_orgId, id, result) {
      state.actions.find((x) => x.id === id)!.result = result;
    },
    async createPurchaseOrder(input) {
      const q = state.quotations.find((x) => x.quotationId === input.quotationId)!;
      const po = { id: randomUUID(), number: `PO-2026-${String(state.orders.length + 1).padStart(4, "0")}`, organizationId: input.orgId, prId: input.prId, quotationId: input.quotationId, total: q.total!, snapshot: input.snapshot };
      state.orders.push(po);
      return { id: po.id, number: po.number, total: po.total };
    },
    async audit(orgId, _actorId, action, _type, entityId) {
      state.audit.push({ orgId, action, entityId });
    },
  };
  return { data, state };
}
