import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { SupplierInputSchema, SupplierQuerySchema, SupplierUpdateSchema } from "@procureai/shared";
import { currentUser, requirePermission, tenantId } from "../../auth/middleware";
import { asyncHandler, PaginationSchema, parse } from "../../lib/http";
import type { SupplierService } from "./service";

const CompareSchema = z.object({
  ids: z
    .string()
    .transform((s) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))])
    .pipe(z.array(z.string().min(1)).min(2, "Pick at least 2 suppliers").max(5, "Compare at most 5 suppliers")),
});

const IdSchema = z.object({ id: z.string().min(1).max(64) });

export function supplierRouter(service: SupplierService): ExpressRouter {
  const router = Router();

  router.get(
    "/",
    requirePermission("supplier:view"),
    asyncHandler(async (req, res) => {
      const query = parse(SupplierQuerySchema, req.query);
      const { page, pageSize } = parse(PaginationSchema, req.query);
      res.json(await service.list(tenantId(req), query, page, pageSize));
    }),
  );

  // Declared before "/:id" so "compare" is not read as an id.
  router.get(
    "/compare",
    requirePermission("supplier:view"),
    asyncHandler(async (req, res) => {
      const { ids } = parse(CompareSchema, req.query);
      res.json({ suppliers: await service.compare(tenantId(req), ids) });
    }),
  );

  router.get(
    "/:id",
    requirePermission("supplier:view"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.json(await service.get(tenantId(req), id));
    }),
  );

  router.post(
    "/",
    requirePermission("supplier:manage"),
    asyncHandler(async (req, res) => {
      const input = parse(SupplierInputSchema, req.body);
      res.status(201).json(await service.create(tenantId(req), currentUser(req).id, input));
    }),
  );

  router.patch(
    "/:id",
    requirePermission("supplier:manage"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      const input = parse(SupplierUpdateSchema, req.body);
      res.json(await service.update(tenantId(req), currentUser(req).id, id, input));
    }),
  );

  return router;
}
