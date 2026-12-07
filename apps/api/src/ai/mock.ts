import { createHash } from "node:crypto";
import { EMBEDDING_DIMENSIONS, type AgentName, type JsonRequest, type LlmProvider } from "./types";
import { MOCK_EXTRACTIONS } from "./mockFixtures";

/**
 * Deterministic stand-in for Gemini, used by tests and when AI_PROVIDER=mock.
 * - Embeddings: hashed bag-of-words vectors, so similar wording retrieves
 *   similar passages without any network call.
 * - Structured output: per-agent handlers. Defaults replay recorded
 *   extractions for the seed quotations and build simple answers from the
 *   prompt for comparison and policy.
 */

export type MockHandler = (req: JsonRequest) => unknown | Promise<unknown>;

export function hashEmbedding(text: string): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .map((w) => w.replace(/(ies|es|s)$/, ""));
  const add = (token: string, weight: number) => {
    const h = createHash("sha1").update(token).digest();
    const idx = h.readUInt32BE(0) % EMBEDDING_DIMENSIONS;
    v[idx]! += (h[4]! & 1 ? 1 : -1) * weight;
  };
  words.forEach((w, i) => {
    add(w, 1);
    if (i > 0) add(`${words[i - 1]}_${w}`, 0.5);
  });
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

function defaultExtraction(req: JsonRequest) {
  const fixture = MOCK_EXTRACTIONS.find((f) => req.prompt.includes(f.marker));
  if (fixture) return fixture.extraction;
  return {
    supplierName: null,
    reference: null,
    quotationDate: null,
    validUntil: null,
    currency: "INR",
    items: [],
    statedSubtotal: null,
    statedTaxAmount: null,
    statedTotal: null,
    deliveryDays: null,
    paymentTerms: null,
    advancePaymentPercent: null,
    warrantyMonths: null,
    conditions: [],
    missingFields: ["Mock provider has no recorded extraction for this document"],
    suspiciousInstructions: null,
  };
}

function defaultComparison(req: JsonRequest) {
  const facts = JSON.parse(req.prompt.split("Facts (JSON):\n")[1] ?? "{}") as {
    ranking?: { supplier: string; score: number; reasons: string[]; warnings: string[] }[];
  };
  const top = facts.ranking?.[0];
  return {
    recommendedSupplier: top?.supplier ?? "",
    summary: top ? `${top.supplier} is ranked first with a score of ${top.score}.` : "No eligible quotations.",
    keyReasons: top?.reasons.slice(0, 3) ?? [],
    risks: top?.warnings.slice(0, 3) ?? [],
  };
}

function defaultPolicy(req: JsonRequest) {
  const refs = [...req.prompt.matchAll(/\[(P\d+)\] ([^\n]+)\n([^[]*)/g)].map((m) => ({ ref: m[1]!, text: `${m[2]} ${m[3]}` }));
  const caseJson = JSON.parse(/Proposed purchase \(verified data\):\n([\s\S]*?)\n\nPolicy passages:/.exec(req.prompt)?.[1] ?? "{}") as {
    quotationCount?: number;
    advancePaymentPercent?: number | null;
  };
  const find = (re: RegExp) => refs.find((r) => re.test(r.text))?.ref;
  const findings = [];
  const quotes = find(/quotations?/i);
  if (quotes) findings.push({ rule: "Minimum quotations", status: (caseJson.quotationCount ?? 0) >= 2 ? "PASS" : "FAIL", explanation: `${caseJson.quotationCount ?? 0} quotation(s) received.`, citations: [quotes] });
  const advance = find(/advance/i);
  if (advance) findings.push({ rule: "Advance payment", status: (caseJson.advancePaymentPercent ?? 0) > 0 ? "WARN" : "PASS", explanation: `Advance requested: ${caseJson.advancePaymentPercent ?? 0}%.`, citations: [advance] });
  const approval = find(/approv/i);
  if (approval) findings.push({ rule: "Approval level", status: "PASS", explanation: "Approval level determined from the threshold policy.", citations: [approval] });
  return { findings, requiredApprovals: approval ? "See cited approval policy" : null };
}

function defaultAssistant(req: JsonRequest) {
  // Like a real model: search the knowledge base first, then answer from what came back.
  const hasResults = req.prompt.includes("Tool results so far:");
  if (!hasResults) {
    const question = /Question: (.*)/.exec(req.prompt)?.[1] ?? "procurement policy";
    return { type: "tool", tool: "search_policies", inputJson: JSON.stringify({ query: question, limit: 3 }), answer: null, sources: [] };
  }
  const sources = [...req.prompt.matchAll(/"source":"([^"]+)"/g)].map((m) => m[1]!);
  const firstText = /"text":"((?:[^"\\]|\\.)*)"/.exec(req.prompt)?.[1];
  const passage = firstText ? JSON.parse(`"${firstText}"`).replace(/\s+/g, " ").trim().slice(0, 240) : null;
  return {
    type: "answer",
    tool: null,
    inputJson: null,
    answer: sources.length ? `According to ${sources[0]}: ${passage ?? "see the cited passage."}` : "I could not find this in the available data.",
    sources: [...new Set(sources)].slice(0, 3),
  };
}

export function mockProvider(handlers: Partial<Record<AgentName, MockHandler>> = {}): LlmProvider {
  const defaults: Partial<Record<AgentName, MockHandler>> = {
    extraction: defaultExtraction,
    comparison: defaultComparison,
    policy: defaultPolicy,
    assistant: defaultAssistant,
  };
  return {
    name: "mock",
    async generateJson(req) {
      const handler = handlers[req.agent] ?? defaults[req.agent];
      if (!handler) throw new Error(`No mock handler for ${req.agent}`);
      const out = await handler(req);
      const text = typeof out === "string" ? out : JSON.stringify(out);
      return {
        text,
        model: "mock-1",
        usage: { promptTokens: Math.ceil(req.prompt.length / 4), completionTokens: Math.ceil(text.length / 4) },
      };
    },
    async embed(texts) {
      return {
        vectors: texts.map(hashEmbedding),
        model: "mock-embedding",
        usage: { promptTokens: Math.ceil(texts.join("").length / 4), completionTokens: 0 },
      };
    },
  };
}
