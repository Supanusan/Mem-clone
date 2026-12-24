import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { logger } from '../config/logger.js';
import { prisma } from '../config/prisma.js';
import { type AIProvider, aiProvider } from './ai/ai.provider.js';

const MAX_VECTOR_DIMS = 16000;
const HNSW_INDEXED_DIMS = new Set([768, 1024, 1536]);

export function validateEmbeddingVector(vec: unknown): number[] | null {
  if (!Array.isArray(vec) || vec.length === 0 || vec.length > MAX_VECTOR_DIMS) {
    return null;
  }
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const val = vec[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return null;
    }
    sumSq += val * val;
  }
  if (sumSq === 0) {
    return null;
  }
  return vec as number[];
}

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

export async function indexNoteEmbedding(
  userId: string,
  noteId: string,
  provider: AIProvider = aiProvider
): Promise<boolean> {
  if (!provider.isConfigured()) return false;

  try {
    const note = await prisma.note.findFirst({
      where: { id: noteId, userId, deletedAt: null },
      select: { id: true, title: true, contentMarkdown: true },
    });
    if (!note) return false;

    const text = `${note.title}\n\n${note.contentMarkdown}`.trim();
    if (!text) return false;

    const contentHash = crypto.createHash('sha256').update(text).digest('hex');
    const existing = await prisma.noteEmbedding.findFirst({
      where: {
        noteId,
        userId,
        provider: provider.name,
        model: provider.embeddingModel,
        contentHash,
      },
      select: { id: true },
    });
    if (existing) return true;

    const rawVec = await provider.embed(text);
    const vector = validateEmbeddingVector(rawVec);
    if (!vector) {
      logger.warn(
        { noteId, provider: provider.name, model: provider.embeddingModel },
        'Rejected invalid or empty embedding vector'
      );
      return false;
    }

    const vectorLiteral = `[${vector.join(',')}]`;
    const dim = vector.length;
    await prisma.noteEmbedding.deleteMany({ where: { noteId, userId } });
    await prisma.$executeRaw`
      INSERT INTO note_embeddings (
        id, note_id, user_id, chunk_index, chunk_text, embedding, provider, model, dimension, content_hash, created_at
      )
      VALUES (
        ${crypto.randomUUID()},
        ${noteId},
        ${userId},
        0,
        ${text.slice(0, 4000)},
        ${vectorLiteral}::vector,
        ${provider.name},
        ${provider.embeddingModel},
        ${dim},
        ${contentHash},
        NOW()
      )
    `;
    return true;
  } catch (err) {
    logger.warn({ err, noteId }, 'Failed to index note embedding');
    return false;
  }
}

export async function searchNotes(
  userId: string,
  filters: SearchFilters,
  provider: AIProvider = aiProvider
) {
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
  if (query && mode !== 'fulltext' && provider.isConfigured()) {
    const rawVec = await provider.embed(query);
    const vec = validateEmbeddingVector(rawVec);
    if (vec) {
      semanticUsed = true;
      const dim = vec.length;
      const vectorLiteral = `[${vec.join(',')}]`;

      // Use partial expression HNSW index cast when dimension matches an indexed size
      const distanceExpr = HNSW_INDEXED_DIMS.has(dim)
        ? Prisma.sql`(ne.embedding::vector(${Prisma.raw(String(dim))})) <=> ${vectorLiteral}::vector(${Prisma.raw(String(dim))})`
        : Prisma.sql`ne.embedding <=> ${vectorLiteral}::vector`;

      const semRows = await prisma.$queryRaw<RawRow[]>`
        SELECT
          n.id, n.title, n.excerpt, n.updated_at, n.created_at, n.is_pinned, n.is_favorite, n.folder_id,
          (1 - (${distanceExpr}))::float AS rank
        FROM note_embeddings ne
        JOIN notes n ON n.id = ne.note_id
        WHERE ${baseWhere}
          AND ne.embedding IS NOT NULL
          AND ne.provider = ${provider.name}
          AND ne.model = ${provider.embeddingModel}
          AND ne.dimension = ${dim}
        ORDER BY ${distanceExpr} ASC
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
    semanticEnabled: provider.isConfigured(),
    semanticUsed,
  };
}
