import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '@/components/search/CommandPalette';

const mockSearchNotes = vi.fn();

vi.mock('@/api/search', () => ({
  searchNotes: (params: unknown) => mockSearchNotes(params),
}));

describe('CommandPalette', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('does not render when closed', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CommandPalette open={false} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(
      screen.queryByPlaceholderText('Search notes by title, content, or meaning...')
    ).not.toBeInTheDocument();
  });

  it('searches, navigates to selected note, and closes on Escape', async () => {
    mockSearchNotes.mockResolvedValue({
      results: [
        {
          id: 'note-42',
          title: 'Architecture Spec',
          excerpt: 'Modular REST API',
          updatedAt: '2026-12-24T00:00:00.000Z',
          createdAt: '2026-12-24T00:00:00.000Z',
          isPinned: false,
          isFavorite: false,
          folderId: null,
          tags: ['arch'],
          score: 1,
          matchType: 'fulltext',
        },
      ],
      semanticEnabled: false,
      semanticUsed: false,
    });

    const onClose = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<CommandPalette open={true} onClose={onClose} />} />
            <Route path="/notes/:id" element={<div>Opened Note 42</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const input = screen.getByPlaceholderText('Search notes by title, content, or meaning...');
    fireEvent.change(input, { target: { value: 'Architecture' } });

    await waitFor(() => expect(mockSearchNotes).toHaveBeenCalledWith({ q: 'Architecture' }));
    const resultBtn = await screen.findByText('Architecture Spec');

    fireEvent.click(resultBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Opened Note 42')).toBeInTheDocument();
  });

  it('closes on Escape key press', () => {
    mockSearchNotes.mockResolvedValue({
      results: [],
      semanticEnabled: false,
      semanticUsed: false,
    });
    const onClose = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CommandPalette open={true} onClose={onClose} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows empty state when no notes match', async () => {
    mockSearchNotes.mockResolvedValue({
      results: [],
      semanticEnabled: false,
      semanticUsed: false,
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CommandPalette open={true} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('No matching notes found.')).toBeInTheDocument();
  });
});
