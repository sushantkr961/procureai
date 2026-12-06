import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import type { Role } from "@procureai/shared";
import type { Env } from "./config/env";
import { getPrisma } from "./lib/prisma";
import { s3Storage } from "./lib/storage";
import { createAiClient, prismaUsageRecorder } from "./ai";
import { indexDocument, pgRetriever } from "./rag/store";
import { prismaUserRepository } from "./auth/prismaUserRepository";
import { prismaSupplierService } from "./modules/suppliers/service";
import { prismaPurchaseRequestService } from "./modules/purchase-requests/service";
import { prismaDocumentService } from "./modules/documents/service";
import { prismaQuotationService } from "./modules/quotations/service";
import { prismaInsightsService } from "./modules/insights/service";
import { prismaProcurementData } from "./workflow/prismaData";
import { buildWorkflowGraph, runWorkflow } from "./workflow/graph";
import { bullQueue, redisConnection, type WorkflowJob } from "./workflow/queue";
import { workflowService } from "./workflow/service";
import { askAssistant } from "./workflow/assistant";
import { decidePendingAction } from "./workflow/tools";
import type { AppOptions } from "./app";
import { prismaPlatformService } from "./modules/platform/routes";
import { prismaPurchaseOrderService } from "./modules/purchase-orders/routes";

/** Builds every dependency once. Shared by the API server and the worker. */
export async function createContainer(env: Env) {
  const prisma = getPrisma();
  const ai = createAiClient(env, prismaUsageRecorder(prisma));
  const retriever = pgRetriever(prisma, ai);
  const data = prismaProcurementData(prisma);
  const storage = await s3Storage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    accessKeyId: env.S3_ACCESS_KEY,
    secretAccessKey: env.S3_SECRET_KEY,
    bucket: env.S3_BUCKET,
  });

  // LangGraph checkpoints live in their own schema so Prisma migrations never see them.
  const checkpointUrl = env.DATABASE_URL.split("?")[0]!;
  const checkpointer = PostgresSaver.fromConnString(checkpointUrl, { schema: "langgraph" });
  await checkpointer.setup();
  const graph = buildWorkflowGraph({ data, ai, retriever }, checkpointer);

  const connection = redisConnection(env.REDIS_URL);
  const queue = bullQueue(connection);

  const roleOf = async (userId: string): Promise<Role | null> =>
    (await prisma.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role ?? null;

  /** What the worker does with each job. */
  const handleJob = async (job: WorkflowJob) => {
    if (job.kind === "index_document") {
      return indexDocument(prisma, ai, job.organizationId, job.documentId);
    }
    return runWorkflow(graph, data, job);
  };

  const services: AppOptions["services"] = {
    suppliers: prismaSupplierService(prisma),
    purchaseRequests: prismaPurchaseRequestService(prisma),
    workflows: workflowService({ data, queue, retriever, roleOf }),
    documents: prismaDocumentService(prisma, storage, queue),
    quotations: prismaQuotationService(prisma),
    insights: prismaInsightsService(prisma),
    purchaseOrders: prismaPurchaseOrderService(prisma),
    platform: prismaPlatformService(prisma),
    assistant: {
      async ask(orgId, actor, input) {
        let context: Record<string, unknown> = {};
        if (input.purchaseRequestId) {
          const pr = await data.getRequest(orgId, input.purchaseRequestId);
          // Employees only see their own requests.
          if (pr && (actor.role !== "EMPLOYEE" || pr.requesterId === actor.id)) {
            const quotes = await data.quotationFacts(orgId, pr.id, pr.items.length);
            context = {
              purchaseRequest: { id: pr.id, number: pr.number, title: pr.title, status: pr.status, budget: pr.estimatedBudget },
              quotations: quotes.map((q) => ({ quotationId: q.quotationId, supplierId: q.supplierId, supplier: q.supplierName, total: q.total })),
            };
          }
        }
        return askAssistant(ai, { data, retriever }, { organizationId: orgId, actor }, input.question, context);
      },
      async decideAction(orgId, actor, actionId, confirm, comment) {
        return decidePendingAction({ data, retriever }, { organizationId: orgId, actor }, actionId, { confirm, comment });
      },
    },
  };

  return {
    prisma,
    queue,
    connection,
    handleJob,
    services,
    users: prismaUserRepository(prisma),
    async close() {
      await queue.close();
      await checkpointer.end();
      await prisma.$disconnect();
    },
  };
}
