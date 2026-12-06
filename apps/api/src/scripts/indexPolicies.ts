/**
 * Chunks and embeds every knowledge-base document (all organizations):
 * policies and guidelines, plus historical contracts not tied to a request.
 * Run after `pnpm db:seed` and whenever policies change: pnpm rag:index
 */
import { loadEnv } from "../config/env";
import { getPrisma } from "../lib/prisma";
import { createAiClient, prismaUsageRecorder } from "../ai";
import { indexDocument } from "../rag/store";

const env = loadEnv();
const prisma = getPrisma();
const ai = createAiClient(env, prismaUsageRecorder(prisma));

const docs = await prisma.document.findMany({
  where: { textContent: { not: null }, OR: [{ kind: "POLICY" }, { kind: "CONTRACT", purchaseRequestId: null }] },
  select: { id: true, organizationId: true, title: true },
  orderBy: { createdAt: "asc" },
});

let total = 0;
for (const doc of docs) {
  const n = await indexDocument(prisma, ai, doc.organizationId, doc.id);
  total += n;
  console.log(`  ${n.toString().padStart(3)} chunks  ${doc.title}`);
}
console.log(`Indexed ${docs.length} knowledge-base documents into ${total} chunks using the ${ai.providerName} provider.`);
await prisma.$disconnect();
