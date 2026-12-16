import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Search, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { searchNotes } from '@/api/search';

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) onClose();
      } else if (e.key === 'Escape' && open) {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const { data, isFetching } = useQuery({
    queryKey: ['palette-search', query],
    queryFn: () => searchNotes({ q: query || undefined }),
    enabled: open,
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-20 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border bg-background shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes by title, content, or meaning..."
            className="flex-1 bg-transparent text-sm focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {isFetching && (
            <div className="px-3 py-4 text-xs text-muted-foreground">Searching...</div>
          )}
          {!isFetching && data?.results.length === 0 && (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              No matching notes found.
            </div>
          )}
          {data?.results.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onClose();
                navigate(`/notes/${item.id}`);
              }}
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-accent"
            >
              <FileText className="mt-0.5 h-4 w-4 text-muted-foreground shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{item.title}</span>
                  <span className="text-[10px] uppercase text-muted-foreground">
                    {item.matchType}
                  </span>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {item.excerpt || 'Empty note'}
                </p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
