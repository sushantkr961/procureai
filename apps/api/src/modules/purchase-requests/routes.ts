import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import {
  PurchaseRequestInputSchema,
  PurchaseRequestQuerySchema,
  PurchaseRequestUpdateSchema,
  TransitionInputSchema,
} from "@procureai/shared";
import { currentUser, requirePermission, tenantId } from "../../auth/middleware";
import { asyncHandler, PaginationSchema, parse } from "../../lib/http";
import type { PurchaseRequestService } from "./service";

const IdSchema = z.object({ id: z.string().min(1).max(64) });

export function purchaseRequestRouter(service: PurchaseRequestService): ExpressRouter {
  const router = Router();
  const actorOf = (req: Parameters<typeof currentUser>[0]) => {
    const u = currentUser(req);
    return { id: u.id, role: u.role };
  };

  router.get(
    "/",
    requirePermission("pr:view_own"),
    asyncHandler(async (req, res) => {
      const query = parse(PurchaseRequestQuerySchema, req.query);
      const { page, pageSize } = parse(PaginationSchema, req.query);
      res.json(await service.list(tenantId(req), actorOf(req), query, page, pageSize));
    }),
  );

  router.get(
    "/:id",
    requirePermission("pr:view_own"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.json(await service.get(tenantId(req), actorOf(req), id));
    }),
  );

  router.post(
    "/",
    requirePermission("pr:create"),
    asyncHandler(async (req, res) => {
      const input = parse(PurchaseRequestInputSchema, req.body);
      res.status(201).json(await service.create(tenantId(req), actorOf(req), input));
    }),
  );

  router.patch(
    "/:id",
    requirePermission("pr:create"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      const input = parse(PurchaseRequestUpdateSchema, req.body);
      res.json(await service.update(tenantId(req), actorOf(req), id, input));
    }),
  );

  // One endpoint for every lifecycle step; the state machine decides what is allowed.
  router.post(
    "/:id/transitions",
    requirePermission("pr:view_own"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      const input = parse(TransitionInputSchema, req.body);
      res.json(await service.transition(tenantId(req), actorOf(req), id, input));
    }),
  );

  return router;
}
