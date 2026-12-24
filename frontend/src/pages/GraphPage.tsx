import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { fetchGraphNeighborhood, fetchKnowledgeGraph } from '@/api/organization';
import type { GraphData } from '@/api/organization';

interface SimNode {
  id: string;
  title: string;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const MAX_SIMULATION_TICKS = 360;
const SETTLED_SPEED = 0.08;
const SETTLED_FRAMES_REQUIRED = 12;

export function GraphPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const hoveredIdRef = useRef<string | null>(null);
  const drawRef = useRef<(() => void) | null>(null);

  const { data: graph, isLoading } = useQuery({
    queryKey: ['knowledge-graph'],
    queryFn: () => fetchKnowledgeGraph(),
  });

  const expandMutation = useMutation({
    mutationFn: (noteId: string) =>
      fetchGraphNeighborhood(noteId, { nodeLimit: 50, linkLimit: 200 }),
    onSuccess: (expanded) => {
      queryClient.setQueryData<GraphData>(['knowledge-graph'], (current) => {
        if (!current) return expanded;

        const nodeMap = new Map(current.nodes.map((node) => [node.id, node]));
        for (const node of expanded.nodes) {
          if (!nodeMap.has(node.id)) nodeMap.set(node.id, node);
        }

        const linkMap = new Map(
          current.links.map((link) => [`${link.source}:${link.target}`, link])
        );
        for (const link of expanded.links) {
          linkMap.set(`${link.source}:${link.target}`, link);
        }

        const links = Array.from(linkMap.values());
        const degreeMap = new Map<string, number>();
        for (const link of links) {
          degreeMap.set(link.source, (degreeMap.get(link.source) ?? 0) + 1);
          degreeMap.set(link.target, (degreeMap.get(link.target) ?? 0) + 1);
        }

        return {
          nodes: Array.from(nodeMap.values()).map((node) => ({
            ...node,
            degree: degreeMap.get(node.id) ?? 0,
          })),
          links,
          pagination: {
            nodeLimit: current.pagination.nodeLimit,
            linkLimit: current.pagination.linkLimit,
            hasMoreNodes: current.pagination.hasMoreNodes || expanded.pagination.hasMoreNodes,
            hasMoreLinks: current.pagination.hasMoreLinks || expanded.pagination.hasMoreLinks,
          },
        };
      });
    },
  });

  useEffect(() => {
    if (!graph || !canvasRef.current) return;
    const graphData = graph;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pixelRatio = Math.max(1, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    const nodes: SimNode[] = graphData.nodes.map((node, index) => {
      const angle = (index / Math.max(1, graphData.nodes.length)) * Math.PI * 2;
      const radius = Math.min(width, height) * 0.28;
      return {
        id: node.id,
        title: node.title,
        degree: node.degree,
        x: width / 2 + Math.cos(angle) * radius,
        y: height / 2 + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      };
    });
    nodesRef.current = nodes;
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    let animationId: number | null = null;
    let tickCount = 0;
    let settledFrames = 0;
    let disposed = false;

    const draw = () => {
      const isDark = document.documentElement.classList.contains('dark');
      ctx.clearRect(0, 0, width, height);

      ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(100, 116, 139, 0.35)';
      ctx.lineWidth = 1.2;
      for (const link of graphData.links) {
        const source = nodeMap.get(link.source);
        const target = nodeMap.get(link.target);
        if (!source || !target) continue;
        ctx.beginPath();
        ctx.moveTo(source.x, source.y);
        ctx.lineTo(target.x, target.y);
        ctx.stroke();
      }

      for (const node of nodes) {
        const radius = Math.min(14, 6 + node.degree * 2);
        ctx.beginPath();
        ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = node.id === hoveredIdRef.current || node.id === selectedIdRef.current
          ? '#6366f1'
          : isDark
            ? '#e2e8f0'
            : '#1e293b';
        ctx.fill();

        ctx.font = '12px Inter, sans-serif';
        ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
        ctx.fillText(node.title.slice(0, 24), node.x + radius + 5, node.y + 4);
      }
    };
    drawRef.current = draw;

    function tick() {
      if (disposed) return;
      tickCount += 1;

      // Repulsion between node pairs.
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i]!;
          const b = nodes[j]!;
          const dx = b.x - a.x || 0.1;
          const dy = b.y - a.y || 0.1;
          const distSq = dx * dx + dy * dy + 100;
          const force = 1800 / distSq;
          const fx = (dx / Math.sqrt(distSq)) * force;
          const fy = (dy / Math.sqrt(distSq)) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // Attraction along note links.
      for (const link of graphData.links) {
        const source = nodeMap.get(link.source);
        const target = nodeMap.get(link.target);
        if (!source || !target) continue;
        const dx = target.x - source.x;
        const dy = target.y - source.y;
        const distance = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (distance - 120) * 0.015;
        const fx = (dx / distance) * force;
        const fy = (dy / distance) * force;
        source.vx += fx;
        source.vy += fy;
        target.vx -= fx;
        target.vy -= fy;
      }

      // Center gravity, damping, and bounded positions.
      let maxSpeed = 0;
      for (const node of nodes) {
        node.vx += (width / 2 - node.x) * 0.004;
        node.vy += (height / 2 - node.y) * 0.004;
        node.vx *= 0.86;
        node.vy *= 0.86;
        maxSpeed = Math.max(maxSpeed, Math.hypot(node.vx, node.vy));
        node.x = Math.max(40, Math.min(width - 40, node.x + node.vx));
        node.y = Math.max(40, Math.min(height - 40, node.y + node.vy));
      }

      draw();

      if (maxSpeed < SETTLED_SPEED) settledFrames += 1;
      else settledFrames = 0;

      if (
        tickCount >= MAX_SIMULATION_TICKS ||
        settledFrames >= SETTLED_FRAMES_REQUIRED
      ) {
        animationId = null;
        return;
      }
      animationId = requestAnimationFrame(tick);
    }

    draw();
    if (nodes.length > 1) {
      animationId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      if (animationId !== null) cancelAnimationFrame(animationId);
      if (drawRef.current === draw) drawRef.current = null;
      nodesRef.current = [];
    };
  }, [graph]);

