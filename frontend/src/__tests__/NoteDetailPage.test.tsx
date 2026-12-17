import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoteItem } from '@/api/notes';
import { NoteDetailPage } from '@/pages/NoteDetailPage';

const mockFetchNote = vi.fn();
const mockUpdateNote = vi.fn();
const mockFetchConnections = vi.fn();

vi.mock('@/api/notes', () => ({
  fetchNote: (id: string) => mockFetchNote(id),
  updateNote: (id: string, data: unknown) => mockUpdateNote(id, data),
  deleteNote: vi.fn(),
  restoreNote: vi.fn(),
  fetchNoteVersions: vi.fn().mockResolvedValue([]),
  restoreNoteVersion: vi.fn(),
}));

vi.mock('@/api/organization', () => ({
  fetchFolders: vi.fn().mockResolvedValue([]),
  fetchCollections: vi.fn().mockResolvedValue([]),
  fetchNoteConnections: (id: string) => mockFetchConnections(id),
  addNoteToCollection: vi.fn(),
  removeNoteFromCollection: vi.fn(),
}));

vi.mock('@/api/files', () => ({
  fetchAttachments: vi.fn().mockResolvedValue([]),
  uploadAttachment: vi.fn(),
  deleteAttachment: vi.fn(),
  getAttachmentUrl: (id: string) => `/api/v1/files/${id}/content`,
}));

vi.mock('@/api/ai', () => ({
  summarizeNoteAI: vi.fn(),
  extractKeyInfoAI: vi.fn(),
  suggestTagsAI: vi.fn(),
}));

function makeNote(id: string, title: string): NoteItem {
  return {
    id,
    folderId: null,
    folder: null,
    title,
    contentMarkdown: `Content for ${title}`,
    excerpt: `Content for ${title}`,
    isPinned: false,
    isFavorite: false,
    isArchived: false,
    deletedAt: null,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    tags: [],
    collections: [],
    versionCount: 1,
  };
}

function Harness({ initialPath }: { initialPath: string }) {
  function NavButton() {
    const navigate = useNavigate();
    return (
      <button type="button" onClick={() => navigate('/notes/note-b')}>
        Switch to Note B
      </button>
    );
  }
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <NavButton />
      <Routes>
        <Route path="/notes/:id" element={<NoteDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('NoteDetailPage Stage 3 Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchConnections.mockResolvedValue({
      outgoingLinks: [],
      backlinks: [{ id: 'note-b', title: 'Note B Backlink', excerpt: 'Linked' }],
      relatedNotes: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('clears pending autosave timer when switching notes so Note A edits do not fire for Note B', async () => {
    const noteA = makeNote('note-a', 'Note A');
    const noteB = makeNote('note-b', 'Note B');

    mockFetchNote.mockImplementation(async (id: string) => (id === 'note-a' ? noteA : noteB));
    mockUpdateNote.mockImplementation(async (id: string) => (id === 'note-a' ? noteA : noteB));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness initialPath="/notes/note-a" />
      </QueryClientProvider>
    );

    const titleInput = await screen.findByDisplayValue('Note A');

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(titleInput, { target: { value: 'Note A Edited' } });

    // Switch to Note B before the 800ms debounce fires
    fireEvent.click(screen.getByText('Switch to Note B'));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    // Pending Note A timer was cancelled on switch; updateNote should NOT have been called
    expect(mockUpdateNote).not.toHaveBeenCalled();

    vi.useRealTimers();
    const noteBInput = await screen.findByDisplayValue('Note B');
    expect(noteBInput).toBeInTheDocument();
  });

  it('prevents a slow in-flight save for Note A from overwriting Note B state', async () => {
    const noteA = makeNote('note-a', 'Note A');
    const noteB = makeNote('note-b', 'Note B');

    let resolveSlowSave!: (v: NoteItem) => void;
    const slowSavePromise = new Promise<NoteItem>((resolve) => {
      resolveSlowSave = resolve;
    });

    mockFetchNote.mockImplementation(async (id: string) => (id === 'note-a' ? noteA : noteB));
    mockUpdateNote.mockImplementation((id: string) => {
      if (id === 'note-a') return slowSavePromise;
      return Promise.resolve(noteB);
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness initialPath="/notes/note-a" />
      </QueryClientProvider>
    );

    await screen.findByDisplayValue('Note A');

    // Trigger an immediate mutation on Note A (Pin toggle) that stays in-flight
    fireEvent.click(screen.getByTitle('Pin'));
    await waitFor(() => {
      expect(mockUpdateNote).toHaveBeenCalledWith('note-a', { isPinned: true });
    });

    // Switch to Note B while Note A's save is still pending
    fireEvent.click(screen.getByText('Switch to Note B'));
    const noteBInput = await screen.findByDisplayValue('Note B');
    expect(noteBInput).toBeInTheDocument();

    // Now resolve Note A's slow save
    await act(async () => {
      resolveSlowSave({ ...noteA, isPinned: true, title: 'Note A Saved Late' });
      await Promise.resolve();
    });

    // Note B must still be displayed and untouched in its cache
    expect(screen.getByDisplayValue('Note B')).toBeInTheDocument();
    expect(qc.getQueryData<NoteItem>(['note', 'note-b'])?.title).toBe('Note B');
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.title).toBe('Note A Saved Late');
  });

  it('opens and closes the mobile/tablet contextual drawer with Backlinks and AI Assistant', async () => {
    const noteA = makeNote('note-a', 'Note A');
    mockFetchNote.mockResolvedValue(noteA);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness initialPath="/notes/note-a" />
      </QueryClientProvider>
    );

    await screen.findByDisplayValue('Note A');

    expect(screen.queryByRole('dialog', { name: 'Note details and connections' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Open connections and AI panel'));
    const dialog = screen.getByRole('dialog', { name: 'Note details and connections' });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Note B Backlink');
    expect(dialog).toHaveTextContent('AI Assistant');

    fireEvent.click(screen.getByLabelText('Close connections panel'));
    expect(screen.queryByRole('dialog', { name: 'Note details and connections' })).not.toBeInTheDocument();
  });
});
