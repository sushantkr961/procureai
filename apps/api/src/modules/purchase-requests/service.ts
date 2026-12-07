import { Prisma, type PrismaClient } from "@prisma/client";
import {
  can,
  type PurchaseRequestAction,
  type PurchaseRequestInput,
  type PurchaseRequestQuery,
  type PurchaseRequestStatus,
  type PurchaseRequestUpdate,
  type Role,
  type TransitionInput,
} from "@procureai/shared";
import { forbidden, HttpError, notFound } from "../../lib/errors";
import type { Page } from "../../lib/http";
import { availableActions, decideTransition } from "./transitions";

export interface Actor {
  id: string;
  role: Role;
}

export interface PurchaseRequestSummary {
  id: string;
  number: string;
  title: string;
  department: string;
  priority: string;
  status: PurchaseRequestStatus;
  estimatedBudget: number;
  expectedDeliveryDate: string | null;
  requester: { id: string; name: string };
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseRequestDetail extends PurchaseRequestSummary {
  justification: string | null;
  submittedAt: string | null;
  items: {
    id: string;
    name: string;
    quantity: number;
    unit: string;
    estimatedUnitPrice: number | null;
    specification: string | null;
  }[];
  approvals: {
    id: string;
    decision: string;
    comment: string | null;
    approver: { id: string; name: string };
    createdAt: string;
  }[];
  quotationCount: number;
  availableActions: PurchaseRequestAction[];
}

export interface PurchaseRequestService {
  list(orgId: string, viewer: Actor, query: PurchaseRequestQuery, page: number, pageSize: number): Promise<Page<PurchaseRequestSummary>>;
  get(orgId: string, viewer: Actor, id: string): Promise<PurchaseRequestDetail>;
  create(orgId: string, actor: Actor, input: PurchaseRequestInput): Promise<PurchaseRequestDetail>;
  update(orgId: string, actor: Actor, id: string, input: PurchaseRequestUpdate): Promise<PurchaseRequestDetail>;
  transition(orgId: string, actor: Actor, id: string, input: TransitionInput): Promise<PurchaseRequestDetail>;
}

const summaryInclude = {
  requester: { select: { id: true, name: true } },
  _count: { select: { items: true } },
} satisfies Prisma.PurchaseRequestInclude;

const detailInclude = {
  requester: { select: { id: true, name: true } },
  items: true,
  approvals: { include: { approver: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } },
  _count: { select: { items: true, quotations: true } },
} satisfies Prisma.PurchaseRequestInclude;

type SummaryRow = Prisma.PurchaseRequestGetPayload<{ include: typeof summaryInclude }>;
type DetailRow = Prisma.PurchaseRequestGetPayload<{ include: typeof detailInclude }>;

const num = (d: Prisma.Decimal | null): number | null => (d == null ? null : Number(d));

function toSummary(pr: SummaryRow): PurchaseRequestSummary {
  return {
    id: pr.id,
    number: pr.number,
    title: pr.title,
    department: pr.department,
    priority: pr.priority,
    status: pr.status,
    estimatedBudget: Number(pr.estimatedBudget),
    expectedDeliveryDate: pr.expectedDeliveryDate?.toISOString() ?? null,
    requester: pr.requester,
    itemCount: pr._count.items,
    createdAt: pr.createdAt.toISOString(),
    updatedAt: pr.updatedAt.toISOString(),
  };
}

function toDetail(pr: DetailRow, viewer: Actor): PurchaseRequestDetail {
  return {
    ...toSummary(pr),
    justification: pr.justification,
    submittedAt: pr.submittedAt?.toISOString() ?? null,
    items: pr.items.map((i) => ({
      id: i.id,
      name: i.name,
      quantity: Number(i.quantity),
      unit: i.unit,
      estimatedUnitPrice: num(i.estimatedUnitPrice),
      specification: i.specification,
    })),
    approvals: pr.approvals.map((a) => ({
      id: a.id,
      decision: a.decision,
      comment: a.comment,
      approver: a.approver,
      createdAt: a.createdAt.toISOString(),
    })),
    quotationCount: pr._count.quotations,
    availableActions: availableActions(pr.status, viewer, pr.requesterId),
  };
}

/** Next number like PR-2026-0042, per organization and year. */
export function nextNumber(prefix: "PR" | "PO", year: number, last: string | null): string {
  const lastSeq = last ? Number(last.split("-").pop()) : 0;
  return `${prefix}-${year}-${String((Number.isFinite(lastSeq) ? lastSeq : 0) + 1).padStart(4, "0")}`;
}

/** Which approval record (if any) a transition writes. */
const DECISION_FOR: Partial<Record<PurchaseRequestAction, "APPROVED" | "REJECTED" | "CHANGES_REQUESTED">> = {
  approve: "APPROVED",
  reject: "REJECTED",
  request_changes: "CHANGES_REQUESTED",
};

export function prismaPurchaseRequestService(prisma: PrismaClient): PurchaseRequestService {
  const canViewAll = (viewer: Actor) => can(viewer.role, "pr:view_all");

  async function loadVisible(orgId: string, viewer: Actor, id: string): Promise<DetailRow> {
    const pr = await prisma.purchaseRequest.findFirst({
      where: { id, organizationId: orgId, ...(!canViewAll(viewer) && { requesterId: viewer.id }) },
      include: detailInclude,
    });
    // Another tenant's request, or someone else's request for an employee: both are "not found".
    if (!pr) throw notFound("Purchase request not found");
    return pr;
  }

  const itemsData = (items: PurchaseRequestInput["items"]) =>
    items.map((i) => ({
      name: i.name,
      quantity: new Prisma.Decimal(i.quantity),
      unit: i.unit,
      estimatedUnitPrice: i.estimatedUnitPrice != null ? new Prisma.Decimal(i.estimatedUnitPrice) : null,
      specification: i.specification ?? null,
    }));

  return {
    async list(orgId, viewer, query, page, pageSize) {
      const onlyMine = query.mine || !canViewAll(viewer);
      const where: Prisma.PurchaseRequestWhereInput = {
        organizationId: orgId,
        ...(onlyMine && { requesterId: viewer.id }),
        ...(query.status && { status: query.status }),
        ...(query.priority && { priority: query.priority }),
        ...(query.department && { department: query.department }),
        ...(query.q && {
          OR: [
            { title: { contains: query.q, mode: "insensitive" } },
            { number: { contains: query.q, mode: "insensitive" } },
          ],
        }),
      };
      const [rows, total] = await Promise.all([
        prisma.purchaseRequest.findMany({
          where,
          include: summaryInclude,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.purchaseRequest.count({ where }),
      ]);
      return { items: rows.map(toSummary), page, pageSize, total };
    },

    async get(orgId, viewer, id) {
      return toDetail(await loadVisible(orgId, viewer, id), viewer);
    },

    async create(orgId, actor, input) {
      if (!can(actor.role, "pr:create")) throw forbidden();
      const year = new Date().getFullYear();

      // The number is unique per organization. A transaction-level advisory lock
      // per organization makes concurrent requests take numbers one at a time;
      // the retry on a duplicate stays as a safety net.
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const pr = await prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pr-number:${orgId}`}))`;
            const last = await tx.purchaseRequest.findFirst({
              where: { organizationId: orgId, number: { startsWith: `PR-${year}-` } },
              orderBy: { number: "desc" },
              select: { number: true },
            });
            const created = await tx.purchaseRequest.create({
              data: {
                organizationId: orgId,
                number: nextNumber("PR", year, last?.number ?? null),
                title: input.title,
                department: input.department,
                priority: input.priority,
                estimatedBudget: new Prisma.Decimal(input.estimatedBudget),
                expectedDeliveryDate: input.expectedDeliveryDate ?? null,
                justification: input.justification ?? null,
                requesterId: actor.id,
                items: { create: itemsData(input.items) },
              },
              include: detailInclude,
            });
            await tx.auditLog.create({
              data: { organizationId: orgId, actorId: actor.id, action: "pr.created", entityType: "PurchaseRequest", entityId: created.id },
            });
            return created;
          });
          return toDetail(pr, actor);
        } catch (err) {
          const duplicate = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
          if (!duplicate || attempt === 2) throw err;
        }
      }
      throw new HttpError(500, "INTERNAL_ERROR", "Could not allocate a request number");
    },

