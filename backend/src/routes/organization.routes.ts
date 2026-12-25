import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as graphService from '../services/graph.service.js';
import * as orgService from '../services/organization.service.js';
import { sendSuccess } from '../utils/apiResponse.js';

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

const uuidParam = z.object({ id: z.string().uuid() });
const collectionNoteParams = z.object({ id: z.string().uuid(), noteId: z.string().uuid() });

const folderBody = z.object({
  name: z.string().trim().min(1).max(80),
  parentId: z.string().uuid().nullable().optional(),
  color: z.string().max(24).optional(),
});

const collectionBody = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(300).nullable().optional(),
  color: z.string().max(24).optional(),
});

export const foldersRouter = Router();
foldersRouter.use(requireAuth);

foldersRouter.get(
  '/',
  asyncHandler(async (req, res) => sendSuccess(res, await orgService.listFolders(req.user!.id)))
);
foldersRouter.post(
  '/',
  validate({ body: folderBody }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await orgService.createFolder(req.user!.id, req.body), 201)
  )
);
foldersRouter.patch(
  '/:id',
  validate({ params: uuidParam, body: folderBody.partial() }),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      await orgService.updateFolder(req.user!.id, String(req.params.id), req.body)
    )
  )
);
foldersRouter.delete(
  '/:id',
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await orgService.deleteFolder(req.user!.id, String(req.params.id)))
  )
);

export const collectionsRouter = Router();
collectionsRouter.use(requireAuth);

collectionsRouter.get(
  '/',
  asyncHandler(async (req, res) => sendSuccess(res, await orgService.listCollections(req.user!.id)))
);
collectionsRouter.post(
  '/',
  validate({ body: collectionBody }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await orgService.createCollection(req.user!.id, req.body), 201)
  )
);
collectionsRouter.patch(
  '/:id',
  validate({ params: uuidParam, body: collectionBody.partial() }),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      await orgService.updateCollection(req.user!.id, String(req.params.id), req.body)
    )
  )
);
collectionsRouter.delete(
  '/:id',
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await orgService.deleteCollection(req.user!.id, String(req.params.id)))
  )
);
collectionsRouter.post(
  '/:id/notes/:noteId',
  validate({ params: collectionNoteParams }),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      await orgService.addNoteToCollection(
        req.user!.id,
        String(req.params.id),
        String(req.params.noteId)
      )
    )
  )
);
collectionsRouter.delete(
  '/:id/notes/:noteId',
  validate({ params: collectionNoteParams }),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      await orgService.removeNoteFromCollection(
        req.user!.id,
        String(req.params.id),
        String(req.params.noteId)
      )
    )
  )
);

export const graphRouter = Router();
graphRouter.use(requireAuth);
const graphQuerySchema = z.object({
  nodeLimit: z.coerce.number().int().positive().max(300).optional(),
  linkLimit: z.coerce.number().int().positive().max(5000).optional(),
});

graphRouter.get(
  '/',
  validate({ query: graphQuerySchema }),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      await graphService.getKnowledgeGraph(req.user!.id, {
        nodeLimit: req.query.nodeLimit as number | undefined,
        linkLimit: req.query.linkLimit as number | undefined,
      })
    )
  )
);

const graphNeighborhoodParams = z.object({ noteId: z.string().uuid() });
const graphNeighborhoodQuery = z.object({
  nodeLimit: z.coerce.number().int().positive().max(100).optional(),
  linkLimit: z.coerce.number().int().positive().max(500).optional(),
});

graphRouter.get(
  '/:noteId/neighborhood',
  validate({ params: graphNeighborhoodParams, query: graphNeighborhoodQuery }),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      await graphService.getGraphNeighborhood(
        req.user!.id,
        String(req.params.noteId),
        {
          nodeLimit: req.query.nodeLimit as number | undefined,
          linkLimit: req.query.linkLimit as number | undefined,
        }
      )
    )
  )
);
