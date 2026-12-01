import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampUiScale,
  computeAnchoredResize,
  computeBoundsForItems,
  computeCenterLockedRotation,
  getNodeAnchorPoint,
  getNodeAnchors,
  getNodeCenter,
  getRotatedAABB,
  getRotatedCorners,
  getStrokeBounds,
  getStrokeWorldPoints,
  localToWorld,
  normalizeStroke,
} from '../src/geometry.ts';
import type { CanvasNode, Stroke } from '../src/types.ts';

function assertClose(actual: number, expected: number, eps = 0.05, msg?: string) {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg || 'value'} expected ${expected} ± ${eps}, got ${actual}`,
  );
}

test('anchored corner resize holds opposite corner strictly fixed on rotated rectangle', () => {
  const snap = { x: 200, y: 150, width: 160, height: 100, rotation: 37 };
  const origBR = localToWorld(snap.x, snap.y, snap.rotation, snap.width, snap.height);

  // Drag NW handle outward in rotated local frame
  const targetNW = localToWorld(snap.x, snap.y, snap.rotation, -40, -25);
  const res = computeAnchoredResize(snap, 'nw', targetNW, {
    mode: 'box',
    keepRatio: false,
  });

  assert.equal(res.width, 200);
  assert.equal(res.height, 125);
  const newBR = localToWorld(res.x, res.y, snap.rotation, res.width, res.height);
  assertClose(newBR.x, origBR.x, 0.05, 'BR.x fixed');
  assertClose(newBR.y, origBR.y, 0.05, 'BR.y fixed');
});

test('anchored resize on plain text: corner scales fontSize proportionally, side reflows width only', () => {
  const node: CanvasNode = {
    id: 't1',
    type: 'text',
    x: 100,
    y: 100,
    width: 200,
    height: 36,
    rotation: 20,
    text: 'Slate V6 Zero Jitter Text',
    fontSize: 16,
  };
  const snap = { x: node.x, y: node.y, width: node.width, height: node.height, rotation: 20, fontSize: 16 };
  const origTL = localToWorld(snap.x, snap.y, snap.rotation, 0, 0);

  // SE corner doubled -> fontSize doubles, TL stays fixed
  const ptrSE = localToWorld(snap.x, snap.y, snap.rotation, 400, 72);
  const cornerRes = computeAnchoredResize(snap, 'se', ptrSE, {
    mode: 'text',
    node,
    fontCss: 'sans-serif',
  });
  assert.equal(cornerRes.fontSize, 32);
  assert.equal(cornerRes.width, 400);
  assertClose(cornerRes.x, origTL.x, 0.05, 'TL.x fixed');
  assertClose(cornerRes.y, origTL.y, 0.05, 'TL.y fixed');

  // East side handle narrowed -> fontSize unchanged, height grows tightly
  const ptrE = localToWorld(snap.x, snap.y, snap.rotation, 100, 18);
  const sideRes = computeAnchoredResize(snap, 'e', ptrE, {
    mode: 'text',
    node,
    fontCss: 'sans-serif',
  });
  assert.equal(sideRes.fontSize, 16);
  assert.equal(sideRes.width, 100);
  assert.ok(sideRes.height > node.height);
});

test('anchored resize on link card: corner scales cardScale, side enforces min-width', () => {
  const card: CanvasNode = {
    id: 'c1',
    type: 'link',
    x: 50,
    y: 80,
    width: 280,
    height: 114,
    rotation: 0,
    cardScale: 1,
  };
  const snap = { x: 50, y: 80, width: 280, height: 114, rotation: 0, cardScale: 1 };

  const corner = computeAnchoredResize(snap, 'se', { x: 50 + 420, y: 80 + 171 }, {
    mode: 'card',
    node: card,
  });
  assert.equal(corner.cardScale, 1.5);
  assert.equal(corner.height, 171);

  const side = computeAnchoredResize(snap, 'e', { x: 50 + 100, y: 80 + 57 }, {
    mode: 'card',
    node: card,
  });
  assert.equal(side.cardScale, 1);
  assert.equal(side.width, 220);
  assert.equal(side.height, 114);
});

test('center-locked rotation keeps geometric center invariant and snaps cleanly', () => {
  const snap = { x: 120, y: 80, width: 200, height: 100, rotation: 0 };
  const centerBefore = localToWorld(snap.x, snap.y, snap.rotation, snap.width / 2, snap.height / 2);

  // Rotate from bottom-center (0 deg) by +44 deg -> magnetic snaps to 45 deg
  const startPtr = { x: centerBefore.x, y: centerBefore.y + 80 };
  const rad44 = (44 * Math.PI) / 180;
  const curPtr = {
    x: centerBefore.x - 80 * Math.sin(rad44),
    y: centerBefore.y + 80 * Math.cos(rad44),
  };
  const res = computeCenterLockedRotation(snap, startPtr, curPtr, false, false);
  assert.equal(res.rotation, 45);

  const centerAfter = localToWorld(res.x, res.y, res.rotation, snap.width / 2, snap.height / 2);
  assertClose(centerAfter.x, centerBefore.x, 0.05, 'center.x fixed');
  assertClose(centerAfter.y, centerBefore.y, 0.05, 'center.y fixed');

  // Alt bypasses magnetic snap
  const resFree = computeCenterLockedRotation(snap, startPtr, curPtr, false, true);
  assert.equal(resFree.rotation, 44);
});

test('rotated arrow edge anchors match exact rotated edges (Konva top-left pivot)', () => {
  const node: CanvasNode = {
    id: 'n1',
    type: 'rect',
    x: 100,
    y: 100,
    width: 200,
    height: 100,
    rotation: 90,
  };
  // At 90 deg around (100, 100):
  // local (200, 50) [right] -> world (100 - 50, 100 + 200) = (50, 300)
  // local (100, 50) [center] -> world (100 - 50, 100 + 100) = (50, 200)
  const center = getNodeCenter(node);
  assertClose(center.x, 50, 0.01);
  assertClose(center.y, 200, 0.01);

  const anchors = getNodeAnchors(node);
  const right = anchors.find((a) => a.side === 'right')!;
  assertClose(right.x, 50, 0.01);
  assertClose(right.y, 300, 0.01);

  const pt = getNodeAnchorPoint(node, 'right', { x: 0, y: 0 });
  assertClose(pt.point.x, 50, 0.01);
  assertClose(pt.point.y, 300, 0.01);
});

test('rotated AABB and computeBoundsForItems strictly clear all 4 rotated corners', () => {
  const node: CanvasNode = {
    id: 'n2',
    type: 'rect',
    x: 300,
    y: 300,
    width: 200,
    height: 80,
    rotation: -45,
  };
  const corners = getRotatedCorners(node);
  const aabb = getRotatedAABB(node);
  const bounds = computeBoundsForItems([node], [], [], new Map([[node.id, node]]))!;
  for (const c of corners) {
    assert.ok(c.x >= aabb.x - 0.01 && c.x <= aabb.x + aabb.width + 0.01);
    assert.ok(c.y >= aabb.y - 0.01 && c.y <= aabb.y + aabb.height + 0.01);
    assert.ok(c.y >= bounds.y - 0.01);
  }
  // Rotated -45 deg tilts top-right corner UP above node.y (300)
  assert.ok(bounds.y < node.y - 100);
});

test('normalized stroke rotation preserves world bounds and uiScale clamps safely', () => {
  const raw: Stroke = {
    id: 'st1',
    tool: 'pen',
    points: [100, 100, 200, 100],
    color: '#fff',
    strokeWidth: 4,
    opacity: 1,
  };
  const norm = normalizeStroke(raw);
  const rot90: Stroke = { ...norm, rotation: 90 };
  const wpts = getStrokeWorldPoints(rot90);
  // local (0,0) -> (100,100); local (100,0) rotated 90 deg -> (100, 200)
  assertClose(wpts[0], 100, 0.01);
  assertClose(wpts[1], 100, 0.01);
  assertClose(wpts[2], 100, 0.01);
  assertClose(wpts[3], 200, 0.01);
  const b = getStrokeBounds(rot90);
  assert.ok(b.height >= 100);

  assert.equal(clampUiScale(0.5), 0.85);
  assert.equal(clampUiScale(2.5), 1.5);
  assert.equal(clampUiScale(1.25), 1.25);
  assert.equal(clampUiScale(Number.NaN), 1);
});