  function findNodeAt(event: React.MouseEvent<HTMLCanvasElement>): SimNode | undefined {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    return nodesRef.current.find((node) => Math.hypot(node.x - x, node.y - y) < 16);
  }

  function handleMouseMove(event: React.MouseEvent<HTMLCanvasElement>) {
    const nextHoveredId = findNodeAt(event)?.id ?? null;
    if (nextHoveredId === hoveredIdRef.current) return;
    hoveredIdRef.current = nextHoveredId;
    drawRef.current?.();
  }

  function handleMouseLeave() {
    if (hoveredIdRef.current === null) return;
    hoveredIdRef.current = null;
    drawRef.current?.();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Knowledge Graph</h1>
          <p className="text-sm text-muted-foreground">
            Link notes using <code className="rounded bg-muted px-1">[[Note Title]]</code> to build
            connections. Select a node to load its connected notes.
          </p>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          {graph && (
            <>
              <div>{graph.nodes.length} loaded notes · {graph.links.length} loaded links</div>
              {(graph.pagination.hasMoreNodes || graph.pagination.hasMoreLinks) && (
                <div className="mt-1">Additional graph data can be loaded by selecting nodes.</div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="relative h-[560px] w-full overflow-hidden rounded-xl border bg-card">
        {isLoading ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Loading knowledge graph...
          </div>
        ) : graph && graph.nodes.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Create notes and link them with [[Note Title]] to visualize your graph.
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            role="presentation"
            className="h-full w-full cursor-pointer"
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            onClick={(event) => {
              const hit = findNodeAt(event);
              const nextId = hit?.id ?? null;
              selectedIdRef.current = nextId;
              setSelectedNodeId(nextId);
              drawRef.current?.();
            }}
          />
        )}
      </div>

      {selectedNodeId && graph && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">
              Selected: {graph.nodes.find((node) => node.id === selectedNodeId)?.title ?? 'Note'}
            </div>
            <div className="text-xs text-muted-foreground">
              Load direct incoming and outgoing connections, or open this note.
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-md border px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => expandMutation.mutate(selectedNodeId)}
              disabled={expandMutation.isPending}
            >
              {expandMutation.isPending ? 'Loading connections…' : 'Expand connections'}
            </button>
            <button
              type="button"
              className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"
              onClick={() => navigate(`/notes/${selectedNodeId}`)}
            >
              Open note
            </button>
          </div>
          {expandMutation.isError && (
            <p role="alert" className="w-full text-sm text-destructive">
              Could not load connections. Please try again.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
