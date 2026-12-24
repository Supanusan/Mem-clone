import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fetchTags } from '@/api/notes';
import { fetchFolders } from '@/api/organization';
import { searchNotes } from '@/api/search';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

const PAGE_SIZE = 20;

export function SearchPage() {
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [folderId, setFolderId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [mode, setMode] = useState<'hybrid' | 'fulltext' | 'semantic'>('hybrid');
  const [page, setPage] = useState(1);

  const { data: tags } = useQuery({ queryKey: ['tags'], queryFn: fetchTags });
  const { data: folders } = useQuery({ queryKey: ['folders'], queryFn: fetchFolders });

  const { data, isFetching } = useQuery({
    queryKey: ['global-search', q, tag, folderId, from, to, mode, page],
    queryFn: () =>
      searchNotes({
        q: q.trim() || undefined,
        tag: tag || undefined,
        folderId: folderId || undefined,
        from: from || undefined,
        to: to || undefined,
        mode,
        page,
        limit: PAGE_SIZE,
      }),
  });

  const updateFilter = <T,>(setter: (value: T) => void, value: T) => {
    setter(value);
    setPage(1);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Global Search</h1>
          <p className="text-sm text-muted-foreground">
            Full-text, tag, date, and semantic vector search across your knowledge base.
          </p>
        </div>
        {data && (
          <div className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              Semantic Search: {data.semanticEnabled ? 'Enabled' : 'Fallback (Full-Text)'}
            </span>
          </div>
        )}
      </div>

      <div className="rounded-xl border bg-card p-4 space-y-3">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => updateFilter(setQ, e.target.value)}
            placeholder="Search notes by keywords, concepts, or phrases..."
            className="pl-9"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-5 text-xs">
          <select
            value={mode}
            onChange={(e) => updateFilter(setMode, e.target.value as 'hybrid' | 'fulltext' | 'semantic')}
            className="h-9 rounded-md border bg-background px-2"
          >
            <option value="hybrid">Hybrid Mode</option>
            <option value="fulltext">Full-Text Only</option>
            <option value="semantic">Semantic Only</option>
          </select>

          <select
            value={tag}
            onChange={(e) => updateFilter(setTag, e.target.value)}
            className="h-9 rounded-md border bg-background px-2"
          >
            <option value="">All Tags</option>
            {tags?.map((t) => (
              <option key={t.id} value={t.name}>
                #{t.name}
              </option>
            ))}
          </select>

          <select
            value={folderId}
            onChange={(e) => updateFilter(setFolderId, e.target.value)}
            className="h-9 rounded-md border bg-background px-2"
          >
            <option value="">All Folders</option>
            {folders?.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>

          <Input
            type="date"
            value={from}
            onChange={(e) => updateFilter(setFrom, e.target.value)}
            title="Updated from"
          />
          <Input
            type="date"
            value={to}
            onChange={(e) => updateFilter(setTo, e.target.value)}
            title="Updated to"
          />
        </div>
      </div>

      <div className="space-y-3">
        {isFetching && <p className="text-sm text-muted-foreground">Searching...</p>}
        {!isFetching && data?.results.length === 0 && (
          <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
            No matching notes found.
          </div>
        )}
        {data?.results.map((item) => (
          <Link
            key={item.id}
            to={`/notes/${item.id}`}
            className="block rounded-lg border bg-card p-4 transition-colors hover:border-foreground/20"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-medium">{item.title}</h2>
              <span className="rounded bg-secondary px-2 py-0.5 text-[10px] uppercase text-secondary-foreground">
                {item.matchType}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground line-clamp-2">
              {item.excerpt || 'Empty note'}
            </p>
            <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
              <div className="flex gap-1.5">
                {item.tags.map((t) => (
                  <span key={t}>#{t}</span>
                ))}
              </div>
              <span>Updated {new Date(item.updatedAt).toLocaleDateString()}</span>
            </div>
          </Link>
        ))}
        {data && (
          <div className="flex items-center justify-between border-t pt-4">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 1 || isFetching}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Previous
            </Button>
            <span className="text-xs text-muted-foreground">Page {page}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={!data.pagination.hasMore || isFetching}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
