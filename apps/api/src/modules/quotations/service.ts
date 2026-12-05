import { Prisma, type PrismaClient } from "@prisma/client";
import { can, type QuotationCorrectionInput, type Role } from "@procureai/shared";
import { forbidden, HttpError, notFound } from "../../lib/errors";
import { computeTotals } from "./pricing";

export interface QuotationView {
  id: string;
  supplier: { id: string; name: string };
  document: { id: string; title: string } | null;
  reference: string | null;
  subtotal: number | null;
  taxAmount: number | null;
  total: number | null;
  deliveryDays: number | null;
  paymentTerms: string | null;
  advancePaymentPercent: number | null;
  warrantyMonths: number | null;
  validUntil: string | null;
  conditions: string[];
  issues: string[];
  suspiciousContent: boolean;
  isVerified: boolean;
  items: { name: string; quantity: number; unit: string; unitPrice: number; taxRate: number }[];
}

export interface QuotationService {
  listForRequest(orgId: string, actor: { id: string; role: Role }, prId: string): Promise<QuotationView[]>;
  correct(orgId: string, actor: { id: string; role: Role }, quotationId: string, input: QuotationCorrectionInput): Promise<QuotationView>;
}

const include = { supplier: { select: { id: true, name: true } }, document: { select: { id: true, title: true } }, items: true } as const;
type Row = Prisma.QuotationGetPayload<{ include: typeof include }>;
const n = (d: Prisma.Decimal | null) => (d == null ? null : Number(d));

const toView = (q: Row): QuotationView => ({
  id: q.id,
  supplier: q.supplier,
  document: q.document,
  reference: q.reference,
  subtotal: n(q.subtotal),
  taxAmount: n(q.taxAmount),
  total: n(q.total),
  deliveryDays: q.deliveryDays,
  paymentTerms: q.paymentTerms,
  advancePaymentPercent: q.advancePaymentPercent,
  warrantyMonths: q.warrantyMonths,
  validUntil: q.validUntil?.toISOString() ?? null,
  conditions: q.conditions,
  issues: q.extractionIssues,
  suspiciousContent: q.suspiciousContent,
  isVerified: q.isVerified,
  items: q.items.map((i) => ({ name: i.name, quantity: Number(i.quantity), unit: i.unit, unitPrice: Number(i.unitPrice), taxRate: Number(i.taxRate) })),
});

export function prismaQuotationService(prisma: PrismaClient): QuotationService {
  return {
    async listForRequest(orgId, actor, prId) {
      if (!can(actor.role, "pr:view_all")) throw forbidden();
      const pr = await prisma.purchaseRequest.findFirst({ where: { id: prId, organizationId: orgId } });
      if (!pr) throw notFound("Purchase request not found");
      const rows = await prisma.quotation.findMany({ where: { organizationId: orgId, purchaseRequestId: prId }, include, orderBy: { createdAt: "asc" } });
      return rows.map(toView);
    },

    /** A reviewer corrects extracted data; totals are recomputed and the quotation is marked verified. */
    async correct(orgId, actor, quotationId, input) {
      if (!can(actor.role, "supplier:manage")) throw forbidden("Only procurement can correct quotations");
      const q = await prisma.quotation.findFirst({ where: { id: quotationId, organizationId: orgId }, include: { purchaseRequest: true, items: true } });
      if (!q) throw notFound("Quotation not found");
      if (["APPROVED", "ORDERED"].includes(q.purchaseRequest.status)) {
        throw new HttpError(409, "LOCKED", "Quotations cannot be changed after approval");
      }
      const items = input.items ?? q.items.map((i) => ({ name: i.name, quantity: Number(i.quantity), unit: i.unit, unitPrice: Number(i.unitPrice), taxRate: Number(i.taxRate) }));
      const totals = computeTotals(items);

      const updated = await prisma.$transaction(async (tx) => {
        if (input.items) {
          await tx.quotationItem.deleteMany({ where: { quotationId } });
          await tx.quotationItem.createMany({
            data: input.items.map((i) => ({ quotationId, name: i.name, quantity: new Prisma.Decimal(i.quantity), unit: i.unit, unitPrice: new Prisma.Decimal(i.unitPrice), taxRate: new Prisma.Decimal(i.taxRate) })),
          });
        }
        const row = await tx.quotation.update({
          where: { id: quotationId },
          data: {
            subtotal: new Prisma.Decimal(totals.subtotal),
            taxAmount: new Prisma.Decimal(totals.taxAmount),
            total: new Prisma.Decimal(totals.total),
            ...(input.deliveryDays !== undefined && { deliveryDays: input.deliveryDays }),
            ...(input.paymentTerms !== undefined && { paymentTerms: input.paymentTerms }),
            ...(input.advancePaymentPercent !== undefined && { advancePaymentPercent: input.advancePaymentPercent }),
            ...(input.warrantyMonths !== undefined && { warrantyMonths: input.warrantyMonths }),
            isVerified: true,
          },
          include,
        });
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorId: actor.id,
            action: "quotation.corrected",
            entityType: "Quotation",
            entityId: quotationId,
            details: {
              comment: input.comment,
              fields: Object.keys(input).filter((k) => k !== "comment"),
              previousTotal: n(q.total),
              newTotal: totals.total,
              previousIssues: q.extractionIssues,
            },
          },
        });
        return row;
      });
      return toView(updated);
    },
  };
}
