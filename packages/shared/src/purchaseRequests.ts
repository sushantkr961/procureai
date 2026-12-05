import { z } from "zod";

export const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export const PR_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "IN_REVIEW",
  "AWAITING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "ORDERED",
] as const;
export type PurchaseRequestStatus = (typeof PR_STATUSES)[number];

export const PR_ACTIONS = [
  "submit",
  "start_review",
  "send_for_approval",
  "approve",
  "reject",
  "request_changes",
  "revise",
] as const;
export type PurchaseRequestAction = (typeof PR_ACTIONS)[number];

const money = z.coerce.number().positive().max(1_000_000_000).multipleOf(0.01);

export const PurchaseRequestItemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  quantity: z.coerce.number().positive().max(1_000_000),
  unit: z.string().trim().min(1).max(20).default("pcs"),
  estimatedUnitPrice: money.optional(),
  specification: z.string().trim().max(2000).optional(),
});

export const PurchaseRequestInputSchema = z.object({
  title: z.string().trim().min(3).max(200),
  department: z.string().trim().min(1).max(80),
  priority: z.enum(PRIORITIES).default("MEDIUM"),
  estimatedBudget: money,
  expectedDeliveryDate: z.coerce.date().optional(),
  justification: z.string().trim().max(4000).optional(),
  items: z.array(PurchaseRequestItemSchema).min(1).max(100),
});
export type PurchaseRequestInput = z.infer<typeof PurchaseRequestInputSchema>;

export const PurchaseRequestUpdateSchema = PurchaseRequestInputSchema.partial();
export type PurchaseRequestUpdate = z.infer<typeof PurchaseRequestUpdateSchema>;

export const PurchaseRequestQuerySchema = z.object({
  status: z.enum(PR_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  department: z.string().trim().max(80).optional(),
  q: z.string().trim().max(100).optional(),
  mine: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
});
export type PurchaseRequestQuery = z.infer<typeof PurchaseRequestQuerySchema>;

export const TransitionInputSchema = z.object({
  action: z.enum(PR_ACTIONS),
  comment: z.string().trim().max(2000).optional(),
});
export type TransitionInput = z.infer<typeof TransitionInputSchema>;