    async update(orgId, actor, id, input) {
      const existing = await loadVisible(orgId, actor, id);
      if (existing.requesterId !== actor.id) throw forbidden("Only the requester can edit this request");
      if (existing.status !== "DRAFT") {
        throw new HttpError(409, "NOT_EDITABLE", "Only draft requests can be edited");
      }
      const pr = await prisma.$transaction(async (tx) => {
        if (input.items) await tx.purchaseRequestItem.deleteMany({ where: { purchaseRequestId: id } });
        const updated = await tx.purchaseRequest.update({
          where: { id },
          data: {
            ...(input.title !== undefined && { title: input.title }),
            ...(input.department !== undefined && { department: input.department }),
            ...(input.priority !== undefined && { priority: input.priority }),
            ...(input.estimatedBudget !== undefined && { estimatedBudget: new Prisma.Decimal(input.estimatedBudget) }),
            ...(input.expectedDeliveryDate !== undefined && { expectedDeliveryDate: input.expectedDeliveryDate }),
            ...(input.justification !== undefined && { justification: input.justification }),
            ...(input.items && { items: { create: itemsData(input.items) } }),
          },
          include: detailInclude,
        });
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorId: actor.id,
            action: "pr.updated",
            entityType: "PurchaseRequest",
            entityId: id,
            details: { fields: Object.keys(input) },
          },
        });
        return updated;
      });
      return toDetail(pr, actor);
    },

    async transition(orgId, actor, id, input) {
      const existing = await loadVisible(orgId, actor, id);
      const decision = decideTransition({
        action: input.action,
        current: existing.status,
        actor,
        requesterId: existing.requesterId,
        comment: input.comment,
      });
      if (!decision.ok) throw new HttpError(decision.status, decision.code, decision.message);

      const pr = await prisma.$transaction(async (tx) => {
        // Conditional update: if someone else changed the status meanwhile, nothing matches.
        const { count } = await tx.purchaseRequest.updateMany({
          where: { id, organizationId: orgId, status: existing.status },
          data: {
            status: decision.next,
            ...(input.action === "submit" && { submittedAt: new Date() }),
          },
        });
        if (count === 0) throw new HttpError(409, "CONFLICT", "This request was changed by someone else; reload and try again");

        const approvalDecision = DECISION_FOR[input.action];
        if (approvalDecision) {
          await tx.approval.create({
            data: {
              organizationId: orgId,
              purchaseRequestId: id,
              approverId: actor.id,
              decision: approvalDecision,
              comment: input.comment ?? null,
            },
          });
        }
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            actorId: actor.id,
            action: `pr.${input.action}`,
            entityType: "PurchaseRequest",
            entityId: id,
            details: { from: existing.status, to: decision.next, comment: input.comment ?? null },
          },
        });
        return tx.purchaseRequest.findUniqueOrThrow({ where: { id }, include: detailInclude });
      });
      return toDetail(pr, actor);
    },
  };
}
