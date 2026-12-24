import { Link } from 'react-router-dom';
import { Pin, Star } from 'lucide-react';
import type { NoteSummaryItem } from '@/api/notes';

export function NoteCard({ note }: { note: NoteSummaryItem }) {
  return (
    <Link
      to={`/notes/${note.id}`}
      className="group flex flex-col justify-between rounded-lg border bg-card p-4 transition-all hover:border-foreground/20 hover:shadow-sm"
    >
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-medium leading-snug line-clamp-1 group-hover:text-primary">
            {note.title || 'Untitled'}
          </h3>
          <div className="flex items-center gap-1 text-muted-foreground shrink-0">
            {note.isPinned && <Pin className="h-3.5 w-3.5 text-amber-500" />}
            {note.isFavorite && <Star className="h-3.5 w-3.5 text-yellow-500 fill-yellow-500" />}
          </div>
        </div>
        <p className="text-xs text-muted-foreground line-clamp-2 min-h-[2rem]">
          {note.excerpt || 'Empty note'}
        </p>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-border/50">
        <div className="flex flex-wrap gap-1 overflow-hidden max-h-5">
          {note.tags.slice(0, 3).map((tag) => (
            <span
              key={tag.id}
              className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground"
            >
              #{tag.name}
            </span>
          ))}
        </div>
        <span className="text-[11px] text-muted-foreground shrink-0">
          {new Date(note.updatedAt).toLocaleDateString()}
        </span>
      </div>
    </Link>
  );
}
