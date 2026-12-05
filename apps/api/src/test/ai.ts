import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { AiClient } from "../ai/client";
import { mockProvider, type MockHandler } from "../ai/mock";
import type { AgentName, LlmProvider, UsageRecorder } from "../ai/types";

export type UsageEntry = Parameters<UsageRecorder["record"]>[0];

export function memoryUsage() {
  const entries: UsageEntry[] = [];
  return { entries, recorder: { record: async (e: UsageEntry) => void entries.push(e) } satisfies UsageRecorder };
}

export function testAi(handlers: Partial<Record<AgentName, MockHandler>> = {}, provider?: LlmProvider) {
  const usage = memoryUsage();
  const ai = new AiClient(provider ?? mockProvider(handlers), usage.recorder, { maxRetries: 2, sleep: async () => {} });
  return { ai, usage: usage.entries };
}

const SEED = join(import.meta.dirname, "../../prisma/seed-data");

export const seedQuotation = (file: string) => readFileSync(join(SEED, "quotations", file), "utf8");

export function seedPolicies(slug: string) {
  const dir = join(SEED, "policies", slug);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => {
      const text = readFileSync(join(dir, f), "utf8");
      return { file: f, text, title: text.split("\n")[0]!.replace(/^#\s*/, "").split(" — ").pop()! };
    });
}
