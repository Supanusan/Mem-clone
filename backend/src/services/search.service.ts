import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { logger } from '../config/logger.js';
import { prisma } from '../config/prisma.js';
import { aiProvider } from './ai/ai.provider.js';

export interface SearchFilters {
  q?: string;
  tag?: string;
  folderId?: string;
  from?: string;
  to?: string;
  mode?: 'hybrid' | 'fulltext' | 'semantic';
  limit?: number;
}

export interface SearchResultItem {
  id: string;
  title: string;
  excerpt: string;
  updatedAt: Date;
  createdAt: Date;
  isPinned: boolean;
  isFavorite: boolean;
  folderId: string | null;
  tags: string[];
  score: number;
  matchType: 'fulltext' | 'semantic' | 'hybrid';
}

export async function indexNoteEmbedding(userId: string, noteId: string): Promise<void> {
  if (!aiProvider.isConfigured()) return;

  try {
    const note = await prisma.note.findFirst({
      where: { id: noteId, userId, deletedAt: null },
      select: { id: true, title: true, contentMarkdown: true },
    });
    if (!note) return;

    const text = `${note.title}\n\n${note.contentMarkdown}`.trim();
    if (!text) return;

    const contentHash = crypto.createHash('sha256').update(text).digest('hex');
    const existing = await prisma.noteEmbedding.findFirst({
      where: { noteId, userId, contentHash },
      select: { id: true },
    });
    if (existing) return;

    const vector = await aiProvider.embed(text);
    if (!vector || vector.length !== 1536) return;

    const vectorLiteral = `[${vector.join(',')}]`;
    await prisma.noteEmbedding.deleteMany({ where: { noteId, userId } });
    await prisma.$executeRaw`
      INSERT INTO note_embeddings (id, note_id, user_id, chunk_index, chunk_text, embedding, model, content_hash, created_at)
      VALUES (${crypto.randomUUID()}, ${noteId}, ${userId}, 0, ${text.slice(0, 4000)}, ${vectorLiteral}::vector, ${aiProvider.name}, ${contentHash}, NOW())
    `;
  } catch (err) {
    logger.warn({ err, noteId }, 'Failed to index note embedding');
  }
}

