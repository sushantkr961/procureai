import type { PurchaseRequestStatus } from "@procureai/shared";
import type { ExtractionOutcome, SupplierRef } from "../agents/extraction";
import type { QuoteFacts, Weights } from "../agents/comparison";

/**
 * Everything the workflow and AI tools read or write, behind one interface.
 * The Prisma implementation is in prismaData.ts; tests use an in-memory one.
 * Every method takes organizationId and must scope by it.
 */

export type StageName = "extract" | "compare" | "policy_check" | "await_approval" | "draft_po" | "confirm_po";
export const STAGES: StageName[] = ["extract", "compare", "policy_check", "await_approval", "draft_po", "confirm_po"];

export type RunStatus = "QUEUED" | "RUNNING" | "AWAITING_APPROVAL" | "COMPLETED" | "FAILED" | "CANCELLED";
export type StageStatus = "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "SKIPPED";

export interface RequestInfo {
  id: string;
  number: string;
  title: string;
  department: string;
  status: PurchaseRequestStatus;
  estimatedBudget: number;
  requesterId: string;
  items: { name: string; quantity: number; unit: string }[];
}

export interface QuotationDocument {
  id: string;
  title: string;
  text: string;
  quotationId: string | null;
}

export interface SupplierProfile {
  id: string;
  name: string;
  contactName: string | null;
  email: string | null;
  categories: string[];
  products: string[];
  defaultPaymentTerm: string | null;
  rating: number;
  onTimeDeliveryRate: number;
  avgDeliveryDays: number | null;
  isActive: boolean;
}

export interface StageRecord {
  name: StageName;
  status: StageStatus;
  attempts: number;
  output: unknown;
  error: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface RunRecord {
  id: string;
  organizationId: string;
  purchaseRequestId: string;
  status: RunStatus;
  threadId: string;
  startedById: string;
  recommendation: unknown;
  policyFindings: unknown;
  error: string | null;
  attempts: number;
}

export interface PendingActionRecord {
  id: string;
  organizationId: string;
  workflowRunId: string | null;
  tool: string;
  input: unknown;
  preview: unknown;
  status: "PENDING" | "CONFIRMED" | "REJECTED";
  requestedById: string;
  decidedById: string | null;
  comment: string | null;
  result: unknown;
}

export interface ProcurementData {
  getRequest(orgId: string, prId: string): Promise<RequestInfo | null>;
  setRequestStatus(orgId: string, prId: string, status: PurchaseRequestStatus): Promise<void>;
  quotationDocuments(orgId: string, prId: string): Promise<QuotationDocument[]>;
  supplierDirectory(orgId: string): Promise<SupplierRef[]>;
  getSupplier(orgId: string, supplierId: string): Promise<SupplierProfile | null>;
  saveExtraction(orgId: string, prId: string, documentId: string, outcome: ExtractionOutcome): Promise<string | null>;
  quotationFacts(orgId: string, prId: string, itemsRequested: number): Promise<QuoteFacts[]>;
  weights(orgId: string): Promise<Weights>;

  createRun(orgId: string, prId: string, startedById: string): Promise<RunRecord>;
  /** The run for this request that is queued, running or waiting for a person, if any. */
  activeRun(orgId: string, prId: string): Promise<RunRecord | null>;
  listRuns(orgId: string, prId: string): Promise<RunRecord[]>;
  getRun(orgId: string, runId: string): Promise<RunRecord | null>;
  updateRun(runId: string, patch: Partial<Pick<RunRecord, "status" | "recommendation" | "policyFindings" | "error" | "attempts">> & { completed?: boolean }): Promise<void>;
  getStages(runId: string): Promise<StageRecord[]>;
  saveStage(runId: string, name: StageName, patch: Partial<Omit<StageRecord, "name" | "startedAt" | "finishedAt">> & { started?: boolean; finished?: boolean }): Promise<void>;

  recordApproval(input: {
    orgId: string;
    prId: string;
    runId: string;
    approverId: string;
    decision: "APPROVED" | "REJECTED" | "CHANGES_REQUESTED";
    comment: string | null;
    selectedQuotationId: string | null;
    overrodeAi: boolean;
  }): Promise<void>;

  createPendingAction(input: Omit<PendingActionRecord, "id" | "status" | "decidedById" | "comment" | "result">): Promise<PendingActionRecord>;
  getPendingAction(orgId: string, id: string): Promise<PendingActionRecord | null>;
  /** Atomically moves a PENDING action to CONFIRMED/REJECTED; false if it was not PENDING. */
  decidePendingAction(orgId: string, id: string, patch: { status: "CONFIRMED" | "REJECTED"; decidedById: string; comment: string | null }): Promise<boolean>;
  setPendingActionResult(orgId: string, id: string, result: unknown): Promise<void>;

  createPurchaseOrder(input: {
    orgId: string;
    prId: string;
    quotationId: string;
    createdById: string;
    snapshot: Record<string, unknown>;
  }): Promise<{ id: string; number: string; total: number }>;

  audit(orgId: string, actorId: string | null, action: string, entityType: string, entityId: string, details?: Record<string, unknown>): Promise<void>;
}
