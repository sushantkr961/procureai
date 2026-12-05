import { z } from "zod";

export const WorkflowDecisionSchema = z
  .object({
    decision: z.enum(["approve", "reject", "request_changes"]),
    comment: z.string().trim().max(2000).optional(),
    /** Defaults to the AI recommendation. Choosing another quotation is an override and needs a comment. */
    selectedQuotationId: z.string().min(1).max(64).optional(),
  })
  .refine((d) => d.decision === "approve" || !!d.comment?.trim(), {
    message: "A comment is required to reject or request changes",
    path: ["comment"],
  });
export type WorkflowDecisionInput = z.infer<typeof WorkflowDecisionSchema>;

export const ConfirmPurchaseOrderSchema = z.object({
  confirm: z.boolean(),
  comment: z.string().trim().max(2000).optional(),
});
export type ConfirmPurchaseOrderInput = z.infer<typeof ConfirmPurchaseOrderSchema>;

const money = z.coerce.number().nonnegative().max(1_000_000_000);

export const QuotationCorrectionSchema = z
  .object({
    items: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(200),
          quantity: z.coerce.number().positive().max(1_000_000),
          unit: z.string().trim().min(1).max(20),
          unitPrice: money,
          taxRate: z.coerce.number().min(0).max(100),
        }),
      )
      .min(1)
      .max(100)
      .optional(),
    deliveryDays: z.coerce.number().int().min(0).max(365).nullable().optional(),
    paymentTerms: z.string().trim().max(200).nullable().optional(),
    advancePaymentPercent: z.coerce.number().min(0).max(100).nullable().optional(),
    warrantyMonths: z.coerce.number().int().min(0).max(240).nullable().optional(),
    comment: z.string().trim().min(3).max(1000),
  })
  .refine((d) => Object.keys(d).some((k) => k !== "comment"), { message: "Nothing to correct" });
export type QuotationCorrectionInput = z.infer<typeof QuotationCorrectionSchema>;

export const WeightsSchema = z
  .object({
    cost: z.number().min(0).max(1),
    delivery: z.number().min(0).max(1),
    paymentTerm: z.number().min(0).max(1),
    performance: z.number().min(0).max(1),
  })
  .refine((w) => Math.abs(w.cost + w.delivery + w.paymentTerm + w.performance - 1) < 0.001, {
    message: "Weights must add up to 1",
  });
export type WeightsInput = z.infer<typeof WeightsSchema>;

export const AssistantQuestionSchema = z.object({
  question: z.string().trim().min(3).max(1000),
  purchaseRequestId: z.string().min(1).max(64).optional(),
});
export type AssistantQuestion = z.infer<typeof AssistantQuestionSchema>;
