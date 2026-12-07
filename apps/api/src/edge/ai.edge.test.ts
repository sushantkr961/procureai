/**
 * AI layer edge cases: the Gemini adapter (SDK mocked, no network), the
 * AI client's retry and validation rules, and role-filtered knowledge search.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const sdk = vi.hoisted(() => ({ generateContent: vi.fn(), embedContent: vi.fn() }));
vi.mock("@google/genai", async (importOriginal) => {
  const real = await importOriginal<typeof import("@google/genai")>();
  return {
    ...real,
    GoogleGenAI: class {
      models = { generateContent: sdk.generateContent, embedContent: sdk.embedContent };
    },
  };
});

import { ApiError } from "@google/genai";
import { geminiProvider, toAiError } from "../ai/gemini";
import { AiClient } from "../ai/client";
import { AiError, EMBEDDING_DIMENSIONS, type LlmProvider } from "../ai/types";
import { memoryUsage, testAi } from "../test/ai";
import { memoryRetriever } from "../rag/memory";
import { callTool } from "../workflow/tools";
import { memoryData } from "../test/memoryData";

const gemini = () => geminiProvider({ apiKey: "test-key", chatModel: "gemini-test", embeddingModel: "embed-test", timeoutMs: 1000 });
const req = { agent: "extraction" as const, system: "s", prompt: "p", jsonSchema: {} };

beforeEach(() => {
  sdk.generateContent.mockReset();
  sdk.embedContent.mockReset();
});

describe("Gemini adapter", () => {
  it("returns text, model and token usage", async () => {
    sdk.generateContent.mockResolvedValue({ text: '{"a":1}', usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3 } });
    await expect(gemini().generateJson(req)).resolves.toEqual({ text: '{"a":1}', model: "gemini-test", usage: { promptTokens: 12, completionTokens: 3 } });
  });

  it("missing usage metadata counts as zero tokens, not NaN", async () => {
    sdk.generateContent.mockResolvedValue({ text: "{}" });
    expect((await gemini().generateJson(req)).usage).toEqual({ promptTokens: 0, completionTokens: 0 });
  });

  it("asks for JSON with the schema and passes the system prompt separately", async () => {
    sdk.generateContent.mockResolvedValue({ text: "{}" });
    await gemini().generateJson({ ...req, jsonSchema: { type: "object" } });
    const arg = sdk.generateContent.mock.calls[0]![0];
    expect(arg.config).toMatchObject({ systemInstruction: "s", responseMimeType: "application/json", responseJsonSchema: { type: "object" } });
    expect(arg.contents[0].parts[0].text).toBe("p");
  });

  it("an empty answer blocked for safety is final; other empty answers are retryable", async () => {
    sdk.generateContent.mockResolvedValue({ text: "", candidates: [{ finishReason: "SAFETY" }] });
    await expect(gemini().generateJson(req)).rejects.toMatchObject({ code: "BLOCKED", retryable: false });
    sdk.generateContent.mockResolvedValue({ text: undefined, candidates: [{ finishReason: "MAX_TOKENS" }] });
    await expect(gemini().generateJson(req)).rejects.toMatchObject({ code: "INVALID_OUTPUT", retryable: true });
  });

  it.each([
    [429, "RATE_LIMITED", true],
    [408, "TIMEOUT", true],
    [504, "TIMEOUT", true],
    [500, "PROVIDER_UNAVAILABLE", true],
    [503, "PROVIDER_UNAVAILABLE", true],
    [400, "PROVIDER_ERROR", false],
    [401, "PROVIDER_ERROR", false],
    [403, "PROVIDER_ERROR", false],
    [404, "PROVIDER_ERROR", false],
  ])("HTTP %i → %s (retryable: %s)", async (status, code, retryable) => {
    sdk.generateContent.mockRejectedValue(new ApiError({ message: "x", status }));
    await expect(gemini().generateJson(req)).rejects.toMatchObject({ code, retryable });
  });

  it("a rate limit asks the client to wait before retrying", () => {
    expect(toAiError(new ApiError({ message: "x", status: 429 })).retryAfterMs).toBeGreaterThan(0);
  });

  it("a safety block on the request is final", () => {
    expect(toAiError(new ApiError({ message: "Request blocked for safety reasons", status: 400 }))).toMatchObject({ code: "BLOCKED", retryable: false });
  });

  it("network failures and aborts are retryable", () => {
    expect(toAiError(new TypeError("fetch failed"))).toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true });
    const abort = new Error("This operation was aborted");
    abort.name = "AbortError";
    expect(toAiError(abort)).toMatchObject({ code: "TIMEOUT", retryable: true });
  });

  it("embeddings of the wrong size or count are rejected", async () => {
    const good = Array(EMBEDDING_DIMENSIONS).fill(0.1);
    sdk.embedContent.mockResolvedValue({ embeddings: [{ values: good }] });
    await expect(gemini().embed(["a", "b"])).rejects.toMatchObject({ code: "INVALID_OUTPUT" });
    sdk.embedContent.mockResolvedValue({ embeddings: [{ values: [0.1, 0.2] }] });
    await expect(gemini().embed(["a"])).rejects.toMatchObject({ code: "INVALID_OUTPUT" });
    sdk.embedContent.mockResolvedValue({ embeddings: [{ values: good }, { values: good }] });
    const res = await gemini().embed(["abcd", "efgh"]);
    expect(res.vectors).toHaveLength(2);
    expect(res.usage.promptTokens).toBe(2);
  });
});

// ---------------------------------------------------------------- AI client
const Schema = z.object({ answer: z.number() });
const ctx = { organizationId: "org-a", agent: "extraction" as const, system: "s", prompt: "p", schema: Schema };
const scripted = (steps: (() => string)[]): LlmProvider => {
  let i = 0;
  return {
    name: "scripted",
    async generateJson() {
      return { text: steps[Math.min(i++, steps.length - 1)]!(), model: "m", usage: { promptTokens: 1, completionTokens: 1 } };
    },
    async embed(texts) {
      return { vectors: texts.map(() => Array(EMBEDDING_DIMENSIONS).fill(0)), model: "e", usage: { promptTokens: 1, completionTokens: 0 } };
    },
  };
};

describe("AI client edge cases", () => {
  it("accepts JSON wrapped in a ```json code fence", async () => {
    const { ai } = testAi({}, scripted([() => '```json\n{"answer": 7}\n```']));
    expect((await ai.structured(ctx)).data.answer).toBe(7);
  });

  it("an unexpected (non-AI) error is not retried and is reported generically", async () => {
    let calls = 0;
    const { ai } = testAi({}, scripted([() => { calls++; throw new RangeError("internal detail"); }]));
    await expect(ai.structured(ctx)).rejects.toMatchObject({ code: "PROVIDER_ERROR", retryable: false });
    expect(calls).toBe(1);
  });

  it("waits longer when the provider says so (retry-after), and backs off between attempts", async () => {
    const waits: number[] = [];
    const usage = memoryUsage();
    const ai = new AiClient(
      scripted([() => { throw new AiError("RATE_LIMITED", "429", true, 5000); }, () => { throw new AiError("TIMEOUT", "t", true); }, () => '{"answer":1}']),
      usage.recorder,
      { maxRetries: 3, baseDelayMs: 100, sleep: async (ms) => void waits.push(ms) },
    );
    await ai.structured(ctx);
    expect(waits).toHaveLength(2);
    expect(waits[0]).toBeGreaterThanOrEqual(5000);
    expect(waits[1]).toBeGreaterThan(0);
  });

  it("with zero retries a transient failure fails at once", async () => {
    const usage = memoryUsage();
    const ai = new AiClient(scripted([() => { throw new AiError("TIMEOUT", "t", true); }]), usage.recorder, { maxRetries: 0, sleep: async () => {} });
    await expect(ai.structured(ctx)).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(usage.entries).toHaveLength(1);
  });

  it("a number sent as text is invalid output, not silently converted", async () => {
    const { ai } = testAi({}, scripted([() => '{"answer":"42"}']));
    await expect(ai.structured(ctx)).rejects.toMatchObject({ code: "INVALID_OUTPUT" });
  });

  it("large embedding jobs are split into batches", async () => {
    const provider = scripted([]);
    const spy = vi.spyOn(provider, "embed");
    const { ai } = testAi({}, provider);
    const vectors = await ai.embed({ organizationId: "o" }, Array.from({ length: 120 }, (_, i) => `t${i}`));
    expect(vectors).toHaveLength(120);
    expect(spy.mock.calls.map((c) => c[0].length)).toEqual([50, 50, 20]);
  });
});

// ---------------------------------------------------------------- knowledge search by role
describe("knowledge base search by role", () => {
  const contract = "# Rate Contract\n## Rates\nBearing 6205: INR 905 per piece";
  const policy = "# Payment Terms\n## Advance\nAdvance payment may not exceed 10%.";

  it.each([
    ["EMPLOYEE", false],
    ["APPROVER", true],
    ["PROCUREMENT_MANAGER", true],
    ["ORG_ADMIN", true],
  ] as const)("%s sees contract passages: %s", async (role, sees) => {
    const { ai } = testAi();
    const retriever = await memoryRetriever(ai, [
      { organizationId: "o", documentId: "p", title: "Payment Terms", text: policy },
      { organizationId: "o", documentId: "c", title: "Rate Contract", text: contract, kind: "CONTRACT" },
    ]);
    const res = await callTool({ data: memoryData().data, retriever }, { organizationId: "o", actor: { id: "u", role } }, "search_policies", { query: "rate for bearing 6205 per piece", limit: 8 });
    expect(res.status).toBe("ok");
    const texts = (res as { result: { text: string }[] }).result.map((r) => r.text).join(" ");
    expect(texts.includes("905")).toBe(sees);
  });

  it("the default search (used by the policy agent) never returns contracts", async () => {
    const { ai } = testAi();
    const retriever = await memoryRetriever(ai, [{ organizationId: "o", documentId: "c", title: "Rate Contract", text: contract, kind: "CONTRACT" }]);
    expect(await retriever.search("o", "bearing 6205 rate", 5)).toEqual([]);
  });

  it("the Super Admin cannot use the search tool at all", async () => {
    const { ai } = testAi();
    const retriever = await memoryRetriever(ai, []);
    const res = await callTool({ data: memoryData().data, retriever }, { organizationId: "o", actor: { id: "root", role: "SUPER_ADMIN" } }, "search_policies", { query: "anything at all" });
    expect(res.status).toBe("denied");
  });

  it("a query that is too short or too long is refused", async () => {
    const { ai } = testAi();
    const retriever = await memoryRetriever(ai, []);
    for (const query of ["ab", "x".repeat(301)]) {
      const res = await callTool({ data: memoryData().data, retriever }, { organizationId: "o", actor: { id: "u", role: "EMPLOYEE" } }, "search_policies", { query });
      expect(res.status).toBe("invalid");
    }
  });
});
