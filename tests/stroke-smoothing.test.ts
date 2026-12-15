import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendSmoothedPoint,
  buildSmoothSvgPath,
  finalizeStrokePoints,
  simplifyPointsRDP,
  traceSmoothStrokePath,
} from '../src/strokeSmoothing.ts';

test('appendSmoothedPoint rejects sub-2px micro-jitter and smooths real movement', () => {
  const pts: number[] = [];
  assert.equal(appendSmoothedPoint(pts, 10, 10, 1), true);
  assert.deepEqual(pts, [10, 10]);

  // 0.8px jitter is ignored
  assert.equal(appendSmoothedPoint(pts, 10.6, 10.5, 1), false);
  assert.equal(pts.length, 2);

  // 5px movement is accepted and smoothed toward the cursor
  assert.equal(appendSmoothedPoint(pts, 15, 10, 1), true);
  assert.equal(pts.length, 4);
  assert.ok(pts[2] > 10 && pts[2] < 15, `expected smoothed X between 10 and 15, got ${pts[2]}`);
  assert.equal(pts[3], 10);

  // Fast 40px sweep tracks closely (>= 85% of delta) without rubber-band lag
  const prevX = pts[2];
  assert.equal(appendSmoothedPoint(pts, prevX + 40, 10, 1), true);
  assert.ok(pts[4] - prevX >= 34, `expected fast sweep to track >= 34px, got ${pts[4] - prevX}`);
});

test('finalizeStrokePoints preserves dot clicks and Shift straight lines verbatim', () => {
  assert.deepEqual(finalizeStrokePoints([], 1), []);
  assert.deepEqual(finalizeStrokePoints([42, 18], 1), [42, 18, 42.01, 18]);
  assert.deepEqual(finalizeStrokePoints([0, 0, 120, 80], 1), [0, 0, 120, 80]);
});

test('finalizeStrokePoints smooths stair-stepping, reduces redundant points, and pins endpoints', () => {
  // Noisy horizontal line with +-0.4px vertical quantization jitter
  const raw: number[] = [];
  for (let i = 0; i <= 40; i++) {
    raw.push(i * 4, (i % 2 === 0 ? 0.3 : -0.3));
  }
  const out = finalizeStrokePoints(raw, 1);
  assert.ok(out.length < raw.length, `expected RDP reduction: ${out.length} < ${raw.length}`);
  assert.equal(out[0], raw[0]);
  assert.equal(out[1], raw[1]);
  assert.equal(out[out.length - 2], raw[raw.length - 2]);
  assert.equal(out[out.length - 1], raw[raw.length - 1]);
});

test('simplifyPointsRDP preserves sharp corners while collapsing colinear runs', () => {
  const LShape = [0, 0, 25, 0, 50, 0, 75, 0, 100, 0, 100, 50, 100, 100];
  const out = simplifyPointsRDP(LShape, 0.5);
  assert.deepEqual(out, [0, 0, 100, 0, 100, 100]);
});

test('traceSmoothStrokePath and buildSmoothSvgPath emit C1 midpoint quadratic curves', () => {
  assert.equal(buildSmoothSvgPath([]), '');
  assert.equal(buildSmoothSvgPath([10, 20]), 'M 10 20 L 10.01 20');
  assert.equal(buildSmoothSvgPath([0, 0, 100, 50]), 'M 0 0 L 100 50');

  const ops: string[] = [];
  traceSmoothStrokePath(
    {
      moveTo: (x, y) => ops.push(`M(${x},${y})`),
      lineTo: (x, y) => ops.push(`L(${x},${y})`),
      quadraticCurveTo: (cx, cy, x, y) => ops.push(`Q(${cx},${cy},${x},${y})`),
    },
    [0, 0, 10, 20, 30, 10, 50, 30],
  );
  assert.deepEqual(ops, [
    'M(0,0)',
    'L(5,10)',
    'Q(10,20,20,15)',
    'Q(30,10,40,20)',
    'L(50,30)',
  ]);
  assert.equal(
    buildSmoothSvgPath([0, 0, 10, 20, 30, 10, 50, 30]),
    'M 0 0 L 5 10 Q 10 20 20 15 Q 30 10 40 20 L 50 30',
  );
});
