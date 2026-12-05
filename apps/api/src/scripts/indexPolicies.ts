/**
 * Chunks and embeds every policy document (all organizations).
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
  where: { kind: "POLICY", textContent: { not: null } },
  select: { id: true, organizationId: true, title: true },
  orderBy: { createdAt: "asc" },
});

let total = 0;
for (const doc of docs) {
  const n = await indexDocument(prisma, ai, doc.organizationId, doc.id);
  total += n;
  console.log(`  ${n.toString().padStart(3)} chunks  ${doc.title}`);
}
console.log(`Indexed ${docs.length} policy documents into ${total} chunks using the ${ai.providerName} provider.`);
await prisma.$disconnect();
