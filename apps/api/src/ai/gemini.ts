import { ApiError, GoogleGenAI } from "@google/genai";
import { AiError, EMBEDDING_DIMENSIONS, type EmbedResponse, type JsonRequest, type JsonResponse, type LlmProvider } from "./types";

export interface GeminiOptions {
  apiKey: string;
  chatModel: string;
  embeddingModel: string;
  timeoutMs: number;
}

/**
 * Gemini's 429 body carries a RetryInfo hint such as "retryDelay": "37s".
 * Waiting that long avoids burning retries inside the same quota window;
 * without a hint we wait 15 s, roughly a quarter of a per-minute window.
 */
export function retryDelayMs(message: string): number {
  const m = /retryDelay"?\s*:\s*"?(\d+(?:\.\d+)?)s/i.exec(message);
  return m ? Math.ceil(Number(m[1]) * 1000) + 500 : 15_000;
}

/** Translates SDK/HTTP failures into AiError so retry logic stays provider-neutral. */
export function toAiError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  if (err instanceof ApiError) {
    if (err.status === 429) {
      // A daily quota will not recover within any sensible retry window, so
      // fail fast instead of sleeping for hours on the server's retry hint.
      const delay = retryDelayMs(err.message);
      if (/PerDay/i.test(err.message) || delay > 120_000) {
        return new AiError("RATE_LIMITED", "Gemini daily quota exhausted", false);
      }
      return new AiError("RATE_LIMITED", "Gemini rate limit reached", true, delay);
    }
    if (err.status === 408 || err.status === 504) return new AiError("TIMEOUT", "Gemini timed out", true);
    if (err.status >= 500) return new AiError("PROVIDER_UNAVAILABLE", `Gemini returned ${err.status}`, true);
    if (err.status === 400 && /safety|blocked/i.test(err.message)) return new AiError("BLOCKED", "Request blocked by provider safety filters", false);
    return new AiError("PROVIDER_ERROR", `Gemini returned ${err.status}`, false);
  }
  if (err instanceof Error && (err.name === "AbortError" || /timed? ?out|aborted/i.test(err.message))) {
    return new AiError("TIMEOUT", "Gemini request timed out", true);
  }
  return new AiError("PROVIDER_UNAVAILABLE", "Could not reach Gemini", true);
}

export function geminiProvider(opts: GeminiOptions): LlmProvider {
  // SDK-level retries are off: AiClient owns retries so every attempt is logged.
  const ai = new GoogleGenAI({
    apiKey: opts.apiKey,
    httpOptions: { timeout: opts.timeoutMs, retryOptions: { attempts: 1 } },
  });

  return {
    name: "gemini",

    async generateJson(req: JsonRequest): Promise<JsonResponse> {
      try {
        const res = await ai.models.generateContent({
          model: opts.chatModel,
          contents: [{ role: "user", parts: [{ text: req.prompt }] }],
          config: {
            systemInstruction: req.system,
            responseMimeType: "application/json",
            responseJsonSchema: req.jsonSchema,
            abortSignal: req.signal,
          },
        });
        const text = res.text;
        if (!text) {
          const reason = res.candidates?.[0]?.finishReason ?? "EMPTY";
          throw new AiError(reason === "SAFETY" ? "BLOCKED" : "INVALID_OUTPUT", `Empty response (${reason})`, reason !== "SAFETY");
        }
        return {
          text,
          model: opts.chatModel,
          usage: {
            promptTokens: res.usageMetadata?.promptTokenCount ?? 0,
            completionTokens: res.usageMetadata?.candidatesTokenCount ?? 0,
          },
        };
      } catch (err) {
        throw toAiError(err);
      }
    },

    async embed(texts: string[], signal?: AbortSignal): Promise<EmbedResponse> {
      try {
        const res = await ai.models.embedContent({
          model: opts.embeddingModel,
          contents: texts,
          config: { outputDimensionality: EMBEDDING_DIMENSIONS, abortSignal: signal },
        });
        const vectors = (res.embeddings ?? []).map((e) => e.values ?? []);
        if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
          throw new AiError("INVALID_OUTPUT", "Embedding response has the wrong shape", true);
        }
        // Gemini does not report embedding tokens; estimate ~4 characters per token.
        const promptTokens = Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 4);
        return { vectors, model: opts.embeddingModel, usage: { promptTokens, completionTokens: 0 } };
      } catch (err) {
        throw toAiError(err);
      }
    },
  };
}
