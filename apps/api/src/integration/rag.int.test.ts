/**
 * Policy indexing and retrieval against real Postgres + pgvector.
 * Uses the mock AI provider, so no API key or network is needed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { indexDocument, pgRetriever } from "../rag/store";
import { testAi } from "../test/ai";

const prisma = new PrismaClient();
const { ai } = testAi();
let acme: string;
let nimbus: string;

beforeAll(async () => {
  acme = (await prisma.organization.findUniqueOrThrow({ where: { slug: "acme-steel" } })).id;
  nimbus = (await prisma.organization.findUniqueOrThrow({ where: { slug: "nimbus-motors" } })).id;
  for (const orgId of [acme, nimbus]) {
    const docs = await prisma.document.findMany({
      where: { organizationId: orgId, OR: [{ kind: "POLICY" }, { kind: "CONTRACT", purchaseRequestId: null }] },
    });
    for (const d of docs) await indexDocument(prisma, ai, orgId, d.id);
  }
});

afterAll(() => prisma.$disconnect());

describe("pgvector retrieval", () => {
  it("stores an embedding for every chunk", async () => {
    const [row] = await prisma.$queryRaw<{ total: bigint; embedded: bigint }[]>`
      SELECT count(*) AS total, count("embedding") AS embedded FROM "DocumentChunk" WHERE "organizationId" = ${acme}`;
    expect(Number(row!.total)).toBeGreaterThan(5);
    expect(row!.embedded).toBe(row!.total);
  });

  it("re-indexing replaces chunks instead of duplicating them", async () => {
    const doc = await prisma.document.findFirstOrThrow({ where: { organizationId: acme, kind: "POLICY" } });
    const before = await prisma.documentChunk.count({ where: { documentId: doc.id } });
    await indexDocument(prisma, ai, acme, doc.id);
    expect(await prisma.documentChunk.count({ where: { documentId: doc.id } })).toBe(before);
  });

  it("returns the relevant passage from the caller's organization only", async () => {
    const retriever = pgRetriever(prisma, ai);
    const hits = await retriever.search(acme, "advance payment percentage limit", 4);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => /advance payment/i.test(h.content))).toBe(true);
    const ids = hits.map((h) => h.documentId);
    const foreign = await prisma.document.count({ where: { id: { in: ids }, organizationId: { not: acme } } });
    expect(foreign).toBe(0);
  });

  it("an organization cannot retrieve another organization's policy text", async () => {
    const retriever = pgRetriever(prisma, ai);
    // "ACME-QA-007" only exists in Acme's quality policy.
    const hits = await retriever.search(nimbus, "ACME-QA-007 mill test certificate ISO 9001 bearings", 10);
    expect(hits.every((h) => !h.content.includes("ISO 9001"))).toBe(true);
  });

  it("searches historical contracts only when asked, and never another organization's", async () => {
    const retriever = pgRetriever(prisma, ai);
    const query = "agreed contract rate deep groove ball bearing 6205";
    // Default search covers policies and guidelines only.
    const policiesOnly = await retriever.search(acme, query, 6);
    expect(policiesOnly.some((h) => h.content.includes("905"))).toBe(false);
    // Procurement roles also search contracts (the tool decides by role).
    const withContracts = await retriever.search(acme, query, 6, { kinds: ["POLICY", "CONTRACT"] });
    expect(withContracts.some((h) => h.content.includes("INR 905"))).toBe(true);
    // Nimbus never sees Acme's contract.
    const nimbusHits = await retriever.search(nimbus, query, 10, { kinds: ["POLICY", "CONTRACT"] });
    expect(nimbusHits.every((h) => !h.content.includes("INR 905"))).toBe(true);
  });
});
