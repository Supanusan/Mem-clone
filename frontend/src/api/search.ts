import { apiFetch } from './client';

export interface SearchResultItem {
  id: string;
  title: string;
  excerpt: string;
  updatedAt: string;
  createdAt: string;
  isPinned: boolean;
  isFavorite: boolean;
  folderId: string | null;
  tags: string[];
  score: number;
  matchType: 'fulltext' | 'semantic' | 'hybrid';
}

export interface SearchResponse {
  results: SearchResultItem[];
  semanticEnabled: boolean;
  semanticUsed: boolean;
  pagination: { page: number; limit: number; hasMore: boolean };
}

export function searchNotes(params: {
  q?: string;
  tag?: string;
  folderId?: string;
  from?: string;
  to?: string;
  mode?: 'hybrid' | 'fulltext' | 'semantic';
  page?: number;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.tag) qs.set('tag', params.tag);
  if (params.folderId) qs.set('folderId', params.folderId);
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.mode) qs.set('mode', params.mode);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<SearchResponse>(`/search${suffix}`);
}
