import type { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';
import { syncWikiLinks } from './graph.service.js';
import { indexNoteEmbedding } from './search.service.js';

const VERSION_COOLDOWN_MS = 2 * 60 * 1000;

function buildExcerpt(markdown: string): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\[\]()!-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 180 ? `${plain.slice(0, 177)}...` : plain;
}

function normalizeTags(tags?: string[]): string[] {
  if (!tags) return [];
  const unique = new Set<string>();
  for (const t of tags) {
    const clean = t.trim().toLowerCase().replace(/^#/, '');
    if (clean) unique.add(clean.slice(0, 40));
  }
  return Array.from(unique);
}

async function syncNoteTags(tx: Prisma.TransactionClient, userId: string, noteId: string, tagNames: string[]) {
  await tx.noteTag.deleteMany({ where: { noteId } });
  if (tagNames.length === 0) return;

  for (const name of tagNames) {
    const tag = await tx.tag.upsert({
      where: { userId_name: { userId, name } },
      create: { userId, name },
      update: {},
    });
    await tx.noteTag.create({
      data: { noteId, tagId: tag.id },
    });
  }
}

const noteInclude = {
  tags: {
    include: {
      tag: { select: { id: true, name: true, color: true } },
    },
  },
  folder: { select: { id: true, name: true } },
  collections: {
    include: {
      collection: { select: { id: true, name: true } },
    },
  },
  _count: {
    select: { versions: true },
  },
} satisfies Prisma.NoteInclude;

// Lightweight shape for cards and dashboard previews. Full editor content is fetched
// only by getNoteById when a note is opened.
const noteSummarySelect = {
  id: true,
  title: true,
  excerpt: true,
  isPinned: true,
  isFavorite: true,
  updatedAt: true,
  tags: {
    select: {
      tag: { select: { id: true, name: true, color: true } },
    },
  },
} satisfies Prisma.NoteSelect;

export type NoteSummary = Prisma.NoteGetPayload<{ select: typeof noteSummarySelect }>;

function serializeNoteSummary(note: NoteSummary) {
  return {
    id: note.id,
    title: note.title,
    excerpt: note.excerpt,
    isPinned: note.isPinned,
    isFavorite: note.isFavorite,
    updatedAt: note.updatedAt,
    tags: note.tags.map((nt) => nt.tag),
  };
}

export type NoteWithMeta = Prisma.NoteGetPayload<{ include: typeof noteInclude }>;

function serializeNote(note: NoteWithMeta) {
  return {
    id: note.id,
    folderId: note.folderId,
    folder: note.folder,
    title: note.title,
    contentMarkdown: note.contentMarkdown,
    contentJson: note.contentJson,
    excerpt: note.excerpt,
    isPinned: note.isPinned,
    isFavorite: note.isFavorite,
    isArchived: note.isArchived,
    deletedAt: note.deletedAt,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    tags: note.tags.map((nt) => nt.tag),
    collections: note.collections.map((cn) => cn.collection),
    versionCount: note._count.versions,
  };
}

export interface ListNotesFilter {
  view?: 'all' | 'pinned' | 'favorites' | 'archived' | 'trash';
  tag?: string;
  folderId?: string;
  collectionId?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export async function listNotes(userId: string, filter: ListNotesFilter) {
  const page = Math.max(1, filter.page ?? 1);
  const limit = Math.min(100, Math.max(1, filter.limit ?? 30));
  const skip = (page - 1) * limit;

  const where: Prisma.NoteWhereInput = { userId };

  switch (filter.view) {
    case 'trash':
      where.deletedAt = { not: null };
      break;
    case 'archived':
      where.deletedAt = null;
      where.isArchived = true;
      break;
    case 'pinned':
      where.deletedAt = null;
      where.isArchived = false;
      where.isPinned = true;
      break;
    case 'favorites':
      where.deletedAt = null;
      where.isArchived = false;
      where.isFavorite = true;
      break;
    default:
      where.deletedAt = null;
      where.isArchived = false;
      break;
  }

  if (filter.tag) {
    where.tags = {
      some: {
        tag: {
          userId,
          name: filter.tag.toLowerCase().trim(),
        },
      },
    };
  }

  if (filter.folderId) {
    where.folderId = filter.folderId;
  }

  if (filter.collectionId) {
    where.collections = {
      some: {
        collectionId: filter.collectionId,
      },
    };
  }

  if (filter.search?.trim()) {
    const q = filter.search.trim();
    where.OR = [
      { title: { contains: q, mode: 'insensitive' } },
      { contentMarkdown: { contains: q, mode: 'insensitive' } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.note.findMany({
      where,
      select: noteSummarySelect,
      orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }],
      skip,
      take: limit,
    }),
    prisma.note.count({ where }),
  ]);

  return {
    notes: items.map(serializeNoteSummary),
    meta: { page, limit, total },
  };
}

export async function getNoteById(userId: string, noteId: string) {
  const note = await prisma.note.findFirst({
    where: { id: noteId, userId },
    include: noteInclude,
  });
  if (!note) {
    throw ApiError.notFound('Note not found');
  }
  return serializeNote(note);
}

async function assertFolderOwnership(userId: string, folderId?: string | null) {
  if (!folderId) return;
  const folder = await prisma.folder.findFirst({
    where: { id: folderId, userId },
    select: { id: true },
  });
  if (!folder) {
    throw ApiError.notFound('Folder not found');
  }
}

export async function createNote(
  userId: string,
  input: {
    title?: string;
    contentMarkdown?: string;
    contentJson?: unknown;
    folderId?: string | null;
    isPinned?: boolean;
    isFavorite?: boolean;
    tags?: string[];
  }
) {
  await assertFolderOwnership(userId, input.folderId);
  const title = input.title?.trim() || 'Untitled';
  const contentMarkdown = input.contentMarkdown ?? '';
  const excerpt = buildExcerpt(contentMarkdown);
  const tagNames = normalizeTags(input.tags);

  const created = await prisma.$transaction(async (tx) => {
    const note = await tx.note.create({
      data: {
        userId,
        folderId: input.folderId ?? null,
        title,
        contentMarkdown,
        contentJson: (input.contentJson as Prisma.InputJsonValue | undefined) ?? undefined,
        excerpt,
        isPinned: input.isPinned ?? false,
        isFavorite: input.isFavorite ?? false,
      },
    });

    await tx.noteVersion.create({
      data: {
        noteId: note.id,
        userId,
        title,
        contentMarkdown,
        versionNumber: 1,
      },
    });

    await syncNoteTags(tx, userId, note.id, tagNames);

    await tx.activityLog.create({
      data: {
        userId,
        entityType: 'note',
        entityId: note.id,
        action: 'created',
        metadata: { title },
      },
    });

    return tx.note.findUniqueOrThrow({
      where: { id: note.id },
      include: noteInclude,
    });
  });

  await syncWikiLinks(userId, created.id, contentMarkdown);
  void indexNoteEmbedding(userId, created.id);
  return serializeNote(created);
}

export async function updateNote(
  userId: string,
  noteId: string,
  input: {
    title?: string;
    contentMarkdown?: string;
    contentJson?: unknown;
    folderId?: string | null;
    isPinned?: boolean;
    isFavorite?: boolean;
    isArchived?: boolean;
    tags?: string[];
    saveVersion?: boolean;
  },
  options: { awaitEmbedding?: boolean } = {}
) {
  const existing = await prisma.note.findFirst({
    where: { id: noteId, userId },
    include: {
      versions: { orderBy: { versionNumber: 'desc' }, take: 1 },
    },
  });

  if (!existing) {
    throw ApiError.notFound('Note not found');
  }

  if (input.folderId !== undefined) {
    await assertFolderOwnership(userId, input.folderId);
  }

  const nextTitle = input.title !== undefined ? input.title.trim() || 'Untitled' : existing.title;
  const nextMarkdown =
    input.contentMarkdown !== undefined ? input.contentMarkdown : existing.contentMarkdown;
  const contentChanged =
    nextTitle !== existing.title || nextMarkdown !== existing.contentMarkdown;

  const updated = await prisma.$transaction(async (tx) => {
    await tx.note.update({
      where: { id: noteId },
      data: {
        title: nextTitle,
        contentMarkdown: nextMarkdown,
        ...(input.contentJson !== undefined
          ? { contentJson: input.contentJson as Prisma.InputJsonValue }
          : {}),
        ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
        excerpt: buildExcerpt(nextMarkdown),
        ...(input.isPinned !== undefined ? { isPinned: input.isPinned } : {}),
        ...(input.isFavorite !== undefined ? { isFavorite: input.isFavorite } : {}),
        ...(input.isArchived !== undefined ? { isArchived: input.isArchived } : {}),
      },
    });

    if (input.tags !== undefined) {
      await syncNoteTags(tx, userId, noteId, normalizeTags(input.tags));
    }

    const latestVersion = existing.versions[0];
    const cooldownElapsed =
      !latestVersion || Date.now() - latestVersion.createdAt.getTime() > VERSION_COOLDOWN_MS;

    if (contentChanged && (input.saveVersion || cooldownElapsed)) {
      await tx.noteVersion.create({
        data: {
          noteId,
          userId,
          title: nextTitle,
          contentMarkdown: nextMarkdown,
          versionNumber: (latestVersion?.versionNumber ?? 0) + 1,
        },
      });
    }

    if (input.isArchived !== undefined && input.isArchived !== existing.isArchived) {
      await tx.activityLog.create({
        data: {
          userId,
          entityType: 'note',
          entityId: noteId,
          action: input.isArchived ? 'archived' : 'unarchived',
          metadata: { title: nextTitle },
        },
      });
    }

    return tx.note.findUniqueOrThrow({
      where: { id: noteId },
      include: noteInclude,
    });
  });

  if (input.contentMarkdown !== undefined) {
    await syncWikiLinks(userId, noteId, nextMarkdown);
  }
  if (contentChanged || options.awaitEmbedding) {
    if (options.awaitEmbedding) {
      await indexNoteEmbedding(userId, noteId);
    } else {
      void indexNoteEmbedding(userId, noteId);
    }
  }
  return serializeNote(updated);
}

export async function deleteNote(userId: string, noteId: string, permanent = false) {
  const existing = await prisma.note.findFirst({ where: { id: noteId, userId } });
  if (!existing) {
    throw ApiError.notFound('Note not found');
  }

  if (permanent || existing.deletedAt !== null) {
    await prisma.$transaction([
      prisma.note.delete({ where: { id: noteId } }),
      prisma.activityLog.create({
        data: {
          userId,
          entityType: 'note',
          entityId: noteId,
          action: 'deleted_permanently',
          metadata: { title: existing.title },
        },
      }),
    ]);
    return { deleted: true, permanent: true };
  }

  await prisma.$transaction([
    prisma.note.update({
      where: { id: noteId },
      data: { deletedAt: new Date(), isPinned: false },
    }),
    prisma.activityLog.create({
      data: {
        userId,
        entityType: 'note',
        entityId: noteId,
        action: 'trashed',
        metadata: { title: existing.title },
      },
    }),
  ]);
  return { deleted: true, permanent: false };
}

export async function restoreNote(userId: string, noteId: string) {
  const existing = await prisma.note.findFirst({ where: { id: noteId, userId } });
  if (!existing) {
    throw ApiError.notFound('Note not found');
  }

  const restored = await prisma.$transaction(async (tx) => {
    const note = await tx.note.update({
      where: { id: noteId },
      data: { deletedAt: null },
      include: noteInclude,
    });
    await tx.activityLog.create({
      data: {
        userId,
        entityType: 'note',
        entityId: noteId,
        action: 'restored',
        metadata: { title: note.title },
      },
    });
    return note;
  });

  await indexNoteEmbedding(userId, noteId);
  return serializeNote(restored);
}

export async function getNoteVersions(userId: string, noteId: string) {
  const existing = await prisma.note.findFirst({ where: { id: noteId, userId } });
  if (!existing) {
    throw ApiError.notFound('Note not found');
  }

  return prisma.noteVersion.findMany({
    where: { noteId, userId },
    orderBy: { versionNumber: 'desc' },
    take: 50,
  });
}

export async function restoreNoteVersion(userId: string, noteId: string, versionId: string) {
  const version = await prisma.noteVersion.findFirst({
    where: { id: versionId, noteId, userId },
  });
  if (!version) {
    throw ApiError.notFound('Version not found');
  }

  return updateNote(userId, noteId, {
    title: version.title,
    contentMarkdown: version.contentMarkdown,
    saveVersion: true,
  }, { awaitEmbedding: true });
}

export async function listUserTags(userId: string) {
  return prisma.tag.findMany({
    where: { userId },
    include: {
      _count: { select: { notes: true } },
    },
    orderBy: { name: 'asc' },
  });
}

export async function getDashboardSummary(userId: string) {
  const baseWhere: Prisma.NoteWhereInput = { userId, deletedAt: null, isArchived: false };

  const [pinnedNotes, recentNotes, recentlyUpdatedNotes, recentActivity, totalNotes, favoriteCount, archivedCount] =
    await Promise.all([
      prisma.note.findMany({
        where: { ...baseWhere, isPinned: true },
        select: noteSummarySelect,
        orderBy: { updatedAt: 'desc' },
        take: 6,
      }),
      prisma.note.findMany({
        where: baseWhere,
        select: noteSummarySelect,
        orderBy: { createdAt: 'desc' },
        take: 6,
      }),
      prisma.note.findMany({
        where: baseWhere,
        select: noteSummarySelect,
        orderBy: { updatedAt: 'desc' },
        take: 6,
      }),
      prisma.activityLog.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.note.count({ where: baseWhere }),
      prisma.note.count({ where: { ...baseWhere, isFavorite: true } }),
      prisma.note.count({ where: { userId, deletedAt: null, isArchived: true } }),
    ]);

  return {
    pinnedNotes: pinnedNotes.map(serializeNoteSummary),
    recentNotes: recentNotes.map(serializeNoteSummary),
    recentlyUpdatedNotes: recentlyUpdatedNotes.map(serializeNoteSummary),
    recentActivity,
    stats: {
      totalNotes,
      pinnedCount: pinnedNotes.length,
      favoriteCount,
      archivedCount,
    },
  };
}
