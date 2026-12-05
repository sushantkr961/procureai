import type { PrismaClient } from "@prisma/client";
import { HttpError } from "../../lib/errors";

export interface DashboardView {
  totalPurchaseRequests: number;
  purchaseRequestsByStatus: Record<string, number>;
  activeSuppliers: number;
  pendingApprovals: number;
  approvedPurchaseOrders: number;
  totalProcurementExpenses: number;
  estimatedSavings: number;
  aiRequests: number;
  tokenConsumption: { prompt: number; completion: number; total: number };
  estimatedAiCostUsd: number;
  averageProcessingMs: number | null;
  workflowRuns: Record<string, number>;
}

export interface UsageReport {
  since: string;
  byAgent: { agent: string; model: string; calls: number; failures: number; promptTokens: number; completionTokens: number; costUsd: number; avgLatencyMs: number }[];
  failuresByCode: Record<string, number>;
  recent: { at: string; agent: string; model: string; latencyMs: number; success: boolean; errorCode: string | null; tokens: number; workflowRunId: string | null }[];
}

export interface InsightsService {
  dashboard(orgId: string): Promise<DashboardView>;
  usage(orgId: string, days: number): Promise<UsageReport>;
  updateWeights(orgId: string, actorId: string, w: { cost: number; delivery: number; paymentTerm: number; performance: number }): Promise<void>;
  weights(orgId: string): Promise<{ cost: number; delivery: number; paymentTerm: number; performance: number }>;
}

