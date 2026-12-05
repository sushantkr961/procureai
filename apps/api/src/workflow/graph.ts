import { Annotation, Command, END, interrupt, START, StateGraph, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { Role } from "@procureai/shared";
import type { AiClient } from "../ai/client";
import { extractQuotation } from "../agents/extraction";
import { explainComparison, rankQuotations, type ComparisonResult } from "../agents/comparison";
import { checkPolicies } from "../agents/policy";
import type { PolicyRetriever } from "../rag/store";
import type { ProcurementData, StageName } from "./data";
import { callTool } from "./tools";

/**
 * The procurement workflow as a LangGraph state machine:
 *
 *   extract ─▶ compare ─▶ policy_check ─▶ await_approval ──approve──▶ draft_po ─▶ confirm_po ─▶ END
 *                                              │ reject / request changes
 *                                              └──────────────────────────────────────────────▶ END
 *
 * Two human checkpoints use LangGraph `interrupt()`: the approver's decision
 * and the procurement manager's confirmation of the purchase order.
 *
 * Every stage stores its status, attempts, output and error in WorkflowStage.
 * A stage that already SUCCEEDED returns its stored output instead of running
 * again, so a retried or resumed run never repeats completed work (or AI cost).
 */

export interface WorkflowDeps {
  data: ProcurementData;
  ai: AiClient;
  retriever: PolicyRetriever;
  /** How many documents are extracted in parallel. */
  extractionConcurrency?: number;
}

export interface ApprovalDecision {
  decision: "approve" | "reject" | "request_changes";
  approverId: string;
  comment: string | null;
  selectedQuotationId: string | null;
  overrodeAi: boolean;
}

export interface PoConfirmation {
  confirmed: boolean;
  actorId: string;
  purchaseOrderNumber: string | null;
}

const State = Annotation.Root({
  runId: Annotation<string>,
  organizationId: Annotation<string>,
  purchaseRequestId: Annotation<string>,
  startedById: Annotation<string>,
  startedByRole: Annotation<Role>,
  outcome: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
  selectedQuotationId: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
});
export type WorkflowState = typeof State.State;

export class StageError extends Error {
  constructor(message: string, public readonly retryable: boolean) {
    super(message);
    this.name = "StageError";
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { status: "fulfilled", value: await fn(items[i]!) };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function buildWorkflowGraph(deps: WorkflowDeps, checkpointer: BaseCheckpointSaver) {
  const { data, ai, retriever } = deps;

  /** Runs a stage once; later calls return the stored output. */
  async function stage<T>(runId: string, name: StageName, fn: () => Promise<T>): Promise<T> {
    const existing = (await data.getStages(runId)).find((s) => s.name === name);
    if (existing?.status === "SUCCEEDED") return existing.output as T;
    await data.saveStage(runId, name, { status: "RUNNING", attempts: (existing?.attempts ?? 0) + 1, error: null, started: true });
    try {
      const output = await fn();
      await data.saveStage(runId, name, { status: "SUCCEEDED", output, finished: true });
      return output;
    } catch (err) {
      await data.saveStage(runId, name, { status: "FAILED", error: err instanceof Error ? err.message : String(err), finished: true });
      throw err;
    }
  }

  const extract = async (s: WorkflowState) => {
    await stage(s.runId, "extract", async () => {
      const ctx = { organizationId: s.organizationId, workflowRunId: s.runId };
      const docs = await data.quotationDocuments(s.organizationId, s.purchaseRequestId);
      if (docs.length === 0) throw new StageError("No quotation documents are attached to this request", false);
      const directory = await data.supplierDirectory(s.organizationId);

      // Only documents without a quotation yet; earlier successes are kept.
      const pending = docs.filter((d) => !d.quotationId);
      const settled = await mapLimit(pending, deps.extractionConcurrency ?? 3, async (doc) => {
        const outcome = await extractQuotation(ai, ctx, doc, directory);
        const quotationId = await data.saveExtraction(s.organizationId, s.purchaseRequestId, doc.id, outcome);
        return {
          documentId: doc.id,
          title: doc.title,
          quotationId,
          supplier: outcome.matchedSupplier?.name ?? outcome.extraction.supplierName,
          total: outcome.computed?.total ?? null,
          issues: outcome.issues,
          suspicious: outcome.suspicious,
        };
      });
      const failures = settled.filter((r) => r.status === "rejected");
      if (failures.length > 0) {
        const reason = (failures[0] as PromiseRejectedResult).reason;
        throw new StageError(`${failures.length} of ${pending.length} documents failed: ${reason instanceof Error ? reason.message : reason}`, true);
      }
      return {
        processed: settled.map((r) => (r as PromiseFulfilledResult<unknown>).value),
        alreadyExtracted: docs.length - pending.length,
      };
    });
    return {};
  };

  const compare = async (s: WorkflowState) => {
    await stage(s.runId, "compare", async () => {
      const pr = await data.getRequest(s.organizationId, s.purchaseRequestId);
      if (!pr) throw new StageError("Purchase request not found", false);
      const facts = await data.quotationFacts(s.organizationId, pr.id, pr.items.length);
      const result = rankQuotations(facts, await data.weights(s.organizationId), pr.estimatedBudget);
      if (!result.recommended) throw new StageError("No eligible quotations to compare; correct the extracted data and run again", false);
      const explanation = await explainComparison(ai, { organizationId: s.organizationId, workflowRunId: s.runId }, result);
      const recommendation = { ...result, narrative: explanation.narrative, narrativeSource: explanation.source, narrativeProblems: explanation.problems };
      await data.updateRun(s.runId, { recommendation });
      return { recommendedQuotationId: result.recommended.quotationId, supplier: result.recommended.supplierName };
    });
    return {};
  };

  const policyCheck = async (s: WorkflowState) => {
    await stage(s.runId, "policy_check", async () => {
      const pr = (await data.getRequest(s.organizationId, s.purchaseRequestId))!;
      const run = (await data.getRun(s.organizationId, s.runId))!;
      const rec = (run.recommendation as ComparisonResult).recommended!;
      const facts = await data.quotationFacts(s.organizationId, pr.id, pr.items.length);
      const chosen = facts.find((f) => f.quotationId === rec.quotationId)!;
      const result = await checkPolicies(ai, { organizationId: s.organizationId, workflowRunId: s.runId }, retriever, {
        title: pr.title,
        department: pr.department,
        budget: pr.estimatedBudget,
        recommendedSupplier: rec.supplierName,
        recommendedTotal: rec.total,
        supplierRating: chosen.supplierRating,
        onTimeDeliveryRate: chosen.onTimeDeliveryRate,
        paymentTerms: chosen.paymentTerms,
        advancePaymentPercent: chosen.advancePaymentPercent,
        deliveryDays: chosen.deliveryDays,
        quotationCount: facts.filter((f) => f.total != null).length,
        requesterIsApprover: false,
      });
      await data.updateRun(s.runId, { policyFindings: result });
      return { overall: result.overall, findings: result.findings.length };
    });
    return {};
  };

  const awaitApproval = async (s: WorkflowState) => {
    const existing = (await data.getStages(s.runId)).find((x) => x.name === "await_approval");
    if (existing?.status === "SUCCEEDED") {
      const out = existing.output as { outcome: string; selectedQuotationId: string | null };
      return { outcome: out.outcome, selectedQuotationId: out.selectedQuotationId };
    }
    // Everything before interrupt() runs again on resume, so it must be idempotent.
    await data.setRequestStatus(s.organizationId, s.purchaseRequestId, "AWAITING_APPROVAL");
    await data.updateRun(s.runId, { status: "AWAITING_APPROVAL" });
    if (existing?.status !== "RUNNING") await data.saveStage(s.runId, "await_approval", { status: "RUNNING", attempts: 1, started: true });

    const d = interrupt({ type: "approval", runId: s.runId }) as ApprovalDecision;

    const decisionMap = { approve: "APPROVED", reject: "REJECTED", request_changes: "CHANGES_REQUESTED" } as const;
    await data.recordApproval({
      orgId: s.organizationId,
      prId: s.purchaseRequestId,
      runId: s.runId,
      approverId: d.approverId,
      decision: decisionMap[d.decision],
      comment: d.comment,
      selectedQuotationId: d.selectedQuotationId,
      overrodeAi: d.overrodeAi,
    });
    const nextStatus = d.decision === "approve" ? "APPROVED" : d.decision === "reject" ? "REJECTED" : "IN_REVIEW";
    await data.setRequestStatus(s.organizationId, s.purchaseRequestId, nextStatus);
    await data.audit(s.organizationId, d.approverId, `workflow.${d.decision}`, "WorkflowRun", s.runId, {
      selectedQuotationId: d.selectedQuotationId,
      overrodeAi: d.overrodeAi,
    });
    const outcome = d.decision === "approve" ? "approved" : d.decision === "reject" ? "rejected" : "changes_requested";
    await data.saveStage(s.runId, "await_approval", { status: "SUCCEEDED", output: { outcome, selectedQuotationId: d.selectedQuotationId, decision: d }, finished: true });
    return { outcome, selectedQuotationId: d.selectedQuotationId };
  };

  const draftPo = async (s: WorkflowState) => {
    await stage(s.runId, "draft_po", async () => {
      const run = (await data.getRun(s.organizationId, s.runId))!;
      const policy = run.policyFindings as { findings?: { citations: { documentTitle: string; heading: string | null }[] }[] } | null;
      const refs = [
        ...new Set(
          (policy?.findings ?? []).flatMap((f) => f.citations.map((c) => `${c.documentTitle}${c.heading ? ` › ${c.heading}` : ""}`)),
        ),
      ];
      const approval = (await data.getStages(s.runId)).find((x) => x.name === "await_approval")?.output as { decision?: ApprovalDecision } | undefined;
      // The AI tool proposes the PO; it is not created until a person confirms.
      const res = await callTool(
        { data, retriever },
        { organizationId: s.organizationId, actor: { id: s.startedById, role: s.startedByRole }, workflowRunId: s.runId },
        "prepare_purchase_order",
        { purchaseRequestId: s.purchaseRequestId, quotationId: s.selectedQuotationId, approvalComment: approval?.decision?.comment ?? null, policyReferences: refs },
      );
      if (res.status !== "pending_confirmation") {
        throw new StageError("message" in res ? res.message : "Could not prepare purchase order", false);
      }
      return { pendingActionId: res.action.id, preview: res.action.preview };
    });
    return {};
  };

  const confirmPo = async (s: WorkflowState) => {
    const existing = (await data.getStages(s.runId)).find((x) => x.name === "confirm_po");
    if (existing?.status === "SUCCEEDED") return { outcome: (existing.output as { outcome: string }).outcome };
    await data.updateRun(s.runId, { status: "AWAITING_APPROVAL" });
    if (existing?.status !== "RUNNING") await data.saveStage(s.runId, "confirm_po", { status: "RUNNING", attempts: 1, started: true });

    const c = interrupt({ type: "confirm_po", runId: s.runId }) as PoConfirmation;

    const outcome = c.confirmed ? "ordered" : "po_rejected";
    await data.saveStage(s.runId, "confirm_po", { status: "SUCCEEDED", output: { outcome, purchaseOrderNumber: c.purchaseOrderNumber, actorId: c.actorId }, finished: true });
    return { outcome };
  };

  const skipRemaining = async (s: WorkflowState) => {
    for (const name of ["draft_po", "confirm_po"] as StageName[]) {
      await data.saveStage(s.runId, name, { status: "SKIPPED" });
    }
    return {};
  };

  return new StateGraph(State)
    .addNode("extract", extract)
    .addNode("compare", compare)
    .addNode("policy_check", policyCheck)
    .addNode("await_approval", awaitApproval)
    .addNode("draft_po", draftPo)
    .addNode("confirm_po", confirmPo)
    .addNode("skip_remaining", skipRemaining)
    .addEdge(START, "extract")
    .addEdge("extract", "compare")
    .addEdge("compare", "policy_check")
    .addEdge("policy_check", "await_approval")
    .addConditionalEdges("await_approval", (s) => (s.outcome === "approved" ? "draft_po" : "skip_remaining"), ["draft_po", "skip_remaining"])
    .addEdge("draft_po", "confirm_po")
    .addEdge("confirm_po", END)
    .addEdge("skip_remaining", END)
    .compile({ checkpointer });
}

export type WorkflowGraph = ReturnType<typeof buildWorkflowGraph>;

/** Runs or resumes one workflow; used by the queue worker. */
export async function runWorkflow(
  graph: WorkflowGraph,
  data: ProcurementData,
  job: { organizationId: string; runId: string; resume?: ApprovalDecision | PoConfirmation; startedByRole: Role },
): Promise<"waiting" | "completed"> {
  const run = await data.getRun(job.organizationId, job.runId);
  if (!run) throw new StageError("Workflow run not found", false);
  if (run.status === "COMPLETED" || run.status === "CANCELLED") return "completed";

  const config = { configurable: { thread_id: run.threadId } };
  await data.updateRun(run.id, { status: "RUNNING", attempts: run.attempts + 1, error: null });

  const snapshot = await graph.getState(config);
  let input: WorkflowState | Command | null;
  if (job.resume !== undefined) input = new Command({ resume: job.resume });
  else if (snapshot.next.length > 0) input = null; // resume after a failure, from the failed node
  else
    input = {
      runId: run.id,
      organizationId: run.organizationId,
      purchaseRequestId: run.purchaseRequestId,
      startedById: run.startedById,
      startedByRole: job.startedByRole,
      outcome: null,
      selectedQuotationId: null,
    };

  try {
    await graph.invoke(input as Parameters<WorkflowGraph["invoke"]>[0], config);
  } catch (err) {
    await data.updateRun(run.id, { status: "FAILED", error: err instanceof Error ? err.message : String(err) });
    throw err;
  }

  const after = await graph.getState(config);
  if (after.next.length > 0) {
    await data.updateRun(run.id, { status: "AWAITING_APPROVAL" });
    return "waiting";
  }
  await data.updateRun(run.id, { status: "COMPLETED", completed: true });
  return "completed";
}
