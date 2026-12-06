/**
 * Document upload and visibility rules against the real database.
 * Files go to an in-memory store and indexing jobs to a list, so only
 * Postgres is needed (run: pnpm test:integration after pnpm db:seed).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { prismaDocumentService } from "../modules/documents/service";
import { HttpError } from "../lib/errors";
import type { ObjectStorage } from "../lib/storage";
import type { JobQueue, WorkflowJob } from "../workflow/queue";
import type { Role } from "@procureai/shared";

const prisma = new PrismaClient();
const files = new Map<string, Buffer>();
const storage: ObjectStorage = {
  async put(key, body) { files.set(key, body); },
  async get(key) { return files.get(key)!; },
};
const jobs: WorkflowJob[] = [];
const queue: JobQueue = { async enqueue(job) { jobs.push(job); }, async close() {} };
const docs = prismaDocumentService(prisma, storage, queue);

let org: string;
const actors: Record<string, { id: string; role: Role }> = {};
const createdDocs: string[] = [];
const createdRequests: string[] = [];
let draftId: string;

const text = (name: string, body: string) => ({ originalname: name, buffer: Buffer.from(body, "utf8") });
const expectStatus = async (p: Promise<unknown>, status: number) => {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof HttpError && e.status === status);
};

beforeAll(async () => {
  org = (await prisma.organization.findUniqueOrThrow({ where: { slug: "acme-steel" } })).id;
  for (const [key, email] of Object.entries({ employee: "employee@acme-steel.test", employee2: "employee2@acme-steel.test", manager: "procurement@acme-steel.test", admin: "admin@acme-steel.test" })) {
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    actors[key] = { id: u.id, role: u.role };
  }
  const pr = await prisma.purchaseRequest.create({
    data: {
      organizationId: org, number: `PR-TEST-${Date.now()}`, title: "Document rules test", department: "Maintenance",
      status: "DRAFT", estimatedBudget: 1000, requesterId: actors.employee!.id,
    },
  });
  draftId = pr.id;
  createdRequests.push(pr.id);
});

afterAll(async () => {
  await prisma.documentChunk.deleteMany({ where: { documentId: { in: createdDocs } } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...createdDocs, ...createdRequests] } } });
  await prisma.document.deleteMany({ where: { id: { in: createdDocs } } });
  await prisma.purchaseRequest.deleteMany({ where: { id: { in: createdRequests } } });
  await prisma.$disconnect();
});

describe("supporting documents", () => {
  it("the requester attaches a supporting document to their own draft", async () => {
    const d = await docs.upload(org, actors.employee!, text("spec.md", "# Gloves spec\nEN 12477 type A"), { kind: "SUPPORTING", purchaseRequestId: draftId });
    createdDocs.push(d.id);
    expect(d.kind).toBe("SUPPORTING");
    const list = await docs.list(org, actors.employee!, { purchaseRequestId: draftId, kind: "SUPPORTING" });
    expect(list.map((x) => x.id)).toContain(d.id);
  });

  it("another employee cannot attach to or list someone else's request", async () => {
    await expectStatus(docs.upload(org, actors.employee2!, text("x.md", "x"), { kind: "SUPPORTING", purchaseRequestId: draftId }), 404);
    await expectStatus(docs.list(org, actors.employee2!, { purchaseRequestId: draftId, kind: "SUPPORTING" }), 404);
  });

  it("an employee cannot list or download supplier quotations, even on their own request", async () => {
    await expectStatus(docs.list(org, actors.employee!, { purchaseRequestId: draftId }), 403);
    await expectStatus(docs.list(org, actors.employee!, { purchaseRequestId: draftId, kind: "QUOTATION" }), 403);
    const quote = await prisma.document.findFirstOrThrow({ where: { organizationId: org, kind: "QUOTATION" } });
    await expectStatus(docs.download(org, actors.employee!, quote.id), 404);
  });
});

describe("knowledge base", () => {
  it("an admin uploads a historical contract with no request, and it is queued for indexing", async () => {
    const d = await docs.upload(org, actors.admin!, text("rate-contract.md", "# Rate contract\n## Rates\nWidget: INR 100"), { kind: "CONTRACT" });
    createdDocs.push(d.id);
    expect(d.purchaseRequestId).toBeNull();
    expect(jobs.some((j) => j.kind === "index_document" && j.documentId === d.id)).toBe(true);
    const contracts = await docs.list(org, actors.manager!, { kind: "CONTRACT" });
    expect(contracts.every((c) => c.purchaseRequestId === null)).toBe(true);
    expect(contracts.map((c) => c.id)).toContain(d.id);
  });

  it("an employee cannot upload or list contracts", async () => {
    await expectStatus(docs.upload(org, actors.employee!, text("c.md", "x"), { kind: "CONTRACT" }), 403);
    await expectStatus(docs.list(org, actors.employee!, { kind: "CONTRACT" }), 403);
  });
});
