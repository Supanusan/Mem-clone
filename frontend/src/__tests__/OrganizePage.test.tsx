import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { OrganizePage } from '@/pages/OrganizePage';

const mocks = vi.hoisted(() => ({
  fetchFolders: vi.fn(),
  fetchCollections: vi.fn(),
  fetchTags: vi.fn(),
  fetchNotes: vi.fn(),
  createFolder: vi.fn(),
  updateFolder: vi.fn(),
  deleteFolder: vi.fn(),
  createCollection: vi.fn(),
  updateCollection: vi.fn(),
  deleteCollection: vi.fn(),
}));

vi.mock('@/api/notes', () => ({
  fetchNotes: mocks.fetchNotes,
  fetchTags: mocks.fetchTags,
}));

vi.mock('@/api/organization', () => ({
  fetchFolders: mocks.fetchFolders,
  fetchCollections: mocks.fetchCollections,
  createFolder: mocks.createFolder,
  updateFolder: mocks.updateFolder,
  deleteFolder: mocks.deleteFolder,
  createCollection: mocks.createCollection,
  updateCollection: mocks.updateCollection,
  deleteCollection: mocks.deleteCollection,
}));

vi.mock('@/components/notes/NoteCard', () => ({
  NoteCard: ({ note }: { note: { id: string; title: string } }) => (
    <article data-testid="note-card">{note.title}</article>
  ),
}));

const folders = [
  {
    id: 'folder-engineering',
    name: 'Engineering',
    parentId: null,
    color: null,
    _count: { notes: 2 },
  },
  {
    id: 'folder-architecture',
    name: 'Architecture',
    parentId: 'folder-engineering',
    color: null,
    _count: { notes: 1 },
  },
  {
    id: 'folder-research',
    name: 'Research',
    parentId: null,
    color: null,
    _count: { notes: 0 },
  },
];

const collections = [
  {
    id: 'collection-reading',
    name: 'Reading List',
    description: 'Articles to review',
    color: null,
    _count: { notes: 3 },
  },
];

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <OrganizePage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('OrganizePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchFolders.mockResolvedValue(folders);
    mocks.fetchCollections.mockResolvedValue(collections);
    mocks.fetchTags.mockResolvedValue([{ id: 'tag-1', name: 'systems' }]);
    mocks.fetchNotes.mockResolvedValue({
      notes: [{ id: 'note-1', title: 'My note', excerpt: '', isPinned: false, isFavorite: false, updatedAt: '2026-12-24T00:00:00.000Z', tags: [] }],
      meta: { page: 1, limit: 30, total: 1 },
    });
    mocks.createFolder.mockResolvedValue({ ...folders[0], id: 'folder-new', name: 'Child' });
    mocks.updateFolder.mockResolvedValue({ ...folders[0], name: 'Engineering Lab' });
    mocks.deleteFolder.mockResolvedValue({ deleted: true });
    mocks.createCollection.mockResolvedValue({ ...collections[0], id: 'collection-new' });
    mocks.updateCollection.mockResolvedValue({ ...collections[0], name: 'Research Notes' });
    mocks.deleteCollection.mockResolvedValue({ deleted: true });
  });

  afterEach(() => cleanup());

  it('shows nested folders and creates a child folder under the selected parent', async () => {
    renderPage();

    expect(await screen.findByRole('button', { name: 'Architecture (1)' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New folder name'), {
      target: { value: 'Embedded Systems' },
    });
    fireEvent.change(screen.getByLabelText('Parent folder for new folder'), {
      target: { value: 'folder-engineering' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create folder' }));

    await waitFor(() => {
      expect(mocks.createFolder).toHaveBeenCalled();
    });
    expect(mocks.createFolder.mock.calls[0][0]).toEqual({
      name: 'Embedded Systems',
      parentId: 'folder-engineering',
    });
  });

  it('renames and moves a folder, and edits a collection description', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Edit folder Engineering' }));
    fireEvent.change(screen.getByLabelText('Rename folder Engineering'), {
      target: { value: 'Engineering Lab' },
    });
    fireEvent.change(screen.getByLabelText('Parent folder for Engineering'), {
      target: { value: 'folder-research' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(mocks.updateFolder).toHaveBeenCalledWith('folder-engineering', {
        name: 'Engineering Lab',
        parentId: 'folder-research',
      });
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Edit collection Reading List' }));
    fireEvent.change(screen.getByLabelText('Rename collection Reading List'), {
      target: { value: 'Research Notes' },
    });
    fireEvent.change(screen.getByLabelText('Description for Reading List'), {
      target: { value: 'Updated description' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(mocks.updateCollection).toHaveBeenCalledWith('collection-reading', {
        name: 'Research Notes',
        description: 'Updated description',
      });
    });
  });

  it('shows a visible error when the folders request fails', async () => {
    mocks.fetchFolders.mockRejectedValue(new Error('Folders unavailable'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Folders unavailable');
  });
});
