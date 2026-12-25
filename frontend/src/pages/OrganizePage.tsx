import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Folder, Layers, Pencil, Plus, Tag, Trash2, X } from 'lucide-react';
import { fetchNotes, fetchTags } from '@/api/notes';
import {
  createCollection,
  createFolder,
  deleteCollection,
  deleteFolder,
  fetchCollections,
  fetchFolders,
  updateCollection,
  updateFolder,
  type CollectionItem,
  type FolderItem,
} from '@/api/organization';
import { NoteCard } from '@/components/notes/NoteCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type FilterMode =
  | { type: 'folder'; id: string }
  | { type: 'collection'; id: string }
  | { type: 'tag'; name: string }
  | null;

interface FolderRow {
  folder: FolderItem;
  depth: number;
}

interface FolderEditorState {
  id: string;
  name: string;
  parentId: string;
}

interface CollectionEditorState {
  id: string;
  name: string;
  description: string;
}

function getErrorMessage(error: unknown): string | null {
  if (!error) return null;
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function flattenFolders(folders: FolderItem[]): FolderRow[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const children = new Map<string, FolderItem[]>();

  for (const folder of folders) {
    if (folder.parentId && byId.has(folder.parentId)) {
      const siblings = children.get(folder.parentId) ?? [];
      siblings.push(folder);
      children.set(folder.parentId, siblings);
    }
  }

  const rows: FolderRow[] = [];
  const visited = new Set<string>();

  function visit(folder: FolderItem, depth: number) {
    if (visited.has(folder.id)) return;
    visited.add(folder.id);
    rows.push({ folder, depth });
    for (const child of children.get(folder.id) ?? []) {
      visit(child, depth + 1);
    }
  }

  // Show roots first. The second pass also keeps malformed/orphaned legacy rows visible
  // without risking an infinite loop if old data contains a circular parent chain.
  for (const folder of folders) {
    if (!folder.parentId || !byId.has(folder.parentId)) visit(folder, 0);
  }
  for (const folder of folders) {
    if (!visited.has(folder.id)) visit(folder, 0);
  }

  return rows;
}

function getDescendantFolderIds(folders: FolderItem[], folderId: string): Set<string> {
  const descendants = new Set<string>();
  let changed = true;

  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (
        folder.parentId &&
        (folder.parentId === folderId || descendants.has(folder.parentId)) &&
        !descendants.has(folder.id)
      ) {
        descendants.add(folder.id);
        changed = true;
      }
    }
  }

  return descendants;
}

function ErrorMessage({ error }: { error: unknown }) {
  const message = getErrorMessage(error);
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
      {message}
    </p>
  );
}

