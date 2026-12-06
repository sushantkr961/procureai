import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { can, type Role } from "@procureai/shared";
import { forbidden, HttpError, notFound } from "../../lib/errors";
import type { ObjectStorage } from "../../lib/storage";
import { isKnowledgeDocument } from "../../rag/store";
import type { JobQueue } from "../../workflow/queue";
import { detectType, extractDocumentText, MAX_UPLOAD_BYTES } from "./text";

export type DocumentKind = "QUOTATION" | "CONTRACT" | "POLICY" | "SUPPORTING";

export interface UploadInput {
  kind: DocumentKind;
  purchaseRequestId?: string;
  title?: string;
}

export interface DocumentView {
  id: string;
  kind: DocumentKind;
  status: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  purchaseRequestId: string | null;
  createdAt: string;
  chunkCount?: number;
}

export interface DocumentService {
  upload(orgId: string, actor: { id: string; role: Role }, file: { originalname: string; buffer: Buffer }, input: UploadInput): Promise<DocumentView>;
  list(orgId: string, actor: { id: string; role: Role }, filter: { purchaseRequestId?: string; kind?: DocumentKind }): Promise<DocumentView[]>;
  download(orgId: string, actor: { id: string; role: Role }, id: string): Promise<{ fileName: string; mimeType: string; body: Buffer }>;
}

/**
 * Who may upload which kind of document. Policies, guidelines and historical
 * contracts (a contract with no purchase request) form the knowledge base.
 */
function uploadPermission(kind: DocumentKind, forRequest: boolean) {
  if (kind === "POLICY" || (kind === "CONTRACT" && !forRequest)) return "policy:manage" as const;
  if (kind === "QUOTATION" || kind === "CONTRACT") return "supplier:manage" as const;
  return "document:upload" as const;
}

const safeFileName = (name: string) =>
  name.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").slice(-120) || "document";

export function prismaDocumentService(prisma: PrismaClient, storage: ObjectStorage, queue: JobQueue): DocumentService {
  const toView = (d: { id: string; kind: DocumentKind; status: string; title: string; fileName: string; mimeType: string; sizeBytes: number; purchaseRequestId: string | null; createdAt: Date; _count?: { chunks: number } }): DocumentView => ({
    id: d.id,
    kind: d.kind,
    status: d.status,
    title: d.title,
    fileName: d.fileName,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    purchaseRequestId: d.purchaseRequestId,
    createdAt: d.createdAt.toISOString(),
    ...(d._count && { chunkCount: d._count.chunks }),
  });

  async function visibleRequest(orgId: string, actor: { id: string; role: Role }, prId: string) {
    const pr = await prisma.purchaseRequest.findFirst({
      where: { id: prId, organizationId: orgId, ...(!can(actor.role, "pr:view_all") && { requesterId: actor.id }) },
    });
    if (!pr) throw notFound("Purchase request not found");
    return pr;
  }

  return {
    async upload(orgId, actor, file, input) {
      if (!can(actor.role, uploadPermission(input.kind, !!input.purchaseRequestId))) throw forbidden(`Your role cannot upload ${input.kind.toLowerCase()} documents`);
      if (file.buffer.length > MAX_UPLOAD_BYTES) throw new HttpError(413, "TOO_LARGE", "Files must be 10 MB or smaller");
      if (input.kind === "POLICY" && input.purchaseRequestId) throw new HttpError(400, "BAD_REQUEST", "Policies are not attached to a request");
      if (input.kind !== "POLICY" && input.kind !== "CONTRACT" && !input.purchaseRequestId) throw new HttpError(400, "BAD_REQUEST", "Attach this document to a purchase request");

      if (input.purchaseRequestId) {
        const pr = await visibleRequest(orgId, actor, input.purchaseRequestId);
        if (input.kind === "QUOTATION" && !["SUBMITTED", "IN_REVIEW"].includes(pr.status)) {
          throw new HttpError(409, "INVALID_STATE", "Quotations can only be added while the request is submitted or in review");
        }
        if (input.kind === "SUPPORTING" && !["DRAFT", "SUBMITTED", "IN_REVIEW"].includes(pr.status)) {
          throw new HttpError(409, "INVALID_STATE", "Supporting documents can only be added before the request goes for approval");
        }
      }

      const type = detectType(file.originalname, file.buffer);
      const text = await extractDocumentText(type, file.buffer);
      const fileName = safeFileName(file.originalname);
      const storageKey = `${orgId}/${randomUUID()}/${fileName}`;
      await storage.put(storageKey, file.buffer, type);

      const doc = await prisma.document.create({
        data: {
          organizationId: orgId,
          purchaseRequestId: input.purchaseRequestId ?? null,
          kind: input.kind,
          status: "UPLOADED",
          title: input.title?.trim() || fileName.replace(/\.[^.]+$/, "").replace(/_/g, " "),
          fileName,
          mimeType: type,
          sizeBytes: file.buffer.length,
          storageKey,
          textContent: text,
          uploadedById: actor.id,
        },
      });
      await prisma.auditLog.create({
        data: { organizationId: orgId, actorId: actor.id, action: "document.uploaded", entityType: "Document", entityId: doc.id, details: { kind: doc.kind, sizeBytes: doc.sizeBytes } },
      });
      if (isKnowledgeDocument(doc)) await queue.enqueue({ kind: "index_document", organizationId: orgId, documentId: doc.id });
      return toView(doc);
    },

    async list(orgId, actor, filter) {
      // A requester who cannot see every request sees only the supporting
      // documents of their own requests, never the suppliers' quotations.
      if (filter.purchaseRequestId && !can(actor.role, "pr:view_all") && filter.kind !== "SUPPORTING") throw forbidden();
      if (filter.purchaseRequestId) await visibleRequest(orgId, actor, filter.purchaseRequestId);
      else if (!can(actor.role, "pr:view_all") && filter.kind !== "POLICY") throw forbidden();
      // Without a request, contracts means the knowledge base's historical contracts.
      const knowledgeContracts = filter.kind === "CONTRACT" && !filter.purchaseRequestId;
      const docs = await prisma.document.findMany({
        where: {
          organizationId: orgId,
          ...(filter.purchaseRequestId && { purchaseRequestId: filter.purchaseRequestId }),
          ...(knowledgeContracts && { purchaseRequestId: null }),
          ...(filter.kind && { kind: filter.kind }),
        },
        include: { _count: { select: { chunks: true } } },
        orderBy: { createdAt: "desc" },
        take: 200,
      });
      return docs.map(toView);
    },

    async download(orgId, actor, id) {
      const doc = await prisma.document.findFirst({ where: { id, organizationId: orgId } });
      if (!doc) throw notFound("Document not found");
      if (!can(actor.role, "pr:view_all") && doc.kind !== "SUPPORTING" && doc.kind !== "POLICY") throw notFound("Document not found");
      if (doc.purchaseRequestId) await visibleRequest(orgId, actor, doc.purchaseRequestId);
      // Seed documents have no stored file; serve their text instead.
      const body = doc.storageKey.startsWith("seed/") ? Buffer.from(doc.textContent ?? "", "utf8") : await storage.get(doc.storageKey);
      return { fileName: doc.fileName, mimeType: doc.mimeType, body };
    },
  };
}
