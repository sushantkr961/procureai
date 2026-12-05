import { can, type ConfirmPurchaseOrderInput, type Role, type WorkflowDecisionInput } from "@procureai/shared";
import { forbidden, HttpError, notFound } from "../lib/errors";
import type { ComparisonResult } from "../agents/comparison";
import type { PolicyRetriever } from "../rag/store";
import type { PendingActionRecord, ProcurementData, RunRecord, StageRecord } from "./data";
import type { JobQueue } from "./queue";
import { decidePendingAction } from "./tools";

export interface Actor {
  id: string;
  role: Role;
}

export interface WorkflowView extends RunRecord {
  stages: StageRecord[];
  pendingAction: PendingActionRecord | null;
  /** What the caller can do right now; the UI shows only these buttons. */
  allowedActions: ("decide" | "confirm_po" | "retry")[];
}

export interface WorkflowService {
  start(orgId: string, actor: Actor, prId: string): Promise<WorkflowView>;
  get(orgId: string, actor: Actor, runId: string): Promise<WorkflowView>;
  listForRequest(orgId: string, actor: Actor, prId: string): Promise<RunRecord[]>;
  decide(orgId: string, actor: Actor, runId: string, input: WorkflowDecisionInput): Promise<WorkflowView>;
  confirmPurchaseOrder(orgId: string, actor: Actor, runId: string, input: ConfirmPurchaseOrderInput): Promise<WorkflowView>;
  retry(orgId: string, actor: Actor, runId: string): Promise<WorkflowView>;
}

