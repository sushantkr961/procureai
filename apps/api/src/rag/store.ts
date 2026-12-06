import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import type { AiClient } from "../ai/client";
import { EMBEDDING_DIMENSIONS } from "../ai/types";
import { chunkText } from "./chunker";

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  heading: string | null;
  content: string;
  score: number;
}

/**
 * The knowledge base: policies and internal guidelines (kind POLICY) and
 * historical contracts (kind CONTRACT, not attached to a purchase request).
 */
export type KnowledgeKind = "POLICY" | "CONTRACT";

export interface SearchOptions {
  /** Which knowledge-base documents to search. Default: policies only. */
  kinds?: KnowledgeKind[];
}

export interface PolicyRetriever {
  search(organizationId: string, query: string, k?: number, opts?: SearchOptions): Promise<RetrievedChunk[]>;
}

/** Documents that belong in the knowledge base and are chunked for retrieval. */
export const isKnowledgeDocument = (d: { kind: string; purchaseRequestId: string | null }) =>
  d.kind === "POLICY" || (d.kind === "CONTRACT" && d.purchaseRequestId === null);

export const toVectorLiteral = (v: number[]) => {
  if (v.length !== EMBEDDING_DIMENSIONS || v.some((x) => !Number.isFinite(x))) throw new Error("Invalid embedding");
  return `[${v.join(",")}]`;
};

/**
 * Reciprocal rank fusion: combines the vector ranking and the keyword
 * ranking without having to calibrate their very different scores.
 */
export function fuseRankings(lists: string[][], k = 60): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)));
  }
  return scores;
}

/** (Re)indexes one document: chunk, embed, replace its chunks. */
export async function indexDocument(prisma: PrismaClient, ai: AiClient, organizationId: string, documentId: string): Promise<number> {
  const doc = await prisma.document.findFirst({ where: { id: documentId, organizationId } });
  if (!doc?.textContent) return 0;
  const chunks = chunkText(doc.textContent);
  if (chunks.length === 0) return 0;

  // Embed "title › heading: content" so short sections keep their context.
  const vectors = await ai.embed(
    { organizationId },
    chunks.map((c) => `${doc.title}${c.heading ? ` › ${c.heading}` : ""}\n${c.content}`),
  );

  await prisma.$transaction(async (tx) => {
    await tx.documentChunk.deleteMany({ where: { documentId, organizationId } });
    for (const [i, c] of chunks.entries()) {
      await tx.$executeRaw`
        INSERT INTO "DocumentChunk" ("id", "organizationId", "documentId", "chunkIndex", "content", "heading", "embedding", "createdAt")
        VALUES (${randomUUID()}, ${organizationId}, ${documentId}, ${c.index}, ${c.content}, ${c.heading}, ${toVectorLiteral(vectors[i]!)}::vector, NOW())`;
    }
  });
  return chunks.length;
}

/**
 * Hybrid retrieval: pgvector cosine similarity + Postgres full-text search,
 * fused with RRF. organizationId is in both WHERE clauses, so one tenant's
 * documents can never be retrieved for another tenant. Contracts attached to a
 * purchase request are never part of the knowledge base.
 */
export function pgRetriever(prisma: PrismaClient, ai: AiClient): PolicyRetriever {
  return {
    async search(organizationId, query, k = 5, opts = {}) {
      const kinds: string[] = opts.kinds?.length ? opts.kinds : ["POLICY"];
      const [qv] = await ai.embed({ organizationId }, [query]);
      const vec = toVectorLiteral(qv!);
      const pool = Math.max(k * 3, 10);

      const vectorHits = await prisma.$queryRaw<{ id: string }[]>`
        SELECT c."id"
        FROM "DocumentChunk" c
        JOIN "Document" d ON d."id" = c."documentId"
        WHERE c."organizationId" = ${organizationId} AND d."kind"::text = ANY(${kinds}::text[]) AND d."purchaseRequestId" IS NULL
          AND c."embedding" IS NOT NULL
        ORDER BY c."embedding" <=> ${vec}::vector
        LIMIT ${pool}`;

      const keywordHits = await prisma.$queryRaw<{ id: string }[]>`
        SELECT c."id"
        FROM "DocumentChunk" c
        JOIN "Document" d ON d."id" = c."documentId"
        WHERE c."organizationId" = ${organizationId} AND d."kind"::text = ANY(${kinds}::text[]) AND d."purchaseRequestId" IS NULL
          AND to_tsvector('english', coalesce(c."heading", '') || ' ' || c."content") @@ websearch_to_tsquery('english', ${query})
        ORDER BY ts_rank(to_tsvector('english', coalesce(c."heading", '') || ' ' || c."content"), websearch_to_tsquery('english', ${query})) DESC
        LIMIT ${pool}`;

      const fused = fuseRankings([vectorHits.map((h) => h.id), keywordHits.map((h) => h.id)]);
      const top = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
      if (top.length === 0) return [];

      const rows = await prisma.documentChunk.findMany({
        where: { id: { in: top.map(([id]) => id) }, organizationId },
        include: { document: { select: { title: true } } },
      });
      return top
        .map(([id, score]) => {
          const r = rows.find((x) => x.id === id);
          return r
            ? { chunkId: r.id, documentId: r.documentId, documentTitle: r.document.title, heading: r.heading, content: r.content, score }
            : null;
        })
        .filter((x): x is RetrievedChunk => x !== null);
    },
  };
}
