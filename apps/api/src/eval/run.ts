/**
 * Runs the AI evaluation scenarios and writes a report.
 *
 *   pnpm eval                      # uses AI_PROVIDER from .env (mock or gemini)
 *
 * Output: docs/evaluation/results-<provider>.md and .json
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadEnv } from "../config/env";
import { createAiClient } from "../ai";
import { estimateCostUsd } from "../ai/client";
import { memoryUsage } from "../test/ai";
import { buildContext, SCENARIOS } from "./scenarios";

export interface EvalRow {
  id: string;
  category: string;
  title: string;
  expected: string;
  actual: string;
  pass: boolean;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  error?: string;
}

export async function runEvaluation(env = loadEnv()) {
  const usage = memoryUsage();
  const ai = createAiClient(env, usage.recorder);
  const ctx = await buildContext(ai);
  const rows: EvalRow[] = [];

  for (const s of SCENARIOS) {
    const before = usage.entries.length;
    const started = Date.now();
    let row: Pick<EvalRow, "pass" | "actual" | "error">;
    try {
      row = await s.run(ctx);
    } catch (err) {
      row = { pass: false, actual: "threw an error", error: err instanceof Error ? err.message : String(err) };
    }
    const calls = usage.entries.slice(before);
    const promptTokens = calls.reduce((n, c) => n + c.promptTokens, 0);
    const completionTokens = calls.reduce((n, c) => n + c.completionTokens, 0);
    rows.push({
      id: s.id,
      category: s.category,
      title: s.title,
      expected: s.expected,
      ...row,
      latencyMs: Date.now() - started,
      promptTokens,
      completionTokens,
      costUsd: calls.reduce((n, c) => n + c.estimatedCostUsd, 0),
    });
  }
  return { provider: env.AI_PROVIDER, model: env.AI_PROVIDER === "gemini" ? env.GEMINI_CHAT_MODEL : "mock", rows };
}

const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function toMarkdown(r: Awaited<ReturnType<typeof runEvaluation>>, at = new Date()) {
  const passed = r.rows.filter((x) => x.pass).length;
  const tokens = r.rows.reduce((n, x) => n + x.promptTokens + x.completionTokens, 0);
  const cost = r.rows.reduce((n, x) => n + x.costUsd, 0);
  const lines = [
    `# AI evaluation results: ${r.provider}${r.provider === "gemini" ? ` (${r.model})` : ""}`,
    "",
    `Run on ${at.toISOString().slice(0, 16).replace("T", " ")} UTC. **${passed} of ${r.rows.length} scenarios passed.** ${tokens.toLocaleString("en-IN")} tokens, estimated cost $${cost.toFixed(4)}.`,
    "",
    r.provider === "mock"
      ? "The mock provider replays recorded model outputs, so this run checks the code around the model (validation, recalculation, injection detection, ranking, citation checks, permissions). Run `pnpm eval` with `AI_PROVIDER=gemini` to measure the real model."
      : "Real model calls. Latency includes retries; cost uses list prices (the free tier is not billed).",
    "",
    "| # | Category | Scenario | Expected | Actual | Result | Latency | Tokens (in/out) | Est. cost |",
    "|---|---|---|---|---|---|---|---|---|",
    ...r.rows.map(
      (x) =>
        `| ${x.id} | ${x.category} | ${esc(x.title)} | ${esc(x.expected)} | ${esc(x.error ? `Error: ${x.error}` : x.actual)} | ${x.pass ? "✅ Pass" : "❌ Fail"} | ${x.latencyMs} ms | ${x.promptTokens}/${x.completionTokens} | $${x.costUsd.toFixed(5)} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

// CLI
// Compare as URLs so paths with spaces (e.g. "KINGSTON 1") match.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await runEvaluation();
  const dir = join(import.meta.dirname, "../../../../docs/evaluation");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `results-${result.provider}.md`), toMarkdown(result));
  writeFileSync(join(dir, `results-${result.provider}.json`), JSON.stringify(result, null, 2));
  for (const r of result.rows) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id.padEnd(3)} ${r.title}${r.pass ? "" : `\n      expected: ${r.expected}\n      actual:   ${r.error ?? r.actual}`}`);
  const passed = result.rows.filter((r) => r.pass).length;
  console.log(`\n${passed}/${result.rows.length} passed. Report: docs/evaluation/results-${result.provider}.md`);
  void estimateCostUsd;
  process.exitCode = passed === result.rows.length ? 0 : 1;
}
