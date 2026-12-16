import crypto from 'node:crypto';
import path from 'node:path';
import { prisma } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';
import { storageProvider } from './storage/storage.provider.js';

export async function uploadAttachment(
  userId: string,
  file: Express.Multer.File,
  noteId?: string
) {
  if (noteId) {
    const note = await prisma.note.findFirst({ where: { id: noteId, userId } });
    if (!note) throw ApiError.notFound('Target note not found');
  }

  const ext = path.extname(file.originalname).slice(0, 16);
  const storedFilename = `${crypto.randomUUID()}${ext}`;
  const storageKey = `${userId}/${storedFilename}`;

  await storageProvider.save(storageKey, file.buffer);

  return prisma.attachment.create({
    data: {
      userId,
      noteId: noteId ?? null,
      filename: storedFilename,
      originalName: file.originalname.slice(0, 255),
      mimeType: file.mimetype,
      sizeBytes: file.size,
      storageKey,
      storageProvider: storageProvider.name,
    },
  });
}

export async function listAttachments(userId: string, noteId?: string) {
  return prisma.attachment.findMany({
    where: {
      userId,
      ...(noteId ? { noteId } : {}),
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function getAttachmentContent(userId: string, attachmentId: string) {
  const attachment = await prisma.attachment.findFirst({
    where: { id: attachmentId, userId },
  });
  if (!attachment) {
    throw ApiError.notFound('Attachment not found');
  }

  const buffer = await storageProvider.read(attachment.storageKey);
  return { attachment, buffer };
}

export async function deleteAttachment(userId: string, attachmentId: string) {
  const attachment = await prisma.attachment.findFirst({
    where: { id: attachmentId, userId },
  });
  if (!attachment) {
    throw ApiError.notFound('Attachment not found');
  }

  await storageProvider.delete(attachment.storageKey);
  await prisma.attachment.delete({ where: { id: attachmentId } });
  return { deleted: true };
}
