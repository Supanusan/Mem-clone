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
import {
  buildContentDisposition,
  isAllowedUpload,
  validateFileContent,
} from '../utils/fileSecurity.js';

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (!isAllowedUpload(file.mimetype, file.originalname)) {
      cb(ApiError.badRequest(`Unsupported or unsafe file type: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  },
});

const uuidParam = z.object({ id: z.string().uuid() });
const listFilesQuerySchema = z.object({
  noteId: z.string().uuid().optional(),
});
const uploadBodySchema = z.object({
  noteId: z.string().uuid().optional(),
});

export const filesRouter = Router();
filesRouter.use(requireAuth);

filesRouter.get(
  '/',
  validate({ query: listFilesQuerySchema }),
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
    const rawNoteId =
      typeof req.body?.noteId === 'string' && req.body.noteId.trim()
        ? req.body.noteId.trim()
        : undefined;
    const parsedBody = uploadBodySchema.parse({ noteId: rawNoteId });
    validateFileContent(req.file.mimetype, req.file.originalname, req.file.buffer);
    const attachment = await filesService.uploadAttachment(
      req.user!.id,
      req.file,
      parsedBody.noteId
    );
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
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'none'; script-src 'none'; object-src 'none'; sandbox"
    );
    res.setHeader(
      'Content-Disposition',
      buildContentDisposition(attachment.mimeType, attachment.originalName)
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
