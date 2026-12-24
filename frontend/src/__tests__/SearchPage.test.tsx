import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchPage } from '@/pages/SearchPage';

const mockSearchNotes = vi.fn();

vi.mock('@/api/search', () => ({
  searchNotes: (params: unknown) => mockSearchNotes(params),
}));

vi.mock('@/api/notes', () => ({
  fetchTags: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/api/organization', () => ({
  fetchFolders: vi.fn().mockResolvedValue([]),
}));

function makeResult(id: string) {
  return {
    id,
    title: `Search result ${id}`,
    excerpt: 'Search pagination fixture',
    updatedAt: '2026-12-24T00:00:00.000Z',
    createdAt: '2026-12-23T00:00:00.000Z',
    isPinned: false,
    isFavorite: false,
    folderId: null,
    tags: [],
    score: 1,
    matchType: 'fulltext' as const,
  };
}

describe('SearchPage pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchNotes.mockImplementation(async ({ page }: { page: number }) => ({
      results: [makeResult(String(page))],
      pagination: { page, limit: 50, hasMore: page === 1 },
      semanticEnabled: false,
      semanticUsed: false,
    }));
  });

  afterEach(() => cleanup());

  it('moves between result pages and resets pagination when filters change', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/search']}>
          <SearchPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Search result 1')).toBeInTheDocument();
    expect(screen.getByText('Page 1')).toBeInTheDocument();
    expect(mockSearchNotes).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 50 }));

    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByText('Search result 2')).toBeInTheDocument();
    expect(screen.getByText('Page 2')).toBeInTheDocument();
    await waitFor(() => expect(mockSearchNotes).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2, limit: 50 })
    ));

    fireEvent.change(screen.getByPlaceholderText('Search notes by keywords, concepts, or phrases...'), {
      target: { value: 'new query' },
    });

    expect(await screen.findByText('Search result 1')).toBeInTheDocument();
    expect(screen.getByText('Page 1')).toBeInTheDocument();
    await waitFor(() => expect(mockSearchNotes).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'new query', page: 1, limit: 50 })
    ));
  });
});
