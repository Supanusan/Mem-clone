import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { fetchKnowledgeGraph } from '@/api/organization';

interface SimNode {
  id: string;
  title: string;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export function GraphPage() {
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const nodesRef = useRef<SimNode[]>([]);

  const { data: graph, isLoading } = useQuery({
    queryKey: ['knowledge-graph'],
    queryFn: fetchKnowledgeGraph,
  });

  useEffect(() => {
    if (!graph || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = (canvas.width = canvas.offsetWidth);
    const height = (canvas.height = canvas.offsetHeight);

    const nodes: SimNode[] = graph.nodes.map((n, idx) => {
      const angle = (idx / Math.max(1, graph.nodes.length)) * Math.PI * 2;
      const radius = Math.min(width, height) * 0.28;
      return {
        id: n.id,
        title: n.title,
        degree: n.degree,
        x: width / 2 + Math.cos(angle) * radius,
        y: height / 2 + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      };
    });
    nodesRef.current = nodes;
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    let animId = 0;
    function tick() {
      if (!ctx) return;
      const isDark = document.documentElement.classList.contains('dark');
      ctx.clearRect(0, 0, width, height);

      // Repulsion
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

      // Attraction along links
      for (const link of graph!.links) {
        const s = nodeMap.get(link.source);
        const t = nodeMap.get(link.target);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (dist - 120) * 0.015;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        s.vx += fx;
        s.vy += fy;
        t.vx -= fx;
        t.vy -= fy;
      }

      // Center gravity + damping
      for (const n of nodes) {
        n.vx += (width / 2 - n.x) * 0.004;
        n.vy += (height / 2 - n.y) * 0.004;
        n.vx *= 0.86;
        n.vy *= 0.86;
        n.x = Math.max(40, Math.min(width - 40, n.x + n.vx));
        n.y = Math.max(40, Math.min(height - 40, n.y + n.vy));
      }

      // Draw edges
      ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(100, 116, 139, 0.35)';
      ctx.lineWidth = 1.2;
      for (const link of graph!.links) {
        const s = nodeMap.get(link.source);
        const t = nodeMap.get(link.target);
        if (!s || !t) continue;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
        ctx.stroke();
      }

      // Draw nodes
      for (const n of nodes) {
        const r = Math.min(14, 6 + n.degree * 2);
        const isHovered = n.id === hoveredId;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isHovered
          ? '#6366f1'
          : isDark
            ? '#e2e8f0'
            : '#1e293b';
        ctx.fill();

        ctx.font = '12px Inter, sans-serif';
        ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
        ctx.fillText(n.title.slice(0, 24), n.x + r + 5, n.y + 4);
      }

      animId = requestAnimationFrame(tick);
    }

    animId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animId);
  }, [graph, hoveredId]);

  function findNodeAt(e: React.MouseEvent<HTMLCanvasElement>): SimNode | undefined {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    return nodesRef.current.find((n) => Math.hypot(n.x - x, n.y - y) < 16);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Knowledge Graph</h1>
          <p className="text-sm text-muted-foreground">
            Link notes using <code className="rounded bg-muted px-1">[[Note Title]]</code> to build
            connections. Click any node to open it.
          </p>
        </div>
        {graph && (
          <div className="text-xs text-muted-foreground">
            {graph.nodes.length} notes · {graph.links.length} links
          </div>
        )}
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
            className="h-full w-full cursor-pointer"
            onMouseMove={(e) => setHoveredId(findNodeAt(e)?.id ?? null)}
            onClick={(e) => {
              const hit = findNodeAt(e);
              if (hit) navigate(`/notes/${hit.id}`);
            }}
          />
        )}
      </div>
    </div>
  );
}
