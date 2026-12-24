import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GraphPage } from '@/pages/GraphPage';

const mockFetchKnowledgeGraph = vi.fn();
const mockFetchGraphNeighborhood = vi.fn();

vi.mock('@/api/organization', () => ({
  fetchKnowledgeGraph: () => mockFetchKnowledgeGraph(),
  fetchGraphNeighborhood: (...args: unknown[]) => mockFetchGraphNeighborhood(...args),
}));

const graphData = {
  nodes: [
    { id: 'note-a', title: 'Note A', isPinned: false, folderId: null, tags: [], degree: 1 },
    { id: 'note-b', title: 'Note B', isPinned: false, folderId: null, tags: [], degree: 1 },
  ],
  links: [{ source: 'note-a', target: 'note-b', label: null }],
  pagination: { nodeLimit: 200, linkLimit: 2000, hasMoreNodes: false, hasMoreLinks: false },
};

function renderGraph() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/graph']}>
        <Routes>
          <Route path="/graph" element={<GraphPage />} />
          <Route path="/notes/:id" element={<div>Opened note</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('GraphPage performance', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not restart the force simulation when the hovered node changes', async () => {
    mockFetchKnowledgeGraph.mockResolvedValue(graphData);
    const context = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { configurable: true, get: () => 600 });
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { configurable: true, get: () => 560 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 600, bottom: 560, width: 600, height: 560,
      toJSON: () => ({}),
    } as DOMRect);
    const requestFrame = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', requestFrame);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    renderGraph();
    const canvas = await screen.findByRole('presentation').catch(() => document.querySelector('canvas'));
    expect(canvas).toBeInstanceOf(HTMLCanvasElement);
    expect(requestFrame).toHaveBeenCalledTimes(1);

    // The first node is initialized at approximately (457, 280) in this 600x560 canvas.
    fireEvent.mouseMove(canvas as HTMLCanvasElement, { clientX: 457, clientY: 280 });
    expect(context.fill).toHaveBeenCalled();
    expect(requestFrame).toHaveBeenCalledTimes(1);
  });

  it('stops scheduling frames after the simulation settles or reaches its safety limit', async () => {
    mockFetchKnowledgeGraph.mockResolvedValue(graphData);
    const context = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { configurable: true, get: () => 600 });
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { configurable: true, get: () => 560 });

    let nextId = 1;
    const pending = new Map<number, FrameRequestCallback>();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextId++;
      pending.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));

    renderGraph();
    await screen.findByText('2 loaded notes · 1 loaded links');

    let executedFrames = 0;
    while (pending.size > 0 && executedFrames <= 360) {
      const [id, callback] = pending.entries().next().value as [number, FrameRequestCallback];
      pending.delete(id);
      callback(0);
      executedFrames += 1;
    }

    expect(executedFrames).toBeLessThanOrEqual(360);
    expect(pending.size).toBe(0);
  });

  it('selects a node and merges its loaded neighborhood into the graph', async () => {
    mockFetchKnowledgeGraph.mockResolvedValue(graphData);
    mockFetchGraphNeighborhood.mockResolvedValue({
      nodes: [
        { id: 'note-a', title: 'Note A', isPinned: false, folderId: null, tags: [], degree: 1 },
        { id: 'note-c', title: 'Note C', isPinned: false, folderId: null, tags: [], degree: 1 },
      ],
      links: [{ source: 'note-a', target: 'note-c', label: 'Note C' }],
      pagination: {
        nodeLimit: 50,
        linkLimit: 200,
        hasMoreNodes: false,
        hasMoreLinks: false,
      },
    });

    const context = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { configurable: true, get: () => 600 });
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { configurable: true, get: () => 560 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 600, bottom: 560, width: 600, height: 560,
      toJSON: () => ({}),
    } as DOMRect);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    renderGraph();
    const canvas = await screen.findByRole('presentation');
    fireEvent.click(canvas, { clientX: 457, clientY: 280 });
    expect(await screen.findByText('Selected: Note A')).toBeInTheDocument();

    const noteBInitialPosition = context.fillText.mock.calls.find(
      (call) => call[0] === 'Note B'
    )?.slice(1);

    fireEvent.click(screen.getByRole('button', { name: 'Expand connections' }));
    await waitFor(() => {
      expect(mockFetchGraphNeighborhood).toHaveBeenCalledWith('note-a', {
        nodeLimit: 50,
        linkLimit: 200,
      });
    });

    await waitFor(() => {
      expect(context.fillText).toHaveBeenCalledWith('Note C', expect.any(Number), expect.any(Number));
    });
    const noteBPositions = context.fillText.mock.calls
      .filter((call) => call[0] === 'Note B')
      .map((call) => call.slice(1));
    expect(noteBPositions.length).toBeGreaterThan(1);
    expect(noteBPositions.at(-1)).toEqual(noteBInitialPosition);
    expect(screen.getByText('3 loaded notes · 2 loaded links')).toBeInTheDocument();
  });

  it('renders labels on demand for large graphs instead of drawing every label', async () => {
    const largeGraph = {
      nodes: Array.from({ length: 151 }, (_, index) => ({
        id: `large-note-${index}`,
        title: `Large Note ${index}`,
        isPinned: false,
        folderId: null,
        tags: [],
        degree: 0,
      })),
      links: [],
      pagination: { nodeLimit: 200, linkLimit: 2000, hasMoreNodes: true, hasMoreLinks: false },
    };
    mockFetchKnowledgeGraph.mockResolvedValue(largeGraph);

    const context = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 600,
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 560,
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 600,
      bottom: 560,
      width: 600,
      height: 560,
      toJSON: () => ({}),
    } as DOMRect);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    renderGraph();
    const canvas = await screen.findByRole('presentation');
    await screen.findByText('151 loaded notes · 0 loaded links');
    expect(context.fillText).not.toHaveBeenCalled();

    fireEvent.mouseMove(canvas, { clientX: 457, clientY: 280 });
    expect(context.fillText).toHaveBeenCalledWith(
      'Large Note 0',
      expect.any(Number),
      expect.any(Number)
    );
  });

});
