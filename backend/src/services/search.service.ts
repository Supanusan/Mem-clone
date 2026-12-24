import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { logger } from '../config/logger.js';
import { prisma } from '../config/prisma.js';
import { type AIProvider, aiProvider } from './ai/ai.provider.js';

const MAX_CHUNK_CHARS = 6000;
const CHUNK_OVERLAP_CHARS = 400;

export function splitTextIntoChunks(input: string, maxChars = MAX_CHUNK_CHARS, overlapChars = CHUNK_OVERLAP_CHARS): string[] {
  const text = input.trim();
  if (!text) return [];
  if (!Number.isInteger(maxChars) || maxChars < 100) throw new Error('maxChars must be an integer >= 100');
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars >= maxChars) throw new Error('overlapChars must be between 0 and maxChars - 1');
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + maxChars, text.length);
    if (end < text.length) {
      const minBoundary = start + Math.floor(maxChars * 0.6);
      const paragraph = text.lastIndexOf('\n\n', end);
      const whitespace = text.lastIndexOf(' ', end);
      if (paragraph >= minBoundary) end = paragraph;
      else if (whitespace >= minBoundary) end = whitespace;
    }
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= text.length) break;
    const next = Math.max(start + 1, end - overlapChars);
    const boundary = text.indexOf(' ', next);
    start = boundary !== -1 && boundary < end ? boundary + 1 : next;
  }
  return chunks;
}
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
  page?: number;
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

async function clearEmbeddingsIfSnapshotUnchanged(userId: string, noteId: string, snapshotHash: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ title: string; content_markdown: string }>>`SELECT title, content_markdown FROM notes WHERE id = ${noteId} AND user_id = ${userId} AND deleted_at IS NULL FOR UPDATE`;
    if (!rows.length) return;
    const currentHash = crypto.createHash('sha256').update((rows[0]!.title + '\n\n' + rows[0]!.content_markdown).trim()).digest('hex');
    if (currentHash === snapshotHash) await tx.noteEmbedding.deleteMany({ where: { noteId, userId } });
  });
}
export async function indexNoteEmbedding(userId: string, noteId: string, provider: AIProvider = aiProvider): Promise<boolean> {
  if (!provider.isConfigured()) {
    await prisma.noteEmbedding.deleteMany({ where: { noteId, userId } });
    return false;
  }
  try {
    const note = await prisma.note.findFirst({ where: { id: noteId, userId, deletedAt: null }, select: { id: true, title: true, contentMarkdown: true } });
    if (!note) return false;
    const text = (note.title + '\n\n' + note.contentMarkdown).trim();
    const snapshotHash = crypto.createHash('sha256').update(text).digest('hex');
    const chunks = splitTextIntoChunks(text);
    if (chunks.length === 0) {
      return await prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ title: string; content_markdown: string }>>`SELECT title, content_markdown FROM notes WHERE id = ${noteId} AND user_id = ${userId} AND deleted_at IS NULL FOR UPDATE`;
        if (!rows.length) return false;
        const currentHash = crypto.createHash('sha256').update((rows[0]!.title + '\n\n' + rows[0]!.content_markdown).trim()).digest('hex');
        if (currentHash !== snapshotHash) return false;
        await tx.noteEmbedding.deleteMany({ where: { noteId, userId } });
        return true;
      });
    }
    const hashes = chunks.map((chunk) => crypto.createHash('sha256').update(chunk).digest('hex'));
    const existing = await prisma.noteEmbedding.findMany({
      where: { noteId, userId, provider: provider.name, model: provider.embeddingModel },
      select: { chunkIndex: true, contentHash: true, chunkText: true },
      orderBy: { chunkIndex: 'asc' },
    });
    if (
      existing.length === chunks.length &&
      existing.every((row, index) => row.chunkIndex === index && row.contentHash === hashes[index] && row.chunkText === chunks[index])
    ) {
      return true;
    }

    const vectors: number[][] = [];
    for (const chunk of chunks) {
      let rawVector: number[] | null = null;
      try {
        rawVector = await provider.embed(chunk);
      } catch {
        await clearEmbeddingsIfSnapshotUnchanged(userId, noteId, snapshotHash);
        return false;
      }
      const vector = validateEmbeddingVector(rawVector);
      if (!vector || (vectors.length > 0 && vector.length !== vectors[0]!.length)) {
        await clearEmbeddingsIfSnapshotUnchanged(userId, noteId, snapshotHash);
        return false;
      }
      vectors.push(vector);
    }
    const dimension = vectors[0]!.length;
    return await prisma.$transaction(async (tx) => {
      // Lock and re-check the note so a slow, stale indexing request cannot replace newer content.
      const rows = await tx.$queryRaw<Array<{ title: string; content_markdown: string }>>`SELECT title, content_markdown FROM notes WHERE id = ${noteId} AND user_id = ${userId} AND deleted_at IS NULL FOR UPDATE`;
      if (!rows.length) return false;
      const currentHash = crypto.createHash('sha256').update((rows[0]!.title + '\n\n' + rows[0]!.content_markdown).trim()).digest('hex');
      if (currentHash !== snapshotHash) return false;
      await tx.noteEmbedding.deleteMany({ where: { noteId, userId } });
      for (let i = 0; i < chunks.length; i += 1) {
        const vectorLiteral = '[' + vectors[i]!.join(',') + ']';
        await tx.$executeRaw`INSERT INTO note_embeddings (id, note_id, user_id, chunk_index, chunk_text, embedding, provider, model, dimension, content_hash, created_at) VALUES (${crypto.randomUUID()}, ${noteId}, ${userId}, ${i}, ${chunks[i]}, ${vectorLiteral}::vector, ${provider.name}, ${provider.embeddingModel}, ${dimension}, ${hashes[i]}, NOW())`;
      }
      return true;
    }, { timeout: 30000 });
  } catch (err) {
    logger.warn({ err, noteId }, 'Failed to index note embedding');
    return false;
  }
}
export interface ReindexBatchResult {
  processed: number;
  failed: number;
  remaining: boolean;
  nextCursor: string | null;
  complete: boolean;
}

