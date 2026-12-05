import type { z, ZodTypeAny } from "zod";
import { toModelJsonSchema } from "./schema";
import { AiError, type AgentName, type LlmProvider, type TokenUsage, type UsageRecorder } from "./types";

/**
 * USD per 1M tokens, used only for the cost estimate shown on the dashboard.
 * Free-tier calls cost nothing; these are list prices for comparison.
 */
const PRICES: Record<string, { input: number; output: number }> = {
  default: { input: 0.3, output: 2.5 },
  "gemini-embedding-001": { input: 0.15, output: 0 },
  mock: { input: 0, output: 0 },
};

export function estimateCostUsd(model: string, usage: TokenUsage): number {
  const price = PRICES[model] ?? (model.startsWith("mock") ? PRICES.mock! : PRICES.default!);
  return (usage.promptTokens * price.input + usage.completionTokens * price.output) / 1_000_000;
}

export interface AiClientOptions {
  maxRetries: number;
  /** Base delay for exponential backoff. */
  baseDelayMs?: number;
  /** Injected for tests so they do not actually wait. */
  sleep?: (ms: number) => Promise<void>;
}

export interface CallContext {
  organizationId: string;
  workflowRunId?: string;
}

export interface StructuredRequest<S extends ZodTypeAny> extends CallContext {
  agent: AgentName;
  system: string;
  prompt: string;
  schema: S;
}

export interface StructuredResult<T> {
  data: T;
  attempts: number;
  usage: TokenUsage;
  model: string;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The single entry point for model calls. It adds what the brief asks for:
 * timeouts (in the provider), retries with backoff for transient failures,
 * structured-output validation with one repair attempt, and a usage record
 * for every attempt. Prompt and document text are never logged.
 */
export class AiClient {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly baseDelayMs: number;

  constructor(
    private readonly provider: LlmProvider,
    private readonly usage: UsageRecorder,
    private readonly opts: AiClientOptions,
  ) {
    this.sleep = opts.sleep ?? defaultSleep;
    this.baseDelayMs = opts.baseDelayMs ?? 1_000;
  }

  get providerName() {
    return this.provider.name;
  }

  async structured<S extends ZodTypeAny>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    const jsonSchema = toModelJsonSchema(req.schema);

    let prompt = req.prompt;
    let repairUsed = false;
    const total: TokenUsage = { promptTokens: 0, completionTokens: 0 };

    for (let attempt = 1; attempt <= this.opts.maxRetries + 1; attempt++) {
      const started = Date.now();
      try {
        const res = await this.provider.generateJson({ agent: req.agent, system: req.system, prompt, jsonSchema });
        total.promptTokens += res.usage.promptTokens;
        total.completionTokens += res.usage.completionTokens;

        const parsed = safeJson(res.text);
        const checked = parsed.ok ? req.schema.safeParse(parsed.value) : null;
        if (checked?.success) {
          await this.log(req, res.model, res.usage, Date.now() - started, true);
          return { data: checked.data, attempts: attempt, usage: total, model: res.model };
        }

        // Invalid output: record it, then give the model one chance to fix it.
        await this.log(req, res.model, res.usage, Date.now() - started, false, "INVALID_OUTPUT");
        if (repairUsed) throw new AiError("INVALID_OUTPUT", "Model output did not match the schema after a repair attempt", false);
        repairUsed = true;
        const problems = checked
          ? checked.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")
          : "response was not valid JSON";
        prompt = `${req.prompt}\n\nYour previous answer was rejected because: ${problems}. Return corrected JSON only.`;
      } catch (err) {
        const aiErr = err instanceof AiError ? err : new AiError("PROVIDER_ERROR", "Unexpected AI failure", false);
        if (aiErr.code !== "INVALID_OUTPUT") {
          await this.log(req, this.provider.name, { promptTokens: 0, completionTokens: 0 }, Date.now() - started, false, aiErr.code);
        }
        if (!aiErr.retryable || attempt > this.opts.maxRetries) throw aiErr;
        await this.sleep(this.backoff(attempt, aiErr.retryAfterMs));
      }
    }
    throw new AiError("PROVIDER_UNAVAILABLE", "AI provider failed after retries", false);
  }

  async embed(ctx: CallContext, texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    // Batch to stay within provider request limits.
    for (let i = 0; i < texts.length; i += 50) {
      const batch = texts.slice(i, i + 50);
      for (let attempt = 1; ; attempt++) {
        const started = Date.now();
        try {
          const res = await this.provider.embed(batch);
          await this.usage.record({
            ...ctx,
            agent: "embedding",
            provider: this.provider.name,
            model: res.model,
            promptTokens: res.usage.promptTokens,
            completionTokens: 0,
            estimatedCostUsd: estimateCostUsd(res.model, res.usage),
            latencyMs: Date.now() - started,
            success: true,
          });
          out.push(...res.vectors);
          break;
        } catch (err) {
          const aiErr = err instanceof AiError ? err : new AiError("PROVIDER_ERROR", "Unexpected embedding failure", false);
          await this.usage.record({
            ...ctx,
            agent: "embedding",
            provider: this.provider.name,
            model: this.provider.name,
            promptTokens: 0,
            completionTokens: 0,
            estimatedCostUsd: 0,
            latencyMs: Date.now() - started,
            success: false,
            errorCode: aiErr.code,
          });
          if (!aiErr.retryable || attempt > this.opts.maxRetries) throw aiErr;
          await this.sleep(this.backoff(attempt, aiErr.retryAfterMs));
        }
      }
    }
    return out;
  }

  private backoff(attempt: number, retryAfterMs?: number) {
    const exp = this.baseDelayMs * 2 ** (attempt - 1);
    const jitter = Math.random() * this.baseDelayMs * 0.25;
    return Math.max(retryAfterMs ?? 0, exp + jitter);
  }

  private log(req: CallContext & { agent: AgentName }, model: string, usage: TokenUsage, latencyMs: number, success: boolean, errorCode?: string) {
    return this.usage.record({
      organizationId: req.organizationId,
      workflowRunId: req.workflowRunId,
      agent: req.agent,
      provider: this.provider.name,
      model,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      estimatedCostUsd: estimateCostUsd(model, usage),
      latencyMs,
      success,
      errorCode,
    });
  }
}

function safeJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    // Some models wrap JSON in a code fence even in JSON mode.
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    return { ok: true, value: JSON.parse(cleaned) };
  } catch {
    return { ok: false };
  }
}
