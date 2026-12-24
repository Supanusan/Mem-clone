import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesListPage } from '@/pages/NotesListPage';

const mockFetchNotes = vi.fn();
const mockCreateNote = vi.fn();

vi.mock('@/api/notes', () => ({
  fetchNotes: (params: unknown) => mockFetchNotes(params),
  createNote: (data: unknown) => mockCreateNote(data),
}));

vi.mock('@/components/notes/NoteCard', () => ({
  NoteCard: ({ note }: { note: { id: string; title: string } }) => (
    <article data-testid="note-card" data-note-id={note.id}>{note.title}</article>
  ),
}));

function makeNote(id: string) {
  return {
    id,
    title: `Note ${id}`,
    excerpt: '',
    isPinned: false,
    isFavorite: false,
    updatedAt: '2026-12-24T00:00:00.000Z',
    tags: [],
  };
}

describe('NotesListPage pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchNotes.mockImplementation(async ({ page }: { page: number }) => ({
      notes: page === 1
        ? Array.from({ length: 30 }, (_, index) => makeNote(String(index + 1)))
        : [makeNote('31')],
      meta: { page, limit: 30, total: 31 },
    }));
  });

  afterEach(() => cleanup());

  it('loads page one, navigates forward, and returns to the previous page', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/notes']}>
          <NotesListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Note 1')).toBeInTheDocument();
    expect(screen.getByText('31 notes')).toBeInTheDocument();
    expect(screen.getByText('Showing 1–30 of 31')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getAllByTestId('note-card')).toHaveLength(30);

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByText('Note 31')).toBeInTheDocument();
    expect(screen.getByText('Showing 31–31 of 31')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    await waitFor(() => expect(mockFetchNotes).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2, limit: 30 })
    ));

    fireEvent.click(screen.getByRole('button', { name: /previous/i }));
    expect(await screen.findByText('Note 1')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
  });

  it('resets to the first page when the search filter changes', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/notes']}>
          <NotesListPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await screen.findByText('Note 1');
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await screen.findByText('Note 31');

    fireEvent.change(screen.getByPlaceholderText('Filter notes by title or content...'), {
      target: { value: 'filtered' },
    });

    await waitFor(() => expect(mockFetchNotes).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, search: 'filtered' })
    ));
  });
});
