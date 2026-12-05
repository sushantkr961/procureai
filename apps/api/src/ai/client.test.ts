import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiError } from "@google/genai";
import { AiError, type LlmProvider } from "./types";
import { toAiError } from "./gemini";
import { testAi } from "../test/ai";

const Schema = z.object({ answer: z.number() });
const ctx = { organizationId: "org-a" };

function scripted(steps: (() => string)[]): LlmProvider {
  let i = 0;
  return {
    name: "scripted",
    async generateJson() {
      const step = steps[Math.min(i++, steps.length - 1)]!;
      return { text: step(), model: "scripted-1", usage: { promptTokens: 10, completionTokens: 5 } };
    },
    async embed() {
      throw new Error("not used");
    },
  };
}

const call = (provider: LlmProvider) => {
  const { ai, usage } = testAi({}, provider);
  return { usage, run: () => ai.structured({ ...ctx, agent: "extraction", system: "s", prompt: "SECRET DOCUMENT TEXT", schema: Schema }) };
};

describe("AiClient reliability", () => {
  it("retries rate limits and timeouts, then succeeds", async () => {
    const { run, usage } = call(
      scripted([
        () => { throw new AiError("RATE_LIMITED", "429", true); },
        () => { throw new AiError("TIMEOUT", "slow", true); },
        () => '{"answer": 42}',
      ]),
    );
    const res = await run();
    expect(res.data.answer).toBe(42);
    expect(res.attempts).toBe(3);
    expect(usage.map((u) => [u.success, u.errorCode])).toEqual([
      [false, "RATE_LIMITED"],
      [false, "TIMEOUT"],
      [true, undefined],
    ]);
  });

  it("gives up after the configured retries", async () => {
    const { run, usage } = call(scripted([() => { throw new AiError("PROVIDER_UNAVAILABLE", "503", true); }]));
    await expect(run()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(usage).toHaveLength(3); // 1 try + 2 retries
  });

  it("does not retry errors that will not go away", async () => {
    const { run, usage } = call(scripted([() => { throw new AiError("PROVIDER_ERROR", "400", false); }]));
    await expect(run()).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(usage).toHaveLength(1);
  });

  it("repairs invalid output once", async () => {
    const { run } = call(scripted([() => '{"answer": "forty-two"}', () => '```json\n{"answer": 42}\n```']));
    expect((await run()).data.answer).toBe(42);
  });

  it("fails cleanly when the repair is also invalid", async () => {
    const { run, usage } = call(scripted([() => "not json", () => '{"wrong": true}']));
    await expect(run()).rejects.toMatchObject({ code: "INVALID_OUTPUT" });
    expect(usage.every((u) => u.errorCode === "INVALID_OUTPUT")).toBe(true);
  });

  it("logs tokens, cost and latency but never prompt text", async () => {
    const { run, usage } = call(scripted([() => '{"answer": 1}']));
    await run();
    expect(usage[0]).toMatchObject({ organizationId: "org-a", agent: "extraction", promptTokens: 10, completionTokens: 5 });
    expect(usage[0]!.estimatedCostUsd).toBeGreaterThan(0);
    expect(JSON.stringify(usage)).not.toContain("SECRET DOCUMENT TEXT");
  });
});

describe("Gemini error mapping", () => {
  it("maps HTTP failures to retryable or final errors", () => {
    expect(toAiError(new ApiError({ message: "quota", status: 429 }))).toMatchObject({ code: "RATE_LIMITED", retryable: true });
    expect(toAiError(new ApiError({ message: "down", status: 503 }))).toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true });
    expect(toAiError(new ApiError({ message: "bad key", status: 403 }))).toMatchObject({ code: "PROVIDER_ERROR", retryable: false });
    const abort = new Error("The operation was aborted");
    abort.name = "AbortError";
    expect(toAiError(abort)).toMatchObject({ code: "TIMEOUT", retryable: true });
  });
});
