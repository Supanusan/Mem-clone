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
  function NavButtons() {
    const navigate = useNavigate();
    return (
      <div>
        <button type="button" onClick={() => navigate('/notes/note-a')}>
          Switch to Note A
        </button>
        <button type="button" onClick={() => navigate('/notes/note-b')}>
          Switch to Note B
        </button>
      </div>
    );
  }
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <NavButtons />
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

  it('prevents an older out-of-order save response from overwriting newer cached content on the same note', async () => {
    const noteA = makeNote('note-a', 'Initial Title');

    let resolveSaveA!: (v: NoteItem) => void;
    let resolveSaveB!: (v: NoteItem) => void;
    const saveAPromise = new Promise<NoteItem>((r) => {
      resolveSaveA = r;
    });
    const saveBPromise = new Promise<NoteItem>((r) => {
      resolveSaveB = r;
    });

    mockFetchNote.mockResolvedValue(noteA);
    mockUpdateNote
      .mockReturnValueOnce(saveAPromise)
      .mockReturnValueOnce(saveBPromise);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness initialPath="/notes/note-a" />
      </QueryClientProvider>
    );

    const titleInput = await screen.findByDisplayValue('Initial Title');

    // Start Save A (older content) via autosave
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(titleInput, { target: { value: 'Older Save A' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(850);
    });

    // Start Save B (newer content) via autosave
    fireEvent.change(titleInput, { target: { value: 'Newer Save B' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(850);
    });
    vi.useRealTimers();

    expect(mockUpdateNote).toHaveBeenCalledTimes(2);

    // Resolve Save B first
    await act(async () => {
      resolveSaveB({ ...noteA, title: 'Newer Save B' });
      await Promise.resolve();
    });
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.title).toBe('Newer Save B');

    // Resolve older Save A afterwards — must NOT overwrite Save B in cache
    await act(async () => {
      resolveSaveA({ ...noteA, title: 'Older Save A' });
      await Promise.resolve();
    });
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.title).toBe('Newer Save B');
  });

  it('does not mark note as Saved when an outdated response arrives after switching away and back', async () => {
    const noteA = makeNote('note-a', 'Note A');
    const noteB = makeNote('note-b', 'Note B');

    let resolveSave1!: (v: NoteItem) => void;
    let resolveSave2!: (v: NoteItem) => void;
    const save1Promise = new Promise<NoteItem>((r) => {
      resolveSave1 = r;
    });
    const save2Promise = new Promise<NoteItem>((r) => {
      resolveSave2 = r;
    });

    mockFetchNote.mockImplementation(async (id: string) => (id === 'note-a' ? noteA : noteB));
    mockUpdateNote
      .mockReturnValueOnce(save1Promise)
      .mockReturnValueOnce(save2Promise);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness initialPath="/notes/note-a" />
      </QueryClientProvider>
    );

    await screen.findByDisplayValue('Note A');

    // Trigger Save 1 on Note A
    fireEvent.click(screen.getByTitle('Pin'));
    await waitFor(() => expect(mockUpdateNote).toHaveBeenCalledTimes(1));

    // Switch to Note B, then switch back to Note A while Save 1 is still in flight
    fireEvent.click(screen.getByText('Switch to Note B'));
    await screen.findByDisplayValue('Note B');
    fireEvent.click(screen.getByText('Switch to Note A'));
    await screen.findByDisplayValue('Note A');

    // Trigger Save 2 on Note A
    fireEvent.click(screen.getByTitle('Favorite'));
    await waitFor(() => expect(mockUpdateNote).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Saving...')).toBeInTheDocument();

    // Resolve outdated Save 1 before Save 2 — must NOT overwrite cache or mark Note A as Saved
    await act(async () => {
      resolveSave1({ ...noteA, isPinned: true, title: 'Stale Save 1' });
      await Promise.resolve();
    });
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.title).toBe('Note A');
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.isPinned).toBe(false);
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    expect(screen.getByText('Saving...')).toBeInTheDocument();

    // Resolve latest Save 2 — cache gets Save 2's result and UI becomes Saved
    await act(async () => {
      resolveSave2({ ...noteA, isPinned: true, isFavorite: true, title: 'Latest Save 2' });
      await Promise.resolve();
    });
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.title).toBe('Latest Save 2');
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.isFavorite).toBe(true);
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('drops superseded pending autosave when an immediate update is triggered before the timer fires', async () => {
    const noteA = makeNote('note-a', 'Initial');

    let resolveImmediate!: (v: NoteItem) => void;
    const immediatePromise = new Promise<NoteItem>((r) => {
      resolveImmediate = r;
    });

    mockFetchNote.mockResolvedValue(noteA);
    mockUpdateNote.mockReturnValueOnce(immediatePromise);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness initialPath="/notes/note-a" />
      </QueryClientProvider>
    );

    const titleInput = await screen.findByDisplayValue('Initial');

    // 1. Schedule autosave seq 1
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(titleInput, { target: { value: 'Autosave Seq 1' } });

    // 2. Trigger immediate update seq 2 before timer fires
    fireEvent.click(screen.getByTitle('Pin'));
    await waitFor(() => expect(mockUpdateNote).toHaveBeenCalledTimes(1));
    expect(mockUpdateNote).toHaveBeenCalledWith('note-a', { isPinned: true });

    // 3. Allow the old autosave timer to fire — superseded seq 1 must NOT start a mutation
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    vi.useRealTimers();
    expect(mockUpdateNote).toHaveBeenCalledTimes(1);

    // 4. Resolve seq 2 — cache and save indicator reflect seq 2
    await act(async () => {
      resolveImmediate({ ...noteA, isPinned: true, title: 'Immediate Seq 2' });
      await Promise.resolve();
    });
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.title).toBe('Immediate Seq 2');
    expect(qc.getQueryData<NoteItem>(['note', 'note-a'])?.isPinned).toBe(true);
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });
});
