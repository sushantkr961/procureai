/** Thin client for the API, reached through the Next.js /api proxy. */

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: body ? (isForm ? (body as FormData) : JSON.stringify(body)) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? "ERROR", err.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body),
};

export const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : "";
};

// ---------- response types (mirror the API) ----------

import type { PurchaseRequestAction, PurchaseRequestStatus, Role } from "@procureai/shared";

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  organizationId: string | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface Supplier {
  id: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  categories: string[];
  products: string[];
  defaultPaymentTerm: string | null;
  rating: number;
  onTimeDeliveryRate: number;
  avgDeliveryDays: number | null;
  isActive: boolean;
}

export interface SupplierStats {
  quotationCount: number;
  averageQuotationTotal: number | null;
  lastQuotationAt: string | null;
  purchaseOrderCount: number;
}

export interface PurchaseRequestSummary {
  id: string;
  number: string;
  title: string;
  department: string;
  priority: string;
  status: PurchaseRequestStatus;
  estimatedBudget: number;
  expectedDeliveryDate: string | null;
  requester: { id: string; name: string };
  itemCount: number;
  createdAt: string;
}

export interface PurchaseRequestDetail extends PurchaseRequestSummary {
  justification: string | null;
  items: { id: string; name: string; quantity: number; unit: string; estimatedUnitPrice: number | null; specification: string | null }[];
  approvals: { id: string; decision: string; comment: string | null; approver: { id: string; name: string }; createdAt: string }[];
  quotationCount: number;
  availableActions: PurchaseRequestAction[];
}

export interface DocumentInfo {
  id: string;
  kind: string;
  status: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  chunkCount?: number;
}

export interface Quotation {
  id: string;
  supplier: { id: string; name: string };
  document: { id: string; title: string } | null;
  reference: string | null;
  subtotal: number | null;
  taxAmount: number | null;
  total: number | null;
  deliveryDays: number | null;
  paymentTerms: string | null;
  advancePaymentPercent: number | null;
  warrantyMonths: number | null;
  issues: string[];
  suspiciousContent: boolean;
  isVerified: boolean;
  items: { name: string; quantity: number; unit: string; unitPrice: number; taxRate: number }[];
}

export interface RankedQuote {
  quotationId: string;
  supplierId: string;
  supplierName: string;
  rank: number;
  score: number;
  breakdown: { cost: number; delivery: number; paymentTerm: number; performance: number };
  total: number;
  deliveryDays: number | null;
  reasons: string[];
  warnings: string[];
}

export interface Recommendation {
  weights: { cost: number; delivery: number; paymentTerm: number; performance: number };
  ranked: RankedQuote[];
  excluded: { quotationId: string; supplierName: string; reason: string }[];
  recommended: RankedQuote | null;
  savingsVsHighest: number | null;
  withinBudget: boolean | null;
  narrative: { recommendedSupplier: string; summary: string; keyReasons: string[]; risks: string[] };
  narrativeSource: "model" | "template";
}

export interface PolicyFinding {
  rule: string;
  status: "PASS" | "FAIL" | "WARN" | "NOT_APPLICABLE" | "UNVERIFIED";
  explanation: string;
  citations: { ref: string; documentTitle: string; heading: string | null; excerpt: string }[];
}

export interface WorkflowRun {
  id: string;
  status: "QUEUED" | "RUNNING" | "AWAITING_APPROVAL" | "COMPLETED" | "FAILED" | "CANCELLED";
  error: string | null;
  attempts: number;
  recommendation: Recommendation | null;
  policyFindings: { findings: PolicyFinding[]; overall: string; requiredApprovals: string | null; passagesUsed: number } | null;
  stages: { name: string; status: string; attempts: number; error: string | null; startedAt?: string | null; finishedAt?: string | null; output: unknown }[];
  pendingAction: { id: string; status: string; preview: Record<string, unknown>; result: unknown } | null;
  allowedActions: ("decide" | "confirm_po" | "retry")[];
}

export interface Dashboard {
  totalPurchaseRequests: number;
  purchaseRequestsByStatus: Record<string, number>;
  activeSuppliers: number;
  pendingApprovals: number;
  approvedPurchaseOrders: number;
  totalProcurementExpenses: number;
  estimatedSavings: number;
  aiRequests: number;
  tokenConsumption: { prompt: number; completion: number; total: number };
  estimatedAiCostUsd: number;
  averageProcessingMs: number | null;
  workflowRuns: Record<string, number>;
}
