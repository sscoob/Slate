import { formatPlatformHint, isMacOS } from './platform.ts';
import { buildSmoothSvgPath } from './strokeSmoothing.ts';
import { fontCss, isFontFamilyKey, isShapeType } from './types.ts';
import type {
  AlignMode,
  AnchorSide,
  CanvasEdge,
  CanvasNode,
  ClipboardPayload,
  ShapeKind,
  Stroke,
  Tool,
} from './types';

export const SWAPPABLE_SHAPE_KINDS: ShapeKind[] = [
  'rect',
  'rounded-rect',
  'circle',
  'triangle',
  'diamond',
  'sticky',
  'pill',
  'star',
  'callout',
  'line',
];

export interface StickyThemePreset {
  id: string;
  label: string;
  color: string;
  strokeColor: string;
  textColor: string;
}

export const STICKY_THEMES: readonly StickyThemePreset[] = [
  { id: 'amber', label: 'Amber', color: '#2b2416', strokeColor: '#f59e0b', textColor: '#fef3c7' },
  { id: 'sky', label: 'Sky', color: '#172536', strokeColor: '#38bdf8', textColor: '#e0f2fe' },
  { id: 'mint', label: 'Mint', color: '#162a23', strokeColor: '#34d399', textColor: '#d1fae5' },
  { id: 'rose', label: 'Rose', color: '#2d1922', strokeColor: '#fb7185', textColor: '#ffe4e6' },
  { id: 'violet', label: 'Violet', color: '#231b32', strokeColor: '#a78bfa', textColor: '#ede9fe' },
  { id: 'slate', label: 'Slate', color: '#1b1f27', strokeColor: '#94a3b8', textColor: '#f1f5f9' },
];

export const STICKY_STYLE = {
  color: STICKY_THEMES[0].color,
  strokeColor: STICKY_THEMES[0].strokeColor,
  textColor: STICKY_THEMES[0].textColor,
  strokeWidth: 1,
};

export function stickyPolygons(w: number, h: number) {
  const fold = Math.min(22, w / 4, h / 4);
  return {
    body: [0, 0, w, 0, w, h - fold, w - fold, h, 0, h],
    corner: [w, h - fold, w - fold, h - fold, w - fold, h],
  };
}

export interface Point {
  x: number;
  y: number;
}

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AnchorHandle {
  nodeId: string;
  side: Exclude<AnchorSide, 'auto'>;
  x: number;
  y: number;
}

export interface AlignmentGuide {
  orientation: 'v' | 'h';
  pos: number;
  start: number;
  end: number;
}

export function clampUiScale(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.85, Math.min(1.5, Math.round(n * 100) / 100));
}

export function localToWorld(
  originX: number,
  originY: number,
  rotDeg: number,
  lx: number,
  ly: number,
): Point {
  if (!rotDeg) return { x: originX + lx, y: originY + ly };
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: originX + lx * cos - ly * sin,
    y: originY + lx * sin + ly * cos,
  };
}

export function worldToLocal(
  originX: number,
  originY: number,
  rotDeg: number,
  wx: number,
  wy: number,
): Point {
  const dx = wx - originX;
  const dy = wy - originY;
  if (!rotDeg) return { x: dx, y: dy };
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: dx * cos + dy * sin,
    y: -dx * sin + dy * cos,
  };
}

export function getRotatedCorners(
  box: { x: number; y: number; width: number; height: number; rotation?: number },
): [Point, Point, Point, Point] {
  const rot = box.rotation || 0;
  return [
    localToWorld(box.x, box.y, rot, 0, 0),
    localToWorld(box.x, box.y, rot, box.width, 0),
    localToWorld(box.x, box.y, rot, box.width, box.height),
    localToWorld(box.x, box.y, rot, 0, box.height),
  ];
}

export function getRotatedAABB(
  box: { x: number; y: number; width: number; height: number; rotation?: number },
): RectBox {
  if (!box.rotation) {
    return {
      x: box.x,
      y: box.y,
      width: Math.max(1, box.width),
      height: Math.max(1, box.height),
    };
  }
  const corners = getRotatedCorners(box);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function getNodeCenter(n: CanvasNode): Point {
  return localToWorld(n.x, n.y, n.rotation || 0, n.width / 2, n.height / 2);
}

export function getNodeAnchors(n: CanvasNode): AnchorHandle[] {
  const rot = n.rotation || 0;
  const raw: { side: Exclude<AnchorSide, 'auto'>; lx: number; ly: number }[] = [
    { side: 'top', lx: n.width / 2, ly: 0 },
    { side: 'right', lx: n.width, ly: n.height / 2 },
    { side: 'bottom', lx: n.width / 2, ly: n.height },
    { side: 'left', lx: 0, ly: n.height / 2 },
  ];
  return raw.map((a) => {
    const p = localToWorld(n.x, n.y, rot, a.lx, a.ly);
    return { nodeId: n.id, side: a.side, x: p.x, y: p.y };
  });
}

export function getNodeAnchorPoint(
  n: CanvasNode,
  side: AnchorSide | undefined,
  toward: Point,
): { point: Point; resolvedSide: Exclude<AnchorSide, 'auto'> } {
  const anchors = getNodeAnchors(n);
  if (side && side !== 'auto') {
    const found = anchors.find((a) => a.side === side);
    if (found) return { point: { x: found.x, y: found.y }, resolvedSide: found.side };
  }

  // Dynamic closest-perimeter snapping to outer edge in node-local rotated space
  const rot = n.rotation || 0;
  const localT = worldToLocal(n.x, n.y, rot, toward.x, toward.y);
  const hw = Math.max(1, n.width / 2);
  const hh = Math.max(1, n.height / 2);
  const dx = localT.x - hw;
  const dy = localT.y - hh;

  let lx: number;
  let ly: number;
  if (n.type === 'circle') {
    const angle = Math.atan2(dy, dx);
    lx = hw + hw * Math.cos(angle);
    ly = hh + hh * Math.sin(angle);
  } else if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    lx = n.width;
    ly = hh;
  } else {
    const scale = Math.min(
      Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Infinity,
      Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Infinity,
    );
    lx = hw + dx * scale;
    ly = hh + dy * scale;
  }

  const worldPt = localToWorld(n.x, n.y, rot, lx, ly);
  const resolvedSide: Exclude<AnchorSide, 'auto'> =
    Math.abs(dx / hw) >= Math.abs(dy / hh)
      ? dx >= 0
        ? 'right'
        : 'left'
      : dy >= 0
        ? 'bottom'
        : 'top';
  return { point: worldPt, resolvedSide };
}

export function findMagneticAnchor(
  wx: number,
  wy: number,
  nodes: CanvasNode[],
  snapRadius: number,
  excludeNodeId?: string,
): { nodeId: string; side: AnchorSide; x: number; y: number } | null {
  let best: { nodeId: string; side: AnchorSide; x: number; y: number; dist: number } | null = null;

  const margin = Math.max(snapRadius, 6);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.id === excludeNodeId) continue;

    // Fast AABB reject skips anchor & inverse-rotation math for distant nodes
    const aabb = getRotatedAABB(n);
    if (
      wx < aabb.x - margin ||
      wx > aabb.x + aabb.width + margin ||
      wy < aabb.y - margin ||
      wy > aabb.y + aabb.height + margin
    ) {
      continue;
    }

    // First check the 4 cardinal edge midpoints with magnetic snap
    for (const a of getNodeAnchors(n)) {
      const dist = Math.hypot(wx - a.x, wy - a.y);
      if (dist <= snapRadius && (!best || dist < best.dist)) {
        best = { nodeId: n.id, side: a.side, x: a.x, y: a.y, dist };
      }
    }

    // If pointer is inside the rotated node body, snap to nearest outer perimeter
    if (!best) {
      const localP = worldToLocal(n.x, n.y, n.rotation || 0, wx, wy);
      if (
        localP.x >= -6 &&
        localP.x <= n.width + 6 &&
        localP.y >= -6 &&
        localP.y <= n.height + 6
      ) {
        const perim = getNodeAnchorPoint(n, 'auto', { x: wx, y: wy });
        return {
          nodeId: n.id,
          side: perim.resolvedSide,
          x: perim.point.x,
          y: perim.point.y,
        };
      }
    }
  }

  const found = best as { nodeId: string; side: AnchorSide; x: number; y: number; dist: number } | null;
  return found ? { nodeId: found.nodeId, side: found.side, x: found.x, y: found.y } : null;
}

function sideNormal(side: Exclude<AnchorSide, 'auto'>): Point {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
  }
}

export interface ComputedEdge {
  points: number[];
  start: Point;
  end: Point;
  mid: Point;
}

export function computeEdgeGeometry(
  edge: CanvasEdge,
  nodeMap: Map<string, CanvasNode>,
): ComputedEdge | null {
  const fromNode = edge.fromNode ? nodeMap.get(edge.fromNode) : undefined;
  const toNode = edge.toNode ? nodeMap.get(edge.toNode) : undefined;

  const roughFrom: Point | null = fromNode
    ? getNodeCenter(fromNode)
    : edge.fromPoint
      ? { x: edge.fromPoint[0], y: edge.fromPoint[1] }
      : null;
  const roughTo: Point | null = toNode
    ? getNodeCenter(toNode)
    : edge.toPoint
      ? { x: edge.toPoint[0], y: edge.toPoint[1] }
      : null;
  if (!roughFrom || !roughTo) return null;

  const startRes = fromNode
    ? getNodeAnchorPoint(fromNode, edge.fromSide, roughTo)
    : { point: roughFrom, resolvedSide: 'right' as const };
  const endRes = toNode
    ? getNodeAnchorPoint(toNode, edge.toSide, startRes.point)
    : { point: roughTo, resolvedSide: 'left' as const };

  const start = startRes.point;
  const end = endRes.point;
  const style = edge.lineStyle || 'straight';
  const bx = edge.bendOffset?.[0] ?? 0;
  const by = edge.bendOffset?.[1] ?? 0;

  if (style === 'curved') {
    const dist = Math.hypot(end.x - start.x, end.y - start.y);
    const offset = Math.min(160, Math.max(40, dist * 0.35));
    const n1 = fromNode
      ? sideNormal(startRes.resolvedSide)
      : { x: (end.x - start.x) / (dist || 1), y: 0 };
    const n2 = toNode
      ? sideNormal(endRes.resolvedSide)
      : { x: (start.x - end.x) / (dist || 1), y: 0 };

    const cp1 = { x: start.x + n1.x * offset + bx, y: start.y + n1.y * offset + by };
    const cp2 = { x: end.x + n2.x * offset + bx, y: end.y + n2.y * offset + by };

    const pts: number[] = [];
    const steps = 22;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x =
        mt * mt * mt * start.x +
        3 * mt * mt * t * cp1.x +
        3 * mt * t * t * cp2.x +
        t * t * t * end.x;
      const y =
        mt * mt * mt * start.y +
        3 * mt * mt * t * cp1.y +
        3 * mt * t * t * cp2.y +
        t * t * t * end.y;
      pts.push(x, y);
    }
    const midIdx = Math.floor(steps / 2) * 2;
    return { points: pts, start, end, mid: { x: pts[midIdx], y: pts[midIdx + 1] } };
  }

  if (style === 'elbow') {
    const stub = 24;
    const n1 = fromNode ? sideNormal(startRes.resolvedSide) : { x: 1, y: 0 };
    const n2 = toNode ? sideNormal(endRes.resolvedSide) : { x: -1, y: 0 };
    const p1 = { x: start.x + n1.x * stub, y: start.y + n1.y * stub };
    const p2 = { x: end.x + n2.x * stub, y: end.y + n2.y * stub };

    const horizFirst = Math.abs(n1.x) > 0;
    const midX = (p1.x + p2.x) / 2 + bx;
    const midY = (p1.y + p2.y) / 2 + by;
    const pts = horizFirst
      ? [
          start.x,
          start.y,
          p1.x,
          p1.y,
          midX,
          p1.y,
          midX,
          p2.y,
          p2.x,
          p2.y,
          end.x,
          end.y,
        ]
      : [
          start.x,
          start.y,
          p1.x,
          p1.y,
          p1.x,
          midY,
          p2.x,
          midY,
          p2.x,
          p2.y,
          end.x,
          end.y,
        ];
    const mid = horizFirst ? { x: midX, y: (p1.y + p2.y) / 2 } : { x: (p1.x + p2.x) / 2, y: midY };
    return { points: pts, start, end, mid };
  }

  return {
    points: [start.x, start.y, end.x, end.y],
    start,
    end,
    mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
  };
}

const finiteOr = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/**
 * Make a node read from disk safe to render: finite geometry, a known font, and
 * JSON Canvas "group" nodes shown as Slate sections instead of invisible boxes.
 */
export function normalizeNode(node: CanvasNode): CanvasNode {
  const raw = node as unknown as { type: string; label?: string };
  let out: CanvasNode = node;
  const patch = (p: Partial<CanvasNode>) => {
    out = { ...out, ...p };
  };
  if (raw.type === 'group') patch({ type: 'section', text: node.text ?? raw.label ?? 'Section' });
  const x = finiteOr(node.x, 0);
  const y = finiteOr(node.y, 0);
  const width = finiteOr(node.width, 240);
  const height = finiteOr(node.height, 120);
  if (x !== node.x || y !== node.y || width !== node.width || height !== node.height) {
    patch({ x, y, width: Math.max(1, width), height: Math.max(1, height) });
  } else if (width <= 0 || height <= 0) {
    patch({ width: Math.max(1, width), height: Math.max(1, height) });
  }
  if (node.rotation !== undefined && !Number.isFinite(node.rotation)) patch({ rotation: 0 });
  if (node.flipX !== undefined && typeof node.flipX !== 'boolean') {
    const { flipX: _dropX, ...rest } = out;
    void _dropX;
    out = rest;
  }
  if (node.flipY !== undefined && typeof node.flipY !== 'boolean') {
    const { flipY: _dropY, ...rest } = out;
    void _dropY;
    out = rest;
  }
  if (node.fontFamily !== undefined && !isFontFamilyKey(node.fontFamily)) {
    const { fontFamily: _drop, ...rest } = out;
    void _drop;
    out = rest;
  }
  return out;
}

export function normalizeStroke(stroke: Stroke): Stroke {
  // Files edited by hand or other tools may carry missing or non-numeric points.
  if (!Array.isArray(stroke.points) || stroke.points.some((v) => !Number.isFinite(v))) {
    const clean = Array.isArray(stroke.points) ? stroke.points.filter((v) => Number.isFinite(v)) : [];
    stroke = { ...stroke, points: clean.length % 2 ? clean.slice(0, -1) : clean };
  }
  const pts = stroke.points;
  if (pts.length < 2) {
    return {
      ...stroke,
      x: stroke.x ?? 0,
      y: stroke.y ?? 0,
      width: stroke.width ?? 10,
      height: stroke.height ?? 10,
      points: [...pts],
    };
  }
  // Already normalized? Ensure width/height are present
  if (typeof stroke.x === 'number' && typeof stroke.y === 'number') {
    if (typeof stroke.width === 'number' && typeof stroke.height === 'number') {
      return stroke;
    }
    let maxX = 1;
    let maxY = 1;
    for (let i = 0; i < pts.length; i += 2) {
      if (pts[i] > maxX) maxX = pts[i];
      if (pts[i + 1] > maxY) maxY = pts[i + 1];
    }
    return {
      ...stroke,
      width: Math.max(8, Math.ceil(maxX)),
      height: Math.max(8, Math.ceil(maxY)),
    };
  }
  // Legacy world-coordinate stroke -> migrate cleanly to local origin + relative points
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    if (pts[i] < minX) minX = pts[i];
    if (pts[i] > maxX) maxX = pts[i];
    if (pts[i + 1] < minY) minY = pts[i + 1];
    if (pts[i + 1] > maxY) maxY = pts[i + 1];
  }
  const ox = Math.round(minX);
  const oy = Math.round(minY);
  const localPts = pts.map((v, idx) => (idx % 2 === 0 ? v - ox : v - oy));
  return {
    ...stroke,
    x: ox,
    y: oy,
    width: Math.max(8, Math.ceil(maxX - ox)),
    height: Math.max(8, Math.ceil(maxY - oy)),
    points: localPts,
  };
}

