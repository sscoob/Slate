import { effectiveMouseButton } from '../platform';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { computeBoundsForItems, getStrokeWorldPoints } from '../geometry';
import { useSlateStore } from '../store';

const MAP_W = 196;
const MAP_H = 128;

export const MiniMap: React.FC = () => {
  const open = useSlateStore((s) => s.minimapOpen);
  if (!open) return null;
  return <MiniMapInner />;
};

const MiniMapInner: React.FC = () => {
  const nodes = useSlateStore((s) => s.nodes);
  const edges = useSlateStore((s) => s.edges);
  const strokes = useSlateStore((s) => s.strokes);
  const viewport = useSlateStore((s) => s.viewport);
  const setViewport = useSlateStore((s) => s.setViewport);

  // Content bounds only change with the board, not on every pan/zoom frame.
  const contentBounds = useMemo(
    () => computeBoundsForItems(nodes, edges, strokes, new Map(nodes.map((n) => [n.id, n]))),
    [nodes, edges, strokes],
  );

  const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const resize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  const vpWorldX = -viewport.x / viewport.scale;
  const vpWorldY = -viewport.y / viewport.scale;
  const vpWorldW = size.width / viewport.scale;
  const vpWorldH = size.height / viewport.scale;

  const minX = Math.min(contentBounds ? contentBounds.x - 160 : -400, vpWorldX - 80);
  const minY = Math.min(contentBounds ? contentBounds.y - 160 : -300, vpWorldY - 80);
  const maxX = Math.max(
    contentBounds ? contentBounds.x + contentBounds.width + 160 : 1200,
    vpWorldX + vpWorldW + 80,
  );
  const maxY = Math.max(
    contentBounds ? contentBounds.y + contentBounds.height + 160 : 900,
    vpWorldY + vpWorldH + 80,
  );

  const worldW = Math.max(1, maxX - minX);
  const worldH = Math.max(1, maxY - minY);
  const mapScale = Math.min((MAP_W - 12) / worldW, (MAP_H - 12) / worldH);
  const offX = (MAP_W - worldW * mapScale) / 2;
  const offY = (MAP_H - worldH * mapScale) / 2;
  const mapping = { minX, minY, mapScale, offX, offY };
  const dragMapping = useRef<typeof mapping | null>(null);

  const toMapX = (wx: number) => offX + (wx - minX) * mapScale;
  const toMapY = (wy: number) => offY + (wy - minY) * mapScale;

  const navigateFromClient = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!dragMapping.current) return;
    const { minX, minY, mapScale, offX, offY } = dragMapping.current;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = (e.clientX - rect.left) * MAP_W / rect.width;
    const my = (e.clientY - rect.top) * MAP_H / rect.height;
    const targetWorldX = minX + (mx - offX) / mapScale;
    const targetWorldY = minY + (my - offY) / mapScale;
    setViewport({
      ...viewport,
      x: Math.round(window.innerWidth / 2 - targetWorldX * viewport.scale),
      y: Math.round(window.innerHeight / 2 - targetWorldY * viewport.scale),
    });
  };

  // Pre-build world-space SVG items once per board edit so pan/zoom only updates one <g transform>.
  const worldLayer = useMemo(() => (
    <>
      {nodes.map((n) => (
        <rect
          key={n.id}
          x={n.x}
          y={n.y}
          width={Math.max(12, n.width)}
          height={Math.max(8, n.height)}
          rx={4}
          fill={
            n.type === 'section'
              ? 'rgba(148, 163, 184, 0.14)'
              : n.strokeColor || '#60a5fa'
          }
          opacity={n.type === 'section' ? 0.8 : 0.7}
        />
      ))}
      {strokes.map((st) => {
        const wpts = getStrokeWorldPoints(st);
        if (wpts.length < 2) return null;
        if (wpts.length === 2) {
          return (
            <circle
              key={st.id}
              cx={wpts[0]}
              cy={wpts[1]}
              r={Math.max(4, st.strokeWidth / 2)}
              fill={st.color}
              opacity={st.tool === 'highlighter' ? 0.35 : 0.75}
            />
          );
        }
        const ptsAttr: string[] = [];
        const step = Math.max(2, Math.floor(wpts.length / 48) * 2);
        for (let i = 0; i < wpts.length; i += step) {
          ptsAttr.push(`${Math.round(wpts[i])},${Math.round(wpts[i + 1])}`);
        }
        if ((wpts.length - 2) % step !== 0) {
          ptsAttr.push(
            `${Math.round(wpts[wpts.length - 2])},${Math.round(wpts[wpts.length - 1])}`,
          );
        }
        return (
          <polyline
            key={st.id}
            points={ptsAttr.join(' ')}
            fill="none"
            stroke={st.color}
            strokeWidth={st.tool === 'highlighter' ? 2.2 : 1.5}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={st.tool === 'highlighter' ? 0.35 : 0.75}
          />
        );
      })}
    </>
  ), [nodes, strokes]);

  return (
    <div className="minimap-panel">
      <svg
        width={MAP_W}
        height={MAP_H}
        onMouseDown={(e) => {
          if (effectiveMouseButton(e) !== 0) return;
          dragMapping.current = mapping;
          navigateFromClient(e);
        }}
        onMouseMove={(e) => {
          if ((e.buttons & 1) === 0) { dragMapping.current = null; return; }
          navigateFromClient(e);
        }}
        onContextMenu={(e) => e.preventDefault()}
        onMouseUp={() => { dragMapping.current = null; }}
        onMouseLeave={() => { dragMapping.current = null; }}
      >
        <g transform={`translate(${(offX - minX * mapScale).toFixed(2)}, ${(offY - minY * mapScale).toFixed(2)}) scale(${mapScale.toFixed(5)})`}>
          {worldLayer}
        </g>
        <rect
          x={toMapX(vpWorldX)}
          y={toMapY(vpWorldY)}
          width={Math.max(10, vpWorldW * mapScale)}
          height={Math.max(8, vpWorldH * mapScale)}
          fill="var(--accent-bg)"
          stroke="var(--accent)"
          strokeWidth={1.3}
          rx={2}
        />
      </svg>
    </div>
  );
};
