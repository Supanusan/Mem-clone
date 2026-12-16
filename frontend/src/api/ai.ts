import { apiFetch } from './client';

export interface AIStatus {
  configured: boolean;
  provider: string;
}

export interface AskAIResponse {
  answer: string;
  citations: Array<{ id: string; title: string; excerpt: string }>;
  provider: string;
  fallback: boolean;
}

export function fetchAIStatus() {
  return apiFetch<AIStatus>('/ai/status');
}

export function summarizeNoteAI(noteId: string) {
  return apiFetch<{ summary: string; provider: string; fallback: boolean }>(
    `/ai/notes/${noteId}/summarize`,
    { method: 'POST' }
  );
}

export function extractKeyInfoAI(noteId: string) {
  return apiFetch<{ keyPoints: string[]; provider: string; fallback: boolean }>(
    `/ai/notes/${noteId}/extract`,
    { method: 'POST' }
  );
}

export function suggestTagsAI(noteId: string) {
  return apiFetch<{ tags: string[]; provider: string; fallback: boolean }>(
    `/ai/notes/${noteId}/suggest-tags`,
    { method: 'POST' }
  );
}

export function askKnowledgeBase(question: string) {
  return apiFetch<AskAIResponse>('/ai/ask', {
    method: 'POST',
    body: JSON.stringify({ question }),
  });
}
