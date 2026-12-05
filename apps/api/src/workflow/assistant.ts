import { z } from "zod";
import type { AiClient } from "../ai/client";
import { UNTRUSTED_DATA_RULES, wrapUntrusted } from "../ai/guard";
import { callTool, TOOL_NAMES, type ToolCallResult, type ToolContext, type ToolDeps } from "./tools";

/**
 * Procurement assistant with tool calling.
 *
 * The model chooses a tool (or answers) as structured JSON each step. Every
 * call goes through callTool, which validates input and checks the *user's*
 * permissions; data-modifying tools only produce a pending action that a
 * person must confirm. Tool results go back to the model as untrusted data.
 */

const StepSchema = z.object({
  type: z.enum(["tool", "answer"]),
  tool: z.enum(TOOL_NAMES as [string, ...string[]]).nullable().describe("tool to call when type is tool"),
  inputJson: z.string().nullable().describe("tool input as a JSON object string when type is tool"),
  answer: z.string().max(2000).nullable().describe("final answer when type is answer"),
  sources: z.array(z.string()).max(10).describe("policy sources used in the answer"),
});

export interface AssistantResult {
  answer: string;
  sources: string[];
  steps: { tool: string; status: ToolCallResult["status"]; message?: string }[];
  pendingActions: { id: string; tool: string; preview: unknown }[];
}

const MAX_TOOL_CALLS = 4;

const SYSTEM = `You are a procurement assistant inside a company's procurement system.
Tools:
- get_supplier_info {"supplierId": string}: supplier profile and performance.
- search_policies {"query": string, "limit"?: number}: passages from the company's procurement policies.
- prepare_purchase_order {"purchaseRequestId": string, "quotationId": string}: proposes a purchase order; a person must confirm it.
Call one tool per step, or answer. Base answers only on tool results; cite policy sources by their "source" value.
If a tool is denied, explain that the user lacks permission. Never claim an action was performed if it is only pending confirmation.
${UNTRUSTED_DATA_RULES}`;

export async function askAssistant(
  ai: AiClient,
  deps: ToolDeps,
  ctx: ToolContext,
  question: string,
  context: Record<string, unknown> = {},
): Promise<AssistantResult> {
  const transcript: string[] = [];
  const steps: AssistantResult["steps"] = [];
  const pendingActions: AssistantResult["pendingActions"] = [];

  for (let i = 0; i <= MAX_TOOL_CALLS; i++) {
    const forceAnswer = i === MAX_TOOL_CALLS;
    const prompt = [
      `Question: ${question}`,
      Object.keys(context).length ? `Context (verified, from the system): ${JSON.stringify(context)}` : "",
      transcript.length ? `Tool results so far:\n${transcript.join("\n\n")}` : "",
      forceAnswer ? "Tool budget used up: answer now with what you have." : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const { data: step } = await ai.structured({ organizationId: ctx.organizationId, workflowRunId: ctx.workflowRunId, agent: "assistant", system: SYSTEM, prompt, schema: StepSchema });

    if (step.type === "answer" || forceAnswer || !step.tool) {
      return { answer: step.answer ?? "I could not find an answer.", sources: step.sources, steps, pendingActions };
    }

    let input: unknown;
    try {
      input = JSON.parse(step.inputJson ?? "{}");
    } catch {
      input = null;
    }
    const res = await callTool(deps, ctx, step.tool, input);
    steps.push({ tool: res.tool, status: res.status, ...("message" in res && { message: res.message }) });

    let payload: unknown;
    if (res.status === "ok") payload = res.result;
    else if (res.status === "pending_confirmation") {
      pendingActions.push({ id: res.action.id, tool: res.tool, preview: res.action.preview });
      payload = { status: "pending human confirmation; NOT executed", preview: res.action.preview };
    } else payload = { status: res.status, message: res.message };
    transcript.push(wrapUntrusted(`tool ${res.tool}`, JSON.stringify(payload)).block);
  }
  return { answer: "I could not find an answer.", sources: [], steps, pendingActions };
}
