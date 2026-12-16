import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import * as notesController from '../controllers/notes.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

const uuidParam = z.object({ id: z.string().uuid() });
const versionParams = z.object({ id: z.string().uuid(), versionId: z.string().uuid() });

const listQuerySchema = z.object({
  view: z.enum(['all', 'pinned', 'favorites', 'archived', 'trash']).optional(),
  tag: z.string().optional(),
  folderId: z.string().uuid().optional(),
  collectionId: z.string().uuid().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
});

const createNoteSchema = z.object({
  title: z.string().max(255).optional(),
  contentMarkdown: z.string().optional(),
  contentJson: z.unknown().optional(),
  folderId: z.string().uuid().nullable().optional(),
  isPinned: z.boolean().optional(),
  isFavorite: z.boolean().optional(),
  tags: z.array(z.string()).max(20).optional(),
});

const updateNoteSchema = z.object({
  title: z.string().max(255).optional(),
  contentMarkdown: z.string().optional(),
  contentJson: z.unknown().optional(),
  folderId: z.string().uuid().nullable().optional(),
  isPinned: z.boolean().optional(),
  isFavorite: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  tags: z.array(z.string()).max(20).optional(),
  saveVersion: z.boolean().optional(),
});

export const notesRouter = Router();
notesRouter.use(requireAuth);

notesRouter.get('/', validate({ query: listQuerySchema }), asyncHandler(notesController.listNotes));
notesRouter.post('/', validate({ body: createNoteSchema }), asyncHandler(notesController.createNote));
notesRouter.get('/tags', asyncHandler(notesController.listTags));
notesRouter.get('/:id', validate({ params: uuidParam }), asyncHandler(notesController.getNote));
notesRouter.patch(
  '/:id',
  validate({ params: uuidParam, body: updateNoteSchema }),
  asyncHandler(notesController.updateNote)
);
notesRouter.delete('/:id', validate({ params: uuidParam }), asyncHandler(notesController.deleteNote));
notesRouter.post(
  '/:id/restore',
  validate({ params: uuidParam }),
  asyncHandler(notesController.restoreNote)
);
notesRouter.get(
  '/:id/connections',
  validate({ params: uuidParam }),
  asyncHandler(notesController.getConnections)
);
notesRouter.get(
  '/:id/versions',
  validate({ params: uuidParam }),
  asyncHandler(notesController.getVersions)
);
notesRouter.post(
  '/:id/versions/:versionId/restore',
  validate({ params: versionParams }),
  asyncHandler(notesController.restoreVersion)
);

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);
dashboardRouter.get('/', asyncHandler(notesController.getDashboard));