export function workflowService(deps: { data: ProcurementData; queue: JobQueue; retriever: PolicyRetriever; roleOf: (userId: string) => Promise<Role | null> }): WorkflowService {
  const { data, queue } = deps;

  async function view(orgId: string, actor: Actor, run: RunRecord): Promise<WorkflowView> {
    const stages = await data.getStages(run.id);
    const draft = stages.find((s) => s.name === "draft_po")?.output as { pendingActionId?: string } | null;
    const pendingAction = draft?.pendingActionId ? await data.getPendingAction(orgId, draft.pendingActionId) : null;
    const waitingFor = run.status === "AWAITING_APPROVAL" ? stages.find((s) => s.status === "RUNNING")?.name : undefined;
    const pr = await data.getRequest(orgId, run.purchaseRequestId);
    const allowedActions: WorkflowView["allowedActions"] = [];
    if (waitingFor === "await_approval" && can(actor.role, "ai:approve_recommendation") && pr?.requesterId !== actor.id) allowedActions.push("decide");
    if (waitingFor === "confirm_po" && can(actor.role, "po:create")) allowedActions.push("confirm_po");
    if (run.status === "FAILED" && can(actor.role, "ai:run")) allowedActions.push("retry");
    return { ...run, stages, pendingAction, allowedActions };
  }

  async function load(orgId: string, runId: string) {
    const run = await data.getRun(orgId, runId);
    if (!run) throw notFound("Workflow not found");
    return run;
  }

  async function waitingStage(run: RunRecord) {
    if (run.status !== "AWAITING_APPROVAL") return null;
    return (await data.getStages(run.id)).find((s) => s.status === "RUNNING")?.name ?? null;
  }

  async function starterRole(run: RunRecord): Promise<Role> {
    const role = await deps.roleOf(run.startedById);
    if (!role) throw new HttpError(409, "CONFLICT", "The user who started this workflow no longer exists");
    return role;
  }

  return {
    async start(orgId, actor, prId) {
      if (!can(actor.role, "ai:run")) throw forbidden();
      const pr = await data.getRequest(orgId, prId);
      if (!pr) throw notFound("Purchase request not found");
      const active = await data.activeRun(orgId, prId);
      if (active) {
        throw new HttpError(409, "ALREADY_RUNNING", active.status === "FAILED" ? "The last workflow failed; retry it instead of starting a new one" : "A workflow for this request is already in progress");
      }
      if (pr.status !== "IN_REVIEW") throw new HttpError(409, "INVALID_STATE", "Start review on the request before running the AI workflow");
      const docs = await data.quotationDocuments(orgId, prId);
      if (docs.length === 0) throw new HttpError(409, "NO_QUOTATIONS", "Upload at least one supplier quotation first");

      const run = await data.createRun(orgId, prId, actor.id);
      await data.audit(orgId, actor.id, "workflow.started", "WorkflowRun", run.id, { purchaseRequestId: prId });
      await queue.enqueue({ kind: "run", organizationId: orgId, runId: run.id, startedByRole: actor.role });
      return view(orgId, actor, (await data.getRun(orgId, run.id))!);
    },

    async get(orgId, actor, runId) {
      return view(orgId, actor, await load(orgId, runId));
    },

    async listForRequest(orgId, _actor, prId) {
      if (!(await data.getRequest(orgId, prId))) throw notFound("Purchase request not found");
      return data.listRuns(orgId, prId);
    },

    async decide(orgId, actor, runId, input) {
      if (!can(actor.role, "ai:approve_recommendation")) throw forbidden("Only approvers can decide");
      const run = await load(orgId, runId);
      if ((await waitingStage(run)) !== "await_approval") throw new HttpError(409, "NOT_WAITING", "This workflow is not waiting for an approval decision");
      const pr = (await data.getRequest(orgId, run.purchaseRequestId))!;
      if (pr.requesterId === actor.id) throw new HttpError(403, "SEGREGATION_OF_DUTIES", "You cannot approve your own request");

      const recommended = (run.recommendation as ComparisonResult | null)?.recommended?.quotationId ?? null;
      let selected: string | null = null;
      let overrodeAi = false;
      if (input.decision === "approve") {
        selected = input.selectedQuotationId ?? recommended;
        if (!selected) throw new HttpError(400, "BAD_REQUEST", "Select a quotation to approve");
        const facts = await data.quotationFacts(orgId, pr.id, pr.items.length);
        if (!facts.some((f) => f.quotationId === selected && f.total != null)) throw notFound("Quotation not found for this request");
        overrodeAi = selected !== recommended;
        if (overrodeAi && !input.comment?.trim()) {
          throw new HttpError(400, "COMMENT_REQUIRED", "Explain why you are choosing a different quotation than recommended");
        }
      }

      await queue.enqueue({
        kind: "run",
        organizationId: orgId,
        runId,
        startedByRole: await starterRole(run),
        resume: { decision: input.decision, approverId: actor.id, comment: input.comment ?? null, selectedQuotationId: selected, overrodeAi },
      });
      return view(orgId, actor, await load(orgId, runId));
    },

    async confirmPurchaseOrder(orgId, actor, runId, input) {
      if (!can(actor.role, "po:create")) throw forbidden("Only procurement managers can confirm purchase orders");
      const run = await load(orgId, runId);
      if ((await waitingStage(run)) !== "confirm_po") throw new HttpError(409, "NOT_WAITING", "This workflow is not waiting for purchase order confirmation");
      const draft = (await data.getStages(run.id)).find((s) => s.name === "draft_po")?.output as { pendingActionId: string };

      // The tool layer re-checks permission and executes exactly once.
      const { result } = await decidePendingAction({ data, retriever: deps.retriever }, { organizationId: orgId, actor, workflowRunId: runId }, draft.pendingActionId, {
        confirm: input.confirm,
        comment: input.comment ?? null,
      });
      const po = result as { number: string } | null;
      await queue.enqueue({
        kind: "run",
        organizationId: orgId,
        runId,
        startedByRole: await starterRole(run),
        resume: { confirmed: input.confirm, actorId: actor.id, purchaseOrderNumber: po?.number ?? null },
      });
      return view(orgId, actor, await load(orgId, runId));
    },

    async retry(orgId, actor, runId) {
      if (!can(actor.role, "ai:run")) throw forbidden();
      const run = await load(orgId, runId);
      if (run.status !== "FAILED") throw new HttpError(409, "NOT_FAILED", "Only failed workflows can be retried");
      await data.updateRun(run.id, { status: "QUEUED", error: null });
      await data.audit(orgId, actor.id, "workflow.retried", "WorkflowRun", run.id);
      await queue.enqueue({ kind: "run", organizationId: orgId, runId, startedByRole: await starterRole(run) });
      return view(orgId, actor, await load(orgId, runId));
    },
  };
}
