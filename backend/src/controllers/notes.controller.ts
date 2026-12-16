import type { Request, Response } from 'express';
import * as graphService from '../services/graph.service.js';
import * as notesService from '../services/notes.service.js';
import { sendSuccess } from '../utils/apiResponse.js';

export async function listNotes(req: Request, res: Response) {
  const { view, tag, folderId, collectionId, search, page, limit } = req.query as {
    view?: 'all' | 'pinned' | 'favorites' | 'archived' | 'trash';
    tag?: string;
    folderId?: string;
    collectionId?: string;
    search?: string;
    page?: number;
    limit?: number;
  };
  const result = await notesService.listNotes(req.user!.id, {
    view,
    tag,
    folderId,
    collectionId,
    search,
    page: page ? Number(page) : undefined,
    limit: limit ? Number(limit) : undefined,
  });
  return sendSuccess(res, result.notes, 200, result.meta);
}

export async function getNote(req: Request, res: Response) {
  const note = await notesService.getNoteById(req.user!.id, String(req.params.id));
  return sendSuccess(res, note);
}

export async function createNote(req: Request, res: Response) {
  const note = await notesService.createNote(req.user!.id, req.body);
  return sendSuccess(res, note, 201);
}

export async function updateNote(req: Request, res: Response) {
  const note = await notesService.updateNote(req.user!.id, String(req.params.id), req.body);
  return sendSuccess(res, note);
}

export async function deleteNote(req: Request, res: Response) {
  const permanent = req.query.permanent === 'true';
  const result = await notesService.deleteNote(req.user!.id, String(req.params.id), permanent);
  return sendSuccess(res, result);
}

export async function restoreNote(req: Request, res: Response) {
  const note = await notesService.restoreNote(req.user!.id, String(req.params.id));
  return sendSuccess(res, note);
}

export async function getVersions(req: Request, res: Response) {
  const versions = await notesService.getNoteVersions(req.user!.id, String(req.params.id));
  return sendSuccess(res, versions);
}

export async function restoreVersion(req: Request, res: Response) {
  const note = await notesService.restoreNoteVersion(
    req.user!.id,
    String(req.params.id),
    String(req.params.versionId)
  );
  return sendSuccess(res, note);
}

export async function listTags(req: Request, res: Response) {
  const tags = await notesService.listUserTags(req.user!.id);
  return sendSuccess(res, tags);
}

export async function getConnections(req: Request, res: Response) {
  const connections = await graphService.getNoteConnections(req.user!.id, String(req.params.id));
  return sendSuccess(res, connections);
}

export async function getDashboard(req: Request, res: Response) {
  const summary = await notesService.getDashboardSummary(req.user!.id);
  return sendSuccess(res, summary);
}
