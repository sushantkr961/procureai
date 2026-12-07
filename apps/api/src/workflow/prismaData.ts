import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { nextNumber } from "../modules/purchase-requests/service";
import { STAGES, type ProcurementData, type RunRecord, type StageRecord } from "./data";

const num = (d: Prisma.Decimal | null | undefined) => (d == null ? null : Number(d));
const json = (v: unknown) => (v === undefined ? undefined : v === null ? Prisma.JsonNull : (v as Prisma.InputJsonValue));

type RunRow = Prisma.WorkflowRunGetPayload<object>;
const toRun = (r: RunRow): RunRecord => ({
  id: r.id,
  organizationId: r.organizationId,
  purchaseRequestId: r.purchaseRequestId,
  status: r.status,
  threadId: r.threadId,
  startedById: r.startedById,
  recommendation: r.recommendation,
  policyFindings: r.policyFindings,
  error: r.error,
  attempts: r.attempts,
});

export function prismaProcurementData(prisma: PrismaClient): ProcurementData {
  return {
    async getRequest(orgId, prId) {
      const pr = await prisma.purchaseRequest.findFirst({ where: { id: prId, organizationId: orgId }, include: { items: true } });
      if (!pr) return null;
      return {
        id: pr.id,
        number: pr.number,
        title: pr.title,
        department: pr.department,
        status: pr.status,
        estimatedBudget: Number(pr.estimatedBudget),
        requesterId: pr.requesterId,
        items: pr.items.map((i) => ({ name: i.name, quantity: Number(i.quantity), unit: i.unit })),
      };
    },

    async setRequestStatus(orgId, prId, status) {
      await prisma.purchaseRequest.updateMany({ where: { id: prId, organizationId: orgId }, data: { status } });
    },

    async quotationDocuments(orgId, prId) {
      const docs = await prisma.document.findMany({
        where: { organizationId: orgId, purchaseRequestId: prId, kind: "QUOTATION", textContent: { not: null } },
        include: { quotations: { select: { id: true } } },
        orderBy: { createdAt: "asc" },
      });
      return docs.map((d) => ({ id: d.id, title: d.title, text: d.textContent!, quotationId: d.quotations[0]?.id ?? null }));
    },

    async supplierDirectory(orgId) {
      return prisma.supplier.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true, name: true } });
    },

    async getSupplier(orgId, supplierId) {
      return prisma.supplier.findFirst({
        where: { id: supplierId, organizationId: orgId },
        select: { id: true, name: true, contactName: true, email: true, categories: true, products: true, defaultPaymentTerm: true, rating: true, onTimeDeliveryRate: true, avgDeliveryDays: true, isActive: true },
      });
    },

    async saveExtraction(orgId, prId, documentId, o) {
      const doc = await prisma.document.findFirst({ where: { id: documentId, organizationId: orgId } });
      if (!doc) throw new Error("Document not found");
      // An unknown supplier is never created from a document; the quotation is
      // stored for review only when it matches the supplier master.
      if (!o.matchedSupplier) {
        await prisma.document.update({ where: { id: documentId }, data: { status: "NEEDS_REVIEW" } });
        return null;
      }
      const e = o.extraction;
      const data = {
        organizationId: orgId,
        purchaseRequestId: prId,
        supplierId: o.matchedSupplier.id,
        documentId,
        reference: e.reference,
        currency: e.currency,
        subtotal: o.computed ? new Prisma.Decimal(o.computed.subtotal) : null,
        taxAmount: o.computed ? new Prisma.Decimal(o.computed.taxAmount) : null,
        total: o.computed ? new Prisma.Decimal(o.computed.total) : null,
        deliveryDays: e.deliveryDays,
        paymentTerms: e.paymentTerms,
        advancePaymentPercent: e.advancePaymentPercent,
        warrantyMonths: e.warrantyMonths,
        validUntil: e.validUntil && !Number.isNaN(Date.parse(e.validUntil)) ? new Date(e.validUntil) : null,
        conditions: e.conditions,
        extractionJson: e as unknown as Prisma.InputJsonValue,
        extractionIssues: o.issues,
        suspiciousContent: o.suspicious,
        isVerified: false,
      };
      // documentId is unique: a retry updates instead of duplicating.
      const q = await prisma.$transaction(async (tx) => {
        const saved = await tx.quotation.upsert({ where: { documentId }, create: data, update: data });
        await tx.quotationItem.deleteMany({ where: { quotationId: saved.id } });
        await tx.quotationItem.createMany({
          data: e.items.map((i) => ({
            quotationId: saved.id,
            name: i.name,
            quantity: new Prisma.Decimal(i.quantity),
            unit: i.unit,
            unitPrice: new Prisma.Decimal(i.unitPrice),
            taxRate: new Prisma.Decimal(i.taxRate),
          })),
        });
        await tx.document.update({ where: { id: documentId }, data: { status: o.issues.length ? "NEEDS_REVIEW" : "EXTRACTED" } });
        return saved;
      });
      return q.id;
    },

    async quotationFacts(orgId, prId, itemsRequested) {
      const quotes = await prisma.quotation.findMany({
        where: { organizationId: orgId, purchaseRequestId: prId },
        include: { supplier: true, _count: { select: { items: true } } },
        orderBy: { createdAt: "asc" },
      });
      return quotes.map((q) => ({
        quotationId: q.id,
        supplierId: q.supplierId,
        supplierName: q.supplier.name,
        total: num(q.total),
        deliveryDays: q.deliveryDays,
        paymentTerms: q.paymentTerms,
        advancePaymentPercent: q.advancePaymentPercent,
        supplierRating: q.supplier.rating,
        onTimeDeliveryRate: q.supplier.onTimeDeliveryRate,
        itemsCovered: Math.min(q._count.items, itemsRequested),
        itemsRequested,
        suspicious: q.suspiciousContent,
        issues: q.isVerified ? [] : q.extractionIssues,
      }));
    },

    async weights(orgId) {
      const o = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
      return { cost: o.weightCost, delivery: o.weightDelivery, paymentTerm: o.weightPaymentTerm, performance: o.weightPerformance };
    },

    async createRun(orgId, prId, startedById) {
      const run = await prisma.workflowRun.create({
        data: {
          organizationId: orgId,
          purchaseRequestId: prId,
          startedById,
          threadId: randomUUID(),
          stages: { create: STAGES.map((name) => ({ name })) },
        },
      });
      return toRun(run);
    },

    async activeRun(orgId, prId) {
      const r = await prisma.workflowRun.findFirst({
        where: { organizationId: orgId, purchaseRequestId: prId, status: { in: ["QUEUED", "RUNNING", "AWAITING_APPROVAL", "FAILED"] } },
        orderBy: { createdAt: "desc" },
      });
      return r ? toRun(r) : null;
    },

    async listRuns(orgId, prId) {
      const rows = await prisma.workflowRun.findMany({ where: { organizationId: orgId, purchaseRequestId: prId }, orderBy: { createdAt: "desc" } });
      return rows.map(toRun);
    },

    async getRun(orgId, runId) {
      const r = await prisma.workflowRun.findFirst({ where: { id: runId, organizationId: orgId } });
      return r ? toRun(r) : null;
    },

    async updateRun(runId, patch) {
      await prisma.workflowRun.update({
        where: { id: runId },
        data: {
          ...(patch.status && { status: patch.status }),
          ...(patch.recommendation !== undefined && { recommendation: json(patch.recommendation) }),
          ...(patch.policyFindings !== undefined && { policyFindings: json(patch.policyFindings) }),
          ...(patch.error !== undefined && { error: patch.error }),
          ...(patch.attempts !== undefined && { attempts: patch.attempts }),
          ...(patch.completed && { completedAt: new Date() }),
        },
      });
    },

    async getStages(runId) {
      const rows = await prisma.workflowStage.findMany({ where: { workflowRunId: runId } });
      return STAGES.map((name) => {
        const r = rows.find((x) => x.name === name);
        return {
          name,
          status: r?.status ?? "PENDING",
          attempts: r?.attempts ?? 0,
          output: r?.output ?? null,
          error: r?.error ?? null,
          startedAt: r?.startedAt?.toISOString() ?? null,
          finishedAt: r?.finishedAt?.toISOString() ?? null,
        } satisfies StageRecord;
      });
    },

    async saveStage(runId, name, patch) {
      const data = {
        ...(patch.status && { status: patch.status }),
        ...(patch.attempts !== undefined && { attempts: patch.attempts }),
        ...(patch.output !== undefined && { output: json(patch.output) }),
        ...(patch.error !== undefined && { error: patch.error }),
        ...(patch.started && { startedAt: new Date(), finishedAt: null }),
        ...(patch.finished && { finishedAt: new Date() }),
      };
      await prisma.workflowStage.upsert({
        where: { workflowRunId_name: { workflowRunId: runId, name } },
        create: { workflowRunId: runId, name, ...data },
        update: data,
      });
    },

    async recordApproval(i) {
      await prisma.approval.create({
        data: {
          organizationId: i.orgId,
          purchaseRequestId: i.prId,
          workflowRunId: i.runId,
          approverId: i.approverId,
          decision: i.decision,
          comment: i.comment,
          selectedQuotationId: i.selectedQuotationId,
          overrodeAi: i.overrodeAi,
        },
      });
    },

    async createPendingAction(i) {
      const a = await prisma.pendingAction.create({
        data: {
          organizationId: i.organizationId,
          workflowRunId: i.workflowRunId,
          tool: i.tool,
          input: i.input as Prisma.InputJsonValue,
          preview: i.preview as Prisma.InputJsonValue,
          requestedById: i.requestedById,
        },
      });
      return { ...a, status: a.status, result: a.result };
    },

    async getPendingAction(orgId, id) {
      return prisma.pendingAction.findFirst({ where: { id, organizationId: orgId } });
    },

    async decidePendingAction(orgId, id, patch) {
      // Conditional update = atomic claim: only one caller can move it out of PENDING.
      const { count } = await prisma.pendingAction.updateMany({
        where: { id, organizationId: orgId, status: "PENDING" },
        data: { status: patch.status, decidedById: patch.decidedById, comment: patch.comment, decidedAt: new Date() },
      });
      return count === 1;
    },

    async setPendingActionResult(orgId, id, result) {
      await prisma.pendingAction.updateMany({ where: { id, organizationId: orgId }, data: { result: result as Prisma.InputJsonValue } });
    },

    async createPurchaseOrder(i) {
      const year = new Date().getFullYear();
      for (let attempt = 0; ; attempt++) {
        try {
          return await prisma.$transaction(async (tx) => {
            // One number at a time per organization (see purchase request numbers).
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`po-number:${i.orgId}`}))`;
            const q = await tx.quotation.findFirstOrThrow({ where: { id: i.quotationId, organizationId: i.orgId, purchaseRequestId: i.prId } });
            const last = await tx.purchaseOrder.findFirst({
              where: { organizationId: i.orgId, number: { startsWith: `PO-${year}-` } },
              orderBy: { number: "desc" },
              select: { number: true },
            });
            const po = await tx.purchaseOrder.create({
              data: {
                organizationId: i.orgId,
                number: nextNumber("PO", year, last?.number ?? null),
                purchaseRequestId: i.prId,
                supplierId: q.supplierId,
                quotationId: q.id,
                status: "ISSUED",
                total: q.total!,
                currency: q.currency,
                snapshot: i.snapshot as Prisma.InputJsonValue,
                createdById: i.createdById,
              },
            });
            return { id: po.id, number: po.number, total: Number(po.total) };
          });
        } catch (err) {
          const duplicate = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
          if (!duplicate || attempt >= 2) throw err;
        }
      }
    },

    async audit(orgId, actorId, action, entityType, entityId, details) {
      await prisma.auditLog.create({
        data: { organizationId: orgId, actorId, action, entityType, entityId, details: details as Prisma.InputJsonValue | undefined },
      });
    },
  };
}
