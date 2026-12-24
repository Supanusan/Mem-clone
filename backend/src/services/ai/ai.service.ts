import { prisma } from '../../config/prisma.js';
import { ApiError } from '../../utils/ApiError.js';
import { searchNotes } from '../search.service.js';
import { aiProvider } from './ai.provider.js';

export function getAIStatus() {
  return {
    configured: aiProvider.isConfigured(),
    provider: aiProvider.name,
  };
}

function extractiveSummary(title: string, markdown: string): string {
  const sentences = markdown
    .replace(/[#>*_`~\[\]()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);
  if (sentences.length === 0) return `Note "${title}" currently has no body text to summarize.`;
  return sentences.slice(0, 3).join(' ');
}

function extractiveTags(markdown: string, existingTags: string[]): string[] {
  const stop = new Set([
    'about', 'after', 'also', 'been', 'being', 'could', 'from', 'have', 'into',
    'more', 'most', 'note', 'notes', 'other', 'some', 'such', 'than', 'that',
    'their', 'there', 'these', 'they', 'this', 'those', 'using', 'very', 'what',
    'when', 'where', 'which', 'while', 'with', 'would', 'your',
  ]);
  const counts = new Map<string, number>();
  const words = markdown.toLowerCase().match(/\b[a-z]{4,18}\b/g) ?? [];
  for (const w of words) {
    if (stop.has(w) || existingTags.includes(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([word]) => word);
}

export async function summarizeNote(userId: string, noteId: string) {
  const note = await prisma.note.findFirst({
    where: { id: noteId, userId, deletedAt: null },
  });
  if (!note) throw ApiError.notFound('Note not found');

  if (!aiProvider.isConfigured()) {
    return {
      summary: extractiveSummary(note.title, note.contentMarkdown),
      provider: 'fallback',
      fallback: true,
    };
  }

  try {
    const summary = await aiProvider.chat([
      {
        role: 'system',
        content: 'You are a concise PKM assistant. Summarize the user note in 2-4 clear sentences.',
      },
      {
        role: 'user',
        content: `Title: ${note.title}\n\n${note.contentMarkdown}`,
      },
    ]);
    return { summary, provider: aiProvider.name, fallback: false };
  } catch {
    return {
      summary: extractiveSummary(note.title, note.contentMarkdown),
      provider: 'fallback',
      fallback: true,
    };
  }
}

export async function extractKeyInfo(userId: string, noteId: string) {
  const note = await prisma.note.findFirst({
    where: { id: noteId, userId, deletedAt: null },
  });
  if (!note) throw ApiError.notFound('Note not found');

  if (!aiProvider.isConfigured()) {
    const lines = note.contentMarkdown
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .slice(0, 5);
    return {
      keyPoints: lines.length > 0 ? lines : ['No content available to extract.'],
      provider: 'fallback',
      fallback: true,
    };
  }

  try {
    const raw = await aiProvider.chat([
      {
        role: 'system',
        content:
          'Extract 3 to 6 key takeaways or action items as a plain bulleted list (one per line, starting with "- ").',
      },
      {
        role: 'user',
        content: `Title: ${note.title}\n\n${note.contentMarkdown}`,
      },
    ]);
    const keyPoints = raw
      .split('\n')
      .map((l) => l.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean);
    return { keyPoints, provider: aiProvider.name, fallback: false };
  } catch {
    return {
      keyPoints: [extractiveSummary(note.title, note.contentMarkdown)],
      provider: 'fallback',
      fallback: true,
    };
  }
}

export async function suggestTags(userId: string, noteId: string) {
  const note = await prisma.note.findFirst({
    where: { id: noteId, userId, deletedAt: null },
    include: { tags: { include: { tag: { select: { name: true } } } } },
  });
  if (!note) throw ApiError.notFound('Note not found');

  const existing = note.tags.map((t) => t.tag.name);

  if (!aiProvider.isConfigured()) {
    return {
      tags: extractiveTags(`${note.title} ${note.contentMarkdown}`, existing),
      provider: 'fallback',
      fallback: true,
    };
  }

  try {
    const raw = await aiProvider.chat([
      {
        role: 'system',
        content:
          'Suggest 3 to 5 concise lowercase single-word or hyphenated tags for this note. Return ONLY a comma-separated list of tags.',
      },
      {
        role: 'user',
        content: `Title: ${note.title}\nExisting tags: ${existing.join(', ')}\n\n${note.contentMarkdown}`,
      },
    ]);
    const tags = raw
      .split(',')
      .map((t) => t.trim().toLowerCase().replace(/^#/, ''))
      .filter((t) => t && !existing.includes(t))
      .slice(0, 5);
    return { tags, provider: aiProvider.name, fallback: false };
  } catch {
    return {
      tags: extractiveTags(`${note.title} ${note.contentMarkdown}`, existing),
      provider: 'fallback',
      fallback: true,
    };
  }
}

export async function askKnowledgeBase(userId: string, question: string) {
  const searchRes = await searchNotes(userId, { q: question, limit: 5, mode: 'hybrid' });
  const sources = searchRes.results;

  if (sources.length === 0) {
    return {
      answer: 'I could not find any notes in your knowledge base matching that question.',
      citations: [],
      provider: aiProvider.name,
      fallback: !aiProvider.isConfigured(),
    };
  }

  const fetchedNotes = await prisma.note.findMany({
    where: { userId, id: { in: sources.map((s) => s.id) } },
    select: { id: true, title: true, contentMarkdown: true },
  });

  // Prisma does not preserve the order of an "id IN (...)" query.
  // Rebuild the note list in retrieval order so context and citations keep relevance ranking.
  const notesById = new Map(fetchedNotes.map((note) => [note.id, note]));
  const fullNotes = sources.flatMap((source) => {
    const note = notesById.get(source.id);
    return note ? [note] : [];
  });

  const citations = fullNotes.map((n) => ({
    id: n.id,
    title: n.title,
    excerpt: n.contentMarkdown.slice(0, 200),
  }));

  if (!aiProvider.isConfigured()) {
    return {
      answer: `AI provider is not configured (using retrieval fallback). Here are the most relevant notes for "${question}":\n\n${fullNotes
        .map((n) => `• **${n.title}**: ${n.contentMarkdown.slice(0, 180)}`)
        .join('\n')}`,
      citations,
      provider: 'fallback',
      fallback: true,
    };
  }

  const context = fullNotes
    .map((n, i) => `[${i + 1}] Title: ${n.title}\n${n.contentMarkdown.slice(0, 2000)}`)
    .join('\n\n---\n\n');

  try {
    const answer = await aiProvider.chat([
      {
        role: 'system',
        content:
          'Answer the user question using ONLY the provided personal notes. Cite note titles when referencing information.',
      },
      {
        role: 'user',
        content: `Question: ${question}\n\nRelevant Notes:\n${context}`,
      },
    ]);
    return { answer, citations, provider: aiProvider.name, fallback: false };
  } catch {
    return {
      answer: `AI provider request failed; showing top matching notes:\n\n${fullNotes
        .map((n) => `• **${n.title}**: ${n.contentMarkdown.slice(0, 180)}`)
        .join('\n')}`,
      citations,
      provider: 'fallback',
      fallback: true,
    };
  }
}
