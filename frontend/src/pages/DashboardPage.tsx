import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Clock, FileText, Pin, Plus, Sparkles, Star } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { createNote, fetchDashboard } from '@/api/notes';
import { NoteCard } from '@/components/notes/NoteCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/stores/auth.store';

export function DashboardPage() {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [quickTitle, setQuickTitle] = useState('');
  const [quickBody, setQuickBody] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard'],
    queryFn: fetchDashboard,
  });

  const captureMutation = useMutation({
    mutationFn: createNote,
    onSuccess: (created) => {
      setQuickTitle('');
      setQuickBody('');
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      navigate(`/notes/${created.id}`);
    },
  });

  function handleQuickCapture(e: React.FormEvent) {
    e.preventDefault();
    if (!quickTitle.trim() && !quickBody.trim()) return;
    captureMutation.mutate({
      title: quickTitle.trim() || quickBody.trim().split('\n')[0]?.slice(0, 60) || 'Quick Note',
      contentMarkdown: quickBody.trim(),
    });
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Good day, {user?.name}</h1>
        <p className="text-sm text-muted-foreground">
          Capture thoughts quickly and revisit your connected knowledge.
        </p>
      </div>

      {/* Quick Capture */}
      <form
        onSubmit={handleQuickCapture}
        className="rounded-xl border bg-card p-4 shadow-sm space-y-3"
      >
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          <span>Quick Capture</span>
        </div>
        <Input
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Note title (optional)..."
          className="border-0 bg-transparent px-0 text-base font-medium shadow-none focus-visible:ring-0"
        />
        <textarea
          value={quickBody}
          onChange={(e) => setQuickBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              handleQuickCapture(e);
            }
          }}
          rows={3}
          placeholder="Jot down an idea, snippet, or meeting note... (Ctrl+Enter to save)"
          className="w-full resize-none bg-transparent text-sm placeholder:text-muted-foreground focus:outline-none"
        />
        <div className="flex justify-end">
          <Button
            type="submit"
            size="sm"
            disabled={captureMutation.isPending || (!quickTitle.trim() && !quickBody.trim())}
          >
            <Plus className="h-4 w-4" />
            {captureMutation.isPending ? 'Saving...' : 'Capture Note'}
          </Button>
        </div>
      </form>

      {/* Stats */}
      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border bg-card p-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <FileText className="h-3.5 w-3.5" />
              <span>Active Notes</span>
            </div>
            <div className="mt-1 text-2xl font-semibold">{data.stats.totalNotes}</div>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Pin className="h-3.5 w-3.5" />
              <span>Pinned</span>
            </div>
            <div className="mt-1 text-2xl font-semibold">{data.stats.pinnedCount}</div>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Star className="h-3.5 w-3.5" />
              <span>Favorites</span>
            </div>
            <div className="mt-1 text-2xl font-semibold">{data.stats.favoriteCount}</div>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              <span>Archived</span>
            </div>
            <div className="mt-1 text-2xl font-semibold">{data.stats.archivedCount}</div>
          </div>
        </div>
      )}

      {isLoading && <p className="text-sm text-muted-foreground">Loading dashboard...</p>}

      {data && (
        <div className="grid gap-8 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {data.pinnedNotes.length > 0 && (
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <Pin className="h-4 w-4" />
                  Pinned Notes
                </h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {data.pinnedNotes.map((note) => (
                    <NoteCard key={note.id} note={note} />
                  ))}
                </div>
              </section>
            )}

            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <Clock className="h-4 w-4" />
                Recently Updated
              </h2>
              {data.recentlyUpdatedNotes.length === 0 ? (
                <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                  No notes yet. Use Quick Capture above to create your first note.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {data.recentlyUpdatedNotes.map((note) => (
                    <NoteCard key={note.id} note={note} />
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside className="space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Activity className="h-4 w-4" />
              Knowledge Activity
            </h2>
            <div className="rounded-lg border bg-card p-4 space-y-3">
              {data.recentActivity.length === 0 ? (
                <p className="text-xs text-muted-foreground">No recent activity yet.</p>
              ) : (
                data.recentActivity.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <span className="font-medium capitalize">{item.action}</span>{' '}
                      <span className="text-muted-foreground">
                        {item.metadata?.title ?? item.entityType}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground shrink-0">
                      {new Date(item.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
