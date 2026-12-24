import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';

const WIKI_LINK_REGEX = /\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g;

export function extractWikiLinkTargets(markdown: string): string[] {
  const targets = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = WIKI_LINK_REGEX.exec(markdown)) !== null) {
    const title = match[1]?.trim();
    if (title) targets.add(title);
  }
  return Array.from(targets);
}

export async function syncWikiLinks(
  userId: string,
  sourceNoteId: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Serialize concurrent syncs for this source note and always use its latest
    // committed Markdown, not a potentially stale request snapshot.
    const sourceRows = await tx.$queryRaw<Array<{ content_markdown: string }>>(Prisma.sql`
      SELECT content_markdown
      FROM notes
      WHERE id = ${sourceNoteId} AND user_id = ${userId} AND deleted_at IS NULL
      FOR UPDATE
    `);
    const currentMarkdown = sourceRows[0]?.content_markdown;
    if (currentMarkdown === undefined) return;

    const targetTitles = extractWikiLinkTargets(currentMarkdown);
    const normalizedTitles = Array.from(
      new Set(targetTitles.map((title) => title.trim().toLowerCase()).filter(Boolean))
    );

    const titleMap = new Map<string, string>();
    if (normalizedTitles.length > 0) {
      // Match only referenced titles. Duplicate titles resolve consistently to
      // the oldest active, non-archived note (then UUID as a stable tie-breaker).
      const candidateNotes = await tx.$queryRaw<
        Array<{ id: string; normalized_title: string }>
      >(Prisma.sql`
        SELECT id, lower(btrim(title)) AS normalized_title
        FROM notes
        WHERE user_id = ${userId}
          AND deleted_at IS NULL
          AND is_archived = false
          AND id <> ${sourceNoteId}
          AND lower(btrim(title)) IN (${Prisma.join(normalizedTitles)})
        ORDER BY created_at ASC, id ASC
      `);

      for (const note of candidateNotes) {
        if (!titleMap.has(note.normalized_title)) {
          titleMap.set(note.normalized_title, note.id);
        }
      }
    }

    const desiredLinks = targetTitles.flatMap((rawTitle) => {
      const targetId = titleMap.get(rawTitle.toLowerCase());
      return targetId
        ? [{ targetNoteId: targetId, anchorText: rawTitle }]
        : [];
    });

    const existingLinks = await tx.noteLink.findMany({
      where: { userId, sourceNoteId },
      select: { targetNoteId: true, anchorText: true },
    });
    const existingKey = existingLinks
      .map((link) => `${link.targetNoteId}\\u0000${link.anchorText ?? ''}`)
      .sort();
    const desiredKey = desiredLinks
      .map((link) => `${link.targetNoteId}\\u0000${link.anchorText}`)
      .sort();

    if (
      existingKey.length === desiredKey.length &&
      existingKey.every((key, index) => key === desiredKey[index])
    ) {
      return;
    }

    await tx.noteLink.deleteMany({ where: { userId, sourceNoteId } });
    if (desiredLinks.length > 0) {
      await tx.noteLink.createMany({
        data: desiredLinks.map((link) => ({
          userId,
          sourceNoteId,
          targetNoteId: link.targetNoteId,
          anchorText: link.anchorText,
        })),
        skipDuplicates: true,
      });
    }
  });
}

