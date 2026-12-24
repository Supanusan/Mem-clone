import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  searchNotes: vi.fn(),
  isConfigured: vi.fn(),
  chat: vi.fn(),
}));

vi.mock('../config/prisma.js', () => ({
  prisma: { note: { findMany: mocks.findMany } },
}));

vi.mock('../services/search.service.js', () => ({
  searchNotes: mocks.searchNotes,
}));

vi.mock('../services/ai/ai.provider.js', () => ({
  aiProvider: {
    name: 'test-provider',
    isConfigured: mocks.isConfigured,
    chat: mocks.chat,
  },
}));

import { askKnowledgeBase } from '../services/ai/ai.service.js';

const rankedSources = [
  { id: 'note-second', title: 'Second by storage order', excerpt: '', score: 0.9 },
  { id: 'note-first', title: 'First by storage order', excerpt: '', score: 0.8 },
];

const storedNotes = [
  { id: 'note-first', title: 'First note', contentMarkdown: 'First note content.' },
  { id: 'note-second', title: 'Second note', contentMarkdown: 'Second note content.' },
];

describe('Stage 5.4 RAG retrieval and citation behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchNotes.mockResolvedValue({ results: rankedSources });
    // Deliberately return database rows in the opposite order from retrieval.
    mocks.findMany.mockResolvedValue(storedNotes);
    mocks.isConfigured.mockReturnValue(true);
    mocks.chat.mockResolvedValue('Answer grounded in the notes.');
  });

  it('preserves retrieval ranking in the LLM context and citations', async () => {
    const result = await askKnowledgeBase('user-1', 'What did I save?');

    expect(mocks.searchNotes).toHaveBeenCalledWith('user-1', {
      q: 'What did I save?',
      limit: 5,
      mode: 'hybrid',
    });
    expect(mocks.chat).toHaveBeenCalledTimes(1);

    const messages = mocks.chat.mock.calls[0]![0] as Array<{ role: string; content: string }>;
    const context = messages[1]!.content;
    expect(context.indexOf('[1] Title: Second note')).toBeLessThan(
      context.indexOf('[2] Title: First note')
    );
    expect(result.citations.map((citation) => citation.id)).toEqual([
      'note-second',
      'note-first',
    ]);
    expect(result.answer).toBe('Answer grounded in the notes.');
    expect(result.fallback).toBe(false);
  });

  it('preserves retrieval ranking in the no-provider fallback', async () => {
    mocks.isConfigured.mockReturnValue(false);

    const result = await askKnowledgeBase('user-1', 'What did I save?');

    expect(mocks.chat).not.toHaveBeenCalled();
    expect(result.answer.indexOf('Second note')).toBeLessThan(
      result.answer.indexOf('First note')
    );
    expect(result.citations.map((citation) => citation.id)).toEqual([
      'note-second',
      'note-first',
    ]);
    expect(result.fallback).toBe(true);
  });

  it('returns an empty answer and no citations when retrieval finds no notes', async () => {
    mocks.searchNotes.mockResolvedValue({ results: [] });

    const result = await askKnowledgeBase('user-1', 'A question with no matches');

    expect(result.citations).toEqual([]);
    expect(result.answer).toContain('could not find any notes');
    expect(mocks.findMany).not.toHaveBeenCalled();
    expect(mocks.chat).not.toHaveBeenCalled();
  });

  it('falls back to ranked note excerpts when the chat provider fails', async () => {
    mocks.chat.mockRejectedValue(new Error('provider unavailable'));

    const result = await askKnowledgeBase('user-1', 'What did I save?');

    expect(result.fallback).toBe(true);
    expect(result.citations.map((citation) => citation.id)).toEqual([
      'note-second',
      'note-first',
    ]);
    expect(result.answer.indexOf('Second note')).toBeLessThan(
      result.answer.indexOf('First note')
    );
  });
});
