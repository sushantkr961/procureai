import { Prisma, type PrismaClient } from "@prisma/client";
import type { Env } from "../config/env";
import { AiClient } from "./client";
import { geminiProvider } from "./gemini";
import { mockProvider } from "./mock";
import type { UsageRecorder } from "./types";

/** Writes one AiUsageLog row per model call. Only metadata: never prompts or document text. */
export function prismaUsageRecorder(prisma: PrismaClient): UsageRecorder {
  return {
    async record(e) {
      await prisma.aiUsageLog.create({
        data: { ...e, estimatedCostUsd: new Prisma.Decimal(e.estimatedCostUsd.toFixed(6)) },
      });
    },
  };
}

export function createAiClient(env: Env, usage: UsageRecorder): AiClient {
  const provider =
    env.AI_PROVIDER === "gemini"
      ? geminiProvider({
          apiKey: env.GEMINI_API_KEY!,
          chatModel: env.GEMINI_CHAT_MODEL,
          embeddingModel: env.GEMINI_EMBEDDING_MODEL,
          timeoutMs: env.AI_TIMEOUT_MS,
        })
      : mockProvider();
  return new AiClient(provider, usage, { maxRetries: env.AI_MAX_RETRIES });
}