export async function getNoteConnections(userId: string, noteId: string) {
  const note = await prisma.note.findFirst({
    where: { id: noteId, userId },
    include: {
      tags: { select: { tagId: true } },
      outgoingLinks: {
        include: {
          targetNote: {
            select: { id: true, title: true, excerpt: true, updatedAt: true, deletedAt: true },
          },
        },
      },
      incomingLinks: {
        include: {
          sourceNote: {
            select: { id: true, title: true, excerpt: true, updatedAt: true, deletedAt: true },
          },
        },
      },
    },
  });

  if (!note) {
    throw ApiError.notFound('Note not found');
  }

  const outgoingLinks = note.outgoingLinks
    .map((l) => l.targetNote)
    .filter((n) => n.deletedAt === null);

  const backlinks = note.incomingLinks
    .map((l) => l.sourceNote)
    .filter((n) => n.deletedAt === null);

  const tagIds = note.tags.map((t) => t.tagId);
  const excludedIds = new Set<string>([
    note.id,
    ...outgoingLinks.map((n) => n.id),
    ...backlinks.map((n) => n.id),
  ]);

  let relatedNotes: Array<{ id: string; title: string; excerpt: string; score: number }> = [];

  if (tagIds.length > 0 || note.folderId) {
    const candidates = await prisma.note.findMany({
      where: {
        userId,
        deletedAt: null,
        isArchived: false,
        id: { notIn: Array.from(excludedIds) },
        OR: [
          ...(tagIds.length > 0 ? [{ tags: { some: { tagId: { in: tagIds } } } }] : []),
          ...(note.folderId ? [{ folderId: note.folderId }] : []),
        ],
      },
      select: {
        id: true,
        title: true,
        excerpt: true,
        folderId: true,
        tags: { select: { tagId: true } },
      },
      take: 25,
    });

    const tagSet = new Set(tagIds);
    relatedNotes = candidates
      .map((c) => {
        let score = c.folderId && c.folderId === note.folderId ? 1 : 0;
        for (const t of c.tags) {
          if (tagSet.has(t.tagId)) score += 2;
        }
        return { id: c.id, title: c.title, excerpt: c.excerpt, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
  }

  return { outgoingLinks, backlinks, relatedNotes };
}

export async function getKnowledgeGraph(
  userId: string,
  options: { nodeLimit?: number; linkLimit?: number } = {}
) {
  const nodeLimit = Math.min(300, Math.max(1, options.nodeLimit ?? 200));
  const linkLimit = Math.min(5000, Math.max(1, options.linkLimit ?? 2000));

  // Select a deterministic, bounded initial set: pinned notes first, then recently updated.
  const candidateNotes = await prisma.note.findMany({
    where: { userId, deletedAt: null, isArchived: false },
    select: {
      id: true,
      title: true,
      isPinned: true,
      folderId: true,
      tags: { include: { tag: { select: { name: true } } } },
    },
    orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }],
    take: nodeLimit + 1,
  });

  const hasMoreNodes = candidateNotes.length > nodeLimit;
  const notes = candidateNotes.slice(0, nodeLimit);
  const activeIds = notes.map((note) => note.id);

  // Only return links whose endpoints are in the selected node set. The extra row
  // is a sentinel so clients can tell when the edge limit truncated the graph.
  const candidateLinks = activeIds.length > 0
    ? await prisma.noteLink.findMany({
        where: {
          userId,
          sourceNoteId: { in: activeIds },
          targetNoteId: { in: activeIds },
        },
        select: { sourceNoteId: true, targetNoteId: true, anchorText: true },
        orderBy: [{ sourceNoteId: 'asc' }, { targetNoteId: 'asc' }],
        take: linkLimit + 1,
      })
    : [];

  const hasMoreLinks = candidateLinks.length > linkLimit;
  const validLinks = candidateLinks.slice(0, linkLimit);

  const linkCountMap = new Map<string, number>();
  for (const link of validLinks) {
    linkCountMap.set(link.sourceNoteId, (linkCountMap.get(link.sourceNoteId) ?? 0) + 1);
    linkCountMap.set(link.targetNoteId, (linkCountMap.get(link.targetNoteId) ?? 0) + 1);
  }

  return {
    nodes: notes.map((note) => ({
      id: note.id,
      title: note.title,
      isPinned: note.isPinned,
      folderId: note.folderId,
      tags: note.tags.map((tag) => tag.tag.name),
      degree: linkCountMap.get(note.id) ?? 0,
    })),
    links: validLinks.map((link) => ({
      source: link.sourceNoteId,
      target: link.targetNoteId,
      label: link.anchorText,
    })),
    pagination: {
      nodeLimit,
      linkLimit,
      hasMoreNodes,
      hasMoreLinks,
    },
  };
}


/**
 * Load the direct neighborhood of an owned note. The seed note is always
 * included; nodeLimit bounds additional neighbors and linkLimit bounds edges.
 */
export async function getGraphNeighborhood(
  userId: string,
  noteId: string,
  options: { nodeLimit?: number; linkLimit?: number } = {}
) {
  const nodeLimit = Math.min(100, Math.max(1, options.nodeLimit ?? 50));
  const linkLimit = Math.min(500, Math.max(1, options.linkLimit ?? 200));

  const seed = await prisma.note.findFirst({
    where: { id: noteId, userId, deletedAt: null, isArchived: false },
    select: {
      id: true,
      title: true,
      isPinned: true,
      folderId: true,
      tags: { include: { tag: { select: { name: true } } } },
    },
  });

  if (!seed) throw ApiError.notFound('Note not found');

  const candidateLinks = await prisma.noteLink.findMany({
    where: {
      userId,
      OR: [{ sourceNoteId: noteId }, { targetNoteId: noteId }],
      sourceNote: { deletedAt: null, isArchived: false },
      targetNote: { deletedAt: null, isArchived: false },
    },
    select: { sourceNoteId: true, targetNoteId: true, anchorText: true },
    orderBy: [{ sourceNoteId: 'asc' }, { targetNoteId: 'asc' }],
    take: linkLimit + 1,
  });

  const hasMoreLinks = candidateLinks.length > linkLimit;
  const validLinks = candidateLinks.slice(0, linkLimit);
  const neighborIds = Array.from(new Set(
    validLinks.flatMap((link) => [link.sourceNoteId, link.targetNoteId])
      .filter((id) => id !== noteId)
  ));

  const candidateNeighbors = neighborIds.length > 0
    ? await prisma.note.findMany({
        where: {
          id: { in: neighborIds },
          userId,
          deletedAt: null,
          isArchived: false,
        },
        select: {
          id: true,
          title: true,
          isPinned: true,
          folderId: true,
          tags: { include: { tag: { select: { name: true } } } },
        },
        orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }],
        take: nodeLimit + 1,
      })
    : [];

  const hasMoreNodes = candidateNeighbors.length > nodeLimit;
  const neighbors = candidateNeighbors.slice(0, nodeLimit);
  const allowedIds = new Set([noteId, ...neighbors.map((note) => note.id)]);
  const returnedLinks = validLinks.filter(
    (link) => allowedIds.has(link.sourceNoteId) && allowedIds.has(link.targetNoteId)
  );

  const degrees = new Map<string, number>();
  for (const link of returnedLinks) {
    degrees.set(link.sourceNoteId, (degrees.get(link.sourceNoteId) ?? 0) + 1);
    degrees.set(link.targetNoteId, (degrees.get(link.targetNoteId) ?? 0) + 1);
  }

  return {
    nodes: [seed, ...neighbors].map((note) => ({
      id: note.id,
      title: note.title,
      isPinned: note.isPinned,
      folderId: note.folderId,
      tags: note.tags.map((tag) => tag.tag.name),
      degree: degrees.get(note.id) ?? 0,
    })),
    links: returnedLinks.map((link) => ({
      source: link.sourceNoteId,
      target: link.targetNoteId,
      label: link.anchorText,
    })),
    pagination: {
      nodeLimit,
      linkLimit,
      hasMoreNodes,
      hasMoreLinks,
    },
  };
}
