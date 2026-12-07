/**
 * Every lifecycle action × every status × every role, for the requester and
 * for someone else. The expected outcome is written independently of RULES.
 */
import { describe, expect, it } from "vitest";
import { PR_ACTIONS, PR_STATUSES, ROLES, type PurchaseRequestAction, type PurchaseRequestStatus, type Role } from "@procureai/shared";
import { availableActions, decideTransition } from "../modules/purchase-requests/transitions";

type Who = "requester" | "other";

/** The only combinations that may succeed (with a comment). */
const ALLOWED: { action: PurchaseRequestAction; from: PurchaseRequestStatus[]; roles: Role[]; who: Who[]; to: PurchaseRequestStatus }[] = [
  { action: "submit", from: ["DRAFT"], roles: ["EMPLOYEE", "PROCUREMENT_MANAGER", "ORG_ADMIN"], who: ["requester"], to: "SUBMITTED" },
  { action: "start_review", from: ["SUBMITTED"], roles: ["PROCUREMENT_MANAGER"], who: ["requester", "other"], to: "IN_REVIEW" },
  { action: "send_for_approval", from: ["IN_REVIEW"], roles: ["PROCUREMENT_MANAGER"], who: ["requester", "other"], to: "AWAITING_APPROVAL" },
  { action: "approve", from: ["AWAITING_APPROVAL"], roles: ["APPROVER"], who: ["other"], to: "APPROVED" },
  { action: "reject", from: ["SUBMITTED", "IN_REVIEW", "AWAITING_APPROVAL"], roles: ["PROCUREMENT_MANAGER", "APPROVER"], who: ["other"], to: "REJECTED" },
  { action: "request_changes", from: ["AWAITING_APPROVAL"], roles: ["APPROVER"], who: ["other"], to: "IN_REVIEW" },
  { action: "revise", from: ["REJECTED"], roles: ["EMPLOYEE", "PROCUREMENT_MANAGER", "ORG_ADMIN"], who: ["requester"], to: "DRAFT" },
];

const expectedFor = (action: PurchaseRequestAction, from: PurchaseRequestStatus, role: Role, who: Who) =>
  ALLOWED.find((a) => a.action === action && a.from.includes(from) && a.roles.includes(role) && a.who.includes(who));

describe("lifecycle matrix", () => {
  let checked = 0;
  for (const action of PR_ACTIONS) {
    for (const from of PR_STATUSES) {
      for (const role of ROLES) {
        for (const who of ["requester", "other"] as Who[]) {
          const want = expectedFor(action, from, role, who);
          it(`${action} on ${from} by ${role} (${who}) → ${want ? want.to : "refused"}`, () => {
            checked++;
            const r = decideTransition({ action, current: from, actor: { id: "me", role }, requesterId: who === "requester" ? "me" : "someone", comment: "reason" });
            if (want) expect(r).toEqual({ ok: true, next: want.to });
            else expect(r.ok).toBe(false);
          });
        }
      }
    }
  }
  it("covered every combination", () => {
    expect(checked).toBe(PR_ACTIONS.length * PR_STATUSES.length * ROLES.length * 2);
  });
});

describe("lifecycle edge cases", () => {
  const approver = { id: "a", role: "APPROVER" as const };

  it("a comment of only spaces does not count", () => {
    const r = decideTransition({ action: "reject", current: "AWAITING_APPROVAL", actor: approver, requesterId: "x", comment: "   \n\t " });
    expect(r).toMatchObject({ ok: false, status: 400, code: "COMMENT_REQUIRED" });
  });

  it("approval itself needs no comment", () => {
    expect(decideTransition({ action: "approve", current: "AWAITING_APPROVAL", actor: approver, requesterId: "x" })).toEqual({ ok: true, next: "APPROVED" });
  });

  it("the role check comes before the status check (no state is revealed to a forbidden role)", () => {
    const r = decideTransition({ action: "approve", current: "DRAFT", actor: { id: "e", role: "EMPLOYEE" }, requesterId: "x", comment: "c" });
    expect(r).toMatchObject({ ok: false, status: 403 });
  });

  it("wrong status gives 409, not 403, for an allowed role", () => {
    const r = decideTransition({ action: "approve", current: "SUBMITTED", actor: approver, requesterId: "x", comment: "c" });
    expect(r).toMatchObject({ ok: false, status: 409, code: "INVALID_TRANSITION" });
  });

  it("messages read as plain words, without underscores", () => {
    const r = decideTransition({ action: "send_for_approval", current: "DRAFT", actor: { id: "m", role: "PROCUREMENT_MANAGER" }, requesterId: "x" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).not.toContain("_");
  });

  it("ORDERED and APPROVED requests offer no actions to anyone", () => {
    for (const status of ["ORDERED", "APPROVED"] as const) {
      for (const role of ROLES) {
        expect(availableActions(status, { id: "me", role }, "me")).toEqual([]);
        expect(availableActions(status, { id: "me", role }, "someone")).toEqual([]);
      }
    }
  });

  it("the buttons shown always match what the server would allow", () => {
    for (const from of PR_STATUSES) for (const role of ROLES) for (const requesterId of ["me", "other"]) {
      for (const action of availableActions(from, { id: "me", role }, requesterId)) {
        expect(decideTransition({ action, current: from, actor: { id: "me", role }, requesterId, comment: "x" }).ok).toBe(true);
      }
    }
  });
});
