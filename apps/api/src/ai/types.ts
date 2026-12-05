/** Provider-neutral AI interfaces. The app never talks to a vendor SDK directly. */

export type AgentName = "extraction" | "comparison" | "policy" | "assistant" | "embedding";

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface JsonRequest {
  agent: AgentName;
  system: string;
  prompt: string;
  /** JSON Schema the model must follow (derived from a Zod schema). */
  jsonSchema: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface JsonResponse {
  text: string;
  model: string;
  usage: TokenUsage;
}

export interface EmbedResponse {
  vectors: number[][];
  model: string;
  usage: TokenUsage;
}

export interface LlmProvider {
  readonly name: string;
  generateJson(req: JsonRequest): Promise<JsonResponse>;
  embed(texts: string[], signal?: AbortSignal): Promise<EmbedResponse>;
}

export type AiErrorCode =
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_ERROR"
  | "INVALID_OUTPUT"
  | "BLOCKED";

/** Errors with a code the workflow can act on (retry, fall back, ask a human). */
export class AiError extends Error {
  constructor(
    public readonly code: AiErrorCode,
    message: string,
    public readonly retryable: boolean,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "AiError";
  }
}

/** Where usage records go. Implemented with Prisma in production, in memory in tests. */
export interface UsageRecorder {
  record(entry: {
    organizationId: string;
    workflowRunId?: string;
    agent: AgentName;
    provider: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd: number;
    latencyMs: number;
    success: boolean;
    errorCode?: string;
  }): Promise<void>;
}

export const EMBEDDING_DIMENSIONS = 768;
