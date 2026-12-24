import { apiFetch, apiFetchWithMeta } from './client';

export interface TagItem {
  id: string;
  name: string;
  color?: string | null;
  _count?: { notes: number };
}

export interface NoteSummaryItem {
  id: string;
  title: string;
  excerpt: string;
  isPinned: boolean;
  isFavorite: boolean;
  updatedAt: string;
  tags: TagItem[];
}

export interface NoteItem {
  id: string;
  folderId: string | null;
  folder?: { id: string; name: string } | null;
  title: string;
  contentMarkdown: string;
  contentJson?: unknown;
  excerpt: string;
  isPinned: boolean;
  isFavorite: boolean;
  isArchived: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  tags: TagItem[];
  collections?: Array<{ id: string; name: string }>;
  versionCount: number;
}

export interface NoteVersionItem {
  id: string;
  noteId: string;
  title: string;
  contentMarkdown: string;
  versionNumber: number;
  createdAt: string;
}

export interface ActivityLogItem {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  metadata: { title?: string } | null;
  createdAt: string;
}

export interface DashboardSummary {
  pinnedNotes: NoteSummaryItem[];
  recentNotes: NoteSummaryItem[];
  recentlyUpdatedNotes: NoteSummaryItem[];
  recentActivity: ActivityLogItem[];
  stats: {
    totalNotes: number;
    pinnedCount: number;
    favoriteCount: number;
    archivedCount: number;
  };
}

export function fetchDashboard() {
  return apiFetch<DashboardSummary>('/dashboard');
}

export interface PaginatedNotesResponse {
  notes: NoteSummaryItem[];
  meta: { page: number; limit: number; total: number };
}

export async function fetchNotes(params?: {
  view?: 'all' | 'pinned' | 'favorites' | 'archived' | 'trash';
  tag?: string;
  folderId?: string;
  collectionId?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<PaginatedNotesResponse> {
  const qs = new URLSearchParams();
  if (params?.view) qs.set('view', params.view);
  if (params?.tag) qs.set('tag', params.tag);
  if (params?.folderId) qs.set('folderId', params.folderId);
  if (params?.collectionId) qs.set('collectionId', params.collectionId);
  if (params?.search) qs.set('search', params.search);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const response = await apiFetchWithMeta<NoteSummaryItem[]>(`/notes${suffix}`);
  return {
    notes: response.data,
    meta: {
      page: response.meta?.page ?? params?.page ?? 1,
      limit: response.meta?.limit ?? params?.limit ?? 30,
      total: response.meta?.total ?? response.data.length,
    },
  };
}

export function fetchNote(id: string) {
  return apiFetch<NoteItem>(`/notes/${id}`);
}

export function createNote(data: {
  title?: string;
  contentMarkdown?: string;
  contentJson?: unknown;
  isPinned?: boolean;
  isFavorite?: boolean;
  tags?: string[];
}) {
  return apiFetch<NoteItem>('/notes', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateNote(
  id: string,
  data: {
    title?: string;
    contentMarkdown?: string;
    contentJson?: unknown;
    folderId?: string | null;
    isPinned?: boolean;
    isFavorite?: boolean;
    isArchived?: boolean;
    tags?: string[];
    saveVersion?: boolean;
  }
) {
  return apiFetch<NoteItem>(`/notes/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export function deleteNote(id: string, permanent = false) {
  return apiFetch<{ deleted: boolean; permanent: boolean }>(
    `/notes/${id}${permanent ? '?permanent=true' : ''}`,
    { method: 'DELETE' }
  );
}

export function restoreNote(id: string) {
  return apiFetch<NoteItem>(`/notes/${id}/restore`, { method: 'POST' });
}

export function fetchNoteVersions(id: string) {
  return apiFetch<NoteVersionItem[]>(`/notes/${id}/versions`);
}

export function restoreNoteVersion(noteId: string, versionId: string) {
  return apiFetch<NoteItem>(`/notes/${noteId}/versions/${versionId}/restore`, {
    method: 'POST',
  });
}

export function fetchTags() {
  return apiFetch<TagItem[]>('/notes/tags');
}
