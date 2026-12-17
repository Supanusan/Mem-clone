import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowUpRight,
  Check,
  Folder,
  History,
  Layers,
  Link2,
  PanelRight,
  Pin,
  RotateCcw,
  Sparkles,
  Star,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { extractKeyInfoAI, suggestTagsAI, summarizeNoteAI } from '@/api/ai';
import {
  deleteNote,
  fetchNote,
  fetchNoteVersions,
  restoreNote,
  restoreNoteVersion,
  updateNote,
} from '@/api/notes';
import {
  addNoteToCollection,
  fetchCollections,
  fetchFolders,
  fetchNoteConnections,
  removeNoteFromCollection,
} from '@/api/organization';
import { NoteEditor } from '@/components/editor/NoteEditor';
import { AttachmentsPanel } from '@/components/files/AttachmentsPanel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type UpdatePayload = Parameters<typeof updateNote>[1];

export function NoteDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: note, isLoading, error } = useQuery({
    queryKey: ['note', id],
    queryFn: () => fetchNote(id!),
    enabled: Boolean(id),
  });

  const [title, setTitle] = useState('');
  const [markdown, setMarkdown] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [showHistory, setShowHistory] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiKeyPoints, setAiKeyPoints] = useState<string[] | null>(null);
  const [aiSuggestedTags, setAiSuggestedTags] = useState<string[] | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const hydratedIdRef = useRef<string | null>(null);
  const activeNoteIdRef = useRef<string | undefined>(id);
  const saveTimerRef = useRef<number | null>(null);
  const latestScheduledSeqByNoteRef = useRef<Map<string, number>>(new Map());
  const latestStartedSeqByNoteRef = useRef<Map<string, number>>(new Map());
  const latestCompletedSeqByNoteRef = useRef<Map<string, number>>(new Map());

  function nextSeqForNote(targetId: string): number {
    const next = (latestScheduledSeqByNoteRef.current.get(targetId) ?? 0) + 1;
    latestScheduledSeqByNoteRef.current.set(targetId, next);
    return next;
  }

  // Clear pending autosave timer and reset transient UI state when switching notes or unmounting
  useEffect(() => {
    activeNoteIdRef.current = id;
    hydratedIdRef.current = null;
    setShowHistory(false);
    setMobilePanelOpen(false);
    setAiSummary(null);
    setAiKeyPoints(null);
    setAiSuggestedTags(null);
    setTagInput('');
    setSaveState('saved');

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [id]);

  useEffect(() => {
    if (note && note.id === id && hydratedIdRef.current !== note.id) {
      hydratedIdRef.current = note.id;
      setTitle(note.title);
      setMarkdown(note.contentMarkdown);
      setTags(note.tags.map((t) => t.name));
      setSaveState('saved');
    }
  }, [note, id]);

  const { data: versions } = useQuery({
    queryKey: ['note-versions', id],
    queryFn: () => fetchNoteVersions(id!),
    enabled: Boolean(id) && showHistory,
  });

  const { data: folders } = useQuery({ queryKey: ['folders'], queryFn: fetchFolders });
  const { data: collections } = useQuery({ queryKey: ['collections'], queryFn: fetchCollections });
  const { data: connections } = useQuery({
    queryKey: ['note-connections', id],
    queryFn: () => fetchNoteConnections(id!),
    enabled: Boolean(id),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      targetId,
      payload,
    }: {
      targetId: string;
      payload: UpdatePayload;
      seq: number;
    }) => updateNote(targetId, payload),
    onSuccess: (updated, variables) => {
      const latestStarted = latestStartedSeqByNoteRef.current.get(variables.targetId) ?? 0;
      const lastCompleted = latestCompletedSeqByNoteRef.current.get(variables.targetId) ?? 0;
      if (variables.seq < latestStarted || variables.seq < lastCompleted) {
        // Ignore stale response when a newer mutation for this note is already in flight or completed
        return;
      }

      latestCompletedSeqByNoteRef.current.set(
        variables.targetId,
        Math.max(lastCompleted, variables.seq)
      );
      queryClient.setQueryData(['note', variables.targetId], updated);
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['note-connections', variables.targetId] });
      void queryClient.invalidateQueries({ queryKey: ['knowledge-graph'] });

      const latestScheduled = latestScheduledSeqByNoteRef.current.get(variables.targetId) ?? 0;
      if (
        activeNoteIdRef.current === variables.targetId &&
        variables.seq === latestScheduled
      ) {
        setSaveState('saved');
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (permanent: boolean) => deleteNote(id!, permanent),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      navigate('/notes');
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () => restoreNote(id!),
    onSuccess: (restored) => {
      queryClient.setQueryData(['note', id], restored);
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
    },
  });

  const restoreVersionMutation = useMutation({
    mutationFn: (versionId: string) => restoreNoteVersion(id!, versionId),
    onSuccess: (restored) => {
      hydratedIdRef.current = null;
      queryClient.setQueryData(['note', id], restored);
      void queryClient.invalidateQueries({ queryKey: ['note-versions', id] });
      setShowHistory(false);
    },
  });

  function markSeqStarted(targetId: string, seq: number) {
    const prev = latestStartedSeqByNoteRef.current.get(targetId) ?? 0;
    latestStartedSeqByNoteRef.current.set(targetId, Math.max(prev, seq));
  }

  function triggerUpdate(payload: UpdatePayload, targetId = id) {
    if (!targetId) return;
    const seq = nextSeqForNote(targetId);
    markSeqStarted(targetId, seq);
    setSaveState('saving');
    updateMutation.mutate({ targetId, payload, seq });
  }

  function scheduleAutosave(nextTitle: string, nextMd: string, nextJson?: unknown) {
    const targetId = id;
    if (!targetId) return;
    const seq = nextSeqForNote(targetId);
    setSaveState('unsaved');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      if (activeNoteIdRef.current !== targetId) return;
      const latestScheduled = latestScheduledSeqByNoteRef.current.get(targetId) ?? 0;
      const latestStarted = latestStartedSeqByNoteRef.current.get(targetId) ?? 0;
      if (seq < latestScheduled || seq <= latestStarted) {
        return;
      }
      markSeqStarted(targetId, seq);
      setSaveState('saving');
      updateMutation.mutate({
        targetId,
        seq,
        payload: {
          title: nextTitle,
          contentMarkdown: nextMd,
          ...(nextJson !== undefined ? { contentJson: nextJson } : {}),
        },
      });
    }, 800);
  }

  function handleAddTag(e: React.FormEvent) {
    e.preventDefault();
    const clean = tagInput.trim().toLowerCase().replace(/^#/, '');
    if (!clean || tags.includes(clean)) {
      setTagInput('');
      return;
    }
    const nextTags = [...tags, clean];
    setTags(nextTags);
    setTagInput('');
    triggerUpdate({ tags: nextTags });
  }

  function handleRemoveTag(name: string) {
    const nextTags = tags.filter((t) => t !== name);
    setTags(nextTags);
    triggerUpdate({ tags: nextTags });
  }

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading note...</p>;
  if (error || !note) return <p className="text-sm text-destructive">Note not found.</p>;

  const contextualSidebarContent = (
    <>
      {showHistory && (
        <div className="rounded-lg border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium">Version History</h2>
            <Button variant="ghost" size="icon" onClick={() => setShowHistory(false)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {versions?.map((v) => (
              <div key={v.id} className="rounded-md border p-2.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between font-medium">
                  <span>v{v.versionNumber}</span>
                  <span className="text-muted-foreground">
                    {new Date(v.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="text-muted-foreground line-clamp-2">{v.title}</div>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full h-7 text-xs"
                  onClick={() => restoreVersionMutation.mutate(v.id)}
                >
                  Restore this version
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-lg border bg-card p-4 space-y-4">
        <div className="space-y-2">
          <h2 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Link2 className="h-3.5 w-3.5" /> Backlinks ({connections?.backlinks.length ?? 0})
          </h2>
          {connections?.backlinks.length ? (
            <div className="space-y-1.5">
              {connections.backlinks.map((b) => (
                <Link
                  key={b.id}
                  to={`/notes/${b.id}`}
                  className="block rounded-md border p-2 text-xs hover:bg-accent"
                >
                  <div className="font-medium">{b.title}</div>
                  <div className="text-muted-foreground line-clamp-1">{b.excerpt}</div>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              No notes link here yet. Reference via [[{note.title}]].
            </p>
          )}
        </div>

        <div className="space-y-2 border-t pt-3">
          <h2 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <ArrowUpRight className="h-3.5 w-3.5" /> Outgoing Links (
            {connections?.outgoingLinks.length ?? 0})
          </h2>
          {connections?.outgoingLinks.length ? (
            <div className="space-y-1">
              {connections.outgoingLinks.map((o) => (
                <Link
                  key={o.id}
                  to={`/notes/${o.id}`}
                  className="block rounded px-2 py-1 text-xs font-medium hover:bg-accent"
                >
                  → {o.title}
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Use [[Note Title]] to link notes.</p>
          )}
        </div>

        <div className="space-y-2 border-t pt-3">
          <h2 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5" /> AI Assistant
          </h2>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={aiLoading}
              onClick={async () => {
                setAiLoading(true);
                try {
                  const res = await summarizeNoteAI(note.id);
                  setAiSummary(res.summary);
                } finally {
                  setAiLoading(false);
                }
              }}
            >
              Summarize
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={aiLoading}
              onClick={async () => {
                setAiLoading(true);
                try {
                  const res = await extractKeyInfoAI(note.id);
                  setAiKeyPoints(res.keyPoints);
                } finally {
                  setAiLoading(false);
                }
              }}
            >
              Extract
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={aiLoading}
              onClick={async () => {
                setAiLoading(true);
                try {
                  const res = await suggestTagsAI(note.id);
                  setAiSuggestedTags(res.tags);
                } finally {
                  setAiLoading(false);
                }
              }}
            >
              Suggest Tags
            </Button>
          </div>

          {aiSummary && (
            <div className="rounded-md bg-muted/50 p-2.5 text-xs leading-relaxed">
              <div className="font-medium mb-1">Summary</div>
              {aiSummary}
            </div>
          )}

          {aiKeyPoints && (
            <div className="rounded-md bg-muted/50 p-2.5 text-xs space-y-1">
              <div className="font-medium">Key Takeaways</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {aiKeyPoints.map((pt, i) => (
                  <li key={i}>{pt}</li>
                ))}
              </ul>
            </div>
          )}

          {aiSuggestedTags && aiSuggestedTags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {aiSuggestedTags.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    if (!tags.includes(t)) {
                      const next = [...tags, t];
                      setTags(next);
                      triggerUpdate({ tags: next });
                    }
                    setAiSuggestedTags((prev) => prev?.filter((x) => x !== t) ?? null);
                  }}
                  className="rounded-full border border-dashed px-2 py-0.5 text-[11px] hover:bg-accent"
                >
                  + #{t}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2 border-t pt-3">
          <h2 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5" /> Related Notes
          </h2>
          {connections?.relatedNotes.length ? (
            <div className="space-y-1.5">
              {connections.relatedNotes.map((r) => (
                <Link
                  key={r.id}
                  to={`/notes/${r.id}`}
                  className="block rounded-md bg-muted/40 p-2 text-xs hover:bg-accent"
                >
                  <div className="font-medium">{r.title}</div>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Add tags or folders to discover related notes.</p>
          )}
        </div>
      </div>
    </>
  );

  return (
    <div className="mx-auto flex max-w-5xl gap-6">
      <div className="flex-1 min-w-0 space-y-5">
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {saveState === 'saving' && <span>Saving...</span>}
            {saveState === 'saved' && (
              <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <Check className="h-3.5 w-3.5" /> Saved
              </span>
            )}
            {saveState === 'unsaved' && <span>Editing...</span>}
            <span>·</span>
            <span>Updated {new Date(note.updatedAt).toLocaleString()}</span>
          </div>

          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => triggerUpdate({ isPinned: !note.isPinned })}
              title={note.isPinned ? 'Unpin' : 'Pin'}
            >
              <Pin className={cn('h-4 w-4', note.isPinned && 'text-amber-500')} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => triggerUpdate({ isFavorite: !note.isFavorite })}
              title={note.isFavorite ? 'Remove favorite' : 'Favorite'}
            >
              <Star
                className={cn('h-4 w-4', note.isFavorite && 'text-yellow-500 fill-yellow-500')}
              />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => triggerUpdate({ isArchived: !note.isArchived })}
              title={note.isArchived ? 'Unarchive' : 'Archive'}
            >
              <Archive className={cn('h-4 w-4', note.isArchived && 'text-primary')} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setShowHistory((prev) => {
                  const next = !prev;
                  if (next) setMobilePanelOpen(true);
                  return next;
                });
              }}
              title="Version History"
            >
              <History className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="xl:hidden"
              onClick={() => setMobilePanelOpen(true)}
              aria-label="Open connections and AI panel"
              title="Connections & AI"
            >
              <PanelRight className="h-4 w-4" />
            </Button>
            {note.deletedAt ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => restoreMutation.mutate()}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Restore
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => deleteMutation.mutate(true)}
                >
                  Delete Forever
                </Button>
              </>
            ) : (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => deleteMutation.mutate(false)}
                title="Move to Trash"
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            )}
          </div>
        </div>

        {/* Title */}
        <input
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            scheduleAutosave(e.target.value, markdown);
          }}
          placeholder="Untitled"
          className="w-full bg-transparent text-3xl font-bold tracking-tight focus:outline-none"
        />

        {/* Tags, Folder & Collections */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <Folder className="h-3.5 w-3.5 text-muted-foreground" />
            <select
              value={note.folderId ?? ''}
              onChange={(e) => triggerUpdate({ folderId: e.target.value || null })}
              className="rounded-md border bg-background px-2 py-1 text-xs focus:outline-none"
            >
              <option value="">No folder</option>
              {folders?.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>

          {collections && collections.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-muted-foreground" />
              <select
                value=""
                onChange={async (e) => {
                  const colId = e.target.value;
                  if (!colId) return;
                  await addNoteToCollection(colId, note.id);
                  void queryClient.invalidateQueries({ queryKey: ['note', id] });
                  void queryClient.invalidateQueries({ queryKey: ['collections'] });
                }}
                className="rounded-md border bg-background px-2 py-1 text-xs focus:outline-none"
              >
                <option value="">+ Collection</option>
                {collections
                  .filter((c) => !note.collections?.some((nc) => nc.id === c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
              {note.collections?.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex items-center gap-1 rounded-md bg-accent px-2 py-0.5 text-xs"
                >
                  {c.name}
                  <button
                    type="button"
                    onClick={async () => {
                      await removeNoteFromCollection(c.id, note.id);
                      void queryClient.invalidateQueries({ queryKey: ['note', id] });
                      void queryClient.invalidateQueries({ queryKey: ['collections'] });
                    }}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Tags */}
        <div className="flex flex-wrap items-center gap-2">
          <TagIcon className="h-3.5 w-3.5 text-muted-foreground" />
          {tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium"
            >
              #{tag}
              <button
                type="button"
                onClick={() => handleRemoveTag(tag)}
                className="text-muted-foreground hover:text-foreground"
                aria-label={`Remove tag ${tag}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <form onSubmit={handleAddTag} className="inline-flex">
            <Input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="+ Add tag"
              className="h-6 w-28 border-dashed px-2 text-xs"
            />
          </form>
        </div>

        {/* Rich-Text / Markdown Editor */}
        <NoteEditor
          key={note.id}
          noteId={note.id}
          initialMarkdown={note.contentMarkdown}
          editable={!note.deletedAt}
          onChange={(md, json) => {
            setMarkdown(md);
            scheduleAutosave(title, md, json);
          }}
        />

        {/* File Attachments & Previews */}
        <AttachmentsPanel noteId={note.id} />
      </div>

      {/* Desktop Contextual Right Sidebar */}
      <aside className="hidden xl:flex w-72 shrink-0 flex-col gap-4">
        {contextualSidebarContent}
      </aside>

      {/* Mobile & Tablet Contextual Drawer */}
      {mobilePanelOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/50 xl:hidden"
          onClick={() => setMobilePanelOpen(false)}
        >
          <aside
            role="dialog"
            aria-label="Note details and connections"
            className="flex h-full w-80 max-w-[90vw] flex-col gap-4 overflow-y-auto border-l bg-background p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-2">
              <span className="text-sm font-semibold">Connections &amp; AI</span>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setMobilePanelOpen(false)}
                aria-label="Close connections panel"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {contextualSidebarContent}
          </aside>
        </div>
      )}
    </div>
  );
}
