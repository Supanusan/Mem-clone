import { prisma } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';

export async function listFolders(userId: string) {
  return prisma.folder.findMany({
    where: { userId },
    include: {
      _count: {
        select: {
          notes: { where: { deletedAt: null, isArchived: false } },
        },
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

export async function createFolder(
  userId: string,
  input: { name: string; parentId?: string | null; color?: string }
) {
  if (input.parentId) {
    const parent = await prisma.folder.findFirst({ where: { id: input.parentId, userId } });
    if (!parent) throw ApiError.notFound('Parent folder not found');
  }

  return prisma.folder.create({
    data: {
      userId,
      name: input.name.trim(),
      parentId: input.parentId ?? null,
      color: input.color,
    },
    include: { _count: { select: { notes: true } } },
  });
}

export async function updateFolder(
  userId: string,
  folderId: string,
  input: { name?: string; parentId?: string | null; color?: string | null }
) {
  const existing = await prisma.folder.findFirst({ where: { id: folderId, userId } });
  if (!existing) throw ApiError.notFound('Folder not found');
  if (input.parentId === folderId) {
    throw ApiError.badRequest('A folder cannot be its own parent');
  }

  if (input.parentId) {
    const parent = await prisma.folder.findFirst({ where: { id: input.parentId, userId } });
    if (!parent) throw ApiError.notFound('Parent folder not found');

    // Walk up the ancestor chain to prevent circular hierarchies
    let cursorId: string | null = parent.parentId;
    const visited = new Set<string>([folderId, parent.id]);
    while (cursorId) {
      if (visited.has(cursorId)) {
        throw ApiError.badRequest('Circular folder hierarchy is not allowed');
      }
      visited.add(cursorId);
      const ancestor = await prisma.folder.findFirst({
        where: { id: cursorId, userId },
        select: { parentId: true },
      });
      cursorId = ancestor?.parentId ?? null;
    }
  }

  return prisma.folder.update({
    where: { id: folderId },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
      ...(input.color !== undefined ? { color: input.color } : {}),
    },
    include: { _count: { select: { notes: true } } },
  });
}

export async function deleteFolder(userId: string, folderId: string) {
  const existing = await prisma.folder.findFirst({ where: { id: folderId, userId } });
  if (!existing) throw ApiError.notFound('Folder not found');
  await prisma.folder.delete({ where: { id: folderId } });
  return { deleted: true };
}

export async function listCollections(userId: string) {
  return prisma.collection.findMany({
    where: { userId },
    include: {
      _count: { select: { notes: true } },
    },
    orderBy: { name: 'asc' },
  });
}

export async function createCollection(
  userId: string,
  input: { name: string; description?: string; color?: string }
) {
  const name = input.name.trim();
  const existing = await prisma.collection.findUnique({
    where: { userId_name: { userId, name } },
  });
  if (existing) throw ApiError.conflict('Collection with this name already exists');

  return prisma.collection.create({
    data: {
      userId,
      name,
      description: input.description?.trim(),
      color: input.color,
    },
    include: { _count: { select: { notes: true } } },
  });
}

export async function deleteCollection(userId: string, collectionId: string) {
  const existing = await prisma.collection.findFirst({ where: { id: collectionId, userId } });
  if (!existing) throw ApiError.notFound('Collection not found');
  await prisma.collection.delete({ where: { id: collectionId } });
  return { deleted: true };
}

export async function addNoteToCollection(userId: string, collectionId: string, noteId: string) {
  const [collection, note] = await Promise.all([
    prisma.collection.findFirst({ where: { id: collectionId, userId } }),
    prisma.note.findFirst({ where: { id: noteId, userId } }),
  ]);
  if (!collection) throw ApiError.notFound('Collection not found');
  if (!note) throw ApiError.notFound('Note not found');

  await prisma.collectionNote.upsert({
    where: { collectionId_noteId: { collectionId, noteId } },
    create: { collectionId, noteId },
    update: {},
  });
  return { added: true };
}

export async function removeNoteFromCollection(
  userId: string,
  collectionId: string,
  noteId: string
) {
  const collection = await prisma.collection.findFirst({ where: { id: collectionId, userId } });
  if (!collection) throw ApiError.notFound('Collection not found');

  await prisma.collectionNote.deleteMany({
    where: { collectionId, noteId },
  });
  return { removed: true };
}


export async function updateCollection(
  userId: string,
  collectionId: string,
  input: { name?: string; description?: string | null; color?: string | null }
) {
  const existing = await prisma.collection.findFirst({
    where: { id: collectionId, userId },
  });
  if (!existing) throw ApiError.notFound('Collection not found');

  const name = input.name?.trim();
  if (name && name !== existing.name) {
    const duplicate = await prisma.collection.findUnique({
      where: { userId_name: { userId, name } },
      select: { id: true },
    });
    if (duplicate) throw ApiError.conflict('Collection with this name already exists');
  }

  return prisma.collection.update({
    where: { id: collectionId },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(input.description !== undefined
        ? { description: input.description?.trim() || null }
        : {}),
      ...(input.color !== undefined ? { color: input.color } : {}),
    },
    include: { _count: { select: { notes: true } } },
  });
}
