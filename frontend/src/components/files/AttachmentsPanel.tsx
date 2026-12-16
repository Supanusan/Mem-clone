import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Eye, FileText, Paperclip, Trash2, Upload, X } from 'lucide-react';
import {
  type AttachmentItem,
  deleteAttachment,
  fetchAttachments,
  getAttachmentUrl,
  uploadAttachment,
} from '@/api/files';
import { Button } from '@/components/ui/button';

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AttachmentsPanel({ noteId }: { noteId: string }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [preview, setPreview] = useState<AttachmentItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: attachments } = useQuery({
    queryKey: ['attachments', noteId],
    queryFn: () => fetchAttachments(noteId),
  });

  const uploadMut = useMutation({
    mutationFn: (file: File) => uploadAttachment(file, noteId),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['attachments', noteId] });
    },
    onError: (err) => setError((err as Error).message),
  });

  const deleteMut = useMutation({
    mutationFn: deleteAttachment,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['attachments', noteId] });
    },
  });

  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Paperclip className="h-3.5 w-3.5" />
          Attachments ({attachments?.length ?? 0})
        </h3>
        <div>
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) uploadMut.mutate(file);
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => inputRef.current?.click()}
            disabled={uploadMut.isPending}
          >
            <Upload className="h-3.5 w-3.5" />
            {uploadMut.isPending ? 'Uploading...' : 'Attach File'}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      {attachments && attachments.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {attachments.map((att) => {
            const url = getAttachmentUrl(att.id);
            const isImage = att.mimeType.startsWith('image/');
            const isPdf = att.mimeType === 'application/pdf';

            return (
              <div
                key={att.id}
                className="flex items-center justify-between gap-2 rounded-lg border bg-card p-2.5 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {isImage ? (
                    <img
                      src={url}
                      alt={att.originalName}
                      className="h-9 w-9 rounded object-cover border shrink-0"
                    />
                  ) : (
                    <div className="flex h-9 w-9 items-center justify-center rounded bg-muted shrink-0">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-medium">{att.originalName}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {formatBytes(att.sizeBytes)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {(isImage || isPdf) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={() => setPreview(att)}
                      title="Preview"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-accent"
                    title="Open in new tab"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-destructive"
                    onClick={() => deleteMut.mutate(att.id)}
                    title="Delete"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border bg-background shadow-xl">
            <div className="flex items-center justify-between border-b px-4 py-2.5">
              <span className="text-sm font-medium truncate">{preview.originalName}</span>
              <Button variant="ghost" size="icon" onClick={() => setPreview(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-muted/20">
              {preview.mimeType.startsWith('image/') ? (
                <img
                  src={getAttachmentUrl(preview.id)}
                  alt={preview.originalName}
                  className="max-h-[75vh] rounded object-contain"
                />
              ) : (
                <iframe
                  src={getAttachmentUrl(preview.id)}
                  title={preview.originalName}
                  className="h-[75vh] w-full rounded border"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
