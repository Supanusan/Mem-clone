import { apiFetch } from './client';

export interface AttachmentItem {
  id: string;
  noteId: string | null;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export function fetchAttachments(noteId?: string) {
  const qs = noteId ? `?noteId=${encodeURIComponent(noteId)}` : '';
  return apiFetch<AttachmentItem[]>(`/files${qs}`);
}

export function uploadAttachment(file: File, noteId?: string) {
  const form = new FormData();
  form.append('file', file);
  if (noteId) form.append('noteId', noteId);
  return apiFetch<AttachmentItem>('/files/upload', {
    method: 'POST',
    body: form,
  });
}

export function deleteAttachment(id: string) {
  return apiFetch<{ deleted: boolean }>(`/files/${id}`, { method: 'DELETE' });
}

export function getAttachmentUrl(id: string) {
  return `/api/v1/files/${id}/content`;
}
