import express, { type ErrorRequestHandler, type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";

export interface AppOptions {
  webOrigin: string;
}

export function createApp({ webOrigin }: AppOptions): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: webOrigin, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "procureai-api", time: new Date().toISOString() });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  // Never leak stack traces or internal messages to clients.
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = typeof err?.status === "number" ? err.status : 500;
    const code = typeof err?.code === "string" ? err.code : "INTERNAL_ERROR";
    const message = status < 500 ? String(err.message) : "Something went wrong";
    res.status(status).json({ error: { code, message } });
  };
  app.use(errorHandler);

  return app;
}
