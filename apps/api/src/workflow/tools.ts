import { z, type ZodTypeAny } from "zod";
import { can, type Permission, type Role } from "@procureai/shared";
import type { KnowledgeKind, PolicyRetriever } from "../rag/store";
import type { PendingActionRecord, ProcurementData } from "./data";
import { HttpError } from "../lib/errors";

/**
 * AI tools. Each tool declares its input schema, the permission the
 * *calling user* must hold, and whether it modifies data.
 *
 * Read-only tools run immediately. Data-modifying tools never run when the
 * AI asks: they create a PendingAction with a preview, and only a person
 * with the permission can confirm it, at which point `execute` runs.
 */

export interface ToolContext {
  organizationId: string;
  actor: { id: string; role: Role };
  workflowRunId?: string;
}

export interface ToolDeps {
  data: ProcurementData;
  retriever: PolicyRetriever;
}

interface ToolDef<S extends ZodTypeAny> {
  name: string;
  description: string;
  input: S;
  permission: Permission;
  mutates: boolean;
  /** Read-only tools: the result. Mutating tools: a preview of what would happen. */
  run(deps: ToolDeps, ctx: ToolContext, input: z.infer<S>): Promise<unknown>;
  /** Mutating tools only: performs the change after human confirmation. */
  execute?(deps: ToolDeps, ctx: ToolContext, input: z.infer<S>): Promise<unknown>;
}

const defineTool = <S extends ZodTypeAny>(t: ToolDef<S>) => t;

export const getSupplierInfo = defineTool({
  name: "get_supplier_info",
  description: "Returns the profile and performance of a supplier in the user's organization.",
  input: z.object({ supplierId: z.string().min(1).max(64) }),
  permission: "supplier:view",
  mutates: false,
  async run({ data }, ctx, input) {
    const supplier = await data.getSupplier(ctx.organizationId, input.supplierId);
    // Same answer for "does not exist" and "belongs to another organization".
    if (!supplier) throw new HttpError(404, "NOT_FOUND", "Supplier not found");
    return supplier;
  },
});

export const searchPolicies = defineTool({
  name: "search_policies",
  description:
    "Searches the organization's knowledge base (procurement policies, internal guidelines and, for procurement roles, historical contracts) and returns passages with their source.",
  input: z.object({ query: z.string().min(3).max(300), limit: z.number().int().min(1).max(8).default(4) }),
  permission: "pr:view_own",
  mutates: false,
  async run({ retriever }, ctx, input) {
    // Historical contracts hold negotiated prices: only roles that see every
    // request may search them. Employees search policies and guidelines only.
    const kinds: KnowledgeKind[] = can(ctx.actor.role, "pr:view_all") ? ["POLICY", "CONTRACT"] : ["POLICY"];
    const hits = await retriever.search(ctx.organizationId, input.query, input.limit, { kinds });
    return hits.map((h) => ({
      source: `${h.documentTitle}${h.heading ? ` › ${h.heading}` : ""}`,
      chunkId: h.chunkId,
      text: h.content,
    }));
  },
});

export const preparePurchaseOrder = defineTool({
  name: "prepare_purchase_order",
  description: "Prepares a draft purchase order from an approved request and a selected quotation. Requires human confirmation.",
  input: z.object({
    purchaseRequestId: z.string().min(1).max(64),
    quotationId: z.string().min(1).max(64),
    approvalComment: z.string().max(500).nullable().default(null),
    policyReferences: z.array(z.string().max(200)).max(20).default([]),
  }),
  permission: "po:create",
  mutates: true,
  async run({ data }, ctx, input) {
    const pr = await data.getRequest(ctx.organizationId, input.purchaseRequestId);
    if (!pr) throw new HttpError(404, "NOT_FOUND", "Purchase request not found");
    if (pr.status !== "APPROVED") {
      throw new HttpError(409, "NOT_APPROVED", "A purchase order can only be prepared for an approved request");
    }
    const facts = await data.quotationFacts(ctx.organizationId, pr.id, pr.items.length);
    const quote = facts.find((q) => q.quotationId === input.quotationId);
    if (!quote || quote.total == null) throw new HttpError(404, "NOT_FOUND", "Quotation not found for this request");
    return {
      purchaseRequest: { id: pr.id, number: pr.number, title: pr.title },
      supplier: { id: quote.supplierId, name: quote.supplierName },
      quotationId: quote.quotationId,
      total: quote.total,
      deliveryDays: quote.deliveryDays,
      paymentTerms: quote.paymentTerms,
      approvalComment: input.approvalComment,
      policyReferences: input.policyReferences,
    };
  },
  async execute({ data }, ctx, input) {
    const preview = (await preparePurchaseOrder.run({ data } as ToolDeps, ctx, input)) as Record<string, unknown>;
    const po = await data.createPurchaseOrder({
      orgId: ctx.organizationId,
      prId: input.purchaseRequestId,
      quotationId: input.quotationId,
      createdById: ctx.actor.id,
      snapshot: { ...preview, confirmedBy: ctx.actor.id, confirmedAt: new Date().toISOString() },
    });
    await data.setRequestStatus(ctx.organizationId, input.purchaseRequestId, "ORDERED");
    return po;
  },
});

