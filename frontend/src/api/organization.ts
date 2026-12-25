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
  pagination: {
    nodeLimit: number;
    linkLimit: number;
    hasMoreNodes: boolean;
    hasMoreLinks: boolean;
  };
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

export function updateFolder(
  id: string,
  data: { name?: string; parentId?: string | null; color?: string | null }
) {
  return apiFetch<FolderItem>(`/folders/${id}`, {
    method: 'PATCH',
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

export function updateCollection(
  id: string,
  data: { name?: string; description?: string | null; color?: string | null }
) {
  return apiFetch<CollectionItem>(`/collections/${id}`, {
    method: 'PATCH',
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

export function fetchKnowledgeGraph(options: { nodeLimit?: number; linkLimit?: number } = {}) {
  const params = new URLSearchParams();
  if (options.nodeLimit !== undefined) params.set('nodeLimit', String(options.nodeLimit));
  if (options.linkLimit !== undefined) params.set('linkLimit', String(options.linkLimit));
  const query = params.toString();
  return apiFetch<GraphData>(`/graph${query ? `?${query}` : ''}`);
}

export function fetchGraphNeighborhood(
  noteId: string,
  options: { nodeLimit?: number; linkLimit?: number } = {}
) {
  const params = new URLSearchParams();
  if (options.nodeLimit !== undefined) params.set('nodeLimit', String(options.nodeLimit));
  if (options.linkLimit !== undefined) params.set('linkLimit', String(options.linkLimit));
  const query = params.toString();
  return apiFetch<GraphData>(
    `/graph/${encodeURIComponent(noteId)}/neighborhood${query ? `?${query}` : ''}`
  );
}
