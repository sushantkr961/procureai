import { Router, type Router as ExpressRouter, type Request } from "express";
import { z } from "zod";
import { AssistantQuestionSchema, ConfirmPurchaseOrderSchema, WorkflowDecisionSchema } from "@procureai/shared";
import { currentUser, requirePermission, tenantId } from "../auth/middleware";
import { asyncHandler, parse } from "../lib/http";
import type { WorkflowService } from "./service";

const IdSchema = z.object({ id: z.string().min(1).max(64) });
const actorOf = (req: Request) => {
  const u = currentUser(req);
  return { id: u.id, role: u.role };
};

export interface AssistantHandler {
  ask(orgId: string, actor: { id: string; role: ReturnType<typeof actorOf>["role"] }, input: z.infer<typeof AssistantQuestionSchema>): Promise<unknown>;
  decideAction(orgId: string, actor: ReturnType<typeof actorOf>, actionId: string, confirm: boolean, comment?: string): Promise<unknown>;
}

/** Mounted at /purchase-requests/:id/workflows */
export function requestWorkflowRouter(service: WorkflowService): ExpressRouter {
  const router = Router({ mergeParams: true });
  router.get(
    "/",
    requirePermission("pr:view_all"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.json({ runs: await service.listForRequest(tenantId(req), actorOf(req), id) });
    }),
  );
  router.post(
    "/",
    requirePermission("ai:run"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.status(202).json(await service.start(tenantId(req), actorOf(req), id));
    }),
  );
  return router;
}

/** Mounted at /workflows */
export function workflowRouter(service: WorkflowService): ExpressRouter {
  const router = Router();
  router.get(
    "/:id",
    requirePermission("pr:view_all"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.json(await service.get(tenantId(req), actorOf(req), id));
    }),
  );
  router.post(
    "/:id/decision",
    requirePermission("ai:approve_recommendation"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.status(202).json(await service.decide(tenantId(req), actorOf(req), id, parse(WorkflowDecisionSchema, req.body)));
    }),
  );
  router.post(
    "/:id/confirm-purchase-order",
    requirePermission("po:create"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.status(202).json(await service.confirmPurchaseOrder(tenantId(req), actorOf(req), id, parse(ConfirmPurchaseOrderSchema, req.body)));
    }),
  );
  router.post(
    "/:id/retry",
    requirePermission("ai:run"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      res.status(202).json(await service.retry(tenantId(req), actorOf(req), id));
    }),
  );
  return router;
}

/** Mounted at /assistant */
export function assistantRouter(handler: AssistantHandler): ExpressRouter {
  const router = Router();
  router.post(
    "/ask",
    requirePermission("assistant:use"),
    asyncHandler(async (req, res) => {
      res.json(await handler.ask(tenantId(req), actorOf(req), parse(AssistantQuestionSchema, req.body)));
    }),
  );
  router.post(
    "/actions/:id",
    requirePermission("assistant:use"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      const body = parse(ConfirmPurchaseOrderSchema, req.body);
      res.json(await handler.decideAction(tenantId(req), actorOf(req), id, body.confirm, body.comment));
    }),
  );
  return router;
}
