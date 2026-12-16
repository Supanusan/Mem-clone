import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { createNote, fetchNotes } from '@/api/notes';
import { NoteCard } from '@/components/notes/NoteCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type ViewType = 'all' | 'pinned' | 'favorites' | 'archived' | 'trash';

const viewLabels: Record<ViewType, string> = {
  all: 'All Notes',
  pinned: 'Pinned Notes',
  favorites: 'Favorites',
  archived: 'Archive',
  trash: 'Trash',
};

export function NotesListPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const view = (searchParams.get('view') as ViewType | null) ?? 'all';
  const tag = searchParams.get('tag') ?? undefined;
  const [search, setSearch] = useState('');

  const { data: notes, isLoading } = useQuery({
    queryKey: ['notes', view, tag, search],
    queryFn: () => fetchNotes({ view, tag, search: search.trim() || undefined }),
  });

  const createMutation = useMutation({
    mutationFn: () => createNote({ title: 'Untitled', contentMarkdown: '' }),
    onSuccess: (note) => {
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      navigate(`/notes/${note.id}`);
    },
  });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {tag ? `#${tag}` : viewLabels[view] ?? 'Notes'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {notes ? `${notes.length} note${notes.length === 1 ? '' : 's'}` : 'Loading...'}
          </p>
        </div>

        <Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending}>
          <Plus className="h-4 w-4" />
          New Note
        </Button>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter notes by title or content..."
          className="pl-9"
        />
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading notes...</p>
      ) : !notes || notes.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          No notes found in this view.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {notes.map((note) => (
            <NoteCard key={note.id} note={note} />
          ))}
        </div>
      )}
    </div>
  );
}