export function OrganizePage() {
  const queryClient = useQueryClient();
  const [newFolder, setNewFolder] = useState('');
  const [newFolderParentId, setNewFolderParentId] = useState('');
  const [newCollection, setNewCollection] = useState('');
  const [newCollectionDescription, setNewCollectionDescription] = useState('');
  const [filter, setFilter] = useState<FilterMode>(null);
  const [editingFolder, setEditingFolder] = useState<FolderEditorState | null>(null);
  const [editingCollection, setEditingCollection] = useState<CollectionEditorState | null>(null);

  const foldersQuery = useQuery({ queryKey: ['folders'], queryFn: fetchFolders });
  const collectionsQuery = useQuery({ queryKey: ['collections'], queryFn: fetchCollections });
  const tagsQuery = useQuery({ queryKey: ['tags'], queryFn: fetchTags });

  const folders = foldersQuery.data ?? [];
  const collections = collectionsQuery.data ?? [];
  const tags = tagsQuery.data ?? [];
  const folderRows = useMemo(() => flattenFolders(folders), [folders]);

  const notesQuery = useQuery({
    queryKey: ['organize-notes', filter],
    queryFn: () => {
      if (!filter) return fetchNotes({ view: 'all' });
      if (filter.type === 'folder') return fetchNotes({ folderId: filter.id });
      if (filter.type === 'collection') return fetchNotes({ collectionId: filter.id });
      return fetchNotes({ tag: filter.name });
    },
  });

  const addFolderMut = useMutation({
    mutationFn: createFolder,
    onSuccess: () => {
      setNewFolder('');
      setNewFolderParentId('');
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
    },
  });

  const updateFolderMut = useMutation({
    mutationFn: ({ id, name, parentId }: { id: string; name: string; parentId: string | null }) =>
      updateFolder(id, { name, parentId }),
    onSuccess: () => {
      setEditingFolder(null);
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
    },
  });

  const delFolderMut = useMutation({
    mutationFn: deleteFolder,
    onSuccess: (_result, deletedId) => {
      if (filter?.type === 'folder' && filter.id === deletedId) setFilter(null);
      void queryClient.invalidateQueries({ queryKey: ['folders'] });
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      void queryClient.invalidateQueries({ queryKey: ['organize-notes'] });
    },
  });

  const addColMut = useMutation({
    mutationFn: createCollection,
    onSuccess: () => {
      setNewCollection('');
      setNewCollectionDescription('');
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    },
  });

  const updateColMut = useMutation({
    mutationFn: ({
      id,
      name,
      description,
    }: {
      id: string;
      name: string;
      description: string | null;
    }) => updateCollection(id, { name, description }),
    onSuccess: () => {
      setEditingCollection(null);
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    },
  });

  const delColMut = useMutation({
    mutationFn: deleteCollection,
    onSuccess: (_result, deletedId) => {
      if (filter?.type === 'collection' && filter.id === deletedId) setFilter(null);
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
      void queryClient.invalidateQueries({ queryKey: ['organize-notes'] });
    },
  });

  const activeFilterLabel = (() => {
    if (!filter) return 'All Active Notes';
    if (filter.type === 'tag') return `#${filter.name}`;
    if (filter.type === 'folder') {
      return folders.find((folder) => folder.id === filter.id)?.name ?? 'Folder';
    }
    return collections.find((collection) => collection.id === filter.id)?.name ?? 'Collection';
  })();

  function beginFolderEdit(folder: FolderItem) {
    setEditingFolder({
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId ?? '',
    });
    setEditingCollection(null);
  }

  function beginCollectionEdit(collection: CollectionItem) {
    setEditingCollection({
      id: collection.id,
      name: collection.name,
      description: collection.description ?? '',
    });
    setEditingFolder(null);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Organize Knowledge</h1>
        <p className="text-sm text-muted-foreground">
          Manage folders, collections, and tags for your notes.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-4">
        <div className="space-y-6">
          {/* Folders */}
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <Folder className="h-4 w-4" /> Folders
            </h2>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (newFolder.trim()) {
                  addFolderMut.mutate({
                    name: newFolder.trim(),
                    parentId: newFolderParentId || null,
                  });
                }
              }}
              className="space-y-2"
            >
              <Input
                value={newFolder}
                onChange={(event) => setNewFolder(event.target.value)}
                placeholder="New folder..."
                aria-label="New folder name"
                className="h-8 text-xs"
                maxLength={80}
              />
              <div className="flex gap-1.5">
                <select
                  value={newFolderParentId}
                  onChange={(event) => setNewFolderParentId(event.target.value)}
                  aria-label="Parent folder for new folder"
                  className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
                >
                  <option value="">No parent (top level)</option>
                  {folderRows.map(({ folder, depth }) => (
                    <option key={folder.id} value={folder.id}>
                      {'— '.repeat(depth)}{folder.name}
                    </option>
                  ))}
                </select>
                <Button
                  type="submit"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  disabled={!newFolder.trim() || addFolderMut.isPending}
                  aria-label="Create folder"
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </form>

            <ErrorMessage error={foldersQuery.error} />
            <ErrorMessage error={addFolderMut.error} />
            <ErrorMessage error={updateFolderMut.error} />
            <ErrorMessage error={delFolderMut.error} />

            {foldersQuery.isPending ? (
              <p className="text-xs text-muted-foreground">Loading folders...</p>
            ) : folderRows.length === 0 ? (
              <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                No folders yet. Create one above.
              </p>
            ) : (
              <div className="space-y-1">
                {folderRows.map(({ folder, depth }) => {
                  const isEditing = editingFolder?.id === folder.id;
                  const blockedParents = getDescendantFolderIds(folders, folder.id);

                  return (
                    <div
                      key={folder.id}
                      className="space-y-1"
                      style={{ paddingLeft: `${Math.min(depth, 8) * 12}px` }}
                    >
                      {isEditing && editingFolder ? (
                        <form
                          className="space-y-2 rounded-md border bg-background p-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (editingFolder.name.trim()) {
                              updateFolderMut.mutate({
                                id: folder.id,
                                name: editingFolder.name.trim(),
                                parentId: editingFolder.parentId || null,
                              });
                            }
                          }}
                        >
                          <Input
                            value={editingFolder.name}
                            onChange={(event) =>
                              setEditingFolder({ ...editingFolder, name: event.target.value })
                            }
                            aria-label={`Rename folder ${folder.name}`}
                            maxLength={80}
                            className="h-8 text-xs"
                          />
                          <select
                            value={editingFolder.parentId}
                            onChange={(event) =>
                              setEditingFolder({ ...editingFolder, parentId: event.target.value })
                            }
                            aria-label={`Parent folder for ${folder.name}`}
                            className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                          >
                            <option value="">No parent (top level)</option>
                            {folders
                              .filter(
                                (candidate) =>
                                  candidate.id !== folder.id && !blockedParents.has(candidate.id)
                              )
                              .map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                  {candidate.name}
                                </option>
                              ))}
                          </select>
                          <div className="flex justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditingFolder(null)}
                              disabled={updateFolderMut.isPending}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="submit"
                              size="sm"
                              disabled={!editingFolder.name.trim() || updateFolderMut.isPending}
                            >
                              <Check className="mr-1 h-3.5 w-3.5" /> Save
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div
                          className={cn(
                            'flex items-center gap-1 rounded-md px-2 py-1.5 text-xs',
                            filter?.type === 'folder' && filter.id === folder.id
                              ? 'bg-accent font-medium'
                              : 'hover:bg-accent/50'
                          )}
                        >
                          <button
                            type="button"
                            className="min-w-0 flex-1 truncate text-left"
                            onClick={() => setFilter({ type: 'folder', id: folder.id })}
                          >
                            {folder.name} <span className="text-muted-foreground">({folder._count.notes})</span>
                          </button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0"
                            onClick={() => beginFolderEdit(folder)}
                            aria-label={`Edit folder ${folder.name}`}
                            title="Edit folder"
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
                            onClick={() => delFolderMut.mutate(folder.id)}
                            disabled={delFolderMut.isPending}
                            aria-label={`Delete folder ${folder.name}`}
                            title="Delete folder"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Collections */}
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <Layers className="h-4 w-4" /> Collections
            </h2>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (newCollection.trim()) {
                  addColMut.mutate({
                    name: newCollection.trim(),
                    description: newCollectionDescription.trim() || undefined,
                  });
                }
              }}
              className="space-y-2"
            >
              <Input
                value={newCollection}
                onChange={(event) => setNewCollection(event.target.value)}
                placeholder="New collection..."
                aria-label="New collection name"
                className="h-8 text-xs"
                maxLength={80}
              />
              <Input
                value={newCollectionDescription}
                onChange={(event) => setNewCollectionDescription(event.target.value)}
                placeholder="Description (optional)"
                aria-label="New collection description"
                className="h-8 text-xs"
                maxLength={300}
              />
              <Button
                type="submit"
                size="sm"
                className="w-full"
                disabled={!newCollection.trim() || addColMut.isPending}
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Create collection
              </Button>
            </form>

            <ErrorMessage error={collectionsQuery.error} />
            <ErrorMessage error={addColMut.error} />
            <ErrorMessage error={updateColMut.error} />
            <ErrorMessage error={delColMut.error} />

            {collectionsQuery.isPending ? (
              <p className="text-xs text-muted-foreground">Loading collections...</p>
            ) : collections.length === 0 ? (
              <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                No collections yet. Create one above.
              </p>
            ) : (
              <div className="space-y-1">
                {collections.map((collection) => {
                  const isEditing = editingCollection?.id === collection.id;

                  return (
                    <div key={collection.id} className="space-y-1">
                      {isEditing && editingCollection ? (
                        <form
                          className="space-y-2 rounded-md border bg-background p-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (editingCollection.name.trim()) {
                              updateColMut.mutate({
                                id: collection.id,
                                name: editingCollection.name.trim(),
                                description: editingCollection.description.trim() || null,
                              });
                            }
                          }}
                        >
                          <Input
                            value={editingCollection.name}
                            onChange={(event) =>
                              setEditingCollection({ ...editingCollection, name: event.target.value })
                            }
                            aria-label={`Rename collection ${collection.name}`}
                            maxLength={80}
                            className="h-8 text-xs"
                          />
                          <Input
                            value={editingCollection.description}
                            onChange={(event) =>
                              setEditingCollection({
                                ...editingCollection,
                                description: event.target.value,
                              })
                            }
                            aria-label={`Description for ${collection.name}`}
                            placeholder="Description (optional)"
                            maxLength={300}
                            className="h-8 text-xs"
                          />
                          <div className="flex justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditingCollection(null)}
                              disabled={updateColMut.isPending}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="submit"
                              size="sm"
                              disabled={!editingCollection.name.trim() || updateColMut.isPending}
                            >
                              <Check className="mr-1 h-3.5 w-3.5" /> Save
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div
                          className={cn(
                            'flex items-center gap-1 rounded-md px-2 py-1.5 text-xs',
                            filter?.type === 'collection' && filter.id === collection.id
                              ? 'bg-accent font-medium'
                              : 'hover:bg-accent/50'
                          )}
                        >
                          <button
                            type="button"
                            className="min-w-0 flex-1 truncate text-left"
                            onClick={() => setFilter({ type: 'collection', id: collection.id })}
                          >
                            {collection.name}{' '}
                            <span className="text-muted-foreground">({collection._count.notes})</span>
                          </button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0"
                            onClick={() => beginCollectionEdit(collection)}
                            aria-label={`Edit collection ${collection.name}`}
                            title="Edit collection"
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
                            onClick={() => delColMut.mutate(collection.id)}
                            disabled={delColMut.isPending}
                            aria-label={`Delete collection ${collection.name}`}
                            title="Delete collection"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      )}
                      {collection.description && !isEditing && (
                        <p className="px-2 text-[11px] text-muted-foreground">
                          {collection.description}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Tags */}
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <Tag className="h-4 w-4" /> Tags
            </h2>
            <ErrorMessage error={tagsQuery.error} />
            {tagsQuery.isPending ? (
              <p className="text-xs text-muted-foreground">Loading tags...</p>
            ) : tags.length === 0 ? (
              <p className="text-xs text-muted-foreground">Tags appear here when you add them to notes.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => setFilter({ type: 'tag', name: tag.name })}
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-xs transition-colors',
                      filter?.type === 'tag' && filter.name === tag.name
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                    )}
                  >
                    #{tag.name}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Filtered Notes */}
        <div className="space-y-4 lg:col-span-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-muted-foreground">
              {filter ? `Filtered by: ${activeFilterLabel}` : activeFilterLabel}
            </h2>
            {filter && (
              <Button variant="ghost" size="sm" onClick={() => setFilter(null)}>
                Clear filter
              </Button>
            )}
          </div>

          <ErrorMessage error={notesQuery.error} />
          {notesQuery.isPending ? (
            <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
              Loading notes...
            </p>
          ) : notesQuery.data?.notes.length === 0 ? (
            <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
              No notes match this filter.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {notesQuery.data?.notes.map((note) => (
                <NoteCard key={note.id} note={note} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