export const TOOLS = { get_supplier_info: getSupplierInfo, search_policies: searchPolicies, prepare_purchase_order: preparePurchaseOrder } as const;
export type ToolName = keyof typeof TOOLS;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];

export type ToolCallResult =
  | { status: "ok"; tool: ToolName; result: unknown }
  | { status: "pending_confirmation"; tool: ToolName; action: PendingActionRecord }
  | { status: "denied" | "invalid" | "error"; tool: string; message: string };

/**
 * Runs a tool on behalf of the current user. Unknown tools, invalid input and
 * missing permissions are refused here, whatever the model asked for.
 */
export async function callTool(deps: ToolDeps, ctx: ToolContext, name: string, rawInput: unknown): Promise<ToolCallResult> {
  if (!(name in TOOLS)) return { status: "invalid", tool: name, message: `Unknown tool "${name}"` };
  const tool = TOOLS[name as ToolName] as ToolDef<ZodTypeAny>;
  if (!can(ctx.actor.role, tool.permission)) {
    await deps.data.audit(ctx.organizationId, ctx.actor.id, "tool.denied", "Tool", tool.name, { reason: "permission" });
    return { status: "denied", tool: tool.name, message: `Your role cannot use ${tool.name}` };
  }
  const parsed = tool.input.safeParse(rawInput);
  if (!parsed.success) {
    return { status: "invalid", tool: tool.name, message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  }
  try {
    const out = await tool.run(deps, ctx, parsed.data);
    if (!tool.mutates) return { status: "ok", tool: tool.name as ToolName, result: out };
    const action = await deps.data.createPendingAction({
      organizationId: ctx.organizationId,
      workflowRunId: ctx.workflowRunId ?? null,
      tool: tool.name,
      input: parsed.data,
      preview: out,
      requestedById: ctx.actor.id,
    });
    await deps.data.audit(ctx.organizationId, ctx.actor.id, "tool.proposed", "PendingAction", action.id, { tool: tool.name });
    return { status: "pending_confirmation", tool: tool.name as ToolName, action };
  } catch (err) {
    return { status: "error", tool: tool.name, message: err instanceof Error ? err.message : "Tool failed" };
  }
}

/** A person confirms or rejects a pending action. Only then does a mutating tool execute. */
export async function decidePendingAction(
  deps: ToolDeps,
  ctx: ToolContext,
  actionId: string,
  decision: { confirm: boolean; comment?: string | null },
): Promise<{ action: PendingActionRecord; result: unknown }> {
  const action = await deps.data.getPendingAction(ctx.organizationId, actionId);
  if (!action) throw new HttpError(404, "NOT_FOUND", "Action not found");
  if (action.status !== "PENDING") throw new HttpError(409, "ALREADY_DECIDED", "This action was already decided");
  const tool = TOOLS[action.tool as ToolName] as ToolDef<ZodTypeAny> | undefined;
  if (!tool?.execute) throw new HttpError(400, "BAD_REQUEST", "Unknown action");
  if (!can(ctx.actor.role, tool.permission)) throw new HttpError(403, "FORBIDDEN", "Your role cannot confirm this action");

  if (!decision.confirm) {
    await deps.data.decidePendingAction(ctx.organizationId, actionId, { status: "REJECTED", decidedById: ctx.actor.id, comment: decision.comment ?? null });
    await deps.data.audit(ctx.organizationId, ctx.actor.id, "tool.rejected", "PendingAction", actionId, { tool: action.tool });
    return { action: { ...action, status: "REJECTED" }, result: null };
  }

  // Re-validate stored input; claim the action first so a double click cannot execute twice.
  const input = tool.input.parse(action.input);
  const claimed = await deps.data.decidePendingAction(ctx.organizationId, actionId, { status: "CONFIRMED", decidedById: ctx.actor.id, comment: decision.comment ?? null });
  if (!claimed) throw new HttpError(409, "ALREADY_DECIDED", "This action was already decided");
  const result = await tool.execute(deps, { ...ctx, workflowRunId: action.workflowRunId ?? undefined }, input);
  await deps.data.setPendingActionResult(ctx.organizationId, actionId, result);
  await deps.data.audit(ctx.organizationId, ctx.actor.id, "tool.executed", "PendingAction", actionId, { tool: action.tool });
  return { action: { ...action, status: "CONFIRMED", result }, result };
}
