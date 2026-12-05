import { Router, type Router as ExpressRouter } from "express";
import multer from "multer";
import { z } from "zod";
import { currentUser, requirePermission, tenantId } from "../../auth/middleware";
import { HttpError } from "../../lib/errors";
import { asyncHandler, parse } from "../../lib/http";
import type { DocumentService } from "./service";
import { MAX_UPLOAD_BYTES } from "./text";

const KINDS = ["QUOTATION", "CONTRACT", "POLICY", "SUPPORTING"] as const;
const UploadSchema = z.object({
  kind: z.enum(KINDS),
  purchaseRequestId: z.string().min(1).max(64).optional(),
  title: z.string().trim().max(200).optional(),
});
const ListSchema = z.object({ purchaseRequestId: z.string().min(1).max(64).optional(), kind: z.enum(KINDS).optional() });
const IdSchema = z.object({ id: z.string().min(1).max(64) });

// Files stay in memory (max 10 MB, one file); content is validated before storage.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10 } });

export function documentRouter(service: DocumentService): ExpressRouter {
  const router = Router();
  const actorOf = (req: Parameters<typeof currentUser>[0]) => ({ id: currentUser(req).id, role: currentUser(req).role });

  router.post(
    "/",
    requirePermission("document:upload"),
    (req, res, next) =>
      upload.single("file")(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          return next(new HttpError(err.code === "LIMIT_FILE_SIZE" ? 413 : 400, "UPLOAD_ERROR", err.code === "LIMIT_FILE_SIZE" ? "Files must be 10 MB or smaller" : err.message));
        }
        next(err as Error | undefined);
      }),
    asyncHandler(async (req, res) => {
      if (!req.file) throw new HttpError(400, "BAD_REQUEST", "Attach a file in the 'file' field");
      const input = parse(UploadSchema, req.body);
      res.status(201).json(await service.upload(tenantId(req), actorOf(req), req.file, input));
    }),
  );

  router.get(
    "/",
    requirePermission("pr:view_own"),
    asyncHandler(async (req, res) => {
      res.json({ documents: await service.list(tenantId(req), actorOf(req), parse(ListSchema, req.query)) });
    }),
  );

  router.get(
    "/:id/file",
    requirePermission("pr:view_own"),
    asyncHandler(async (req, res) => {
      const { id } = parse(IdSchema, req.params);
      const file = await service.download(tenantId(req), actorOf(req), id);
      // Always download, never render inline: uploaded content is untrusted.
      res.setHeader("Content-Type", file.mimeType);
      res.setHeader("Content-Disposition", `attachment; filename="${file.fileName.replace(/"/g, "")}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(file.body);
    }),
  );
  return router;
}
