import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Folder, Layers, Plus, Tag, Trash2 } from 'lucide-react';
import { fetchNotes, fetchTags } from '@/api/notes';
import {
  createCollection,
  createFolder,
  deleteCollection,
  deleteFolder,
  fetchCollections,
  fetchFolders,
} from '@/api/organization';
import { NoteCard } from '@/components/notes/NoteCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type FilterMode =
  | { type: 'folder'; id: string; label: string }
  | { type: 'collection'; id: string; label: string }
  | { type: 'tag'; name: string; label: string }
  | null;

export function OrganizePage() {
  const queryClient = useQueryClient();
  const [newFolder, setNewFolder] = useState('');
  const [newCollection, setNewCollection] = useState('');
  const [filter, setFilter] = useState<FilterMode>(null);

  const { data: folders } = useQuery({ queryKey: ['folders'], queryFn: fetchFolders });
  const { data: collections } = useQuery({ queryKey: ['collections'], queryFn: fetchCollections });
  const { data: tags } = useQuery({ queryKey: ['tags'], queryFn: fetchTags });

  const { data: notes } = useQuery({
    queryKey: ['organize-notes', filter],
    queryFn: () => {
      if (!filter) return fetchNotes({ view: 'all' });
      if (filter.type === 'folder') return fetchNotes({ folderId: filter.id });
      if (filter.type === 'collection') return fetchNotes({ collectionId: filter.id });
      return fetchNotes({ tag: filter.name });
    },
  });

  const addFolderMut = useMutation({
    mutationFn: () => createFolder({ name: newFolder }),
    onSuccess: () => {
      setNewFolder('');
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
    },
  });

  const delFolderMut = useMutation({
    mutationFn: deleteFolder,
    onSuccess: () => {
      if (filter?.type === 'folder') setFilter(null);
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
    },
  });

  const addColMut = useMutation({
    mutationFn: () => createCollection({ name: newCollection }),
    onSuccess: () => {
      setNewCollection('');
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    },
  });

  const delColMut = useMutation({
    mutationFn: deleteCollection,
    onSuccess: () => {
      if (filter?.type === 'collection') setFilter(null);
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    },
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Organize Knowledge</h1>
        <p className="text-sm text-muted-foreground">
          Group notes using Folders, Collections, and Tags.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-4">
        <div className="space-y-6">
          {/* Folders */}
          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <Folder className="h-4 w-4" /> Folders
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newFolder.trim()) addFolderMut.mutate();
              }}
              className="flex gap-1.5"
            >
              <Input
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
                placeholder="New folder..."
                className="h-8 text-xs"
              />
              <Button type="submit" size="icon" className="h-8 w-8 shrink-0">
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </form>
            <div className="space-y-1">
              {folders?.map((f) => (
                <div
                  key={f.id}
                  className={cn(
                    'flex items-center justify-between rounded-md px-2 py-1.5 text-xs cursor-pointer',
                    filter?.type === 'folder' && filter.id === f.id
                      ? 'bg-accent font-medium'
                      : 'hover:bg-accent/50'
                  )}
                  onClick={() => setFilter({ type: 'folder', id: f.id, label: f.name })}
                >
                  <span className="truncate">
                    {f.name} ({f._count.notes})
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      delFolderMut.mutate(f.id);
                    }}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Collections */}
          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <Layers className="h-4 w-4" /> Collections
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newCollection.trim()) addColMut.mutate();
              }}
              className="flex gap-1.5"
            >
              <Input
                value={newCollection}
                onChange={(e) => setNewCollection(e.target.value)}
                placeholder="New collection..."
                className="h-8 text-xs"
              />
              <Button type="submit" size="icon" className="h-8 w-8 shrink-0">
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </form>
            <div className="space-y-1">
              {collections?.map((c) => (
                <div
                  key={c.id}
                  className={cn(
                    'flex items-center justify-between rounded-md px-2 py-1.5 text-xs cursor-pointer',
                    filter?.type === 'collection' && filter.id === c.id
                      ? 'bg-accent font-medium'
                      : 'hover:bg-accent/50'
                  )}
                  onClick={() => setFilter({ type: 'collection', id: c.id, label: c.name })}
                >
                  <span className="truncate">
                    {c.name} ({c._count.notes})
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      delColMut.mutate(c.id);
                    }}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Tags */}
          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <Tag className="h-4 w-4" /> Tags
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {tags?.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilter({ type: 'tag', name: t.name, label: `#${t.name}` })}
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-xs transition-colors',
                    filter?.type === 'tag' && filter.name === t.name
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                  )}
                >
                  #{t.name}
                </button>
              ))}
            </div>
          </section>
        </div>

        {/* Filtered Notes */}
        <div className="lg:col-span-3 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-muted-foreground">
              {filter ? `Filtered by: ${filter.label}` : 'All Active Notes'}
            </h2>
            {filter && (
              <Button variant="ghost" size="sm" onClick={() => setFilter(null)}>
                Clear filter
              </Button>
            )}
          </div>

          {!notes || notes.notes.length === 0 ? (
            <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
              No notes match this filter.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {notes.notes.map((n) => (
                <NoteCard key={n.id} note={n} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