export async function searchNotes(userId: string, filters: SearchFilters) {
  const limit = Math.min(50, Math.max(1, filters.limit ?? 25));
  const query = filters.q?.trim() ?? '';
  const mode = filters.mode ?? 'hybrid';

  const whereClauses: Prisma.Sql[] = [
    Prisma.sql`n.user_id = ${userId}`,
    Prisma.sql`n.deleted_at IS NULL`,
    Prisma.sql`n.is_archived = false`,
  ];

  if (filters.folderId) {
    whereClauses.push(Prisma.sql`n.folder_id = ${filters.folderId}`);
  }
  if (filters.from) {
    whereClauses.push(Prisma.sql`n.updated_at >= ${new Date(filters.from)}`);
  }
  if (filters.to) {
    whereClauses.push(Prisma.sql`n.updated_at <= ${new Date(filters.to)}`);
  }
  if (filters.tag) {
    const cleanTag = filters.tag.toLowerCase().trim();
    whereClauses.push(
      Prisma.sql`EXISTS (
        SELECT 1 FROM note_tags nt
        JOIN tags t ON t.id = nt.tag_id
        WHERE nt.note_id = n.id AND t.user_id = ${userId} AND t.name = ${cleanTag}
      )`
    );
  }

  const baseWhere = Prisma.join(whereClauses, ' AND ');

  type RawRow = {
    id: string;
    title: string;
    excerpt: string;
    updated_at: Date;
    created_at: Date;
    is_pinned: boolean;
    is_favorite: boolean;
    folder_id: string | null;
    rank: number;
  };

  let ftsRows: RawRow[] = [];
  if (!query) {
    ftsRows = await prisma.$queryRaw<RawRow[]>`
      SELECT n.id, n.title, n.excerpt, n.updated_at, n.created_at, n.is_pinned, n.is_favorite, n.folder_id, 1.0::float AS rank
      FROM notes n
      WHERE ${baseWhere}
      ORDER BY n.updated_at DESC
      LIMIT ${limit}
    `;
  } else if (mode !== 'semantic') {
    const likePattern = `%${query}%`;
    ftsRows = await prisma.$queryRaw<RawRow[]>`
      SELECT
        n.id, n.title, n.excerpt, n.updated_at, n.created_at, n.is_pinned, n.is_favorite, n.folder_id,
        GREATEST(
          ts_rank(
            to_tsvector('english', coalesce(n.title, '') || ' ' || coalesce(n.content_markdown, '')),
            plainto_tsquery('english', ${query})
          ),
          CASE WHEN n.title ILIKE ${likePattern} THEN 0.5 ELSE 0.1 END
        )::float AS rank
      FROM notes n
      WHERE ${baseWhere}
        AND (
          to_tsvector('english', coalesce(n.title, '') || ' ' || coalesce(n.content_markdown, '')) @@ plainto_tsquery('english', ${query})
          OR n.title ILIKE ${likePattern}
          OR n.content_markdown ILIKE ${likePattern}
        )
      ORDER BY rank DESC, n.updated_at DESC
      LIMIT ${limit}
    `;
  }

  const merged = new Map<string, SearchResultItem>();

  for (const row of ftsRows) {
    merged.set(row.id, {
      id: row.id,
      title: row.title,
      excerpt: row.excerpt,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
      isPinned: row.is_pinned,
      isFavorite: row.is_favorite,
      folderId: row.folder_id,
      tags: [],
      score: Number(row.rank) || 0,
      matchType: 'fulltext',
    });
  }

  let semanticUsed = false;
  if (query && mode !== 'fulltext' && aiProvider.isConfigured()) {
    const vec = await aiProvider.embed(query);
    if (vec && vec.length === 1536) {
      semanticUsed = true;
      const vectorLiteral = `[${vec.join(',')}]`;
      const semRows = await prisma.$queryRaw<RawRow[]>`
        SELECT
          n.id, n.title, n.excerpt, n.updated_at, n.created_at, n.is_pinned, n.is_favorite, n.folder_id,
          (1 - (ne.embedding <=> ${vectorLiteral}::vector))::float AS rank
        FROM note_embeddings ne
        JOIN notes n ON n.id = ne.note_id
        WHERE ${baseWhere} AND ne.embedding IS NOT NULL
        ORDER BY ne.embedding <=> ${vectorLiteral}::vector ASC
        LIMIT ${limit}
      `;

      for (const row of semRows) {
        const existing = merged.get(row.id);
        const semScore = Math.max(0, Number(row.rank) || 0);
        if (existing) {
          existing.score += semScore;
          existing.matchType = 'hybrid';
        } else {
          merged.set(row.id, {
            id: row.id,
            title: row.title,
            excerpt: row.excerpt,
            updatedAt: row.updated_at,
            createdAt: row.created_at,
            isPinned: row.is_pinned,
            isFavorite: row.is_favorite,
            folderId: row.folder_id,
            tags: [],
            score: semScore,
            matchType: 'semantic',
          });
        }
      }
    }
  }

  const results = Array.from(merged.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  if (results.length > 0) {
    const noteTags = await prisma.noteTag.findMany({
      where: { noteId: { in: results.map((r) => r.id) } },
      include: { tag: { select: { name: true } } },
    });
    const tagMap = new Map<string, string[]>();
    for (const nt of noteTags) {
      const arr = tagMap.get(nt.noteId) ?? [];
      arr.push(nt.tag.name);
      tagMap.set(nt.noteId, arr);
    }
    for (const r of results) {
      r.tags = tagMap.get(r.id) ?? [];
    }
  }

  return {
    results,
    semanticEnabled: aiProvider.isConfigured(),
    semanticUsed,
  };
}
