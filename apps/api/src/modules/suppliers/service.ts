import { Prisma, type PrismaClient } from "@prisma/client";
import type { SupplierInput, SupplierQuery, SupplierUpdate } from "@procureai/shared";
import { HttpError, notFound } from "../../lib/errors";
import type { Page } from "../../lib/http";

export interface SupplierStats {
  quotationCount: number;
  averageQuotationTotal: number | null;
  lastQuotationAt: string | null;
  purchaseOrderCount: number;
}

export interface SupplierView {
  id: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  categories: string[];
  products: string[];
  defaultPaymentTerm: string | null;
  rating: number;
  onTimeDeliveryRate: number;
  avgDeliveryDays: number | null;
  isActive: boolean;
  createdAt: string;
}

export interface SupplierDetail extends SupplierView {
  stats: SupplierStats;
  recentQuotations: {
    id: string;
    purchaseRequestId: string;
    total: number | null;
    deliveryDays: number | null;
    paymentTerms: string | null;
    createdAt: string;
  }[];
}

export interface SupplierService {
  list(orgId: string, query: SupplierQuery, page: number, pageSize: number): Promise<Page<SupplierView>>;
  get(orgId: string, id: string): Promise<SupplierDetail>;
  create(orgId: string, actorId: string, input: SupplierInput): Promise<SupplierView>;
  update(orgId: string, actorId: string, id: string, input: SupplierUpdate): Promise<SupplierView>;
  compare(orgId: string, ids: string[]): Promise<(SupplierView & { stats: SupplierStats })[]>;
}

type SupplierRow = Prisma.SupplierGetPayload<object>;

export const toSupplierView = (s: SupplierRow): SupplierView => ({
  id: s.id,
  name: s.name,
  contactName: s.contactName,
  email: s.email,
  phone: s.phone,
  address: s.address,
  categories: s.categories,
  products: s.products,
  defaultPaymentTerm: s.defaultPaymentTerm,
  rating: s.rating,
  onTimeDeliveryRate: s.onTimeDeliveryRate,
  avgDeliveryDays: s.avgDeliveryDays,
  isActive: s.isActive,
  createdAt: s.createdAt.toISOString(),
});

export function prismaSupplierService(prisma: PrismaClient): SupplierService {
  async function statsFor(orgId: string, ids: string[]): Promise<Map<string, SupplierStats>> {
    const [quotes, orders] = await Promise.all([
      prisma.quotation.groupBy({
        by: ["supplierId"],
        where: { organizationId: orgId, supplierId: { in: ids } },
        _count: { _all: true },
        _avg: { total: true },
        _max: { createdAt: true },
      }),
      prisma.purchaseOrder.groupBy({
        by: ["supplierId"],
        where: { organizationId: orgId, supplierId: { in: ids } },
        _count: { _all: true },
      }),
    ]);
    const map = new Map<string, SupplierStats>();
    for (const id of ids) {
      const q = quotes.find((x) => x.supplierId === id);
      const o = orders.find((x) => x.supplierId === id);
      map.set(id, {
        quotationCount: q?._count._all ?? 0,
        averageQuotationTotal: q?._avg.total != null ? Number(q._avg.total) : null,
        lastQuotationAt: q?._max.createdAt?.toISOString() ?? null,
        purchaseOrderCount: o?._count._all ?? 0,
      });
    }
    return map;
  }

  async function findOwned(orgId: string, id: string) {
    // organizationId in the WHERE clause: another tenant's id simply is not found.
    const supplier = await prisma.supplier.findFirst({ where: { id, organizationId: orgId } });
    if (!supplier) throw notFound("Supplier not found");
    return supplier;
  }

  function uniqueNameGuard(err: unknown): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "DUPLICATE", "A supplier with this name already exists");
    }
    throw err;
  }

  return {
    async list(orgId, query, page, pageSize) {
      const where: Prisma.SupplierWhereInput = {
        organizationId: orgId,
        ...(query.active !== undefined && { isActive: query.active }),
        ...(query.minRating !== undefined && { rating: { gte: query.minRating } }),
        ...(query.category && { categories: { has: query.category } }),
        ...(query.q && {
          OR: [
            { name: { contains: query.q, mode: "insensitive" } },
            { contactName: { contains: query.q, mode: "insensitive" } },
            { products: { has: query.q } },
          ],
        }),
      };
      const [rows, total] = await Promise.all([
        prisma.supplier.findMany({
          where,
          orderBy: { [query.sort]: query.order },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.supplier.count({ where }),
      ]);
      return { items: rows.map(toSupplierView), page, pageSize, total };
    },

    async get(orgId, id) {
      const supplier = await findOwned(orgId, id);
      const [stats, recent] = await Promise.all([
        statsFor(orgId, [id]),
        prisma.quotation.findMany({
          where: { organizationId: orgId, supplierId: id },
          orderBy: { createdAt: "desc" },
          take: 10,
        }),
      ]);
      return {
        ...toSupplierView(supplier),
        stats: stats.get(id)!,
        recentQuotations: recent.map((q) => ({
          id: q.id,
          purchaseRequestId: q.purchaseRequestId,
          total: q.total != null ? Number(q.total) : null,
          deliveryDays: q.deliveryDays,
          paymentTerms: q.paymentTerms,
          createdAt: q.createdAt.toISOString(),
        })),
      };
    },

    async create(orgId, actorId, input) {
      const supplier = await prisma.supplier
        .create({ data: { ...input, organizationId: orgId } })
        .catch(uniqueNameGuard);
      await prisma.auditLog.create({
        data: { organizationId: orgId, actorId, action: "supplier.created", entityType: "Supplier", entityId: supplier.id },
      });
      return toSupplierView(supplier);
    },

    async update(orgId, actorId, id, input) {
      await findOwned(orgId, id);
      const supplier = await prisma.supplier.update({ where: { id }, data: input }).catch(uniqueNameGuard);
      await prisma.auditLog.create({
        data: {
          organizationId: orgId,
          actorId,
          action: "supplier.updated",
          entityType: "Supplier",
          entityId: id,
          details: { fields: Object.keys(input) },
        },
      });
      return toSupplierView(supplier);
    },

    async compare(orgId, ids) {
      const suppliers = await prisma.supplier.findMany({ where: { organizationId: orgId, id: { in: ids } } });
      if (suppliers.length !== ids.length) throw notFound("One or more suppliers not found");
      const stats = await statsFor(orgId, ids);
      return ids.map((id) => {
        const s = suppliers.find((x) => x.id === id)!;
        return { ...toSupplierView(s), stats: stats.get(id)! };
      });
    },
  };
}
