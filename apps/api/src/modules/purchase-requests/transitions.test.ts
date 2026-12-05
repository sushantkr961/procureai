import { describe, expect, it } from "vitest";
import type { PurchaseRequestAction, PurchaseRequestStatus, Role } from "@procureai/shared";
import { availableActions, decideTransition } from "./transitions";
import { nextNumber } from "./service";

const employee = { id: "emp", role: "EMPLOYEE" as Role };
const manager = { id: "mgr", role: "PROCUREMENT_MANAGER" as Role };
const approver = { id: "apr", role: "APPROVER" as Role };

const run = (
  action: PurchaseRequestAction,
  current: PurchaseRequestStatus,
  actor: { id: string; role: Role },
  requesterId = "emp",
  comment?: string,
) => decideTransition({ action, current, actor, requesterId, comment });

describe("purchase request lifecycle", () => {
  it("walks the happy path from draft to approved", () => {
    expect(run("submit", "DRAFT", employee)).toEqual({ ok: true, next: "SUBMITTED" });
    expect(run("start_review", "SUBMITTED", manager)).toEqual({ ok: true, next: "IN_REVIEW" });
    expect(run("send_for_approval", "IN_REVIEW", manager)).toEqual({ ok: true, next: "AWAITING_APPROVAL" });
    expect(run("approve", "AWAITING_APPROVAL", approver)).toEqual({ ok: true, next: "APPROVED" });
  });

  it("only the requester can submit their draft", () => {
    expect(run("submit", "DRAFT", manager)).toMatchObject({ ok: false, status: 403 });
  });

  it("an employee cannot review, approve or reject", () => {
    for (const action of ["start_review", "send_for_approval", "approve", "reject"] as const) {
      expect(run(action, "AWAITING_APPROVAL", employee, "someone-else", "c")).toMatchObject({ ok: false, status: 403 });
    }
  });

  it("an approver cannot approve their own request", () => {
    const own = run("approve", "AWAITING_APPROVAL", approver, "apr");
    expect(own).toMatchObject({ ok: false, code: "SEGREGATION_OF_DUTIES" });
  });

  it("refuses to approve something that is not awaiting approval", () => {
    for (const status of ["DRAFT", "SUBMITTED", "IN_REVIEW", "APPROVED", "REJECTED", "ORDERED"] as const) {
      expect(run("approve", status, approver)).toMatchObject({ ok: false, status: 409 });
    }
  });

  it("requires a comment to reject or request changes", () => {
    expect(run("reject", "AWAITING_APPROVAL", approver)).toMatchObject({ ok: false, code: "COMMENT_REQUIRED" });
    expect(run("reject", "AWAITING_APPROVAL", approver, "emp", "Over budget")).toEqual({ ok: true, next: "REJECTED" });
    expect(run("request_changes", "AWAITING_APPROVAL", approver, "emp", "   ")).toMatchObject({ ok: false, code: "COMMENT_REQUIRED" });
    expect(run("request_changes", "AWAITING_APPROVAL", approver, "emp", "Need a 3rd quote")).toEqual({ ok: true, next: "IN_REVIEW" });
  });

  it("a rejected request can be revised back to draft by its requester", () => {
    expect(run("revise", "REJECTED", employee)).toEqual({ ok: true, next: "DRAFT" });
    expect(run("revise", "REJECTED", manager)).toMatchObject({ ok: false, status: 403 });
  });

  it("an approved or ordered request is final", () => {
    for (const action of ["submit", "start_review", "send_for_approval", "approve", "reject", "request_changes", "revise"] as const) {
      expect(run(action, "ORDERED", approver, "emp", "c").ok).toBe(false);
    }
  });

  it("lists the buttons each person should see", () => {
    expect(availableActions("DRAFT", employee, "emp")).toEqual(["submit"]);
    expect(availableActions("AWAITING_APPROVAL", approver, "emp").sort()).toEqual(["approve", "reject", "request_changes"]);
    expect(availableActions("AWAITING_APPROVAL", approver, "apr")).toEqual([]);
    expect(availableActions("SUBMITTED", manager, "emp").sort()).toEqual(["reject", "start_review"]);
  });
});

describe("document numbers", () => {
  it("starts at 0001 and increments", () => {
    expect(nextNumber("PR", 2026, null)).toBe("PR-2026-0001");
    expect(nextNumber("PR", 2026, "PR-2026-0041")).toBe("PR-2026-0042");
    expect(nextNumber("PO", 2026, "PO-2026-0009")).toBe("PO-2026-0010");
  });
});
