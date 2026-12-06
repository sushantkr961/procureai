import { Router, type Router as ExpressRouter } from "express";
import type { PrismaClient } from "@prisma/client";
import { requirePermission } from "../../auth/middleware";
import { asyncHandler } from "../../lib/http";

/**
 * What the Super Admin sees: every organization with counts only.
 * The platform admin has no organization, so tenantId() refuses every
 * business route; this view never returns a request, quotation or document.
 */
export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  users: number;
  activeUsers: number;
  suppliers: number;
  purchaseRequests: number;
  purchaseOrders: number;
  aiCalls30d: number;
  aiFailures30d: number;
}

export interface PlatformService {
  organizations(): Promise<OrganizationSummary[]>;
}

export function prismaPlatformService(prisma: PrismaClient): PlatformService {
  return {
    async organizations() {
      const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      const [orgs, active, aiCalls, aiFailures] = await Promise.all([
        prisma.organization.findMany({
          orderBy: { name: "asc" },
          include: { _count: { select: { users: true, suppliers: true, purchaseRequests: true, purchaseOrders: true } } },
        }),
        prisma.user.groupBy({ by: ["organizationId"], where: { isActive: true, organizationId: { not: null } }, _count: { _all: true } }),
        prisma.aiUsageLog.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
        prisma.aiUsageLog.groupBy({ by: ["organizationId"], where: { createdAt: { gte: since }, success: false }, _count: { _all: true } }),
      ]);
      const countFor = (rows: { organizationId: string | null; _count: { _all: number } }[], id: string) =>
        rows.find((r) => r.organizationId === id)?._count._all ?? 0;
      return orgs.map((o) => ({
        id: o.id,
        name: o.name,
        slug: o.slug,
        createdAt: o.createdAt.toISOString(),
        users: o._count.users,
        activeUsers: countFor(active, o.id),
        suppliers: o._count.suppliers,
        purchaseRequests: o._count.purchaseRequests,
        purchaseOrders: o._count.purchaseOrders,
        aiCalls30d: countFor(aiCalls, o.id),
        aiFailures30d: countFor(aiFailures, o.id),
      }));
    },
  };
}

export function platformRouter(service: PlatformService): ExpressRouter {
  const router = Router();
  router.get(
    "/organizations",
    requirePermission("org:manage"),
    asyncHandler(async (_req, res) => {
      res.json({ organizations: await service.organizations() });
    }),
  );
  return router;
}