const strokeWorldPointsCache = new WeakMap<Stroke, number[]>();
const strokeBoundsCache = new WeakMap<Stroke, RectBox>();

export function getStrokeWorldPoints(stroke: Stroke): number[] {
  const cached = strokeWorldPointsCache.get(stroke);
  if (cached) return cached;
  const ox = typeof stroke.x === 'number' ? stroke.x : 0;
  const oy = typeof stroke.y === 'number' ? stroke.y : 0;
  const rot = stroke.rotation || 0;
  if (ox === 0 && oy === 0 && rot === 0) {
    strokeWorldPointsCache.set(stroke, stroke.points);
    return stroke.points;
  }
  const len = stroke.points.length;
  const out: number[] = new Array(len);
  if (rot === 0) {
    for (let i = 0; i < len; i += 2) {
      out[i] = ox + stroke.points[i];
      out[i + 1] = oy + stroke.points[i + 1];
    }
  } else {
    const rad = (rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (let i = 0; i < len; i += 2) {
      const lx = stroke.points[i];
      const ly = stroke.points[i + 1];
      out[i] = ox + lx * cos - ly * sin;
      out[i + 1] = oy + lx * sin + ly * cos;
    }
  }
  strokeWorldPointsCache.set(stroke, out);
  return out;
}

export function getStrokeBounds(stroke: Stroke): RectBox {
  const cached = strokeBoundsCache.get(stroke);
  if (cached) return cached;
  const pts = getStrokeWorldPoints(stroke);
  if (pts.length < 2) {
    const empty = { x: 0, y: 0, width: 0, height: 0 };
    strokeBoundsCache.set(stroke, empty);
    return empty;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    if (pts[i] < minX) minX = pts[i];
    if (pts[i] > maxX) maxX = pts[i];
    if (pts[i + 1] < minY) minY = pts[i + 1];
    if (pts[i + 1] > maxY) maxY = pts[i + 1];
  }
  const pad = Math.max(4, stroke.strokeWidth / 2);
  const res: RectBox = {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(8, maxX - minX + pad * 2),
    height: Math.max(8, maxY - minY + pad * 2),
  };
  strokeBoundsCache.set(stroke, res);
  return res;
}

export function rectsIntersect(a: RectBox, b: RectBox): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

export function computeAlignmentGuides(
  moving: RectBox,
  others: CanvasNode[],
  threshold: number,
): { x: number; y: number; guides: AlignmentGuide[] } {
  let snappedX = moving.x;
  let snappedY = moving.y;
  let bestDx = threshold + 1;
  let bestDy = threshold + 1;
  let vGuide: AlignmentGuide | null = null;
  let hGuide: AlignmentGuide | null = null;

  const mx0 = moving.x;
  const mx1 = moving.x + moving.width * 0.5;
  const mx2 = moving.x + moving.width;
  const my0 = moving.y;
  const my1 = moving.y + moving.height * 0.5;
  const my2 = moving.y + moving.height;
  const hw = moving.width * 0.5;
  const hh = moving.height * 0.5;

  for (let i = 0; i < others.length; i++) {
    const o = others[i];
    const ox0 = o.x;
    const ox1 = o.x + o.width * 0.5;
    const ox2 = o.x + o.width;
    const oy0 = o.y;
    const oy1 = o.y + o.height * 0.5;
    const oy2 = o.y + o.height;

    let d = Math.abs(mx0 - ox0);
    if (d < bestDx) { bestDx = d; snappedX = ox0; vGuide = { orientation: 'v', pos: ox0, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }
    d = Math.abs(mx0 - ox1);
    if (d < bestDx) { bestDx = d; snappedX = ox1; vGuide = { orientation: 'v', pos: ox1, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }
    d = Math.abs(mx0 - ox2);
    if (d < bestDx) { bestDx = d; snappedX = ox2; vGuide = { orientation: 'v', pos: ox2, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }
    d = Math.abs(mx1 - ox0);
    if (d < bestDx) { bestDx = d; snappedX = ox0 - hw; vGuide = { orientation: 'v', pos: ox0, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }
    d = Math.abs(mx1 - ox1);
    if (d < bestDx) { bestDx = d; snappedX = ox1 - hw; vGuide = { orientation: 'v', pos: ox1, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }
    d = Math.abs(mx1 - ox2);
    if (d < bestDx) { bestDx = d; snappedX = ox2 - hw; vGuide = { orientation: 'v', pos: ox2, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }
    d = Math.abs(mx2 - ox0);
    if (d < bestDx) { bestDx = d; snappedX = ox0 - moving.width; vGuide = { orientation: 'v', pos: ox0, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }
    d = Math.abs(mx2 - ox1);
    if (d < bestDx) { bestDx = d; snappedX = ox1 - moving.width; vGuide = { orientation: 'v', pos: ox1, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }
    d = Math.abs(mx2 - ox2);
    if (d < bestDx) { bestDx = d; snappedX = ox2 - moving.width; vGuide = { orientation: 'v', pos: ox2, start: Math.min(my0, oy0) - 16, end: Math.max(my2, oy2) + 16 }; }

    d = Math.abs(my0 - oy0);
    if (d < bestDy) { bestDy = d; snappedY = oy0; hGuide = { orientation: 'h', pos: oy0, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
    d = Math.abs(my0 - oy1);
    if (d < bestDy) { bestDy = d; snappedY = oy1; hGuide = { orientation: 'h', pos: oy1, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
    d = Math.abs(my0 - oy2);
    if (d < bestDy) { bestDy = d; snappedY = oy2; hGuide = { orientation: 'h', pos: oy2, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
    d = Math.abs(my1 - oy0);
    if (d < bestDy) { bestDy = d; snappedY = oy0 - hh; hGuide = { orientation: 'h', pos: oy0, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
    d = Math.abs(my1 - oy1);
    if (d < bestDy) { bestDy = d; snappedY = oy1 - hh; hGuide = { orientation: 'h', pos: oy1, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
    d = Math.abs(my1 - oy2);
    if (d < bestDy) { bestDy = d; snappedY = oy2 - hh; hGuide = { orientation: 'h', pos: oy2, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
    d = Math.abs(my2 - oy0);
    if (d < bestDy) { bestDy = d; snappedY = oy0 - moving.height; hGuide = { orientation: 'h', pos: oy0, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
    d = Math.abs(my2 - oy1);
    if (d < bestDy) { bestDy = d; snappedY = oy1 - moving.height; hGuide = { orientation: 'h', pos: oy1, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
    d = Math.abs(my2 - oy2);
    if (d < bestDy) { bestDy = d; snappedY = oy2 - moving.height; hGuide = { orientation: 'h', pos: oy2, start: Math.min(mx0, ox0) - 16, end: Math.max(mx2, ox2) + 16 }; }
  }

  const guides: AlignmentGuide[] = [];
  if (vGuide && bestDx <= threshold) guides.push(vGuide);
  else snappedX = moving.x;
  if (hGuide && bestDy <= threshold) guides.push(hGuide);
  else snappedY = moving.y;

  return { x: snappedX, y: snappedY, guides };
}

const PHYSICAL_PUNCTUATION: Record<string, string> = {
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
};

export function normalizeKeyEvent(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  isMac = isMacOS(),
): string {
  const parts: string[] = [];
  const hasMod = Boolean(e.ctrlKey || e.metaKey);
  if (hasMod) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  // On US/laptop keyboards without a numpad, '+' is Shift+'='; treat Ctrl/Cmd++ the same as Ctrl/Cmd+=.
  const isShiftedPlus = hasMod && !e.altKey && e.key === '+';
  if (e.shiftKey && !isShiftedPlus) parts.push('shift');

  let key = e.key.toLowerCase();
  if (key === ' ') key = 'space';
  else if (key === '+' || e.code === 'NumpadAdd') key = '=';
  else if (e.code === 'NumpadSubtract') key = '-';
  else if (e.code && /^Numpad[0-9]$/.test(e.code)) key = e.code.slice(6);
  else if (key === '?') key = '/';
  else if (key === '{') key = '[';
  else if (key === '}') key = ']';
  else if (e.code && /^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (isMac && e.altKey && e.code && (key === 'dead' || (key.length === 1 && key > '~'))) {
    // macOS Option turns keys into symbols or dead keys (Option+C = "ç", Option+E = Dead).
    // Fall back to the physical key so Ctrl/Cmd+Alt bindings still match.
    const letter = /^Key([A-Z])$/.exec(e.code);
    if (letter) key = letter[1].toLowerCase();
    else if (PHYSICAL_PUNCTUATION[e.code]) key = PHYSICAL_PUNCTUATION[e.code];
  }

  if (['control', 'shift', 'alt', 'meta'].includes(key)) return '';
  parts.push(key);
  return parts.join('+');
}

export function formatKeybinding(combo: string, isMac = isMacOS()): string {
  if (!combo) return 'Unbound';
  if (combo === 'shift+/') return '?';
  const label = combo
    .split('+')
    .filter(Boolean)
    .map((p) => (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)))
    .join('+');
  return formatPlatformHint(label || 'Unbound', isMac);
}

export function formatCompactKeybind(combo: string, isMac = isMacOS()): string {
  if (!combo) return '';
  if (combo === 'shift+/') return '?';
  const parts = combo.toLowerCase().split('+').filter(Boolean);
  if (parts.length === 0) return '';
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  const modLabels: string[] = [];
  if (mods.includes('ctrl') || mods.includes('meta')) modLabels.push(isMac ? 'Cmd' : 'CTRL');
  if (mods.includes('alt')) modLabels.push(isMac ? 'Option' : 'ALT');
  if (mods.includes('shift')) modLabels.push('SHIFT');
  const keyMap: Record<string, string> = {
    delete: 'DEL',
    backspace: 'BKSP',
    escape: 'ESC',
    space: 'SPACE',
    arrowup: 'UP',
    arrowdown: 'DOWN',
    arrowleft: 'LEFT',
    arrowright: 'RIGHT',
    '=': '+',
  };
  const label = keyMap[key] || (key.length === 1 ? key.toUpperCase() : key.toUpperCase());
  return modLabels.length > 0 ? `${modLabels.join('+')}+${label}` : label;
}

export function computeFanOutPositions(
  count: number,
  center: Point,
  itemW: number,
  itemH: number,
  gap = 24,
): Point[] {
  if (count <= 0) return [];
  if (count === 1) {
    return [{ x: Math.round(center.x - itemW / 2), y: Math.round(center.y - itemH / 2) }];
  }
  const cols = Math.min(count, Math.max(2, Math.ceil(Math.sqrt(count))));
  const rows = Math.ceil(count / cols);
  const totalW = cols * itemW + (cols - 1) * gap;
  const totalH = rows * itemH + (rows - 1) * gap;
  const startX = center.x - totalW / 2;
  const startY = center.y - totalH / 2;
  const out: Point[] = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    out.push({
      x: Math.round(startX + c * (itemW + gap)),
      y: Math.round(startY + r * (itemH + gap)),
    });
  }
  return out;
}

export interface DblClickGateInput {
  tool: Tool;
  isEmptyTarget: boolean;
  firstClickTravelPx: number;
  secondClickTravelPx: number;
  clickDistancePx: number;
  nowMs: number;
  lastInteractionEndMs: number;
}

export function shouldAllowEmptyCanvasDblClick(input: DblClickGateInput): boolean {
  if (input.tool !== 'select') return false;
  if (!input.isEmptyTarget) return false;
  if (input.firstClickTravelPx > 4 || input.secondClickTravelPx > 4) return false;
  if (input.clickDistancePx > 8) return false;
  if (input.nowMs - input.lastInteractionEndMs < 350) return false;
  return true;
}

export function findSimilarItemIds(
  nodes: CanvasNode[],
  strokes: Stroke[],
  edges: CanvasEdge[],
  selectedIds: string[],
  mode: 'type' | 'color',
): string[] {
  const id = selectedIds[0];
  if (!id) return [];
  const node = nodes.find((n) => n.id === id);
  const stroke = strokes.find((s) => s.id === id);
  const edge = edges.find((e) => e.id === id);
  const ref = node || stroke || edge;
  if (!ref) return [];

  if (mode === 'type') {
    if (node) return nodes.filter((n) => !n.locked && n.type === node.type).map((n) => n.id);
    if (stroke) return strokes.filter((s) => !s.locked && s.tool === stroke.tool).map((s) => s.id);
    return edges.filter((e) => !e.locked).map((e) => e.id);
  }

  const colorOf = (item: CanvasNode | Stroke | CanvasEdge) =>
    (item.color || ('textColor' in item ? item.textColor : undefined))?.trim().toLowerCase();
  const color = colorOf(ref);
  if (!color) return [];
  return [...nodes, ...strokes, ...edges]
    .filter((item) => !item.locked && colorOf(item) === color)
    .map((item) => item.id);
}

export function computeBoundsForItems(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  strokes: Stroke[],
  nodeMap: Map<string, CanvasNode>,
): RectBox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x1: number, y1: number, x2: number, y2: number) => {
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
  };

  for (const n of nodes) {
    const b = getRotatedAABB(n);
    include(b.x, b.y, b.x + b.width, b.y + b.height);
  }
  for (const st of strokes) {
    const b = getStrokeBounds(st);
    include(b.x, b.y, b.x + b.width, b.y + b.height);
  }
  for (const e of edges) {
    const geom = computeEdgeGeometry(e, nodeMap);
    if (!geom) continue;
    for (let i = 0; i < geom.points.length; i += 2) {
      include(geom.points[i], geom.points[i + 1], geom.points[i], geom.points[i + 1]);
    }
  }

  if (!Number.isFinite(minX)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function cloneClipboardItems(
  payload: ClipboardPayload,
  targetCenter: Point | null,
  fallbackOffset: Point,
  idGen: (prefix: string) => string,
): { nodes: CanvasNode[]; edges: CanvasEdge[]; strokes: Stroke[]; newIds: string[] } {
  const srcNodeMap = new Map<string, CanvasNode>();
  for (const n of payload.nodes) srcNodeMap.set(n.id, n);

  const bounds = computeBoundsForItems(
    payload.nodes,
    payload.edges,
    payload.strokes,
    srcNodeMap,
  );

  let dx = fallbackOffset.x;
  let dy = fallbackOffset.y;
  if (targetCenter && bounds) {
    dx = Math.round(targetCenter.x - (bounds.x + bounds.width / 2));
    dy = Math.round(targetCenter.y - (bounds.y + bounds.height / 2));
  }

  const nodeIdMap = new Map<string, string>();
  const groupIdMap = new Map<string, string>();
  const remapGroup = (gid?: string) => {
    if (!gid) return undefined;
    let mapped = groupIdMap.get(gid);
    if (!mapped) {
      mapped = idGen('grp');
      groupIdMap.set(gid, mapped);
    }
    return mapped;
  };

  const nodes: CanvasNode[] = payload.nodes.map((n) => {
    const newId = idGen(n.type);
    nodeIdMap.set(n.id, newId);
    return {
      ...n,
      id: newId,
      x: Math.round(n.x + dx),
      y: Math.round(n.y + dy),
      locked: false,
      groupId: remapGroup(n.groupId),
    };
  });

  const strokes: Stroke[] = payload.strokes.map((st) => {
    const norm = normalizeStroke(st);
    return {
      ...norm,
      id: idGen('stroke'),
      x: Math.round((norm.x ?? 0) + dx),
      y: Math.round((norm.y ?? 0) + dy),
      points: [...norm.points],
      locked: false,
      groupId: remapGroup(norm.groupId),
    };
  });

  const edges: CanvasEdge[] = [];
  for (const e of payload.edges) {
    const fromMapped = e.fromNode ? nodeIdMap.get(e.fromNode) : undefined;
    const toMapped = e.toNode ? nodeIdMap.get(e.toNode) : undefined;
    // Preserve internal arrows (both endpoints copied) OR free-floating arrows
    if (e.fromNode && !fromMapped) continue;
    if (e.toNode && !toMapped) continue;
    edges.push({
      ...e,
      id: idGen('edge'),
      fromNode: fromMapped,
      toNode: toMapped,
      fromPoint:
        !fromMapped && e.fromPoint ? [e.fromPoint[0] + dx, e.fromPoint[1] + dy] : undefined,
      toPoint:
        !toMapped && e.toPoint ? [e.toPoint[0] + dx, e.toPoint[1] + dy] : undefined,
      locked: false,
      groupId: remapGroup(e.groupId),
    });
  }

  return {
    nodes,
    edges,
    strokes,
    newIds: [
      ...nodes.map((n) => n.id),
      ...strokes.map((s) => s.id),
      ...edges.map((e) => e.id),
    ],
  };
}

interface LayoutUnit {
  members: CanvasNode[];
  x: number;
  y: number;
  width: number;
  height: number;
}

function buildLayoutUnits(nodes: CanvasNode[]): LayoutUnit[] {
  const byGroup = new Map<string, CanvasNode[]>();
  const ungrouped: CanvasNode[] = [];
  for (const n of nodes) {
    if (n.groupId) {
      const arr = byGroup.get(n.groupId) || [];
      arr.push(n);
      byGroup.set(n.groupId, arr);
    } else {
      ungrouped.push(n);
    }
  }
  // If all selected nodes share one single groupId and there are no other items, align/distribute members directly
  if (ungrouped.length === 0 && byGroup.size === 1) {
    return nodes.map((n) => {
      const b = getRotatedAABB(n);
      return { members: [n], x: b.x, y: b.y, width: b.width, height: b.height };
    });
  }
  const units: LayoutUnit[] = [];
  for (const n of ungrouped) {
    const b = getRotatedAABB(n);
    units.push({ members: [n], x: b.x, y: b.y, width: b.width, height: b.height });
  }
  for (const members of byGroup.values()) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const m of members) {
      const b = getRotatedAABB(m);
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x + b.width > maxX) maxX = b.x + b.width;
      if (b.y + b.height > maxY) maxY = b.y + b.height;
    }
    units.push({
      members,
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    });
  }
  return units;
}

export function alignNodes(
  nodes: CanvasNode[],
  mode: AlignMode,
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const units = buildLayoutUnits(nodes);
  if (units.length < 2) return out;

  const minX = Math.min(...units.map((u) => u.x));
  const maxX = Math.max(...units.map((u) => u.x + u.width));
  const midX = (minX + maxX) / 2;
  const minY = Math.min(...units.map((u) => u.y));
  const maxY = Math.max(...units.map((u) => u.y + u.height));
  const midY = (minY + maxY) / 2;

  for (const u of units) {
    let dx = 0;
    let dy = 0;
    switch (mode) {
      case 'left':
        dx = minX - u.x;
        break;
      case 'center-h':
        dx = Math.round(midX - u.width / 2 - u.x);
        break;
      case 'right':
        dx = Math.round(maxX - u.width - u.x);
        break;
      case 'top':
        dy = minY - u.y;
        break;
      case 'center-v':
        dy = Math.round(midY - u.height / 2 - u.y);
        break;
      case 'bottom':
        dy = Math.round(maxY - u.height - u.y);
        break;
    }
    for (const m of u.members) {
      out.set(m.id, { x: Math.round(m.x + dx), y: Math.round(m.y + dy) });
    }
  }
  return out;
}

export function distributeNodes(
  nodes: CanvasNode[],
  axis: 'h' | 'v',
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const units = buildLayoutUnits(nodes);
  if (units.length < 3) return out;

  const sorted = [...units].sort((a, b) =>
    axis === 'h' ? a.x - b.x : a.y - b.y,
  );

  if (axis === 'h') {
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalW = sorted.reduce((acc, u) => acc + u.width, 0);
    const span = last.x + last.width - first.x;
    const gap = (span - totalW) / (sorted.length - 1);
    let cursor = first.x;
    for (const u of sorted) {
      const dx = Math.round(cursor - u.x);
      for (const m of u.members) out.set(m.id, { x: m.x + dx, y: m.y });
      cursor += u.width + gap;
    }
  } else {
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalH = sorted.reduce((acc, u) => acc + u.height, 0);
    const span = last.y + last.height - first.y;
    const gap = (span - totalH) / (sorted.length - 1);
    let cursor = first.y;
    for (const u of sorted) {
      const dy = Math.round(cursor - u.y);
      for (const m of u.members) out.set(m.id, { x: m.x, y: m.y + dy });
      cursor += u.height + gap;
    }
  }
  return out;
}

export function starPolygonPoints(w: number, h: number): number[] {
  const cx = w / 2;
  const cy = h / 2;
  const rxOuter = w / 2;
  const ryOuter = h / 2;
  const rxInner = w * 0.21;
  const ryInner = h * 0.21;
  const pts: number[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const rx = i % 2 === 0 ? rxOuter : rxInner;
    const ry = i % 2 === 0 ? ryOuter : ryInner;
    pts.push(cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry);
  }
  return pts;
}

export function calloutPolygonPoints(w: number, h: number): number[] {
  const bodyH = Math.max(20, h * 0.78);
  const tailX1 = Math.min(w * 0.22, 34);
  const tailX2 = Math.min(w * 0.38, 60);
  const tailTipX = Math.min(w * 0.14, 20);
  return [
    0, 0,
    w, 0,
    w, bodyH,
    tailX2, bodyH,
    tailTipX, h,
    tailX1, bodyH,
    0, bodyH,
  ];
}

function polygonPointsAttr(points: number[], offsetX: number, offsetY: number): string {
  const out: string[] = [];
  for (let i = 0; i < points.length; i += 2) {
    out.push(`${points[i] + offsetX},${points[i + 1] + offsetY}`);
  }
  return out.join(' ');
}

/** Maps a crop window drawn over the currently visible (already cropped) image back to source-image fractions. */
export function composeCropRect(
  base: { x?: number; y?: number; width?: number; height?: number } | undefined,
  sub: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number } {
  const bx = base?.x ?? 0;
  const by = base?.y ?? 0;
  const bw = base?.width ?? 1;
  const bh = base?.height ?? 1;
  return {
    x: bx + sub.x * bw,
    y: by + sub.y * bh,
    w: sub.w * bw,
    h: sub.h * bh,
  };
}

/**
 * Node frame after applying a crop, so the visible part keeps its on-screen size and
 * position instead of being stretched to the old frame. `sub` is the crop window drawn
 * over the visible image (0..1); `reset` restores the full image around the visible part.
 */
export function computeCroppedFrame(
  node: Pick<CanvasNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'cropX' | 'cropY' | 'cropWidth' | 'cropHeight'>,
  sub: { x: number; y: number; w: number; h: number },
  reset: boolean,
): { x: number; y: number; width: number; height: number } {
  const rot = node.rotation || 0;
  if (reset) {
    const cw = Math.max(0.0001, node.cropWidth ?? 1);
    const ch = Math.max(0.0001, node.cropHeight ?? 1);
    const fullW = node.width / cw;
    const fullH = node.height / ch;
    const origin = localToWorld(
      node.x, node.y, rot,
      -(node.cropX ?? 0) * fullW,
      -(node.cropY ?? 0) * fullH,
    );
    return { x: Math.round(origin.x), y: Math.round(origin.y), width: Math.round(fullW), height: Math.round(fullH) };
  }
  const origin = localToWorld(node.x, node.y, rot, sub.x * node.width, sub.y * node.height);
  return {
    x: Math.round(origin.x),
    y: Math.round(origin.y),
    width: Math.max(8, Math.round(node.width * sub.w)),
    height: Math.max(8, Math.round(node.height * sub.h)),
  };
}

/** Readable text for the OS clipboard when Slate items are copied (text, labels, links, file paths). */
export function selectionPlainText(nodes: CanvasNode[], edges: CanvasEdge[]): string {
  const parts: string[] = [];
  const ordered = [...nodes].sort((a, b) => (a.y - b.y) || (a.x - b.x));
  for (const n of ordered) {
    const value = n.type === 'link'
      ? n.url
      : n.type === 'file'
        ? n.file
        : n.type === 'app'
          ? n.label || n.appPath
          : n.type === 'board'
            ? n.label || n.boardTarget
            : n.type === 'section'
              ? undefined
              : n.text;
    const text = applyTextCase((value ?? '').trim(), n.textCase);
    if (text) parts.push(text);
  }
  for (const e of edges) {
    const label = e.label?.trim();
    if (label) parts.push(label);
  }
  return parts.join('\n');
}

export function searchExcerpt(label: string, query: string): string {
  const text = label.replace(/\s+/g, ' ');
  const hit = text.toLowerCase().indexOf(query.toLowerCase());
  const start = Math.max(0, hit - 16);
  return (start ? '…' : '') + text.slice(start, start + Math.max(64, query.length + 16));
}

/** Lowercase fuzzy score: substring beats word-start initials beats in-order letters; -1 = no match. */
export function fuzzyScore(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const idx = t.indexOf(q);
  if (idx === 0) return 1000 - t.length;
  if (idx > 0) return (/[\s\-_/.(]/.test(t[idx - 1]) ? 800 : 600) - idx;
  const initials = t.split(/[\s\-_/.()]+/).filter(Boolean).map((w) => w[0]).join('');
  if (initials.startsWith(q)) return 500 - t.length;
  let ti = 0;
  for (const ch of q) {
    if (ch === ' ') continue;
    ti = t.indexOf(ch, ti);
    if (ti < 0) return -1;
    ti++;
  }
  return 100 - t.length / 10;
}

/** Short human time like "just now", "5 min ago", "3 h ago", "2 d ago" from unix seconds. */
export function formatRelativeTime(unixSeconds: number, nowMs = Date.now()): string {
  if (!unixSeconds) return '';
  const diff = Math.max(0, Math.round(nowMs / 1000 - unixSeconds));
  if (diff < 45) return 'just now';
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  if (diff < 86400 * 30) return `${Math.round(diff / 86400)} d ago`;
  return new Date(unixSeconds * 1000).toLocaleDateString();
}

/** Keeps only selected edges whose attached endpoints are selected too, so exports never point at hidden nodes. */
export function edgesWithinSelection(
  edges: CanvasEdge[],
  selectedIds: Iterable<string>,
): CanvasEdge[] {
  const sel = new Set(selectedIds);
  return edges.filter(
    (e) =>
      sel.has(e.id) &&
      (!e.fromNode || sel.has(e.fromNode)) &&
      (!e.toNode || sel.has(e.toNode)),
  );
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function shapeTextLayout(n: CanvasNode) {
  const w = Math.max(10, n.width);
  const h = Math.max(10, n.height);
  const x = n.type === 'diamond' || n.type === 'triangle' ? w * 0.18 : n.type === 'sticky' ? 16 : 12;
  const y = n.type === 'callout' ? (n.flipY ? h * 0.22 + 8 : 8) : n.type === 'sticky' ? 16 : 10;
  return {
    text: applyTextCase(n.text || '', n.textCase),
    x, y,
    width: Math.max(16, w - 2 * x),
    height: n.type === 'callout' ? Math.max(16, h * 0.78 - 16) : Math.max(16, h - 2 * y),
    fontFamily: fontCss(n.fontFamily),
    fontSize: n.fontSize || 15,
    fontStyle: [n.fontWeight === 'bold' && 'bold', n.fontStyle === 'italic' && 'italic'].filter(Boolean).join(' ') || 'normal',
    letterSpacing: n.letterSpacing || 0,
    lineHeight: n.lineHeight || 1.35,
  };
}

export function buildSvgExport(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  strokes: Stroke[],
  nodeMap: Map<string, CanvasNode>,
  transparentBg: boolean,
  bgColor: string,
  imageData?: Map<string, string>,
  wrapSticky?: (layout: ReturnType<typeof shapeTextLayout>) => string[],
): string {
  const bounds = computeBoundsForItems(nodes, edges, strokes, nodeMap) || {
    x: 0,
    y: 0,
    width: 800,
    height: 600,
  };
  const pad = 32;
  const vx = Math.floor(bounds.x - pad);
  const vy = Math.floor(bounds.y - pad);
  const vw = Math.ceil(bounds.width + pad * 2);
  const vh = Math.ceil(bounds.height + pad * 2);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}">`,
  );
  parts.push(
    `<defs><marker id="slate-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L8,3 L0,6 Z" fill="context-stroke" /></marker><marker id="slate-arrow-start" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto-start-reverse"><path d="M0,0 L8,3 L0,6 Z" fill="context-stroke" /></marker></defs>`,
  );
  if (nodes.some((n) => n.type === 'sticky')) {
    parts.push('<defs><filter id="sticky-shadow" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-opacity="0.32" /></filter></defs>');
  }
  if (!transparentBg) {
    parts.push(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${escapeXml(bgColor)}" />`);
  }

  for (const st of strokes.filter((s) => s.tool === 'highlighter')) {
    const wpts = getStrokeWorldPoints(st);
    const d = buildSmoothSvgPath(wpts);
    if (d) {
      parts.push(
        `<path d="${d}" fill="none" stroke="${escapeXml(st.color)}" stroke-width="${st.strokeWidth}" opacity="${st.opacity}" stroke-linecap="round" stroke-linejoin="round" />`,
      );
    }
  }

  for (const n of nodes) {
    const rot = n.rotation
      ? ` transform="rotate(${n.rotation} ${n.x} ${n.y})"`
      : '';
    const sticky = n.type === 'sticky';
    const fill = n.color === 'transparent' ? 'none' : escapeXml(n.color || (sticky ? STICKY_STYLE.color : '#1b1f27'));
    const stroke = escapeXml(n.strokeColor || (sticky ? STICKY_STYLE.strokeColor : '#60a5fa'));
    const sw = n.strokeWidth ?? (sticky ? STICKY_STYLE.strokeWidth : 2);
    const dash = n.strokeStyle === 'dashed' ? ' stroke-dasharray="8 6"' : '';
    const op = n.opacity ?? 1;
    const hasFlip = Boolean(n.flipX || n.flipY);
    const flipAttr = hasFlip
      ? ` transform="translate(${n.flipX ? 2 * n.x + n.width : 0} ${n.flipY ? 2 * n.y + n.height : 0}) scale(${n.flipX ? -1 : 1} ${n.flipY ? -1 : 1})"`
      : '';

    parts.push(`<g opacity="${op}"${rot}>`);
    if (n.type === 'rect' || n.type === 'rounded-rect' || n.type === 'pill') {
      const rx =
        n.type === 'pill'
          ? Math.min(n.width, n.height) / 2
          : n.type === 'rounded-rect'
            ? 14
            : 2;
      parts.push(
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
    } else if (n.type === 'circle') {
      parts.push(
        `<ellipse cx="${n.x + n.width / 2}" cy="${n.y + n.height / 2}" rx="${n.width / 2}" ry="${n.height / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
    } else if (n.type === 'triangle') {
      parts.push(
        `<polygon points="${n.x + n.width / 2},${n.y} ${n.x + n.width},${n.y + n.height} ${n.x},${n.y + n.height}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}${flipAttr} />`,
      );
    } else if (sticky) {
      const { body, corner } = stickyPolygons(n.width, n.height);
      parts.push(
        `<g${flipAttr}>`,
        `<polygon points="${polygonPointsAttr(body, n.x, n.y)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash} filter="url(#sticky-shadow)" />`,
        `<polygon points="${polygonPointsAttr(corner, n.x, n.y)}" fill="${stroke}" opacity="0.35" />`,
        '</g>',
      );
    } else if (n.type === 'diamond') {
      parts.push(
        `<polygon points="${n.x + n.width / 2},${n.y} ${n.x + n.width},${n.y + n.height / 2} ${n.x + n.width / 2},${n.y + n.height} ${n.x},${n.y + n.height / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
    } else if (n.type === 'star') {
      parts.push(
        `<polygon points="${polygonPointsAttr(starPolygonPoints(n.width, n.height), n.x, n.y)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}${flipAttr} />`,
      );
    } else if (n.type === 'callout') {
      parts.push(
        `<polygon points="${polygonPointsAttr(calloutPolygonPoints(n.width, n.height), n.x, n.y)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}${flipAttr} />`,
      );
    } else if (n.type === 'section') {
      const title = n.text || 'Section';
      const pillW = Math.min(n.width - 20, Math.max(76, title.length * 8 + 24));
      parts.push(
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="14" fill="${n.color && n.color !== 'transparent' ? escapeXml(n.color) : 'rgba(30, 41, 59, 0.24)'}" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
      parts.push(
        `<rect x="${n.x + 10}" y="${n.y - 13}" width="${pillW}" height="26" rx="8" fill="#161a22" stroke="${stroke}" stroke-width="1.2" />`,
      );
      parts.push(
        `<text x="${n.x + 18}" y="${n.y}" fill="${escapeXml(n.textColor || '#e2e8f0')}" font-size="12.5" font-family="Segoe UI, sans-serif" font-weight="bold" dominant-baseline="middle">${escapeXml(title)}</text>`,
      );
    } else if (n.type === 'image') {
      const rad = n.cornerRadius ?? 8;
      const clipId = `img-clip-${n.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
      parts.push(
        `<defs><clipPath id="${clipId}"><rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="${rad}" /></clipPath></defs>`,
      );
      const href = n.file ? imageData?.get(n.file) : undefined;
      if (href) {
        const cropX = n.cropX ?? 0;
        const cropY = n.cropY ?? 0;
        const cropW = n.cropWidth ?? 1;
        const cropH = n.cropHeight ?? 1;
        const hasCrop = cropX !== 0 || cropY !== 0 || cropW !== 1 || cropH !== 1;
        parts.push(`<g clip-path="url(#${clipId})">`);
        if (hasFlip) parts.push(`<g${flipAttr}>`);
        if (hasCrop) {
          parts.push(
            `<svg x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" viewBox="${cropX} ${cropY} ${cropW} ${cropH}" preserveAspectRatio="none">`,
          );
          parts.push(
            `<image href="${escapeXml(href)}" x="0" y="0" width="1" height="1" preserveAspectRatio="none" />`,
          );
          parts.push(`</svg>`);
        } else {
          parts.push(
            `<image href="${escapeXml(href)}" x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" preserveAspectRatio="none" />`,
          );
        }
        if (hasFlip) parts.push(`</g>`);
        parts.push(`</g>`);
      } else {
        parts.push(
          `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="${rad}" fill="#161922" stroke="#2d3342" stroke-width="1" />`,
        );
        parts.push(
          `<text x="${n.x + n.width / 2}" y="${n.y + n.height / 2}" fill="#94a3b8" font-size="12" font-family="Segoe UI, sans-serif" text-anchor="middle" dominant-baseline="middle">${escapeXml(n.label || 'Image')}</text>`,
        );
      }
    } else if (n.type === 'app') {
      const L = computeAppTileLayout(n.width, n.height);
      parts.push(
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="${L.cornerRadius}" fill="rgba(22, 26, 34, 0.52)" stroke="rgba(148, 163, 184, 0.14)" stroke-width="${Math.max(1, L.scale)}" />`,
      );
      const iconHref = n.iconFile ? imageData?.get(n.iconFile) : undefined;
      if (iconHref) {
        const iconClip = `app-icon-${n.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
        parts.push(
          `<defs><clipPath id="${iconClip}"><rect x="${n.x + L.iconX}" y="${n.y + L.iconY}" width="${L.iconSize}" height="${L.iconSize}" rx="${L.iconRadius}" /></clipPath></defs>`,
          `<g clip-path="url(#${iconClip})"><image href="${escapeXml(iconHref)}" x="${n.x + L.iconX}" y="${n.y + L.iconY}" width="${L.iconSize}" height="${L.iconSize}" preserveAspectRatio="xMidYMid meet" /></g>`,
        );
      }
      parts.push(
        `<text x="${n.x + L.labelX + L.labelW / 2}" y="${n.y + L.labelY + L.labelH / 2}" width="${L.labelW}" fill="#f1f5f9" font-size="${L.labelFontSize}" font-family="Segoe UI, sans-serif" font-weight="bold" text-anchor="middle" dominant-baseline="middle">${escapeXml(n.label || 'App')}</text>`,
      );
    } else if (n.type === 'line') {
      parts.push(
        `<line x1="${n.x}" y1="${n.y + n.height / 2}" x2="${n.x + n.width}" y2="${n.y + n.height / 2}" stroke="${stroke}" stroke-width="${sw}"${dash} stroke-linecap="round" />`,
      );
    } else if (n.type === 'text' && n.hasBackground) {
      parts.push(
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="10" fill="${fill}" stroke="#2e3545" stroke-width="1" />`,
      );
    } else if (n.type === 'file' || n.type === 'link' || n.type === 'board') {
      parts.push(
        `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="10" fill="#171c26" stroke="#334155" stroke-width="1.2" />`,
      );
      parts.push(
        `<text x="${n.x + 14}" y="${n.y + 32}" fill="#f1f5f9" font-size="14" font-family="Segoe UI, sans-serif" font-weight="bold">${escapeXml(n.label || n.file || n.url || '')}</text>`,
      );
    }
    if (sticky && n.text) {
      const layout = shapeTextLayout(n);
      const lines = wrapSticky ? wrapSticky(layout) : layout.text.split('\n');
      const step = layout.fontSize * layout.lineHeight;
      const anchor = n.textAlign === 'left' ? 'start' : n.textAlign === 'right' ? 'end' : 'middle';
      const x = n.x + layout.x + (anchor === 'start' ? 0 : anchor === 'end' ? layout.width : layout.width / 2);
      const slack = layout.height - lines.length * step;
      const top = n.y + layout.y + (n.verticalAlign === 'top' ? 0 : n.verticalAlign === 'bottom' ? slack : slack / 2);
      const col = escapeXml(n.textColor || STICKY_STYLE.textColor);
      lines.forEach((line, i) => {
        parts.push(
          `<text x="${x}" y="${top + (i + 0.5) * step}" fill="${col}" font-size="${layout.fontSize}" font-family="${escapeXml(layout.fontFamily)}" font-weight="${escapeXml(n.fontWeight || 'normal')}" font-style="${escapeXml(n.fontStyle || 'normal')}" text-decoration="${escapeXml(n.textDecoration || 'none')}" letter-spacing="${layout.letterSpacing}" text-anchor="${anchor}" dominant-baseline="central" xml:space="preserve">${escapeXml(line)}</text>`,
        );
      });
    } else if (n.text && n.type !== 'section') {
      const fs = n.fontSize || 16;
      const col = escapeXml(n.textColor || '#f1f5f9');
      const lines = n.text.split('\n');
      const startY = n.type === 'text' ? n.y + fs + 6 : n.y + n.height / 2 - ((lines.length - 1) * fs * 0.7);
      const anchor = n.type === 'text' ? 'start' : 'middle';
      const tx = n.type === 'text' ? n.x + 8 : n.x + n.width / 2;
      lines.forEach((line, idx) => {
        parts.push(
          `<text x="${tx}" y="${startY + idx * fs * 1.4}" fill="${col}" font-size="${fs}" font-family="Segoe UI, sans-serif" text-anchor="${anchor}">${escapeXml(line)}</text>`,
        );
      });
    }
    parts.push(`</g>`);
  }

  for (const e of edges) {
    const geom = computeEdgeGeometry(e, nodeMap);
    if (!geom) continue;
    const pts = [];
    for (let i = 0; i < geom.points.length; i += 2) pts.push(`${geom.points[i]},${geom.points[i + 1]}`);
    const col = escapeXml(e.color || '#94a3b8');
    const sw = e.strokeWidth ?? 2.5;
    const dash = e.strokeStyle === 'dashed' ? ' stroke-dasharray="8 6"' : '';
    const arrowHead = e.arrowHead || 'end';
    const mStart = arrowHead === 'both' ? ' marker-start="url(#slate-arrow-start)"' : '';
    const mEnd = arrowHead !== 'none' ? ' marker-end="url(#slate-arrow)"' : '';
    parts.push(
      `<polyline points="${pts.join(' ')}" fill="none" stroke="${col}" stroke-width="${sw}"${dash}${mStart}${mEnd} stroke-linecap="round" stroke-linejoin="round" />`,
    );
    if (e.label) {
      const labelW = Math.max(44, e.label.length * 7.5 + 18);
      parts.push(
        `<rect x="${geom.mid.x - labelW / 2}" y="${geom.mid.y - 11}" width="${labelW}" height="22" rx="6" fill="#161a22" stroke="${col}" stroke-width="1" />`,
      );
      parts.push(
        `<text x="${geom.mid.x}" y="${geom.mid.y}" fill="#e2e8f0" font-size="12" font-family="Segoe UI, sans-serif" text-anchor="middle" dominant-baseline="middle">${escapeXml(e.label)}</text>`,
      );
    }
  }

  for (const st of strokes.filter((s) => s.tool !== 'highlighter')) {
    const wpts = getStrokeWorldPoints(st);
    const d = buildSmoothSvgPath(wpts);
    if (d) {
      parts.push(
        `<path d="${d}" fill="none" stroke="${escapeXml(st.color)}" stroke-width="${st.strokeWidth}" opacity="${st.opacity}" stroke-linecap="round" stroke-linejoin="round" />`,
      );
    }
  }

  parts.push(`</svg>`);
  return parts.join('\n');
}

export interface SpacingGuide {
  orientation: 'h' | 'v';
  from: number;
  to: number;
  crossPos: number;
  gapPx: number;
}

export function computeSpacingGuides(
  moving: RectBox,
  others: CanvasNode[],
  threshold: number,
): { x: number; y: number; spacingGuides: SpacingGuide[] } {
  let snappedX = moving.x;
  let snappedY = moving.y;
  const spacingGuides: SpacingGuide[] = [];

  // Horizontal equal-spacing detection (nodes sharing vertical band)
  const hSiblings = others
    .filter(
      (o) =>
        o.type !== 'section' &&
        o.y < moving.y + moving.height &&
        o.y + o.height > moving.y,
    )
    .sort((a, b) => a.x - b.x);

  if (hSiblings.length >= 2) {
    const crossY = moving.y + moving.height / 2;
    // Case 1: moving is to the right of two siblings [a, b, moving]
    for (let i = 0; i < hSiblings.length - 1; i++) {
      const a = hSiblings[i];
      const b = hSiblings[i + 1];
      const refGap = b.x - (a.x + a.width);
      if (refGap < 4) continue;
      const targetX = b.x + b.width + refGap;
      if (Math.abs(moving.x - targetX) <= threshold) {
        snappedX = targetX;
        spacingGuides.push(
          { orientation: 'h', from: a.x + a.width, to: b.x, crossPos: crossY, gapPx: Math.round(refGap) },
          { orientation: 'h', from: b.x + b.width, to: targetX, crossPos: crossY, gapPx: Math.round(refGap) },
        );
        break;
      }
      // Case 2: moving is to the left of two siblings [moving, a, b]
      const targetLeftX = a.x - refGap - moving.width;
      if (Math.abs(moving.x - targetLeftX) <= threshold) {
        snappedX = targetLeftX;
        spacingGuides.push(
          { orientation: 'h', from: targetLeftX + moving.width, to: a.x, crossPos: crossY, gapPx: Math.round(refGap) },
          { orientation: 'h', from: a.x + a.width, to: b.x, crossPos: crossY, gapPx: Math.round(refGap) },
        );
        break;
      }
      // Case 3: moving is centered between [a, moving, b]
      const avail = b.x - (a.x + a.width) - moving.width;
      if (avail >= 8) {
        const halfGap = avail / 2;
        const midX = a.x + a.width + halfGap;
        if (Math.abs(moving.x - midX) <= threshold) {
          snappedX = midX;
          spacingGuides.push(
            { orientation: 'h', from: a.x + a.width, to: midX, crossPos: crossY, gapPx: Math.round(halfGap) },
            { orientation: 'h', from: midX + moving.width, to: b.x, crossPos: crossY, gapPx: Math.round(halfGap) },
          );
          break;
        }
      }
    }
  }

  // Vertical equal-spacing detection (nodes sharing horizontal band)
  const vSiblings = others
    .filter(
      (o) =>
        o.type !== 'section' &&
        o.x < moving.x + moving.width &&
        o.x + o.width > moving.x,
    )
    .sort((a, b) => a.y - b.y);

  if (vSiblings.length >= 2) {
    const crossX = moving.x + moving.width / 2;
    for (let i = 0; i < vSiblings.length - 1; i++) {
      const a = vSiblings[i];
      const b = vSiblings[i + 1];
      const refGap = b.y - (a.y + a.height);
      if (refGap < 4) continue;
      const targetY = b.y + b.height + refGap;
      if (Math.abs(moving.y - targetY) <= threshold) {
        snappedY = targetY;
        spacingGuides.push(
          { orientation: 'v', from: a.y + a.height, to: b.y, crossPos: crossX, gapPx: Math.round(refGap) },
          { orientation: 'v', from: b.y + b.height, to: targetY, crossPos: crossX, gapPx: Math.round(refGap) },
        );
        break;
      }
      const targetTopY = a.y - refGap - moving.height;
      if (Math.abs(moving.y - targetTopY) <= threshold) {
        snappedY = targetTopY;
        spacingGuides.push(
          { orientation: 'v', from: targetTopY + moving.height, to: a.y, crossPos: crossX, gapPx: Math.round(refGap) },
          { orientation: 'v', from: a.y + a.height, to: b.y, crossPos: crossX, gapPx: Math.round(refGap) },
        );
        break;
      }
      const avail = b.y - (a.y + a.height) - moving.height;
      if (avail >= 8) {
        const halfGap = avail / 2;
        const midY = a.y + a.height + halfGap;
        if (Math.abs(moving.y - midY) <= threshold) {
          snappedY = midY;
          spacingGuides.push(
            { orientation: 'v', from: a.y + a.height, to: midY, crossPos: crossX, gapPx: Math.round(halfGap) },
            { orientation: 'v', from: midY + moving.height, to: b.y, crossPos: crossX, gapPx: Math.round(halfGap) },
          );
          break;
        }
      }
    }
  }

  return { x: snappedX, y: snappedY, spacingGuides };
}

export function computeDistanceBetween(a: RectBox, b: RectBox): SpacingGuide[] {
  const out: SpacingGuide[] = [];
  const crossY = (Math.max(a.y, b.y) + Math.min(a.y + a.height, b.y + b.height)) / 2;
  const crossX = (Math.max(a.x, b.x) + Math.min(a.x + a.width, b.x + b.width)) / 2;

  if (b.x >= a.x + a.width) {
    const gap = Math.round(b.x - (a.x + a.width));
    if (gap > 0) out.push({ orientation: 'h', from: a.x + a.width, to: b.x, crossPos: crossY, gapPx: gap });
  } else if (a.x >= b.x + b.width) {
    const gap = Math.round(a.x - (b.x + b.width));
    if (gap > 0) out.push({ orientation: 'h', from: b.x + b.width, to: a.x, crossPos: crossY, gapPx: gap });
  }

  if (b.y >= a.y + a.height) {
    const gap = Math.round(b.y - (a.y + a.height));
    if (gap > 0) out.push({ orientation: 'v', from: a.y + a.height, to: b.y, crossPos: crossX, gapPx: gap });
  } else if (a.y >= b.y + b.height) {
    const gap = Math.round(a.y - (b.y + b.height));
    if (gap > 0) out.push({ orientation: 'v', from: b.y + b.height, to: a.y, crossPos: crossX, gapPx: gap });
  }
  return out;
}

export function computeDistanceMeasurements(a: RectBox, b: RectBox) {
  const guides = computeDistanceBetween(a, b);
  if (a.x < b.x + b.width && b.x < a.x + a.width &&
      a.y < b.y + b.height && b.y < a.y + a.height) {
    const x = (Math.max(a.x, b.x) + Math.min(a.x + a.width, b.x + b.width)) / 2;
    const y = (Math.max(a.y, b.y) + Math.min(a.y + a.height, b.y + b.height)) / 2;
    const offset = (orientation: 'h' | 'v', start: number, end: number, crossPos: number) => {
      const gapPx = Math.round(Math.abs(end - start));
      if (gapPx) guides.push({ orientation, from: Math.min(start, end), to: Math.max(start, end), crossPos, gapPx });
    };
    offset('h', a.x, b.x, y);
    offset('h', a.x + a.width, b.x + b.width, y);
    offset('v', a.y, b.y, x);
    offset('v', a.y + a.height, b.y + b.height, x);
  }
  return guides.map(spacingMeasurement);
}

export function spacingMeasurement({ orientation: axis, from, to, crossPos, gapPx }: SpacingGuide) {
  const label = `${gapPx}px`;
  return axis === 'h'
    ? { axis, label, x1: from, y1: crossPos, x2: to, y2: crossPos }
    : { axis, label, x1: crossPos, y1: from, x2: crossPos, y2: to };
}

export function snapRotationAngle(deg: number, shiftKey: boolean, altKey: boolean): number {
  let norm = ((deg + 180) % 360 + 360) % 360 - 180;
  if (norm === -180) norm = 180;
  if (altKey) return Math.round(norm);
  if (shiftKey) {
    return Math.round(norm / 15) * 15;
  }
  const targets = [-135, -90, -45, 0, 45, 90, 135, 180];
  for (const t of targets) {
    if (Math.abs(norm - t) <= 6) return t;
  }
  return Math.round(norm);
}

export function tidyUpNodes(
  nodes: CanvasNode[],
  gap = 28,
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const units = buildLayoutUnits(nodes);
  if (units.length < 2) return out;

  const minX = Math.min(...units.map((u) => u.x));
  const maxX = Math.max(...units.map((u) => u.x + u.width));
  const minY = Math.min(...units.map((u) => u.y));
  const maxY = Math.max(...units.map((u) => u.y + u.height));
  const spreadX = maxX - minX;
  const spreadY = maxY - minY;

  if (spreadX > spreadY * 1.45) {
    const sorted = [...units].sort((a, b) => a.x - b.x);
    const avgCy = sorted.reduce((acc, u) => acc + u.y + u.height / 2, 0) / sorted.length;
    let cx = sorted[0].x;
    for (const u of sorted) {
      const dx = Math.round(cx - u.x);
      const dy = Math.round(avgCy - u.height / 2 - u.y);
      for (const m of u.members) out.set(m.id, { x: m.x + dx, y: m.y + dy });
      cx += u.width + gap;
    }
    return out;
  }

  if (spreadY > spreadX * 1.45) {
    const sorted = [...units].sort((a, b) => a.y - b.y);
    const avgCx = sorted.reduce((acc, u) => acc + u.x + u.width / 2, 0) / sorted.length;
    let cy = sorted[0].y;
    for (const u of sorted) {
      const dx = Math.round(avgCx - u.width / 2 - u.x);
      const dy = Math.round(cy - u.y);
      for (const m of u.members) out.set(m.id, { x: m.x + dx, y: m.y + dy });
      cy += u.height + gap;
    }
    return out;
  }

  const cols = Math.ceil(Math.sqrt(units.length));
  const sorted = [...units].sort((a, b) => a.y - b.y || a.x - b.x);
  const cellW = Math.max(...sorted.map((u) => u.width)) + gap;
  const cellH = Math.max(...sorted.map((u) => u.height)) + gap;
  sorted.forEach((u, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const dx = Math.round(minX + c * cellW - u.x);
    const dy = Math.round(minY + r * cellH - u.y);
    for (const m of u.members) out.set(m.id, { x: m.x + dx, y: m.y + dy });
  });
  return out;
}

export function getSectionChildren(section: CanvasNode, allNodes: CanvasNode[]): CanvasNode[] {
  if (section.type !== 'section') return [];
  return allNodes.filter((n) => {
    if (n.id === section.id || n.type === 'section' || n.locked) return false;
    const cx = n.x + n.width / 2;
    const cy = n.y + n.height / 2;
    return (
      cx >= section.x &&
      cx <= section.x + section.width &&
      cy >= section.y &&
      cy <= section.y + section.height
    );
  });
}

export function extractDocumentColors(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  strokes: Stroke[],
): string[] {
  const seen = new Set<string>();
  const add = (c?: string) => {
    if (!c || c === 'transparent' || c === 'none') return;
    if (/^#[0-9a-fA-F]{3,6}$/.test(c)) seen.add(c.toLowerCase());
  };
  for (const n of nodes) {
    add(n.color);
    add(n.strokeColor);
    add(n.textColor);
  }
  for (const e of edges) add(e.color);
  for (const s of strokes) add(s.color);
  return Array.from(seen).slice(0, 10);
}

export function computeQuickFlowTarget(
  source: CanvasNode,
  side: Exclude<AnchorSide, 'auto'>,
  gap = 88,
): { x: number; y: number; oppositeSide: Exclude<AnchorSide, 'auto'> } {
  switch (side) {
    case 'right':
      return { x: Math.round(source.x + source.width + gap), y: Math.round(source.y), oppositeSide: 'left' };
    case 'left':
      return { x: Math.round(source.x - source.width - gap), y: Math.round(source.y), oppositeSide: 'right' };
    case 'bottom':
      return { x: Math.round(source.x), y: Math.round(source.y + source.height + gap), oppositeSide: 'top' };
    case 'top':
      return { x: Math.round(source.x), y: Math.round(source.y - source.height - gap), oppositeSide: 'bottom' };
  }
}

export function extractFirstUrl(text?: string): string | null {
  if (!text) return null;
  const m = text.match(/https?:\/\/[^\s)]+/);
  return m ? m[0] : null;
}

export function applyTextCase(text: string, mode?: 'normal' | 'upper' | 'title'): string {
  if (!mode || mode === 'normal') return text;
  if (mode === 'upper') return text.toUpperCase();
  return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function cycleListFormat(text: string): string {
  const lines = text.split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const allBullet = nonEmpty.length > 0 && nonEmpty.every((l) => /^\s*•\s/.test(l));
  const allNumbered = nonEmpty.length > 0 && nonEmpty.every((l) => /^\s*\d+\.\s/.test(l));
  const allChecklist = nonEmpty.length > 0 && nonEmpty.every((l) => /^\s*[☐☑]\s/.test(l));

  if (allBullet) {
    let idx = 1;
    return lines
      .map((l) => (l.trim() ? l.replace(/^(\s*)•\s+/, `$1${idx++}. `) : l))
      .join('\n');
  }
  if (allNumbered) {
    return lines
      .map((l) => (l.trim() ? l.replace(/^(\s*)\d+\.\s+/, '$1☐ ') : l))
      .join('\n');
  }
  if (allChecklist) {
    return lines.map((l) => l.replace(/^(\s*)[☐☑]\s+/, '$1')).join('\n');
  }
  return lines
    .map((l) => (l.trim() ? l.replace(/^(\s*)(?:[-*•☐☑]|\d+\.)\s+/, '$1').replace(/^(\s*)/, '$1• ') : l))
    .join('\n');
}

/** Auto-converts markdown list & checkbox prefixes at line starts while typing. */
export function formatAutoListPrefix(text: string): string {
  return text
    .replace(/(^|\n)(\s*)\[ ?\] /g, '$1$2☐ ')
    .replace(/(^|\n)(\s*)\[[xX]\] /g, '$1$2☑ ')
    .replace(/(^|\n)(\s*)[-*] /g, '$1$2• ');
}

/** Toggles a checklist item (`☐ <-> ☑`) on the given 0-based line index. Returns null if not a checklist line. */
export function toggleChecklistLine(text: string, lineIndex: number): string | null {
  const lines = text.split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return null;
  const line = lines[lineIndex];
  const match = line.match(/^(\s*)([☐☑])(\s.*)$/);
  if (!match) return null;
  lines[lineIndex] = `${match[1]}${match[2] === '☐' ? '☑' : '☐'}${match[3]}`;
  return lines.join('\n');
}

let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!measureCtx) {
    const c = document.createElement('canvas');
    measureCtx = c.getContext('2d');
  }
  return measureCtx;
}

export function measureTightTextHeight(
  text: string,
  width: number,
  fontSize: number,
  fontCss: string,
  lineHeight = 1.4,
  letterSpacing = 0,
  hasBackground = false,
  fontWeight: 'normal' | 'bold' = 'normal',
  fontStyle: 'normal' | 'italic' = 'normal',
): number {
  const padX = hasBackground ? 12 : 4;
  const padY = hasBackground ? 10 : 4;
  const innerW = Math.max(24, width - padX * 2);
  const display = text || 'Type here...';
  const paragraphs = display.split('\n');
  const ctx = getMeasureCtx();
  let totalLines = 0;

  if (ctx) {
    ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontCss}`;
    for (const para of paragraphs) {
      if (!para) {
        totalLines += 1;
        continue;
      }
      const words = para.split(' ');
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        const w = ctx.measureText(test).width + Math.max(0, test.length - 1) * letterSpacing;
        if (w <= innerW || !current) {
          current = test;
        } else {
          totalLines += 1;
          current = word;
        }
      }
      totalLines += 1;
    }
  } else {
    const charW = Math.max(5, fontSize * 0.56 + letterSpacing);
    for (const para of paragraphs) {
      if (!para) {
        totalLines += 1;
      } else {
        totalLines += Math.max(1, Math.ceil((para.length * charW) / innerW));
      }
    }
  }

  return Math.max(
    Math.ceil(fontSize * lineHeight + padY * 2),
    Math.ceil(totalLines * fontSize * lineHeight + padY * 2),
  );
}

export type TransformHandleId =
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w'
  | 'rotate';

export interface TransformSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  fontSize?: number;
  cardScale?: number;
}

export interface AnchoredResizeOptions {
  mode: 'box' | 'text' | 'card' | 'app';
  keepRatio?: boolean;
  fromCenter?: boolean;
  minWidth?: number;
  minHeight?: number;
  node?: CanvasNode;
  fontCss?: string;
}

export interface AnchoredResizeResult {
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize?: number;
  cardScale?: number;
}

export function computeAnchoredResize(
  snap: TransformSnapshot,
  handle: Exclude<TransformHandleId, 'rotate'>,
  worldPointer: Point,
  opts: AnchoredResizeOptions,
): AnchoredResizeResult {
  const localP = worldToLocal(snap.x, snap.y, snap.rotation, worldPointer.x, worldPointer.y);
  const W = Math.max(1, snap.width);
  const H = Math.max(1, snap.height);

  const isLeft = handle === 'nw' || handle === 'w' || handle === 'sw';
  const isRight = handle === 'ne' || handle === 'e' || handle === 'se';
  const isTop = handle === 'nw' || handle === 'n' || handle === 'ne';
  const isBottom = handle === 'sw' || handle === 's' || handle === 'se';
  const isCorner = (isLeft || isRight) && (isTop || isBottom);
  const fromCenter = Boolean(opts.fromCenter);

  const rawW = fromCenter
    ? isLeft
      ? (W / 2 - localP.x) * 2
      : isRight
        ? (localP.x - W / 2) * 2
        : W
    : isLeft
      ? W - localP.x
      : isRight
        ? localP.x
        : W;
  const rawH = fromCenter
    ? isTop
      ? (H / 2 - localP.y) * 2
      : isBottom
        ? (localP.y - H / 2) * 2
        : H
    : isTop
      ? H - localP.y
      : isBottom
        ? localP.y
        : H;

  let newW = W;
  let newH = H;
  let nextFont: number | undefined = snap.fontSize;
  let nextCardScale: number | undefined = snap.cardScale;

  const diagRatio = Math.max(0.05, (rawW * W + rawH * H) / (W * W + H * H));

  if (opts.mode === 'text' && opts.node) {
    const curFont = snap.fontSize || opts.node.fontSize || 16;
    const lh = opts.node.lineHeight || 1.4;
    const ls = opts.node.letterSpacing || 0;
    const hasBg = Boolean(opts.node.hasBackground);
    const displayText = applyTextCase(opts.node.text || '', opts.node.textCase);
    const fontCss = opts.fontCss || 'Segoe UI, Inter, system-ui, sans-serif';

    if (isCorner) {
      const safeRatio = Math.max(0.1, diagRatio);
      nextFont = Math.max(8, Number((curFont * safeRatio).toFixed(2)));
      const actualRatio = nextFont / curFont;
      newW = Math.max(48, Math.round(W * actualRatio));
      newH = measureTightTextHeight(
        displayText,
        newW + 1,
        nextFont,
        fontCss,
        lh,
        ls,
        hasBg,
        opts.node.fontWeight,
        opts.node.fontStyle,
      );
    } else {
      newW = Math.max(48, Math.round(rawW));
      nextFont = curFont;
      newH = measureTightTextHeight(
        displayText,
        newW,
        curFont,
        fontCss,
        lh,
        ls,
        hasBg,
        opts.node.fontWeight,
        opts.node.fontStyle,
      );
    }
  } else if (opts.mode === 'card' && opts.node) {
    const curScale = snap.cardScale || opts.node.cardScale || 1;
    const baseH = opts.node.type === 'file' ? 122 : 114;
    if (isCorner) {
      nextCardScale = Math.max(0.5, Number((curScale * diagRatio).toFixed(3)));
      const actualRatio = nextCardScale / curScale;
      newW = Math.max(Math.round(220 * nextCardScale), Math.round(W * actualRatio));
      newH = Math.round(baseH * nextCardScale);
    } else {
      const minW = Math.round(220 * curScale);
      newW = Math.max(minW, Math.round(rawW));
      newH = Math.round(baseH * curScale);
      nextCardScale = curScale;
    }
  } else if (opts.mode === 'app' && opts.node) {
    const curScale = snap.cardScale || opts.node.cardScale || 1;
    const isCard = opts.node.appStyle === 'card';
    if (isCard) {
      const baseH = 114;
      if (isCorner) {
        nextCardScale = Math.max(0.5, Number((curScale * diagRatio).toFixed(3)));
        const actualRatio = nextCardScale / curScale;
        newW = Math.max(Math.round(220 * nextCardScale), Math.round(W * actualRatio));
        newH = Math.round(baseH * nextCardScale);
      } else {
        const minW = Math.round(220 * curScale);
        newW = Math.max(minW, Math.round(rawW));
        newH = Math.round(baseH * curScale);
        nextCardScale = curScale;
      }
    } else {
      const baseW = 108;
      const baseH = 124;
      nextCardScale = Math.max(0.35, Number((curScale * diagRatio).toFixed(3)));
      newW = Math.round(baseW * nextCardScale);
      newH = Math.round(baseH * nextCardScale);
    }
  } else {
    const minW = opts.minWidth ?? 24;
    const minH = opts.minHeight ?? 16;
    if (isCorner && opts.keepRatio) {
      const minScale = Math.max(minW / W, minH / H);
      const scale = Math.max(minScale, diagRatio);
      newW = Math.max(minW, Math.round(W * scale));
      newH = Math.max(minH, Math.round(H * scale));
    } else {
      newW = isLeft || isRight ? Math.max(minW, Math.round(rawW)) : W;
      newH = isTop || isBottom ? Math.max(minH, Math.round(rawH)) : H;
    }
  }

  const newMinX = fromCenter ? (W - newW) / 2 : isLeft ? W - newW : 0;
  const newMinY = fromCenter ? (H - newH) / 2 : isTop ? H - newH : 0;
  const worldOrigin = localToWorld(snap.x, snap.y, snap.rotation, newMinX, newMinY);

  return {
    x: Number(worldOrigin.x.toFixed(2)),
    y: Number(worldOrigin.y.toFixed(2)),
    width: newW,
    height: newH,
    fontSize: nextFont,
    cardScale: nextCardScale,
  };
}

export function computeCenterLockedRotation(
  snap: TransformSnapshot,
  startPointerWorld: Point,
  currentPointerWorld: Point,
  shiftKey: boolean,
  altKey: boolean,
): { x: number; y: number; rotation: number } {
  const hw = snap.width / 2;
  const hh = snap.height / 2;
  const center = localToWorld(snap.x, snap.y, snap.rotation, hw, hh);

  const startAngle = Math.atan2(startPointerWorld.y - center.y, startPointerWorld.x - center.x);
  const curAngle = Math.atan2(currentPointerWorld.y - center.y, currentPointerWorld.x - center.x);
  const deltaDeg = ((curAngle - startAngle) * 180) / Math.PI;
  const newRot = snapRotationAngle(snap.rotation + deltaDeg, shiftKey, altKey);

  const rad = (newRot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const newX = center.x - (hw * cos - hh * sin);
  const newY = center.y - (hw * sin + hh * cos);

  return {
    x: Number(newX.toFixed(2)),
    y: Number(newY.toFixed(2)),
    rotation: newRot,
  };
}

// =====================================================================
// V9 Spatial Viewport Culling, In-Board Find, Section Fit & Edge Flip
// =====================================================================

export function computeViewportWorldBox(
  viewport: { x: number; y: number; scale: number },
  stageWidth: number,
  stageHeight: number,
  screenMarginPx = 220,
): RectBox {
  const s = Math.max(0.05, viewport.scale);
  const wx0 = (-screenMarginPx - viewport.x) / s;
  const wy0 = (-screenMarginPx - viewport.y) / s;
  const wx1 = (stageWidth + screenMarginPx - viewport.x) / s;
  const wy1 = (stageHeight + screenMarginPx - viewport.y) / s;
  return {
    x: wx0,
    y: wy0,
    width: Math.max(1, wx1 - wx0),
    height: Math.max(1, wy1 - wy0),
  };
}

// Geometry objects are immutable and replaced when the endpoints change.
const edgeBoundsCache = new WeakMap<ComputedEdge, RectBox>();
function edgeBounds(geom: ComputedEdge): RectBox {
  const cached = edgeBoundsCache.get(geom);
  if (cached) return cached;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < geom.points.length; i += 2) {
    minX = Math.min(minX, geom.points[i]);
    maxX = Math.max(maxX, geom.points[i]);
    minY = Math.min(minY, geom.points[i + 1]);
    maxY = Math.max(maxY, geom.points[i + 1]);
  }
  const bounds = { x: minX - 12, y: minY - 12, width: maxX - minX + 24, height: maxY - minY + 24 };
  edgeBoundsCache.set(geom, bounds);
  return bounds;
}

export function filterVisibleBoardItems(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  strokes: Stroke[],
  nodeMap: Map<string, CanvasNode>,
  viewBox: RectBox,
  alwaysVisibleIds: Set<string>,
  geometries?: ReadonlyMap<string, ComputedEdge | null>,
): { nodes: CanvasNode[]; edges: CanvasEdge[]; strokes: Stroke[] } {
  const visibleNodeIds = new Set<string>();
  const visNodes: CanvasNode[] = [];
  for (const n of nodes) {
    if (alwaysVisibleIds.has(n.id) || rectsIntersect(getRotatedAABB(n), viewBox)) {
      visNodes.push(n);
      visibleNodeIds.add(n.id);
    }
  }

  const visStrokes: Stroke[] = [];
  for (const st of strokes) {
    if (alwaysVisibleIds.has(st.id) || rectsIntersect(getStrokeBounds(st), viewBox)) {
      visStrokes.push(st);
    }
  }

  const visEdges: CanvasEdge[] = [];
  for (const e of edges) {
    if (
      alwaysVisibleIds.has(e.id) ||
      (e.fromNode && visibleNodeIds.has(e.fromNode)) ||
      (e.toNode && visibleNodeIds.has(e.toNode))
    ) {
      visEdges.push(e);
      continue;
    }
    const geom = geometries ? geometries.get(e.id) : computeEdgeGeometry(e, nodeMap);
    if (geom && rectsIntersect(edgeBounds(geom), viewBox)) visEdges.push(e);
  }

  return { nodes: visNodes, edges: visEdges, strokes: visStrokes };
}

export interface InBoardMatch {
  id: string;
  kind: 'node' | 'edge';
  center: Point;
  label: string;
}

export function findInBoardItems(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  nodeMap: Map<string, CanvasNode>,
  query: string,
): InBoardMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: InBoardMatch[] = [];

  for (const n of nodes) {
    const haystack = [n.text, n.label, n.url, n.file, n.appPath, n.boardTarget]
      .filter((v): v is string => typeof v === 'string' && v.length > 0)
      .join(' ')
      .toLowerCase();
    if (haystack.includes(q)) {
      matches.push({
        id: n.id,
        kind: 'node',
        center: getNodeCenter(n),
        label: (n.text || n.label || n.url || n.file || n.type).slice(0, 48),
      });
    }
  }

  for (const e of edges) {
    if (typeof e.label === 'string' && e.label.toLowerCase().includes(q)) {
      const geom = computeEdgeGeometry(e, nodeMap);
      if (geom) {
        matches.push({
          id: e.id,
          kind: 'edge',
          center: geom.mid,
          label: e.label.slice(0, 48),
        });
      }
    }
  }

  return matches;
}

export function computeSectionFitBounds(
  section: CanvasNode,
  allNodes: CanvasNode[],
  pad = 28,
): RectBox | null {
  const children = getSectionChildren(section, allNodes);
  if (children.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of children) {
    const b = getRotatedAABB(c);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  return {
    x: Math.round(minX - pad),
    y: Math.round(minY - pad - 14),
    width: Math.max(160, Math.round(maxX - minX + pad * 2)),
    height: Math.max(120, Math.round(maxY - minY + pad * 2 + 14)),
  };
}

export function swapEdgeEndpoints(edge: CanvasEdge): Partial<CanvasEdge> {
  return {
    fromNode: edge.toNode,
    fromSide: edge.toSide,
    fromPoint: edge.toPoint ? ([...edge.toPoint] as [number, number]) : undefined,
    toNode: edge.fromNode,
    toSide: edge.fromSide,
    toPoint: edge.fromPoint ? ([...edge.fromPoint] as [number, number]) : undefined,
  };
}

// =====================================================================
// V10 Resize-Time Smart Alignment, App Launcher Layout, Match Size,
// Shift Straight Lines, Section Subtree & Keyboard Cycling
// =====================================================================

export interface AppTileLayout {
  scale: number;
  cornerRadius: number;
  iconSize: number;
  iconX: number;
  iconY: number;
  iconRadius: number;
  fallbackFontSize: number;
  labelX: number;
  labelY: number;
  labelW: number;
  labelH: number;
  labelFontSize: number;
  launchX: number;
  launchY: number;
  launchRadius: number;
  launchFontSize: number;
}

export interface AppCardLayout {
  scale: number;
  cornerRadius: number;
  pad: number;
  iconSize: number;
  iconX: number;
  iconY: number;
  iconRadius: number;
  fallbackFontSize: number;
  textX: number;
  textW: number;
  titleY: number;
  titleH: number;
  titleFontSize: number;
  pathY: number;
  pathH: number;
  pathFontSize: number;
  btnY: number;
  btnH: number;
  btnRadius: number;
  btnFontSize: number;
  launchX: number;
  launchW: number;
  revX: number;
  revW: number;
}

export function computeAppTileLayout(width: number, height: number): AppTileLayout {
  const w = Math.max(36, width);
  const h = Math.max(42, height);
  const scale = Math.min(w / 108, h / 124);
  const padTop = Math.max(4, Math.round(h * 0.08));
  const padSide = Math.max(4, Math.round(w * 0.10));
  const padBottom = Math.max(3, Math.round(h * 0.04));
  const gap = Math.max(2, Math.round(h * 0.03));
  const labelH = Math.max(12, Math.round(h * 0.19));

  const availW = Math.max(14, w - padSide * 2);
  const availH = Math.max(14, h - padTop - labelH - padBottom - gap);
  const iconSize = Math.floor(Math.min(availW, availH));
  const iconX = Number(((w - iconSize) / 2).toFixed(2));
  const iconY = Number((padTop + (availH - iconSize) / 2).toFixed(2));

  const labelPadX = Math.max(3, Math.round(w * 0.06));
  const labelW = Math.max(16, w - labelPadX * 2);
  const labelY = Number((h - padBottom - labelH).toFixed(2));
  const labelFontSize = Math.max(7, Number((12 * scale).toFixed(1)));

  const launchRadius = Math.max(5, Math.min(20, Number((9 * scale).toFixed(1))));
  const launchMargin = Math.max(3, Math.round(5 * scale));
  const launchX = Number((w - launchMargin - launchRadius * 2).toFixed(2));
  const launchY = launchMargin;

  return {
    scale,
    cornerRadius: Math.max(6, Number((16 * scale).toFixed(1))),
    iconSize,
    iconX,
    iconY,
    iconRadius: Math.max(4, Number((iconSize * 0.22).toFixed(1))),
    fallbackFontSize: Math.max(8, Number((iconSize * 0.34).toFixed(1))),
    labelX: labelPadX,
    labelY,
    labelW,
    labelH,
    labelFontSize,
    launchX,
    launchY,
    launchRadius,
    launchFontSize: Math.max(6, Number((launchRadius * 0.92).toFixed(1))),
  };
}

export function computeAppCardLayout(width: number, height: number): AppCardLayout {
  const w = Math.max(120, width);
  const h = Math.max(64, height);
  const scale = Math.max(0.45, Math.min(h / 114, w / 220));
  const pad = Math.max(6, Math.round(14 * scale));
  const btnH = Math.max(14, Math.round(24 * scale));
  const btnY = Number((h - pad - btnH).toFixed(2));
  const topAreaH = Math.max(20, btnY - pad - Math.max(4, Math.round(8 * scale)));

  const iconSize = Math.max(18, Math.min(Math.round(44 * scale), Math.floor(topAreaH)));
  const iconX = pad;
  const iconY = Number((pad + (topAreaH - iconSize) / 2).toFixed(2));

  const textGap = Math.max(6, Math.round(12 * scale));
  const textX = iconX + iconSize + textGap;
  const textW = Math.max(24, w - textX - pad);
  const titleFontSize = Math.max(8, Number((14 * scale).toFixed(1)));
  const pathFontSize = Math.max(7, Number((10.5 * scale).toFixed(1)));
  const titleH = Math.max(12, Math.round(titleFontSize * 1.45));
  const pathH = Math.max(10, Math.round(pathFontSize * 1.45));
  const textBlockH = titleH + pathH + Math.max(1, Math.round(2 * scale));
  const titleY = Number((pad + Math.max(0, (topAreaH - textBlockH) / 2)).toFixed(2));
  const pathY = Number((titleY + titleH + Math.max(1, Math.round(2 * scale))).toFixed(2));

  const btnGap = Math.max(4, Math.round(8 * scale));
  const availBtnW = Math.max(48, w - pad * 2);
  const desiredLaunchW = Math.round(78 * scale);
  const desiredRevW = Math.round(92 * scale);
  const totalDesired = desiredLaunchW + desiredRevW + btnGap;
  const btnShrink = totalDesired > availBtnW ? (availBtnW - btnGap) / (desiredLaunchW + desiredRevW) : 1;
  const launchW = Math.max(24, Math.floor(desiredLaunchW * btnShrink));
  const revW = Math.max(24, Math.floor(desiredRevW * btnShrink));

  return {
    scale,
    cornerRadius: Math.max(5, Number((12 * scale).toFixed(1))),
    pad,
    iconSize,
    iconX,
    iconY,
    iconRadius: Math.max(4, Number((10 * scale).toFixed(1))),
    fallbackFontSize: Math.max(8, Number((iconSize * 0.36).toFixed(1))),
    textX,
    textW,
    titleY,
    titleH,
    titleFontSize,
    pathY,
    pathH,
    pathFontSize,
    btnY,
    btnH,
    btnRadius: Math.max(3, Number((6 * scale).toFixed(1))),
    btnFontSize: Math.max(7, Number((11 * scale).toFixed(1))),
    launchX: pad,
    launchW,
    revX: pad + launchW + btnGap,
    revW,
  };
}

export interface DimensionMatchGuide {
  axis: 'w' | 'h';
  value: number;
  targetBox: RectBox;
  matchBox: RectBox;
}

export interface ResizeSnapResult {
  box: RectBox;
  guides: AlignmentGuide[];
  dimMatches: DimensionMatchGuide[];
}

export function computeResizeSnap(
  box: RectBox,
  handle: Exclude<TransformHandleId, 'rotate'>,
  others: CanvasNode[],
  threshold: number,
  opts?: {
    fromCenter?: boolean;
    keepRatio?: boolean;
    minWidth?: number;
    minHeight?: number;
  },
): ResizeSnapResult {
  if (others.length === 0 || threshold <= 0) {
    return { box, guides: [], dimMatches: [] };
  }
  const fromCenter = Boolean(opts?.fromCenter);
  const minW = opts?.minWidth ?? 24;
  const minH = opts?.minHeight ?? 16;

  const isLeft = handle === 'nw' || handle === 'w' || handle === 'sw';
  const isRight = handle === 'ne' || handle === 'e' || handle === 'se';
  const isTop = handle === 'nw' || handle === 'n' || handle === 'ne';
  const isBottom = handle === 'sw' || handle === 's' || handle === 'se';

  let { x, y, width, height } = box;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const anchorRight = x + width;
  const anchorBottom = y + height;

  const guides: AlignmentGuide[] = [];
  const dimMatches: DimensionMatchGuide[] = [];
  const otherBoxes = others.map((o) => getRotatedAABB(o));

  // 1. Horizontal edge / width snap
  if (isLeft || isRight) {
    let bestEdgeDist = threshold + 1;
    let bestEdgePos = 0;
    let bestEdgeBox: RectBox | null = null;
    const movingEdgeX = isLeft ? x : x + width;

    let bestDimDist = threshold + 1;
    let bestDimBox: RectBox | null = null;
    let bestDimW = width;

    for (let i = 0; i < otherBoxes.length; i++) {
      const ob = otherBoxes[i];
      const d0 = Math.abs(movingEdgeX - ob.x);
      if (d0 < bestEdgeDist) {
        bestEdgeDist = d0;
        bestEdgePos = ob.x;
        bestEdgeBox = ob;
      }
      const midX = ob.x + ob.width / 2;
      const d1 = Math.abs(movingEdgeX - midX);
      if (d1 < bestEdgeDist) {
        bestEdgeDist = d1;
        bestEdgePos = midX;
        bestEdgeBox = ob;
      }
      const rightX = ob.x + ob.width;
      const d2 = Math.abs(movingEdgeX - rightX);
      if (d2 < bestEdgeDist) {
        bestEdgeDist = d2;
        bestEdgePos = rightX;
        bestEdgeBox = ob;
      }
      const dw = Math.abs(width - ob.width);
      if (dw < bestDimDist) {
        bestDimDist = dw;
        bestDimW = ob.width;
        bestDimBox = ob;
      }
    }

    if (bestEdgeBox && bestEdgeDist <= threshold && bestEdgeDist <= bestDimDist) {
      if (fromCenter) {
        const nextW = Math.max(minW, Math.round(Math.abs(bestEdgePos - cx) * 2));
        x = cx - nextW / 2;
        width = nextW;
      } else if (isLeft) {
        const nextW = Math.max(minW, Math.round(anchorRight - bestEdgePos));
        x = anchorRight - nextW;
        width = nextW;
      } else {
        width = Math.max(minW, Math.round(bestEdgePos - x));
      }
      guides.push({
        orientation: 'v',
        pos: bestEdgePos,
        start: Math.min(y, bestEdgeBox.y) - 16,
        end: Math.max(y + height, bestEdgeBox.y + bestEdgeBox.height) + 16,
      });
    } else if (bestDimBox && bestDimDist <= threshold) {
      const nextW = Math.max(minW, Math.round(bestDimW));
      if (fromCenter) {
        x = cx - nextW / 2;
      } else if (isLeft) {
        x = anchorRight - nextW;
      }
      width = nextW;
      dimMatches.push({
        axis: 'w',
        value: Math.round(width),
        targetBox: { x, y, width, height },
        matchBox: bestDimBox,
      });
    }
  }

  // 2. Vertical edge / height snap
  if (isTop || isBottom) {
    let bestEdgeDist = threshold + 1;
    let bestEdgePos = 0;
    let bestEdgeBox: RectBox | null = null;
    const movingEdgeY = isTop ? y : y + height;

    let bestDimDist = threshold + 1;
    let bestDimBox: RectBox | null = null;
    let bestDimH = height;

    for (let i = 0; i < otherBoxes.length; i++) {
      const ob = otherBoxes[i];
      const d0 = Math.abs(movingEdgeY - ob.y);
      if (d0 < bestEdgeDist) {
        bestEdgeDist = d0;
        bestEdgePos = ob.y;
        bestEdgeBox = ob;
      }
      const midY = ob.y + ob.height / 2;
      const d1 = Math.abs(movingEdgeY - midY);
      if (d1 < bestEdgeDist) {
        bestEdgeDist = d1;
        bestEdgePos = midY;
        bestEdgeBox = ob;
      }
      const botY = ob.y + ob.height;
      const d2 = Math.abs(movingEdgeY - botY);
      if (d2 < bestEdgeDist) {
        bestEdgeDist = d2;
        bestEdgePos = botY;
        bestEdgeBox = ob;
      }
      const dh = Math.abs(height - ob.height);
      if (dh < bestDimDist) {
        bestDimDist = dh;
        bestDimH = ob.height;
        bestDimBox = ob;
      }
    }

    if (bestEdgeBox && bestEdgeDist <= threshold && bestEdgeDist <= bestDimDist) {
      if (fromCenter) {
        const nextH = Math.max(minH, Math.round(Math.abs(bestEdgePos - cy) * 2));
        y = cy - nextH / 2;
        height = nextH;
      } else if (isTop) {
        const nextH = Math.max(minH, Math.round(anchorBottom - bestEdgePos));
        y = anchorBottom - nextH;
        height = nextH;
      } else {
        height = Math.max(minH, Math.round(bestEdgePos - y));
      }
      guides.push({
        orientation: 'h',
        pos: bestEdgePos,
        start: Math.min(x, bestEdgeBox.x) - 16,
        end: Math.max(x + width, bestEdgeBox.x + bestEdgeBox.width) + 16,
      });
    } else if (bestDimBox && bestDimDist <= threshold) {
      const nextH = Math.max(minH, Math.round(bestDimH));
      if (fromCenter) {
        y = cy - nextH / 2;
      } else if (isTop) {
        y = anchorBottom - nextH;
      }
      height = nextH;
      dimMatches.push({
        axis: 'h',
        value: Math.round(height),
        targetBox: { x, y, width, height },
        matchBox: bestDimBox,
      });
    }
  }

  // If aspect-ratio locked (images, multi-select, text/card/app corners), never distort!
  // Re-derive the secondary dimension from the original box aspect ratio around the anchor.
  const isCorner = (isLeft || isRight) && (isTop || isBottom);
  if (opts?.keepRatio && isCorner && box.height > 0 && box.width > 0) {
    const aspect = box.width / box.height;
    const xChanged = width !== box.width;
    const yChanged = height !== box.height;
    if (xChanged && !yChanged) {
      const nextH = Math.max(minH, Math.round(width / aspect));
      if (fromCenter) y = cy - nextH / 2;
      else if (isTop) y = anchorBottom - nextH;
      height = nextH;
    } else if (yChanged && !xChanged) {
      const nextW = Math.max(minW, Math.round(height * aspect));
      if (fromCenter) x = cx - nextW / 2;
      else if (isLeft) x = anchorRight - nextW;
      width = nextW;
    } else if (xChanged && yChanged) {
      // Keep the closer axis snap, drop the conflicting one so aspect stays exact
      const dx = Math.abs(width - box.width);
      const dy = Math.abs(height - box.height);
      if (dx <= dy) {
        const nextH = Math.max(minH, Math.round(width / aspect));
        if (fromCenter) y = cy - nextH / 2;
        else if (isTop) y = anchorBottom - nextH;
        height = nextH;
        for (let i = guides.length - 1; i >= 0; i--) {
          if (guides[i].orientation === 'h') guides.splice(i, 1);
        }
        for (let i = dimMatches.length - 1; i >= 0; i--) {
          if (dimMatches[i].axis === 'h') dimMatches.splice(i, 1);
        }
      } else {
        const nextW = Math.max(minW, Math.round(height * aspect));
        if (fromCenter) x = cx - nextW / 2;
        else if (isLeft) x = anchorRight - nextW;
        width = nextW;
        for (let i = guides.length - 1; i >= 0; i--) {
          if (guides[i].orientation === 'v') guides.splice(i, 1);
        }
        for (let i = dimMatches.length - 1; i >= 0; i--) {
          if (dimMatches[i].axis === 'w') dimMatches.splice(i, 1);
        }
      }
    }
  }

  // Keep targetBox synced on any dimMatches if both axes updated
  for (const dm of dimMatches) {
    dm.targetBox = { x, y, width, height };
  }

  return {
    box: {
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      width,
      height,
    },
    guides,
    dimMatches,
  };
}

export function matchNodesSize(
  selectedNodes: CanvasNode[],
  mode: 'width' | 'height' | 'both',
): Map<string, Partial<CanvasNode>> {
  const patches = new Map<string, Partial<CanvasNode>>();
  const unlocked = selectedNodes.filter((n) => !n.locked);
  if (unlocked.length < 2) return patches;

  const ref = unlocked[0];
  const refW = Math.max(24, Math.round(ref.width));
  const refH = Math.max(16, Math.round(ref.height));

  for (let i = 1; i < unlocked.length; i++) {
    const n = unlocked[i];
    const nextW = mode === 'width' || mode === 'both' ? refW : n.width;
    const nextH = mode === 'height' || mode === 'both' ? refH : n.height;
    const patch: Partial<CanvasNode> = {};
    if (nextW !== n.width) patch.width = nextW;
    if (nextH !== n.height) patch.height = nextH;

    if (n.type === 'app' || n.type === 'file' || n.type === 'link' || n.type === 'board') {
      const baseW = n.type === 'app' && (n.appStyle || 'tile') === 'tile' ? 108 : 220;
      const baseH =
        n.type === 'app' && (n.appStyle || 'tile') === 'tile'
          ? 124
          : n.type === 'file'
            ? 122
            : 114;
      const nextScale = Math.max(
        0.35,
        Number(Math.min(nextW / baseW, nextH / baseH).toFixed(3)),
      );
      patch.cardScale = nextScale;
    }

    if (Object.keys(patch).length > 0) {
      patches.set(n.id, patch);
    }
  }
  return patches;
}

export function constrainStraightLinePoint(start: Point, current: Point): Point {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.001) return { x: start.x, y: start.y };
  const angle = Math.atan2(dy, dx);
  const step = Math.PI / 4; // 45-degree increments (H, V, 45° diagonals)
  const snapped = Math.round(angle / step) * step;
  return {
    x: Number((start.x + Math.cos(snapped) * dist).toFixed(2)),
    y: Number((start.y + Math.sin(snapped) * dist).toFixed(2)),
  };
}

export function collectSectionSubtree(
  selectedIds: string[],
  nodes: CanvasNode[],
  edges: CanvasEdge[],
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  const selSet = new Set(selectedIds);

  for (const n of nodes) {
    if (!selSet.has(n.id)) continue;
    nodeIds.add(n.id);
    if (n.type === 'section') {
      for (const child of getSectionChildren(n, nodes)) {
        nodeIds.add(child.id);
      }
    }
  }

  for (const e of edges) {
    if (selSet.has(e.id)) {
      edgeIds.add(e.id);
    } else if (e.fromNode && e.toNode && nodeIds.has(e.fromNode) && nodeIds.has(e.toNode)) {
      edgeIds.add(e.id);
    }
  }

  return { nodeIds, edgeIds };
}

/**
 * Expands a selection for artboard-grade export: if any selected item is a Section,
 * includes all nodes (even locked ones), internal edges, and strokes contained inside it.
 */
export function collectSectionSubtreeWithStrokes(
  selectedIds: string[],
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  strokes: Stroke[],
): { nodeIds: Set<string>; edgeIds: Set<string>; strokeIds: Set<string> } {
  const { nodeIds, edgeIds } = collectSectionSubtree(selectedIds, nodes, edges);
  const strokeIds = new Set<string>();
  const selSet = new Set(selectedIds);

  const selectedSections = nodes
    .filter((n) => selSet.has(n.id) && n.type === 'section')
    .map((sec) => ({ sec, box: getRotatedAABB(sec) }));

  if (selectedSections.length > 0) {
    for (const n of nodes) {
      if (nodeIds.has(n.id) || n.type === 'section') continue;
      const c = getNodeCenter(n);
      if (
        selectedSections.some(
          ({ box }) =>
            c.x >= box.x &&
            c.x <= box.x + box.width &&
            c.y >= box.y &&
            c.y <= box.y + box.height,
        )
      ) {
        nodeIds.add(n.id);
      }
    }
    // Re-check edges now that locked section children may have been added
    for (const e of edges) {
      if (!edgeIds.has(e.id) && e.fromNode && e.toNode && nodeIds.has(e.fromNode) && nodeIds.has(e.toNode)) {
        edgeIds.add(e.id);
      }
    }
  }

  for (const st of strokes) {
    if (selSet.has(st.id)) {
      strokeIds.add(st.id);
      continue;
    }
    if (selectedSections.length === 0) continue;
    const sb = getStrokeBounds(st);
    const cx = sb.x + sb.width / 2;
    const cy = sb.y + sb.height / 2;
    if (
      selectedSections.some(
        ({ box }) =>
          cx >= box.x &&
          cx <= box.x + box.width &&
          cy >= box.y &&
          cy <= box.y + box.height,
      )
    ) {
      strokeIds.add(st.id);
    }
  }

  return { nodeIds, edgeIds, strokeIds };
}

/**
 * Computes the top-left (x, y) that keeps an item's visual center invariant when resetting rotation to 0°.
 */
export function computeResetRotationPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
): Point {
  const center = localToWorld(x, y, rotation, width / 2, height / 2);
  return {
    x: Math.round(center.x - width / 2),
    y: Math.round(center.y - height / 2),
  };
}

function normalizeMarkdownLine(line: string): string {
  const mCheck = line.match(/^(\s*)(☐|☑)\s?(.*)$/);
  if (mCheck) {
    return `${mCheck[1]}- [${mCheck[2] === '☑' ? 'x' : ' '}] ${mCheck[3]}`;
  }
  const mBullet = line.match(/^(\s*)•\s?(.*)$/);
  if (mBullet) {
    return `${mBullet[1]}- ${mBullet[2]}`;
  }
  return line;
}

function formatNodeAsMarkdown(n: CanvasNode): string | null {
  if (n.type === 'section' || n.type === 'line') return null;
  if (n.type === 'link') {
    const url = (n.url || '').trim();
    const label = (n.label || '').trim();
    if (!url && !label) return null;
    if (url && label && label !== url) return `- [${label}](${url})`;
    return url ? `- ${url}` : `- ${label}`;
  }
  if (n.type === 'board') {
    const target = (n.boardTarget || '').trim();
    const label = (n.label || '').trim();
    if (!target && !label) return null;
    if (target && label && label !== target) return `- [[${target}|${label}]]`;
    return `- [[${target || label}]]`;
  }
  if (n.type === 'file') {
    const file = (n.file || '').trim();
    const label = (n.label || '').trim();
    if (!file && !label) return null;
    return label && file && label !== file ? `- \`${label}\` (\`${file}\`)` : `- \`${file || label}\``;
  }
  if (n.type === 'app') {
    const label = (n.label || '').trim();
    const appPath = (n.appPath || '').trim();
    if (!label && !appPath) return null;
    return label && appPath ? `- **${label}** (\`${appPath}\`)` : `- **${label || appPath}**`;
  }
  if (n.type === 'image') {
    const file = (n.file || '').trim();
    const label = (n.label || 'Image').trim();
    if (!file) return null;
    return `- ![${label}](${file})`;
  }
  const raw = applyTextCase((n.text || '').trim(), n.textCase);
  if (!raw) return null;
  const lines = raw.split('\n').map(normalizeMarkdownLine);
  if (n.type === 'sticky') {
    return lines.map((l) => (l ? `> ${l}` : '>')).join('\n');
  }
  if (n.type === 'text') {
    return lines.join('\n');
  }
  if (lines.length === 1 && !/^(\s*[-*]|\s*\d+\.)\s/.test(lines[0])) {
    return `- ${lines[0]}`;
  }
  return lines.join('\n');
}

function conciseNodeLabel(n: CanvasNode): string {
  const raw =
    n.type === 'link'
      ? n.label || n.url
      : n.type === 'file'
        ? n.label || n.file
        : n.type === 'app'
          ? n.label || n.appPath
          : n.type === 'board'
            ? n.label || n.boardTarget
            : n.text || n.label;
  const firstLine = (raw || '').trim().split('\n')[0]?.trim() || '';
  return firstLine.replace(/^[☐☑•]\s*/, '').slice(0, 60);
}

/**
 * Generates an Obsidian-ready Markdown outline from board nodes and connections.
 * Sections become H2 headings in reading order, checklists become `- [ ]` / `- [x]`,
 * sticky notes become blockquotes, board links become `[[wikilinks]]`, and edges summarize under Connections.
 */
export function buildMarkdownExport(
  boardTitle: string,
  nodes: CanvasNode[],
  edges: CanvasEdge[],
): string {
  const title = (boardTitle || 'Slate Board').trim() || 'Slate Board';
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const orderedSlides = orderPresentationSections(nodes);
  const assignedNodeIds = new Set<string>();
  const sectionBlocks: string[] = [];

  const sortReadingOrder = (list: CanvasNode[]) =>
    [...list].sort((a, b) => {
      const rowDiff = Math.round(a.y / 32) - Math.round(b.y / 32);
      return rowDiff !== 0 ? rowDiff : a.x - b.x;
    });

  for (const slide of orderedSlides) {
    const secNode = slide.id ? nodeMap.get(slide.id) : undefined;
    if (!secNode) continue;
    assignedNodeIds.add(secNode.id);
    const children = sortReadingOrder(
      nodes.filter((n) => {
        if (n.id === secNode.id || n.type === 'section' || assignedNodeIds.has(n.id)) return false;
        const c = getNodeCenter(n);
        return (
          c.x >= slide.box.x &&
          c.x <= slide.box.x + slide.box.width &&
          c.y >= slide.box.y &&
          c.y <= slide.box.y + slide.box.height
        );
      }),
    );
    const formatted: string[] = [];
    for (const child of children) {
      assignedNodeIds.add(child.id);
      const md = formatNodeAsMarkdown(child);
      if (md) formatted.push(md);
    }
    sectionBlocks.push(
      formatted.length > 0 ? `## ${slide.title}\n\n${formatted.join('\n\n')}` : `## ${slide.title}`,
    );
  }

  const looseNodes = sortReadingOrder(
    nodes.filter((n) => n.type !== 'section' && !assignedNodeIds.has(n.id)),
  );
  const looseFormatted = looseNodes
    .map(formatNodeAsMarkdown)
    .filter((v): v is string => Boolean(v));

  const connectionLines: string[] = [];
  for (const e of edges) {
    const from = e.fromNode ? nodeMap.get(e.fromNode) : undefined;
    const to = e.toNode ? nodeMap.get(e.toNode) : undefined;
    const fromLbl = from ? conciseNodeLabel(from) : '';
    const toLbl = to ? conciseNodeLabel(to) : '';
    const edgeLbl = (e.label || '').trim();
    if (fromLbl && toLbl) {
      connectionLines.push(
        edgeLbl ? `- ${fromLbl} — *${edgeLbl}* → ${toLbl}` : `- ${fromLbl} → ${toLbl}`,
      );
    } else if (edgeLbl) {
      connectionLines.push(`- ${edgeLbl}`);
    }
  }

  if (sectionBlocks.length === 0 && looseFormatted.length === 0 && connectionLines.length === 0) {
    return '';
  }

  const out: string[] = [`# ${title}`];
  if (sectionBlocks.length > 0) {
    out.push(...sectionBlocks);
    if (looseFormatted.length > 0) {
      out.push(`## Notes\n\n${looseFormatted.join('\n\n')}`);
    }
  } else if (looseFormatted.length > 0) {
    out.push(looseFormatted.join('\n\n'));
  }

  if (connectionLines.length > 0) {
    out.push(`## Connections\n\n${connectionLines.join('\n')}`);
  }

  return `${out.join('\n\n')}\n`;
}

export function getNextCycleSelectionId(
  nodes: CanvasNode[],
  currentSelectedIds: string[],
  reverse: boolean,
): string | null {
  if (nodes.length === 0) return null;
  const sorted = [...nodes].sort((a, b) => {
    const rowDiff = Math.round(a.y / 40) - Math.round(b.y / 40);
    if (rowDiff !== 0) return rowDiff;
    return a.x - b.x || a.id.localeCompare(b.id);
  });
  if (currentSelectedIds.length === 0) {
    return reverse ? sorted[sorted.length - 1].id : sorted[0].id;
  }
  const curId = currentSelectedIds[0];
  const idx = sorted.findIndex((n) => n.id === curId);
  if (idx < 0) return sorted[0].id;
  const nextIdx = (idx + (reverse ? -1 : 1) + sorted.length) % sorted.length;
  return sorted[nextIdx].id;
}

export function normalizeHexColor(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const exp = cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toLowerCase();
    return `#${exp}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  return null;
}

/** Wrap to (-180, 180] and round to 0.1 deg so stored rotation matches the math that placed the shape. */
export function normalizeRotation(deg: number): number {
  let norm = ((deg + 180) % 360 + 360) % 360 - 180;
  if (norm === -180) norm = 180;
  return Number(norm.toFixed(1));
}

/**
 * On-board size for an inserted image: fits inside max x max and never stretches it.
 * Tiny images keep their real size; only a degenerate 0-size image gets a placeholder.
 */
export function fitImageSize(
  naturalW: number,
  naturalH: number,
  max = 460,
): { width: number; height: number } {
  if (!(naturalW > 0) || !(naturalH > 0)) return { width: 320, height: 220 };
  const scale = Math.min(1, max / naturalW, max / naturalH);
  return {
    width: Math.max(4, Math.round(naturalW * scale)),
    height: Math.max(4, Math.round(naturalH * scale)),
  };
}

/**
 * True if world point (px, py) lies within `radius + strokeWidth / 2` of any
 * segment (or single-point dot) of the stroke. Checking segments rather than
 * only vertices ensures RDP-simplified strokes and 2-point Shift straight lines
 * erase cleanly anywhere along their body.
 */
export function pointNearStroke(
  px: number,
  py: number,
  stroke: Stroke,
  radius: number,
): boolean {
  const b = getStrokeBounds(stroke);
  const margin = radius + stroke.strokeWidth / 2;
  if (
    px < b.x - margin ||
    px > b.x + b.width + margin ||
    py < b.y - margin ||
    py > b.y + b.height + margin
  ) {
    return false;
  }
  const pts = getStrokeWorldPoints(stroke);
  if (pts.length < 2) return false;
  const r2 = margin * margin;
  if (pts.length === 2) {
    const dx = pts[0] - px;
    const dy = pts[1] - py;
    return dx * dx + dy * dy <= r2;
  }
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i];
    const ay = pts[i + 1];
    const bx = pts[i + 2];
    const by = pts[i + 3];
    const abx = bx - ax;
    const aby = by - ay;
    const len2 = abx * abx + aby * aby;
    let t = 0;
    if (len2 > 1e-6) {
      t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / len2));
    }
    const cx = ax + abx * t;
    const cy = ay + aby * t;
    const dx = px - cx;
    const dy = py - cy;
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}

function flipAnchorSide(
  side: AnchorSide | undefined,
  axis: 'horizontal' | 'vertical',
): AnchorSide | undefined {
  if (!side || side === 'auto') return side;
  if (axis === 'horizontal') {
    if (side === 'left') return 'right';
    if (side === 'right') return 'left';
  } else {
    if (side === 'top') return 'bottom';
    if (side === 'bottom') return 'top';
  }
  return side;
}

function topLeftFromVisualCenter(
  cx: number,
  cy: number,
  width: number,
  height: number,
  rotationDeg: number,
): Point {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: cx - (width / 2) * cos + (height / 2) * sin,
    y: cy - (width / 2) * sin - (height / 2) * cos,
  };
}

function canToggleVisualFlip(type: CanvasNode['type']): boolean {
  return type === 'image' || (isShapeType(type) && type !== 'section');
}

/**
 * Mirrors all unlocked selected nodes, strokes, and edges across their combined
 * visual bounding box center. Preserves Konva's top-left rotation pivot, mirrors
 * freehand stroke points directly, and updates attached/internal edge anchors.
 */
export function flipSelectionItems(
  nodes: CanvasNode[],
  strokes: Stroke[],
  edges: CanvasEdge[],
  selectedIds: string[],
  axis: 'horizontal' | 'vertical',
): { nodes: CanvasNode[]; strokes: Stroke[]; edges: CanvasEdge[]; changed: boolean } {
  const selSet = new Set(selectedIds);
  const targetNodes = nodes.filter((n) => selSet.has(n.id) && !n.locked);
  const targetStrokes = strokes.filter((s) => selSet.has(s.id) && !s.locked);
  const targetEdges = edges.filter((e) => selSet.has(e.id) && !e.locked);

  if (targetNodes.length === 0 && targetStrokes.length === 0 && targetEdges.length === 0) {
    return { nodes, strokes, edges, changed: false };
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const bounds = computeBoundsForItems(targetNodes, targetEdges, targetStrokes, nodeMap);
  if (!bounds) return { nodes, strokes, edges, changed: false };

  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const wrapDeg = (deg: number) => {
    const a = (((deg + 180) % 360) + 360) % 360 - 180;
    return a === -180 ? 180 : a === 0 ? 0 : a;
  };
  const flippedNodeIds = new Set(targetNodes.map((n) => n.id));
  const flippedStrokeIds = new Set(targetStrokes.map((s) => s.id));
  const flippedEdgeIds = new Set(targetEdges.map((e) => e.id));

  const nextNodes = nodes.map((n) => {
    if (!flippedNodeIds.has(n.id)) return n;
    const rot = n.rotation || 0;
    const c = localToWorld(n.x, n.y, rot, n.width / 2, n.height / 2);
    const nextC = axis === 'horizontal' ? { x: 2 * cx - c.x, y: c.y } : { x: c.x, y: 2 * cy - c.y };
    const rawRot = wrapDeg(-rot);
    const nextRot = Object.is(rawRot, -0) ? 0 : rawRot;
    const tl = topLeftFromVisualCenter(nextC.x, nextC.y, n.width, n.height, nextRot);
    const next: CanvasNode = {
      ...n,
      x: Math.round(tl.x * 100) / 100,
      y: Math.round(tl.y * 100) / 100,
    };
    if (nextRot !== 0 || n.rotation !== undefined) {
      next.rotation = nextRot;
    }
    if (canToggleVisualFlip(n.type)) {
      if (axis === 'horizontal') {
        if (n.flipX) delete next.flipX;
        else next.flipX = true;
      } else {
        if (n.flipY) delete next.flipY;
        else next.flipY = true;
      }
    }
    return next;
  });

  const nextStrokes = strokes.map((st) => {
    if (!flippedStrokeIds.has(st.id)) return st;
    const ns = normalizeStroke(st);
    const w = ns.width ?? 10;
    const h = ns.height ?? 10;
    const rot = ns.rotation || 0;
    const c = localToWorld(ns.x ?? 0, ns.y ?? 0, rot, w / 2, h / 2);
    const nextC = axis === 'horizontal' ? { x: 2 * cx - c.x, y: c.y } : { x: c.x, y: 2 * cy - c.y };
    const rawRot = wrapDeg(-rot);
    const nextRot = Object.is(rawRot, -0) ? 0 : rawRot;
    const tl = topLeftFromVisualCenter(nextC.x, nextC.y, w, h, nextRot);
    const mirroredPts: number[] = [];
    for (let i = 0; i < ns.points.length; i += 2) {
      const px = ns.points[i];
      const py = ns.points[i + 1];
      mirroredPts.push(
        axis === 'horizontal' ? Math.round((w - px) * 100) / 100 : px,
        axis === 'vertical' ? Math.round((h - py) * 100) / 100 : py,
      );
    }
    return {
      ...ns,
      x: Math.round(tl.x * 100) / 100,
      y: Math.round(tl.y * 100) / 100,
      rotation: nextRot,
      points: mirroredPts,
    };
  });

  const nextEdges = edges.map((ed) => {
    const isInternal =
      !ed.locked &&
      Boolean(ed.fromNode && flippedNodeIds.has(ed.fromNode)) &&
      Boolean(ed.toNode && flippedNodeIds.has(ed.toNode));
    if (!flippedEdgeIds.has(ed.id) && !isInternal) return ed;
    const patch: Partial<CanvasEdge> = {};
    if (ed.fromSide) patch.fromSide = flipAnchorSide(ed.fromSide, axis);
    if (ed.toSide) patch.toSide = flipAnchorSide(ed.toSide, axis);
    if (!ed.fromNode && ed.fromPoint) {
      patch.fromPoint =
        axis === 'horizontal'
          ? [Math.round((2 * cx - ed.fromPoint[0]) * 100) / 100, ed.fromPoint[1]]
          : [ed.fromPoint[0], Math.round((2 * cy - ed.fromPoint[1]) * 100) / 100];
    }
    if (!ed.toNode && ed.toPoint) {
      patch.toPoint =
        axis === 'horizontal'
          ? [Math.round((2 * cx - ed.toPoint[0]) * 100) / 100, ed.toPoint[1]]
          : [ed.toPoint[0], Math.round((2 * cy - ed.toPoint[1]) * 100) / 100];
    }
    if (ed.bendOffset) {
      patch.bendOffset =
        axis === 'horizontal'
          ? [-ed.bendOffset[0], ed.bendOffset[1]]
          : [ed.bendOffset[0], -ed.bendOffset[1]];
    }
    return { ...ed, ...patch };
  });

  return { nodes: nextNodes, strokes: nextStrokes, edges: nextEdges, changed: true };
}

export interface PresentationSlide {
  id: string | null;
  title: string;
  box: RectBox;
}

/**
 * Orders labeled Section frames in clean reading order (top-to-bottom rows with
 * vertical overlap tolerance, left-to-right within each row) for Presentation Mode.
 */
export function orderPresentationSections(nodes: CanvasNode[]): PresentationSlide[] {
  const sections = nodes
    .filter((n) => n.type === 'section')
    .map((n) => ({ node: n, box: getRotatedAABB(n) }));
  if (sections.length === 0) return [];

  sections.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const rows: Array<{ top: number; bottom: number; items: typeof sections }> = [];
  for (const item of sections) {
    const midY = item.box.y + item.box.height / 2;
    const row = rows.find((r) => midY >= r.top && midY <= r.bottom);
    if (row) {
      row.items.push(item);
      row.top = Math.min(row.top, item.box.y);
      row.bottom = Math.max(row.bottom, item.box.y + item.box.height);
    } else {
      rows.push({ top: item.box.y, bottom: item.box.y + item.box.height, items: [item] });
    }
  }

  const ordered: PresentationSlide[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.box.x - b.box.x);
    for (const item of row.items) {
      const label = (item.node.text || '').trim() || `Slide ${ordered.length + 1}`;
      ordered.push({ id: item.node.id, title: label, box: item.box });
    }
  }
  return ordered;
}

/**
 * Computes a zoom-adaptive CSS grid spacing (steps by powers of 2 when zoomed out
 * so dots/lines never crowd into visual mush) and subtle screen-space opacity.
 */
export function computeAdaptiveGrid(
  baseSpacing: number,
  scale: number,
): { spacingPx: number; opacity: number } {
  const safeBase = Math.max(8, Number.isFinite(baseSpacing) ? baseSpacing : 28);
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  let spacing = safeBase * safeScale;
  while (spacing < 16) spacing *= 2;
  while (spacing > 120) spacing /= 2;
  const opacity = safeScale < 0.25 ? 0.55 : safeScale < 0.5 ? 0.78 : 1;
  return { spacingPx: Math.round(spacing * 100) / 100, opacity };
}
