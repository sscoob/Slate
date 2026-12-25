import type { ShapeKind } from './types';

export type RecognizedShape =
  | {
      kind: 'line';
      label: 'Straight Line';
      points: [number, number, number, number];
    }
  | {
      kind: 'arrow';
      label: 'Arrow';
      fromPoint: [number, number];
      toPoint: [number, number];
    }
  | {
      kind: Extract<ShapeKind, 'circle' | 'rect' | 'triangle' | 'diamond'>;
      label: 'Circle' | 'Ellipse' | 'Rectangle' | 'Triangle' | 'Diamond';
      x: number;
      y: number;
      width: number;
      height: number;
      flipY?: boolean;
    };

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function pointToSegDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function polygonRmsError(
  points: number[],
  verts: Array<[number, number]>,
  normScale: number,
): { rms: number; edgeCoverage: number } {
  const count = Math.floor(points.length / 2);
  const nVerts = verts.length;
  const edgeHits = new Uint8Array(nVerts);
  const hitThresh = Math.max(0.22 * normScale, 4);
  let sumSq = 0;

  for (let i = 0; i < count; i++) {
    const px = points[i * 2];
    const py = points[i * 2 + 1];
    let bestD = Infinity;
    let bestEdge = 0;
    for (let e = 0; e < nVerts; e++) {
      const a = verts[e];
      const b = verts[(e + 1) % nVerts];
      const d = pointToSegDist(px, py, a[0], a[1], b[0], b[1]);
      if (d < bestD) {
        bestD = d;
        bestEdge = e;
      }
    }
    if (bestD <= hitThresh) edgeHits[bestEdge] = 1;
    const nd = bestD / normScale;
    sumSq += nd * nd;
  }

  let covered = 0;
  for (let e = 0; e < nVerts; e++) covered += edgeHits[e];
  return {
    rms: Math.sqrt(sumSq / Math.max(1, count)),
    edgeCoverage: covered / nVerts,
  };
}

/**
 * Recognizes a hand-drawn freehand stroke (flat [x0, y0, x1, y1, ...]) as a crisp
 * Straight Line, Circle/Ellipse, Rectangle, Diamond, or Triangle when held still
 * at the end of a Pen gesture ("Magic Ink").
 *
 * Returns null for handwriting, scribbles, arcs, or ambiguous gestures so it never
 * surprises the user with false snaps.
 */
