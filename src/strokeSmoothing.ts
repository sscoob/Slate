export interface StrokePathContext {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
}

function roundCoord(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Appends a pointer sample to a live freehand stroke in place using zoom-aware
 * micro-jitter rejection and velocity-adaptive exponential smoothing.
 *
 * Returns true if a point was added (caller should repaint the draft layer).
 */
export function appendSmoothedPoint(
  points: number[],
  wx: number,
  wy: number,
  scale: number,
): boolean {
  if (!Number.isFinite(wx) || !Number.isFinite(wy)) return false;
  if (points.length < 2) {
    points.push(wx, wy);
    return true;
  }

  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const lx = points[points.length - 2];
  const ly = points[points.length - 1];
  const dx = wx - lx;
  const dy = wy - ly;
  const screenDist = Math.hypot(dx, dy) * safeScale;

  // Ignore sub-2px micro-jitter clusters that cause kinks and scratchy vertices.
  if (screenDist < 1.8) return false;

  // Slow/precise strokes get stronger jitter damping; fast sweeps track closely with zero lag.
  const speedT = Math.min(1, Math.max(0, (screenDist - 1.8) / 14));
  const alpha = 0.48 + speedT * 0.42;
  const sx = lx + dx * alpha;
  const sy = ly + dy * alpha;
  points.push(sx, sy);
  return true;
}

/**
 * Light weighted-average (Laplacian) smoothing pass over interior vertices.
 * Endpoints are pinned so stroke start/end stay exact.
 */
export function smoothPointsLaplacian(points: number[], passes = 1): number[] {
  if (points.length < 6 || passes <= 0) return [...points];
  let cur = [...points];
  const n = cur.length;

  for (let p = 0; p < passes; p++) {
    const next = new Array<number>(n);
    next[0] = cur[0];
    next[1] = cur[1];
    for (let i = 2; i < n - 2; i += 2) {
      next[i] = cur[i - 2] * 0.22 + cur[i] * 0.56 + cur[i + 2] * 0.22;
      next[i + 1] = cur[i - 1] * 0.22 + cur[i + 1] * 0.56 + cur[i + 3] * 0.22;
    }
    next[n - 2] = cur[n - 2];
    next[n - 1] = cur[n - 1];
    cur = next;
  }

  return cur;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-9) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const projX = ax + t * vx;
  const projY = ay + t * vy;
  const dx = px - projX;
  const dy = py - projY;
  return dx * dx + dy * dy;
}

/**
 * Ramer-Douglas-Peucker simplification on a flat [x0, y0, x1, y1, ...] array.
 * Removes redundant colinear micro-segments while preserving curves and corners.
 */
export function simplifyPointsRDP(points: number[], epsilon: number): number[] {
  const count = Math.floor(points.length / 2);
  if (count <= 2 || epsilon <= 0) return points.slice(0, count * 2);

  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;

  const stack: Array<[number, number]> = [[0, count - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;

    const ax = points[start * 2];
    const ay = points[start * 2 + 1];
    const bx = points[end * 2];
    const by = points[end * 2 + 1];

    let maxDistSq = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const dSq = pointToSegmentDistSq(points[i * 2], points[i * 2 + 1], ax, ay, bx, by);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }

    if (maxDistSq > epsSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    if (keep[i]) {
      out.push(points[i * 2], points[i * 2 + 1]);
    }
  }
  return out;
}

/**
 * Cleans and smooths a completed stroke before storing it in the document.
 * Preserves dot clicks (1 point -> tiny 2-point dot) and Shift-constrained straight lines (2 points).
 */
export function finalizeStrokePoints(rawPoints: number[], scale: number): number[] {
  const evenLen = rawPoints.length - (rawPoints.length % 2);
  if (evenLen < 2) return [];
  if (evenLen === 2) {
    const x = roundCoord(rawPoints[0]);
    const y = roundCoord(rawPoints[1]);
    return [x, y, roundCoord(x + 0.01), y];
  }
  if (evenLen === 4) {
    return [
      roundCoord(rawPoints[0]),
      roundCoord(rawPoints[1]),
      roundCoord(rawPoints[2]),
      roundCoord(rawPoints[3]),
    ];
  }

  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const smoothed = smoothPointsLaplacian(rawPoints.slice(0, evenLen), 1);
  const epsilon = Math.max(0.15, Math.min(1.2, 0.65 / Math.max(0.25, safeScale)));
  const simplified = simplifyPointsRDP(smoothed, epsilon);
  return simplified.map(roundCoord);
}

/**
 * Traces a C1-continuous midpoint quadratic Bezier path into any Canvas/Konva 2D context.
 * Never overshoots or loops on uneven segment lengths.
 */
export function traceSmoothStrokePath(ctx: StrokePathContext, points: number[]): void {
  const n = points.length - (points.length % 2);
  if (n < 2) return;
  if (n === 2) {
    ctx.moveTo(points[0], points[1]);
    ctx.lineTo(points[0] + 0.01, points[1]);
    return;
  }
  if (n === 4) {
    ctx.moveTo(points[0], points[1]);
    ctx.lineTo(points[2], points[3]);
    return;
  }

  ctx.moveTo(points[0], points[1]);
  ctx.lineTo((points[0] + points[2]) * 0.5, (points[1] + points[3]) * 0.5);
  for (let i = 2; i < n - 2; i += 2) {
    const cx = points[i];
    const cy = points[i + 1];
    const midX = (cx + points[i + 2]) * 0.5;
    const midY = (cy + points[i + 3]) * 0.5;
    ctx.quadraticCurveTo(cx, cy, midX, midY);
  }
  ctx.lineTo(points[n - 2], points[n - 1]);
}

/**
 * Builds an SVG path `d` attribute using the exact same midpoint quadratic Bezier
 * curve as `traceSmoothStrokePath` so exported SVGs match the live canvas.
 */
export function buildSmoothSvgPath(points: number[]): string {
  const cmds: string[] = [];
  traceSmoothStrokePath(
    {
      moveTo(x, y) {
        cmds.push(`M ${roundCoord(x)} ${roundCoord(y)}`);
      },
      lineTo(x, y) {
        cmds.push(`L ${roundCoord(x)} ${roundCoord(y)}`);
      },
      quadraticCurveTo(cpx, cpy, x, y) {
        cmds.push(`Q ${roundCoord(cpx)} ${roundCoord(cpy)} ${roundCoord(x)} ${roundCoord(y)}`);
      },
    },
    points,
  );
  return cmds.join(' ');
}
