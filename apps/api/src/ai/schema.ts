import type { ZodTypeAny } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

/**
 * Converts a Zod schema to the JSON Schema subset Gemini accepts:
 * no $schema, no type arrays (["string","null"] becomes anyOf).
 */
export function toModelJsonSchema(schema: ZodTypeAny): Record<string, unknown> {
  const raw = zodToJsonSchema(schema, { target: "jsonSchema7", $refStrategy: "none" }) as Record<string, unknown>;
  delete raw.$schema;
  return normalize(raw) as Record<string, unknown>;
}

function normalize(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalize);
  if (!node || typeof node !== "object") return node;
  const obj: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) obj[k] = normalize(v);
  if (Array.isArray(obj.type)) {
    const { type, ...rest } = obj;
    return { anyOf: (type as string[]).map((t) => (t === "null" ? { type: "null" } : { ...rest, type: t })) };
  }
  return obj;
}
