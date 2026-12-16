import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as filesService from '../services/files.service.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/apiResponse.js';

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

const ALLOWED_MIME_PREFIXES = ['image/', 'text/'];
const ALLOWED_MIME_EXACT = new Set([
  'application/pdf',
  'application/json',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const allowed =
      ALLOWED_MIME_PREFIXES.some((p) => file.mimetype.startsWith(p)) ||
      ALLOWED_MIME_EXACT.has(file.mimetype);
    if (!allowed) {
      cb(ApiError.badRequest(`Unsupported file type: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  },
});

const uuidParam = z.object({ id: z.string().uuid() });

export const filesRouter = Router();
filesRouter.use(requireAuth);

filesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const noteId = typeof req.query.noteId === 'string' ? req.query.noteId : undefined;
    const files = await filesService.listAttachments(req.user!.id, noteId);
    return sendSuccess(res, files);
  })
);

filesRouter.post(
  '/upload',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw ApiError.badRequest('File is required');
    }
    const noteId = typeof req.body?.noteId === 'string' && req.body.noteId ? req.body.noteId : undefined;
    const attachment = await filesService.uploadAttachment(req.user!.id, req.file, noteId);
    return sendSuccess(res, attachment, 201);
  })
);

filesRouter.get(
  '/:id/content',
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const { attachment, buffer } = await filesService.getAttachmentContent(
      req.user!.id,
      String(req.params.id)
    );
    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(attachment.originalName)}"`
    );
    return res.send(buffer);
  })
);

filesRouter.delete(
  '/:id',
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const result = await filesService.deleteAttachment(req.user!.id, String(req.params.id));
    return sendSuccess(res, result);
  })
);
