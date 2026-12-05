import express, { type ErrorRequestHandler, type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { authRouter } from "./auth/routes";
import type { UserRepository } from "./auth/types";
import { HttpError } from "./lib/errors";
import { authenticate } from "./auth/middleware";
import { supplierRouter } from "./modules/suppliers/routes";
import type { SupplierService } from "./modules/suppliers/service";
import { purchaseRequestRouter } from "./modules/purchase-requests/routes";
import type { PurchaseRequestService } from "./modules/purchase-requests/service";

export interface AppOptions {
  webOrigin: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  secureCookies: boolean;
  users: UserRepository;
  services: {
    suppliers: SupplierService;
    purchaseRequests: PurchaseRequestService;
  };
}

export function createApp(opts: AppOptions): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: opts.webOrigin, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "procureai-api", time: new Date().toISOString() });
  });

  app.use("/auth", authRouter(opts));

  // Everything below requires a signed-in user.
  const auth = authenticate(opts.users, opts.jwtSecret);
  app.use("/suppliers", auth, supplierRouter(opts.services.suppliers));
  app.use("/purchase-requests", auth, purchaseRequestRouter(opts.services.purchaseRequests));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  // Never leak stack traces or internal messages to clients.
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "BAD_REQUEST", message: "Invalid JSON body" } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
  };
  app.use(errorHandler);

  return app;
}