export async function reindexUserNotes(
  userId: string,
  options: { limit?: number; cursor?: string; noteId?: string } = {},
  provider: AIProvider = aiProvider
): Promise<ReindexBatchResult> {
  const limit = Math.min(25, Math.max(1, options.limit ?? 10));
  if (!provider.isConfigured()) {
    return { processed: 0, failed: 0, remaining: false, nextCursor: null, complete: true };
  }
  if (options.noteId) {
    const note = await prisma.note.findFirst({ where: { id: options.noteId, userId, deletedAt: null }, select: { id: true } });
    if (!note) {
      return { processed: 0, failed: 1, remaining: false, nextCursor: null, complete: true };
    }
    const success = await indexNoteEmbedding(userId, note.id, provider);
    return { processed: success ? 1 : 0, failed: success ? 0 : 1, remaining: false, nextCursor: null, complete: true };
  }
  const notes = await prisma.note.findMany({
    where: { userId, deletedAt: null, ...(options.cursor ? { id: { gt: options.cursor } } : {}) },
    select: { id: true },
    orderBy: { id: 'asc' },
    take: limit + 1,
  });
  const hasMore = notes.length > limit;
  const batch = notes.slice(0, limit);
  let processed = 0;
  let failed = 0;
  for (const note of batch) {
    if (await indexNoteEmbedding(userId, note.id, provider)) processed += 1;
    else failed += 1;
  }
  return {
    processed,
    failed,
    remaining: hasMore,
    nextCursor: hasMore && batch.length > 0 ? batch[batch.length - 1]!.id : null,
    complete: !hasMore,
  };
}
export async function searchNotes(
  userId: string,
  filters: SearchFilters,
  provider: AIProvider = aiProvider
) {
  const page = Math.min(20, Math.max(1, filters.page ?? 1));
  const limit = Math.min(50, Math.max(1, filters.limit ?? 20));
  const offset = (page - 1) * limit;
  // Fetch enough candidates from each ranking source before merging, deduplicating and slicing.
  // Page is capped by the route schema so this candidate window is bounded at 1,001.
  const candidateLimit = offset + limit + 1;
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
      ORDER BY n.updated_at DESC, n.id ASC
      LIMIT ${candidateLimit}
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
      ORDER BY rank DESC, n.updated_at DESC, n.id ASC
      LIMIT ${candidateLimit}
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
          MAX((1 - (${distanceExpr}))::float) AS rank
        FROM note_embeddings ne
        JOIN notes n ON n.id = ne.note_id
        WHERE ${baseWhere}
          AND ne.embedding IS NOT NULL
          AND ne.provider = ${provider.name}
          AND ne.model = ${provider.embeddingModel}
          AND ne.dimension = ${dim}
        GROUP BY n.id, n.title, n.excerpt, n.updated_at, n.created_at, n.is_pinned, n.is_favorite, n.folder_id
        ORDER BY rank DESC, n.updated_at DESC, n.id ASC
        LIMIT ${candidateLimit}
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

  const rankedResults = Array.from(merged.values())
    .sort((a, b) => b.score - a.score || b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id));
  const hasMore = rankedResults.length > offset + limit;
  const results = rankedResults.slice(offset, offset + limit);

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
    pagination: { page, limit, hasMore },
    semanticEnabled: provider.isConfigured(),
    semanticUsed,
  };
}
