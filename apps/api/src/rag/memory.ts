import type { AiClient } from "../ai/client";
import { chunkText } from "./chunker";
import { fuseRankings, type KnowledgeKind, type PolicyRetriever, type RetrievedChunk } from "./store";

/**
 * In-memory hybrid retriever with the same behaviour as the pgvector one
 * (cosine + keyword, fused with RRF, filtered by organization).
 * Used by tests and the offline evaluation runner.
 */
export async function memoryRetriever(
  ai: AiClient,
  docs: { organizationId: string; documentId: string; title: string; text: string; kind?: KnowledgeKind }[],
): Promise<PolicyRetriever> {
  const rows: (RetrievedChunk & { organizationId: string; kind: KnowledgeKind; vector: number[] })[] = [];
  for (const d of docs) {
    const chunks = chunkText(d.text);
    const vectors = await ai.embed(
      { organizationId: d.organizationId },
      chunks.map((c) => `${d.title}${c.heading ? ` › ${c.heading}` : ""}\n${c.content}`),
    );
    chunks.forEach((c, i) =>
      rows.push({
        chunkId: `${d.documentId}#${c.index}`,
        documentId: d.documentId,
        documentTitle: d.title,
        heading: c.heading,
        content: c.content,
        score: 0,
        organizationId: d.organizationId,
        kind: d.kind ?? "POLICY",
        vector: vectors[i]!,
      }),
    );
  }

  const cosine = (a: number[], b: number[]) => {
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! ** 2; nb += b[i]! ** 2; }
    return dot / (Math.sqrt(na * nb) || 1);
  };
  const terms = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

  return {
    async search(organizationId, query, k = 5, opts = {}) {
      const kinds: KnowledgeKind[] = opts.kinds?.length ? opts.kinds : ["POLICY"];
      const [qv] = await ai.embed({ organizationId }, [query]);
      const own = rows.filter((r) => r.organizationId === organizationId && kinds.includes(r.kind));
      const byVector = [...own].sort((a, b) => cosine(b.vector, qv!) - cosine(a.vector, qv!)).map((r) => r.chunkId);
      const qt = terms(query);
      const byKeyword = own
        .map((r) => ({ id: r.chunkId, hits: [...terms(`${r.heading ?? ""} ${r.content}`)].filter((t) => qt.has(t)).length }))
        .filter((x) => x.hits > 0)
        .sort((a, b) => b.hits - a.hits)
        .map((x) => x.id);
      const fused = fuseRankings([byVector, byKeyword]);
      return [...fused.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, k)
        .map(([id, score]) => {
          const { vector: _v, organizationId: _o, kind: _k, ...chunk } = own.find((r) => r.chunkId === id)!;
          return { ...chunk, score };
        });
    },
  };
}
