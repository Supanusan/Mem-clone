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

const MAX_SIMULATION_TICKS = 240;
const REPULSION_RADIUS = 180;
const REPULSION_CELL_SIZE = REPULSION_RADIUS;
const MAX_RENDERED_NODES = 500;
const MAX_RENDERED_LINKS = 5000;
const SETTLED_SPEED = 0.08;
const SETTLED_FRAMES_REQUIRED = 12;

export function GraphPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const positionsRef = useRef(new Map<string, { x: number; y: number; vx: number; vy: number }>());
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
        let nodeOverflow = false;
        for (const node of expanded.nodes) {
          if (nodeMap.has(node.id)) continue;
          if (nodeMap.size >= MAX_RENDERED_NODES) {
            nodeOverflow = true;
            continue;
          }
          nodeMap.set(node.id, node);
        }

        const linkMap = new Map(
          current.links.map((link) => [`${link.source}:${link.target}`, link])
        );
        let linkOverflow = false;
        for (const link of expanded.links) {
          if (!nodeMap.has(link.source) || !nodeMap.has(link.target)) continue;
          const key = `${link.source}:${link.target}`;
          if (linkMap.has(key)) continue;
          if (linkMap.size >= MAX_RENDERED_LINKS) {
            linkOverflow = true;
            continue;
          }
          linkMap.set(key, link);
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
            hasMoreNodes: current.pagination.hasMoreNodes || expanded.pagination.hasMoreNodes || nodeOverflow,
            hasMoreLinks: current.pagination.hasMoreLinks || expanded.pagination.hasMoreLinks || linkOverflow,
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

    const anchorByNode = new Map<string, string>();
    for (const link of graphData.links) {
      if (positionsRef.current.has(link.source) && !positionsRef.current.has(link.target)) {
        anchorByNode.set(link.target, link.source);
      }
      if (positionsRef.current.has(link.target) && !positionsRef.current.has(link.source)) {
        anchorByNode.set(link.source, link.target);
      }
    }

    const nodes: SimNode[] = graphData.nodes.map((node, index) => {
      const previous = positionsRef.current.get(node.id);
      if (previous) {
        return {
          id: node.id,
          title: node.title,
          degree: node.degree,
          x: previous.x,
          y: previous.y,
          vx: 0,
          vy: 0,
        };
      }

      const anchor = anchorByNode.get(node.id);
      const anchorPosition = anchor ? positionsRef.current.get(anchor) : undefined;
      const angle = index * 2.399963229728653;
      const radius = anchorPosition ? 64 : Math.min(width, height) * 0.28;
      return {
        id: node.id,
        title: node.title,
        degree: node.degree,
        x: (anchorPosition?.x ?? width / 2) + Math.cos(angle) * radius,
        y: (anchorPosition?.y ?? height / 2) + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      };
    });

    const activeIds = new Set(nodes.map((node) => node.id));
    for (const id of positionsRef.current.keys()) {
      if (!activeIds.has(id)) positionsRef.current.delete(id);
    }
    for (const node of nodes) {
      positionsRef.current.set(node.id, { x: node.x, y: node.y, vx: node.vx, vy: node.vy });
    }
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

      const showAllLabels = nodes.length <= 150;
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

        if (showAllLabels || node.id === hoveredIdRef.current || node.id === selectedIdRef.current) {
          ctx.font = '12px Inter, sans-serif';
          ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
          ctx.fillText(node.title.slice(0, 24), node.x + radius + 5, node.y + 4);
        }
      }
    };
    drawRef.current = draw;

    function tick() {
      if (disposed) return;
      tickCount += 1;

      // Spatial hashing limits repulsion checks to nearby nodes instead of all pairs.
      const spatialGrid = new Map<string, number[]>();
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]!;
        const cellX = Math.floor(node.x / REPULSION_CELL_SIZE);
        const cellY = Math.floor(node.y / REPULSION_CELL_SIZE);
        const key = `${cellX},${cellY}`;
        const bucket = spatialGrid.get(key);
        if (bucket) bucket.push(i);
        else spatialGrid.set(key, [i]);
      }

      const radiusSquared = REPULSION_RADIUS * REPULSION_RADIUS;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]!;
        const cellX = Math.floor(a.x / REPULSION_CELL_SIZE);
        const cellY = Math.floor(a.y / REPULSION_CELL_SIZE);
        for (let offsetX = -1; offsetX <= 1; offsetX++) {
          for (let offsetY = -1; offsetY <= 1; offsetY++) {
            const bucket = spatialGrid.get(`${cellX + offsetX},${cellY + offsetY}`);
            if (!bucket) continue;
            for (const j of bucket) {
              if (j <= i) continue;
              const b = nodes[j]!;
              const dx = b.x - a.x || 0.1;
              const dy = b.y - a.y || 0.1;
              const rawDistanceSquared = dx * dx + dy * dy;
              if (rawDistanceSquared > radiusSquared) continue;

              const distSq = rawDistanceSquared + 100;
              const force = 1800 / distSq;
              const fx = (dx / Math.sqrt(distSq)) * force;
              const fy = (dy / Math.sqrt(distSq)) * force;
              a.vx -= fx;
              a.vy -= fy;
              b.vx += fx;
              b.vy += fy;
            }
          }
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
        positionsRef.current.set(node.id, { x: node.x, y: node.y, vx: node.vx, vy: node.vy });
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
            {graph && graph.nodes.length > 150 ? ' Hover a node to reveal its title.' : ''}
          </p>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          {graph && (
            <>
              <div>{graph.nodes.length} loaded notes · {graph.links.length} loaded links</div>
              {(graph.pagination.hasMoreNodes || graph.pagination.hasMoreLinks) && (
                <div className="mt-1">Additional graph data can be loaded by selecting nodes.</div>
              )}
              {(graph.nodes.length >= MAX_RENDERED_NODES || graph.links.length >= MAX_RENDERED_LINKS) && (
                <div className="mt-1">Graph display capacity reached ({MAX_RENDERED_NODES} notes / {MAX_RENDERED_LINKS} links).</div>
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
