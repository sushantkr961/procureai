import { Router, type Router as ExpressRouter } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { requirePermission, tenantId } from "../../auth/middleware";
import { notFound } from "../../lib/errors";
import { asyncHandler, PaginationSchema, parse } from "../../lib/http";

const QuerySchema = z.object({ status: z.enum(["DRAFT", "ISSUED", "CANCELLED"]).optional() });
const IdSchema = z.object({ id: z.string().min(1).max(64) });

export interface PurchaseOrderService {
  list(orgId: string, q: { status?: "DRAFT" | "ISSUED" | "CANCELLED" }, page: number, pageSize: number): Promise<unknown>;
  get(orgId: string, id: string): Promise<unknown>;
}

export function prismaPurchaseOrderService(prisma: PrismaClient): PurchaseOrderService {
  const include = {
    supplier: { select: { id: true, name: true } },
    purchaseRequest: { select: { id: true, number: true, title: true, department: true } },
  } as const;
  return {
    async list(orgId, q, page, pageSize) {
      const where = { organizationId: orgId, ...(q.status && { status: q.status }) };
      const [rows, total] = await Promise.all([
        prisma.purchaseOrder.findMany({ where, include, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
        prisma.purchaseOrder.count({ where }),
      ]);
      return {
        items: rows.map((p) => ({ id: p.id, number: p.number, status: p.status, total: Number(p.total), currency: p.currency, supplier: p.supplier, purchaseRequest: p.purchaseRequest, createdAt: p.createdAt.toISOString() })),
        page,
        pageSize,
        total,
      };
    },
    async get(orgId, id) {
      const p = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: orgId }, include });
      if (!p) throw notFound("Purchase order not found");
      // The snapshot is the frozen record of what was approved. Orders created by
      // the workflow store the approver's comment but not their name, so add the
      // approvals recorded before the order was created (later ones are ignored).
      let snapshot = (p.snapshot ?? {}) as Record<string, unknown>;
      if (!Array.isArray(snapshot.approvals)) {
        const approvals = await prisma.approval.findMany({
          where: { organizationId: orgId, purchaseRequestId: p.purchaseRequestId, createdAt: { lte: p.createdAt } },
          include: { approver: { select: { name: true } } },
          orderBy: { createdAt: "asc" },
        });
        snapshot = {
          ...snapshot,
          approvals: approvals.map((a) => ({ approver: a.approver.name, decision: a.decision, at: a.createdAt.toISOString(), overrodeAi: a.overrodeAi })),
        };
      }
      return { id: p.id, number: p.number, status: p.status, total: Number(p.total), currency: p.currency, supplier: p.supplier, purchaseRequest: p.purchaseRequest, snapshot, createdAt: p.createdAt.toISOString() };
    },
  };
}

export function purchaseOrderRouter(service: PurchaseOrderService): ExpressRouter {
  const router = Router();
  router.get(
    "/",
    requirePermission("po:view"),
    asyncHandler(async (req, res) => {
      const { page, pageSize } = parse(PaginationSchema, req.query);
      res.json(await service.list(tenantId(req), parse(QuerySchema, req.query), page, pageSize));
    }),
  );
  router.get(
    "/:id",
    requirePermission("po:view"),
    asyncHandler(async (req, res) => {
      res.json(await service.get(tenantId(req), parse(IdSchema, req.params).id));
    }),
  );
  return router;
}