export function recognizeDrawnShape(
  points: number[],
  viewportScale = 1,
): RecognizedShape | null {
  const count = Math.floor(points.length / 2);
  if (count < 4) return null;

  const scale = Number.isFinite(viewportScale) && viewportScale > 0 ? viewportScale : 1;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let pathLen = 0;

  for (let i = 0; i < count; i++) {
    const x = points[i * 2];
    const y = points[i * 2 + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (i > 0) {
      pathLen += dist(points[(i - 1) * 2], points[(i - 1) * 2 + 1], x, y);
    }
  }

  const minPathLen = 36 / scale;
  if (pathLen < minPathLen) return null;

  const sx = points[0];
  const sy = points[1];
  const ex = points[(count - 1) * 2];
  const ey = points[(count - 1) * 2 + 1];
  const chord = dist(sx, sy, ex, ey);

  // 1. Straight Line: high chord-to-length ratio + low max perpendicular deviation
  if (chord >= minPathLen && chord / pathLen >= 0.935) {
    let maxDev = 0;
    for (let i = 1; i < count - 1; i++) {
      const d = pointToSegDist(points[i * 2], points[i * 2 + 1], sx, sy, ex, ey);
      if (d > maxDev) maxDev = d;
    }
    if (maxDev <= Math.max(10 / scale, 0.068 * chord)) {
      let fx = ex;
      let fy = ey;
      const angle = Math.atan2(ey - sy, ex - sx);
      const deg = (angle * 180) / Math.PI;
      const snapStep = 45;
      const nearest = Math.round(deg / snapStep) * snapStep;
      if (Math.abs(deg - nearest) <= 6) {
        const rad = (nearest * Math.PI) / 180;
        fx = sx + Math.cos(rad) * chord;
        fy = sy + Math.sin(rad) * chord;
      }
      return {
        kind: 'line',
        label: 'Straight Line',
        points: [
          Math.round(sx * 100) / 100,
          Math.round(sy * 100) / 100,
          Math.round(fx * 100) / 100,
          Math.round(fy * 100) / 100,
        ],
      };
    }
  }

  // 1b. Hand-drawn single-stroke Arrow: straight shaft to farthest tip + compact arrowhead barb folding back
  let tipIdx = 0;
  let maxStartDist = 0;
  for (let i = 1; i < count; i++) {
    const d = dist(sx, sy, points[i * 2], points[i * 2 + 1]);
    if (d > maxStartDist) {
      maxStartDist = d;
      tipIdx = i;
    }
  }
  if (tipIdx >= 2 && tipIdx <= count - 2 && maxStartDist >= minPathLen) {
    const tx = points[tipIdx * 2];
    const ty = points[tipIdx * 2 + 1];
    let shaftPath = 0;
    for (let i = 1; i <= tipIdx; i++) {
      shaftPath += dist(points[(i - 1) * 2], points[(i - 1) * 2 + 1], points[i * 2], points[i * 2 + 1]);
    }
    const headPath = pathLen - shaftPath;
    if (
      shaftPath > 0 &&
      maxStartDist / shaftPath >= 0.92 &&
      headPath >= Math.max(10 / scale, 0.08 * maxStartDist) &&
      headPath <= 0.72 * maxStartDist
    ) {
      let maxShaftDev = 0;
      for (let i = 1; i < tipIdx; i++) {
        const d = pointToSegDist(points[i * 2], points[i * 2 + 1], sx, sy, tx, ty);
        if (d > maxShaftDev) maxShaftDev = d;
      }
      if (maxShaftDev <= Math.max(10 / scale, 0.08 * maxStartDist)) {
        const ux = (tx - sx) / maxStartDist;
        const uy = (ty - sy) / maxStartDist;
        let headMaxTipDist = 0;
        let headMaxPerp = 0;
        let hasBackBarb = false;
        for (let i = tipIdx + 1; i < count; i++) {
          const hx = points[i * 2] - tx;
          const hy = points[i * 2 + 1] - ty;
          const td = Math.hypot(hx, hy);
          if (td > headMaxTipDist) headMaxTipDist = td;
          const perp = Math.abs(hx * -uy + hy * ux);
          if (perp > headMaxPerp) headMaxPerp = perp;
          const along = hx * ux + hy * uy;
          if (td >= Math.max(8 / scale, 0.06 * maxStartDist) && along < -0.25 * td) {
            hasBackBarb = true;
          }
        }
        if (
          hasBackBarb &&
          headMaxTipDist <= 0.45 * maxStartDist &&
          headMaxPerp >= Math.max(4 / scale, 0.05 * maxStartDist)
        ) {
          let fx = tx;
          let fy = ty;
          const angle = Math.atan2(ty - sy, tx - sx);
          const deg = (angle * 180) / Math.PI;
          const nearest = Math.round(deg / 45) * 45;
          if (Math.abs(deg - nearest) <= 6) {
            const rad = (nearest * Math.PI) / 180;
            fx = sx + Math.cos(rad) * maxStartDist;
            fy = sy + Math.sin(rad) * maxStartDist;
          }
          return {
            kind: 'arrow',
            label: 'Arrow',
            fromPoint: [Math.round(sx * 100) / 100, Math.round(sy * 100) / 100],
            toPoint: [Math.round(fx * 100) / 100, Math.round(fy * 100) / 100],
          };
        }
      }
    }
  }

  // 2. Closed Shapes: verify size, closure, and single-loop path length
  const w = maxX - minX;
  const h = maxY - minY;
  const minDim = 22 / scale;
  if (w < minDim || h < minDim) return null;

  const diag = Math.hypot(w, h);
  const closure = chord;
  if (closure > Math.max(26 / scale, 0.34 * diag)) return null;

  // Reject multi-loop scribbles or dense cursive words
  const boxPerim = 2 * (w + h);
  if (pathLen < 0.62 * Math.PI * Math.min(w, h) || pathLen > 1.75 * boxPerim) return null;

  const cx = minX + w / 2;
  const cy = minY + h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const normScale = Math.max(1, Math.min(rx, ry));

  // Verify angular coverage around center (at least 10 of 12 30° sectors visited)
  const sectors = new Uint8Array(12);
  let ellipseSumSq = 0;
  for (let i = 0; i < count; i++) {
    const px = points[i * 2];
    const py = points[i * 2 + 1];
    const ang = Math.atan2(py - cy, px - cx);
    const bin = Math.floor((((ang + Math.PI) / (Math.PI * 2)) * 12) % 12);
    sectors[Math.max(0, Math.min(11, bin))] = 1;

    const nr = Math.hypot((px - cx) / rx, (py - cy) / ry);
    const err = nr - 1;
    ellipseSumSq += err * err;
  }
  let visitedSectors = 0;
  for (let s = 0; s < 12; s++) visitedSectors += sectors[s];
  if (visitedSectors < 10) return null;

  const ellipseRms = Math.sqrt(ellipseSumSq / count);

  const rectFit = polygonRmsError(
    points,
    [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
    ],
    normScale,
  );

  const diamondFit = polygonRmsError(
    points,
    [
      [cx, minY],
      [maxX, cy],
      [cx, maxY],
      [minX, cy],
    ],
    normScale,
  );

  const triUpFit = polygonRmsError(
    points,
    [
      [cx, minY],
      [maxX, maxY],
      [minX, maxY],
    ],
    normScale,
  );

  const triDownFit = polygonRmsError(
    points,
    [
      [minX, minY],
      [maxX, minY],
      [cx, maxY],
    ],
    normScale,
  );

  type Candidate = {
    kind: 'circle' | 'rect' | 'diamond' | 'triangle';
    rms: number;
    flipY?: boolean;
  };
  const candidates: Candidate[] = [];

  if (ellipseRms <= 0.165) {
    candidates.push({ kind: 'circle', rms: ellipseRms });
  }
  if (rectFit.edgeCoverage >= 1 && rectFit.rms <= 0.165) {
    candidates.push({ kind: 'rect', rms: rectFit.rms });
  }
  if (diamondFit.edgeCoverage >= 1 && diamondFit.rms <= 0.165) {
    candidates.push({ kind: 'diamond', rms: diamondFit.rms });
  }
  if (triUpFit.edgeCoverage >= 1 && triUpFit.rms <= 0.165) {
    candidates.push({ kind: 'triangle', rms: triUpFit.rms, flipY: false });
  }
  if (triDownFit.edgeCoverage >= 1 && triDownFit.rms <= 0.165) {
    candidates.push({ kind: 'triangle', rms: triDownFit.rms, flipY: true });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.rms - b.rms);
  const best = candidates[0];

  if (best.kind === 'circle') {
    const ratio = w / h;
    const isPerfectCircle = ratio >= 0.84 && ratio <= 1.19;
    const finalW = isPerfectCircle ? Math.round((w + h) / 2) : Math.round(w);
    const finalH = isPerfectCircle ? finalW : Math.round(h);
    return {
      kind: 'circle',
      label: isPerfectCircle ? 'Circle' : 'Ellipse',
      x: Math.round(cx - finalW / 2),
      y: Math.round(cy - finalH / 2),
      width: Math.max(20, finalW),
      height: Math.max(20, finalH),
    };
  }

  const roundedX = Math.round(minX);
  const roundedY = Math.round(minY);
  const roundedW = Math.max(20, Math.round(w));
  const roundedH = Math.max(20, Math.round(h));

  if (best.kind === 'rect') {
    return {
      kind: 'rect',
      label: 'Rectangle',
      x: roundedX,
      y: roundedY,
      width: roundedW,
      height: roundedH,
    };
  }

  if (best.kind === 'diamond') {
    return {
      kind: 'diamond',
      label: 'Diamond',
      x: roundedX,
      y: roundedY,
      width: roundedW,
      height: roundedH,
    };
  }

  return {
    kind: 'triangle',
    label: 'Triangle',
    x: roundedX,
    y: roundedY,
    width: roundedW,
    height: roundedH,
    ...(best.flipY ? { flipY: true } : {}),
  };
}
