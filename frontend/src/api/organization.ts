import { apiFetch } from './client';

export interface FolderItem {
  id: string;
  name: string;
  parentId: string | null;
  color: string | null;
  _count: { notes: number };
}

export interface CollectionItem {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  _count: { notes: number };
}

export interface NoteConnections {
  outgoingLinks: Array<{ id: string; title: string; excerpt: string }>;
  backlinks: Array<{ id: string; title: string; excerpt: string }>;
  relatedNotes: Array<{ id: string; title: string; excerpt: string; score: number }>;
}

export interface GraphData {
  nodes: Array<{
    id: string;
    title: string;
    isPinned: boolean;
    folderId: string | null;
    tags: string[];
    degree: number;
  }>;
  links: Array<{
    source: string;
    target: string;
    label: string | null;
  }>;
}

export function fetchFolders() {
  return apiFetch<FolderItem[]>('/folders');
}

export function createFolder(data: { name: string; parentId?: string | null }) {
  return apiFetch<FolderItem>('/folders', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function deleteFolder(id: string) {
  return apiFetch<{ deleted: boolean }>(`/folders/${id}`, { method: 'DELETE' });
}

export function fetchCollections() {
  return apiFetch<CollectionItem[]>('/collections');
}

export function createCollection(data: { name: string; description?: string }) {
  return apiFetch<CollectionItem>('/collections', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function deleteCollection(id: string) {
  return apiFetch<{ deleted: boolean }>(`/collections/${id}`, { method: 'DELETE' });
}

export function addNoteToCollection(collectionId: string, noteId: string) {
  return apiFetch<{ added: boolean }>(`/collections/${collectionId}/notes/${noteId}`, {
    method: 'POST',
  });
}

export function removeNoteFromCollection(collectionId: string, noteId: string) {
  return apiFetch<{ removed: boolean }>(`/collections/${collectionId}/notes/${noteId}`, {
    method: 'DELETE',
  });
}

export function fetchNoteConnections(noteId: string) {
  return apiFetch<NoteConnections>(`/notes/${noteId}/connections`);
}

export function fetchKnowledgeGraph() {
  return apiFetch<GraphData>('/graph');
}
