import { Router, type RequestHandler, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { QuotationCorrectionSchema, WeightsSchema } from "@procureai/shared";
import { currentUser, requirePermission, tenantId } from "../../auth/middleware";
import { asyncHandler, parse } from "../../lib/http";
import type { InsightsService } from "./service";
import type { QuotationService } from "../quotations/service";

const IdSchema = z.object({ id: z.string().min(1).max(64) });
const actorOf = (req: Parameters<typeof currentUser>[0]) => ({ id: currentUser(req).id, role: currentUser(req).role });

export function insightsRouter(service: InsightsService, auth: RequestHandler): ExpressRouter {
  const router = Router();
  router.get(
    "/dashboard",
    auth,
    requirePermission("dashboard:view"),
    asyncHandler(async (req, res) => {
      res.json(await service.dashboard(tenantId(req)));
    }),
  );
  router.get(
    "/ai/usage",
    auth,
    requirePermission("observability:view"),
    asyncHandler(async (req, res) => {
      const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }), req.query);
      res.json(await service.usage(tenantId(req), days));
    }),
  );
  router.get(
    "/settings/weights",
    auth,
    requirePermission("dashboard:view"),
    asyncHandler(async (req, res) => {
      res.json(await service.weights(tenantId(req)));
    }),
  );
  router.put(
    "/settings/weights",
    auth,
    requirePermission("settings:manage"),
    asyncHandler(async (req, res) => {
      const w = parse(WeightsSchema, req.body);
      await service.updateWeights(tenantId(req), currentUser(req).id, w);
      res.json(w);
    }),
  );
  return router;
}

export function quotationRouter(service: QuotationService): ExpressRouter {
  const router = Router();
  router.get(
    "/by-request/:id",
    requirePermission("pr:view_all"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.json({ quotations: await service.listForRequest(tenantId(req), actorOf(req), id) });
    }),
  );
  router.patch(
    "/:id",
    requirePermission("supplier:manage"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.json(await service.correct(tenantId(req), actorOf(req), id, parse(QuotationCorrectionSchema, req.body)));
    }),
  );
  return router;
}
