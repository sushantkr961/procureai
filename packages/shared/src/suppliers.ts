import { z } from "zod";

export const SupplierInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  contactName: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(500).optional(),
  categories: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  products: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  defaultPaymentTerm: z.string().trim().max(60).optional(),
  rating: z.number().min(1).max(5).default(3),
  onTimeDeliveryRate: z.number().min(0).max(1).default(0.9),
  avgDeliveryDays: z.number().int().min(0).max(365).optional(),
  isActive: z.boolean().default(true),
});
export type SupplierInput = z.infer<typeof SupplierInputSchema>;

export const SupplierUpdateSchema = SupplierInputSchema.partial();
export type SupplierUpdate = z.infer<typeof SupplierUpdateSchema>;

export const SUPPLIER_SORTS = ["name", "rating", "onTimeDeliveryRate", "createdAt"] as const;

export const SupplierQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(60).optional(),
  minRating: z.coerce.number().min(1).max(5).optional(),
  active: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  sort: z.enum(SUPPLIER_SORTS).default("name"),
  order: z.enum(["asc", "desc"]).default("asc"),
});
export type SupplierQuery = z.infer<typeof SupplierQuerySchema>;