export function prismaInsightsService(prisma: PrismaClient): InsightsService {
  return {
    async dashboard(orgId) {
      const [byStatus, activeSuppliers, poAgg, poCount, usageAgg, runs, orders] = await Promise.all([
        prisma.purchaseRequest.groupBy({ by: ["status"], where: { organizationId: orgId }, _count: { _all: true } }),
        prisma.supplier.count({ where: { organizationId: orgId, isActive: true } }),
        prisma.purchaseOrder.aggregate({ where: { organizationId: orgId, status: "ISSUED" }, _sum: { total: true } }),
        prisma.purchaseOrder.count({ where: { organizationId: orgId, status: "ISSUED" } }),
        prisma.aiUsageLog.aggregate({
          where: { organizationId: orgId },
          _count: { _all: true },
          _sum: { promptTokens: true, completionTokens: true, estimatedCostUsd: true },
        }),
        prisma.workflowRun.groupBy({ by: ["status"], where: { organizationId: orgId }, _count: { _all: true } }),
        prisma.purchaseOrder.findMany({
          where: { organizationId: orgId, status: "ISSUED" },
          select: { total: true, purchaseRequest: { select: { quotations: { select: { total: true } } } } },
        }),
      ]);

      // Savings: for each issued PO, highest quotation received minus the amount ordered.
      const estimatedSavings = orders.reduce((sum, o) => {
        const totals = o.purchaseRequest.quotations.map((q) => Number(q.total ?? 0));
        return sum + Math.max(0, Math.max(...totals, Number(o.total)) - Number(o.total));
      }, 0);

      // Automated processing time: from extraction start to policy check end (human wait excluded).
      const stages = await prisma.workflowStage.findMany({
        where: { workflowRun: { organizationId: orgId }, name: { in: ["extract", "policy_check"] }, status: "SUCCEEDED" },
        select: { workflowRunId: true, name: true, startedAt: true, finishedAt: true },
      });
      const durations: number[] = [];
      const byRun = new Map<string, { start?: Date; end?: Date }>();
      for (const s of stages) {
        const e = byRun.get(s.workflowRunId) ?? {};
        if (s.name === "extract" && s.startedAt) e.start = s.startedAt;
        if (s.name === "policy_check" && s.finishedAt) e.end = s.finishedAt;
        byRun.set(s.workflowRunId, e);
      }
      for (const e of byRun.values()) if (e.start && e.end) durations.push(e.end.getTime() - e.start.getTime());

      const statusCounts = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all]));
      const prompt = usageAgg._sum.promptTokens ?? 0;
      const completion = usageAgg._sum.completionTokens ?? 0;
      return {
        totalPurchaseRequests: byStatus.reduce((n, s) => n + s._count._all, 0),
        purchaseRequestsByStatus: statusCounts,
        activeSuppliers,
        pendingApprovals: statusCounts.AWAITING_APPROVAL ?? 0,
        approvedPurchaseOrders: poCount,
        totalProcurementExpenses: Number(poAgg._sum.total ?? 0),
        estimatedSavings: Math.round(estimatedSavings * 100) / 100,
        aiRequests: usageAgg._count._all,
        tokenConsumption: { prompt, completion, total: prompt + completion },
        estimatedAiCostUsd: Number(usageAgg._sum.estimatedCostUsd ?? 0),
        averageProcessingMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
        workflowRuns: Object.fromEntries(runs.map((r) => [r.status, r._count._all])),
      };
    },

    async usage(orgId, days) {
      const since = new Date(Date.now() - days * 86_400_000);
      const where = { organizationId: orgId, createdAt: { gte: since } };
      const [grouped, failures, recent] = await Promise.all([
        prisma.aiUsageLog.groupBy({
          by: ["agent", "model", "success"],
          where,
          _count: { _all: true },
          _sum: { promptTokens: true, completionTokens: true, estimatedCostUsd: true },
          _avg: { latencyMs: true },
        }),
        prisma.aiUsageLog.groupBy({ by: ["errorCode"], where: { ...where, success: false }, _count: { _all: true } }),
        prisma.aiUsageLog.findMany({ where, orderBy: { createdAt: "desc" }, take: 50 }),
      ]);
      const merged = new Map<string, UsageReport["byAgent"][number] & { latencyWeighted: number }>();
      for (const g of grouped) {
        const key = `${g.agent}|${g.model}`;
        const m = merged.get(key) ?? { agent: g.agent, model: g.model, calls: 0, failures: 0, promptTokens: 0, completionTokens: 0, costUsd: 0, avgLatencyMs: 0, latencyWeighted: 0 };
        m.calls += g._count._all;
        if (!g.success) m.failures += g._count._all;
        m.promptTokens += g._sum.promptTokens ?? 0;
        m.completionTokens += g._sum.completionTokens ?? 0;
        m.costUsd += Number(g._sum.estimatedCostUsd ?? 0);
        m.latencyWeighted += (g._avg.latencyMs ?? 0) * g._count._all;
        merged.set(key, m);
      }
      return {
        since: since.toISOString(),
        byAgent: [...merged.values()].map(({ latencyWeighted, ...m }) => ({ ...m, avgLatencyMs: Math.round(latencyWeighted / Math.max(1, m.calls)) })),
        failuresByCode: Object.fromEntries(failures.map((f) => [f.errorCode ?? "UNKNOWN", f._count._all])),
        recent: recent.map((r) => ({
          at: r.createdAt.toISOString(),
          agent: r.agent,
          model: r.model,
          latencyMs: r.latencyMs,
          success: r.success,
          errorCode: r.errorCode,
          tokens: r.promptTokens + r.completionTokens,
          workflowRunId: r.workflowRunId,
        })),
      };
    },

    async weights(orgId) {
      const o = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
      return { cost: o.weightCost, delivery: o.weightDelivery, paymentTerm: o.weightPaymentTerm, performance: o.weightPerformance };
    },

    async updateWeights(orgId, actorId, w) {
      if (Math.abs(w.cost + w.delivery + w.paymentTerm + w.performance - 1) > 0.001) throw new HttpError(400, "BAD_REQUEST", "Weights must add up to 1");
      await prisma.organization.update({
        where: { id: orgId },
        data: { weightCost: w.cost, weightDelivery: w.delivery, weightPaymentTerm: w.paymentTerm, weightPerformance: w.performance },
      });
      await prisma.auditLog.create({ data: { organizationId: orgId, actorId, action: "settings.weights_updated", entityType: "Organization", entityId: orgId, details: w } });
    },
  };
}
