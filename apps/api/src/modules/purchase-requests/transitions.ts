import type { PurchaseRequestAction, PurchaseRequestStatus, Role } from "@procureai/shared";

/**
 * The purchase-request lifecycle as a pure function, so every rule is
 * unit-tested without a database.
 *
 *   DRAFT ──submit──▶ SUBMITTED ──start_review──▶ IN_REVIEW ──send_for_approval──▶ AWAITING_APPROVAL
 *                         │                          │                                 │
 *                         └────────reject────────────┴──────────▶ REJECTED ◀──reject────┤
 *                                                    ▲                                  │
 *                                                    └────────request_changes───────────┤
 *                                                                                       └─approve─▶ APPROVED ─(PO created)─▶ ORDERED
 *   REJECTED ──revise──▶ DRAFT   (requester reworks and resubmits)
 */

interface Rule {
  from: PurchaseRequestStatus[];
  to: PurchaseRequestStatus;
  roles: Role[];
  /** Only the person who raised the request may do this. */
  requesterOnly?: boolean;
  /** The person who raised the request may NOT do this (segregation of duties). */
  notRequester?: boolean;
  /** A comment explaining the decision is mandatory. */
  commentRequired?: boolean;
}

export const RULES: Record<PurchaseRequestAction, Rule> = {
  submit: {
    from: ["DRAFT"],
    to: "SUBMITTED",
    roles: ["EMPLOYEE", "PROCUREMENT_MANAGER", "ORG_ADMIN"],
    requesterOnly: true,
  },
  start_review: { from: ["SUBMITTED"], to: "IN_REVIEW", roles: ["PROCUREMENT_MANAGER"] },
  send_for_approval: { from: ["IN_REVIEW"], to: "AWAITING_APPROVAL", roles: ["PROCUREMENT_MANAGER"] },
  approve: { from: ["AWAITING_APPROVAL"], to: "APPROVED", roles: ["APPROVER"], notRequester: true },
  reject: {
    from: ["SUBMITTED", "IN_REVIEW", "AWAITING_APPROVAL"],
    to: "REJECTED",
    roles: ["PROCUREMENT_MANAGER", "APPROVER"],
    notRequester: true,
    commentRequired: true,
  },
  request_changes: {
    from: ["AWAITING_APPROVAL"],
    to: "IN_REVIEW",
    roles: ["APPROVER"],
    notRequester: true,
    commentRequired: true,
  },
  revise: {
    from: ["REJECTED"],
    to: "DRAFT",
    roles: ["EMPLOYEE", "PROCUREMENT_MANAGER", "ORG_ADMIN"],
    requesterOnly: true,
  },
};

export interface TransitionContext {
  action: PurchaseRequestAction;
  current: PurchaseRequestStatus;
  actor: { id: string; role: Role };
  requesterId: string;
  comment?: string;
}

export type TransitionResult =
  | { ok: true; next: PurchaseRequestStatus }
  | { ok: false; status: 403 | 409 | 400; code: string; message: string };

/** "send_for_approval" → "send for approval"; "AWAITING_APPROVAL" → "awaiting approval". */
const words = (s: string) => s.replaceAll("_", " ").toLowerCase();

export function decideTransition(ctx: TransitionContext): TransitionResult {
  const rule = RULES[ctx.action];
  const isRequester = ctx.actor.id === ctx.requesterId;

  if (!rule.roles.includes(ctx.actor.role)) {
    return { ok: false, status: 403, code: "FORBIDDEN", message: `Your role cannot ${words(ctx.action)}` };
  }
  if (rule.requesterOnly && !isRequester) {
    return { ok: false, status: 403, code: "FORBIDDEN", message: "Only the requester can do this" };
  }
  if (rule.notRequester && isRequester) {
    return {
      ok: false,
      status: 403,
      code: "SEGREGATION_OF_DUTIES",
      message: "You cannot approve or reject your own request",
    };
  }
  if (!rule.from.includes(ctx.current)) {
    return {
      ok: false,
      status: 409,
      code: "INVALID_TRANSITION",
      message: `Cannot ${words(ctx.action)} a request that is ${words(ctx.current)}`,
    };
  }
  if (rule.commentRequired && !ctx.comment?.trim()) {
    return { ok: false, status: 400, code: "COMMENT_REQUIRED", message: "A comment is required for this decision" };
  }
  return { ok: true, next: rule.to };
}

/** Actions the given user can take right now; used by the UI to show buttons. */
export function availableActions(
  current: PurchaseRequestStatus,
  actor: { id: string; role: Role },
  requesterId: string,
): PurchaseRequestAction[] {
  return (Object.keys(RULES) as PurchaseRequestAction[]).filter((action) => {
    const r = decideTransition({ action, current, actor, requesterId, comment: "x" });
    return r.ok;
  });
}
