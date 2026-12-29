import { effectiveMouseButton, clipboardPath, fileManagerName, formatPlatformHint, revealFileLabel } from '../src/platform.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignNodes,
  buildSvgExport,
  computeDistanceMeasurements,
  findSimilarItemIds,
  clampUiScale,
  collectSectionSubtree,
  computeAnchoredResize,
  computeAppCardLayout,
  computeAppTileLayout,
  computeBoundsForItems,
  computeCenterLockedRotation,
  computeEdgeGeometry,
  computeFanOutPositions,
  computeResizeSnap,
  computeSectionFitBounds,
  computeViewportWorldBox,
  constrainStraightLinePoint,
  filterVisibleBoardItems,
  findInBoardItems,
  flipSelectionItems,
  formatCompactKeybind,
  formatKeybinding,
  getNextCycleSelectionId,
  getNodeAnchorPoint,
  getNodeAnchors,
  getNodeCenter,
  getRotatedAABB,
  getRotatedCorners,
  getStrokeBounds,
  getStrokeWorldPoints,
  localToWorld,
  matchNodesSize,
  normalizeKeyEvent,
  normalizeHexColor,
  normalizeStroke,
  swapEdgeEndpoints,
} from '../src/geometry.ts';
import type { CanvasEdge, CanvasNode, Stroke } from '../src/types.ts';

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

test('V7: unrestricted max scale for text, cards, and app tiles + group-aware align + compact keybinds + fan-out', () => {
  // Unrestricted text scaling beyond 200px
  const txt: CanvasNode = { id: 't2', type: 'text', x: 0, y: 0, width: 200, height: 32, text: 'Giant', fontSize: 100 };
  const bigTxt = computeAnchoredResize(
    { x: 0, y: 0, width: 200, height: 32, rotation: 0, fontSize: 100 },
    'se',
    { x: 1000, y: 160 },
    { mode: 'text', node: txt, fontCss: 'sans-serif' },
  );
  assert.equal(bigTxt.fontSize, 500);

  // Unrestricted app tile scaling beyond 3.5x
  const appNode: CanvasNode = { id: 'a1', type: 'app', x: 0, y: 0, width: 108, height: 124, appStyle: 'tile', cardScale: 1 };
  const bigApp = computeAnchoredResize(
    { x: 0, y: 0, width: 108, height: 124, rotation: 0, cardScale: 1 },
    'se',
    { x: 648, y: 744 },
    { mode: 'app', node: appNode },
  );
  assert.equal(bigApp.cardScale, 6);
  assert.equal(bigApp.width, 648);
  assert.equal(bigApp.height, 744);

  // Group-aware align keeps internal group offsets intact
  const g1a: CanvasNode = { id: 'g1a', type: 'rect', x: 100, y: 100, width: 40, height: 40, groupId: 'g1' };
  const g1b: CanvasNode = { id: 'g1b', type: 'rect', x: 160, y: 120, width: 40, height: 40, groupId: 'g1' };
  const solo: CanvasNode = { id: 'solo', type: 'rect', x: 20, y: 300, width: 50, height: 50 };
  const aligned = alignNodes([g1a, g1b, solo], 'left');
  assert.equal(aligned.get('g1a')?.x, 20);
  assert.equal(aligned.get('g1b')?.x, 80); // Preserves +60 internal offset!

  // Compact keybind formatting (readable uppercase text) & multi-drop fan-out
  assert.equal(formatCompactKeybind('ctrl+shift+a', false), 'CTRL+SHIFT+A');
  assert.equal(formatCompactKeybind('ctrl+z', false), 'CTRL+Z');
  assert.equal(formatCompactKeybind('v'), 'V');
  assert.equal(formatCompactKeybind('delete'), 'DEL');
  assert.equal(formatKeybinding('ctrl++z', false), 'Ctrl+Z');
  assert.equal(formatKeybinding('++'), 'Unbound');

  const fan = computeFanOutPositions(4, { x: 500, y: 500 }, 200, 100, 20);
  assert.equal(fan.length, 4);
  assert.notEqual(fan[0].x, fan[1].x);
  assert.notEqual(fan[0].y, fan[2].y);
});

test('V9: viewport culling, in-board find, arrow bend/flip, and section fit-to-contents', () => {
  const nVis: CanvasNode = { id: 'n1', type: 'rect', x: 100, y: 100, width: 120, height: 80, text: 'Alpha Roadmap' };
  const nFar: CanvasNode = { id: 'n2', type: 'rect', x: 5000, y: 5000, width: 120, height: 80, text: 'Offscreen Node' };
  const nSelFar: CanvasNode = { id: 'n3', type: 'rect', x: 6000, y: 6000, width: 120, height: 80, text: 'Selected Far' };
  const edgeSpan: CanvasEdge = { id: 'e1', fromNode: 'n1', toNode: 'n2', lineStyle: 'curved', label: 'Alpha Link' };
  const edgeFar: CanvasEdge = { id: 'e2', fromNode: 'n2', toNode: 'n3', lineStyle: 'straight' };
  const nodeMap = new Map([nVis, nFar, nSelFar].map((n) => [n.id, n]));

  const viewBox = computeViewportWorldBox({ x: 0, y: 0, scale: 1 }, 1200, 800, 200);
  const culled = filterVisibleBoardItems([nVis, nFar, nSelFar], [edgeSpan, edgeFar], [], nodeMap, viewBox, new Set(['n3']));
  assert.deepEqual(culled.nodes.map((n) => n.id), ['n1', 'n3']);
  assert.deepEqual(culled.edges.map((e) => e.id), ['e1', 'e2']); // e1 has n1 visible, e2 has selected n3 visible

  // Both endpoints are offscreen. Cached and uncached curves must cross the same view.
  const geom = computeEdgeGeometry(edgeSpan, nodeMap)!;
  const middle = { x: geom.mid.x - 20, y: geom.mid.y - 20, width: 40, height: 40 };
  const cached = new Map([[edgeSpan.id, geom]]);
  assert.deepEqual(filterVisibleBoardItems([], [edgeSpan], [], new Map(), middle, new Set(), cached).edges, [edgeSpan]);
  assert.deepEqual(filterVisibleBoardItems([], [edgeSpan], [], nodeMap, middle, new Set()).edges, [edgeSpan]);
  assert.deepEqual(filterVisibleBoardItems([], [edgeSpan], [], nodeMap, middle, new Set(), new Map([['e1', null]])).edges, []);

  // In-board find matches both nodes and edge labels
  const hits = findInBoardItems([nVis, nFar], [edgeSpan], nodeMap, 'alpha');
  assert.equal(hits.length, 2);
  assert.equal(hits[0].id, 'n1');
  assert.equal(hits[1].id, 'e1');

  // Arrow midpoint bend shifts curved midpoint; swap flips endpoints
  const baseGeom = computeEdgeGeometry(edgeSpan, nodeMap)!;
  const bentGeom = computeEdgeGeometry({ ...edgeSpan, bendOffset: [0, 80] }, nodeMap)!;
  assert.ok(bentGeom.mid.y > baseGeom.mid.y + 40);
  const swapped = swapEdgeEndpoints(edgeSpan);
  assert.equal(swapped.fromNode, 'n2');
  assert.equal(swapped.toNode, 'n1');

  // Section Fit to Contents hugs inner children cleanly
  const sec: CanvasNode = { id: 'sec1', type: 'section', x: 0, y: 0, width: 600, height: 500 };
  const c1: CanvasNode = { id: 'c1', type: 'rect', x: 100, y: 120, width: 80, height: 60 };
  const c2: CanvasNode = { id: 'c2', type: 'rect', x: 240, y: 200, width: 100, height: 60 };
  const fit = computeSectionFitBounds(sec, [sec, c1, c2], 24)!;
  assert.equal(fit.x, 76);
  assert.equal(fit.width, 288);
});

test('V10: resize-time edge & dimension-matching snap + Alt center-anchored scaling', () => {
  const sibling: CanvasNode = { id: 'sib', type: 'rect', x: 400, y: 100, width: 160, height: 120 };

  // 1. Edge snap when resizing right edge near sibling left edge (400)
  const edgeRes = computeResizeSnap(
    { x: 100, y: 100, width: 296, height: 100 },
    'e',
    [sibling],
    8,
  );
  assert.equal(edgeRes.box.width, 300);
  assert.equal(edgeRes.guides.length, 1);
  assert.equal(edgeRes.guides[0].orientation, 'v');
  assert.equal(edgeRes.guides[0].pos, 400);

  // 2. Dimension-matching snap (Same W = 160, Same H = 120)
  const dimRes = computeResizeSnap(
    { x: 50, y: 300, width: 157, height: 123 },
    'se',
    [sibling],
    6,
  );
  assert.equal(dimRes.box.width, 160);
  assert.equal(dimRes.box.height, 120);
  assert.equal(dimRes.dimMatches.length, 2);
  assert.equal(dimRes.dimMatches[0].value, 160);
  assert.equal(dimRes.dimMatches[1].value, 120);

  // 3. Alt center-anchored resize keeps geometric center strictly fixed
  const snap = { x: 100, y: 100, width: 100, height: 80, rotation: 0 };
  const centerBefore = { x: 150, y: 140 };
  const centered = computeAnchoredResize(snap, 'se', { x: 230, y: 200 }, { mode: 'box', fromCenter: true });
  assertClose(centered.x + centered.width / 2, centerBefore.x, 0.01);
  assertClose(centered.y + centered.height / 2, centerBefore.y, 0.01);
  assert.equal(centered.width, 160);
  assert.equal(centered.height, 120);
});

test('V10: App Launcher proportional layout across extreme scales + Match Size', () => {
  for (const [w, h] of [[44, 52], [108, 124], [320, 360], [600, 700]]) {
    const t = computeAppTileLayout(w, h);
    // Icon strictly centered horizontally and never collides with label
    assertClose(t.iconX + t.iconSize / 2, w / 2, 0.5);
    assert.ok(t.iconY + t.iconSize <= t.labelY + 1);
    assert.ok(t.labelY + t.labelH <= h);
    assert.ok(t.launchX >= 0 && t.launchX + t.launchRadius * 2 <= w);
  }

  for (const [w, h] of [[160, 80], [280, 114], [520, 220]]) {
    const c = computeAppCardLayout(w, h);
    assert.ok(c.iconX >= 0 && c.textX + c.textW <= w);
    assert.ok(c.revX + c.revW <= w);
    assert.ok(c.btnY + c.btnH <= h);
  }

  // Match Size unifies secondary nodes to primary node's W / H / Both
  const a1: CanvasNode = { id: 'a1', type: 'app', x: 0, y: 0, width: 162, height: 186, appStyle: 'tile', cardScale: 1.5 };
  const a2: CanvasNode = { id: 'a2', type: 'app', x: 220, y: 0, width: 108, height: 124, appStyle: 'tile', cardScale: 1 };
  const patches = matchNodesSize([a1, a2], 'both');
  assert.equal(patches.get('a2')?.width, 162);
  assert.equal(patches.get('a2')?.height, 186);
  assert.equal(patches.get('a2')?.cardScale, 1.5);
});

test('V10: Shift straight lines, Section subtree duplication, Tab cycle & Hex color normalization', () => {
  // Shift-constrained straight line snaps near-horizontal to 0 deg and near-diagonal to 45 deg
  const horiz = constrainStraightLinePoint({ x: 100, y: 100 }, { x: 200, y: 108 });
  assertClose(horiz.y, 100, 0.01);
  assert.ok(horiz.x > 199);

  const diag = constrainStraightLinePoint({ x: 0, y: 0 }, { x: 100, y: 92 });
  assertClose(diag.x, diag.y, 0.1);

  // Section subtree collects section + child nodes + internal edges
  const sec: CanvasNode = { id: 's1', type: 'section', x: 0, y: 0, width: 500, height: 400 };
  const ch1: CanvasNode = { id: 'c1', type: 'rect', x: 40, y: 60, width: 80, height: 60 };
  const ch2: CanvasNode = { id: 'c2', type: 'rect', x: 220, y: 60, width: 80, height: 60 };
  const out: CanvasNode = { id: 'o1', type: 'rect', x: 800, y: 60, width: 80, height: 60 };
  const eIn: CanvasEdge = { id: 'e1', fromNode: 'c1', toNode: 'c2' };
  const eOut: CanvasEdge = { id: 'e2', fromNode: 'c2', toNode: 'o1' };
  const sub = collectSectionSubtree(['s1'], [sec, ch1, ch2, out], [eIn, eOut]);
  assert.deepEqual(Array.from(sub.nodeIds).sort(), ['c1', 'c2', 's1']);
  assert.deepEqual(Array.from(sub.edgeIds), ['e1']);

  // Tab selection cycling wraps forward and backward
  assert.equal(getNextCycleSelectionId([ch2, ch1, out], ['c1'], false), 'c2');
  assert.equal(getNextCycleSelectionId([ch2, ch1, out], ['c1'], true), 'o1');

  // Hex color normalization
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
  assert.equal(normalizeHexColor('38BDF8'), '#38bdf8');
  assert.equal(normalizeHexColor('invalid'), null);
});

test('V10 polish: smooth diagonal corner scaling has zero discontinuity & keepRatio snap preserves exact aspect', () => {
  const snap = { x: 100, y: 100, width: 200, height: 100, rotation: 0 };
  // Crossing the 45-degree diagonal smoothly produces monotonic width/height with zero jump
  const r1 = computeAnchoredResize(snap, 'se', { x: 380, y: 239 }, { mode: 'box', keepRatio: true });
  const r2 = computeAnchoredResize(snap, 'se', { x: 380, y: 241 }, { mode: 'box', keepRatio: true });
  assert.ok(Math.abs(r2.width - r1.width) <= 2);
  assert.ok(Math.abs(r2.height - r1.height) <= 2);
  assertClose(r2.width / r2.height, 2.0, 0.03);

  // Aspect-ratio locked resize snap derives the other dimension instead of distorting the image
  const sib: CanvasNode = { id: 'sib', type: 'rect', x: 500, y: 100, width: 100, height: 100 };
  const snapped = computeResizeSnap(
    { x: 100, y: 100, width: 396, height: 198 },
    'se',
    [sib],
    8,
    { keepRatio: true },
  );
  assert.equal(snapped.box.width, 400);
  assert.equal(snapped.box.height, 200);
});

test('modifier labels follow the platform while bindings stay portable', () => {
  assert.equal(formatKeybinding('ctrl+alt+c', true), 'Cmd+Option+C');
  assert.equal(formatKeybinding('ctrl+alt+c', false), 'Ctrl+Alt+C');
  assert.equal(formatCompactKeybind('ctrl+alt+c', true), 'Cmd+Option+C');
  assert.equal(formatPlatformHint('Ctrl+K / Alt+Drag', true), 'Cmd+K / Option+Drag');
  assert.equal(fileManagerName(true), 'Finder');
  assert.equal(fileManagerName(false), 'Explorer');
  assert.equal(revealFileLabel(true), 'Reveal in Finder');
  assert.equal(revealFileLabel(false), 'Show in Folder');
});

test('clipboard paths include quoted app bundles, home paths and Windows files', () => {
  assert.equal(clipboardPath('"/Applications/My App.app"'), '/Applications/My App.app');
  assert.equal(clipboardPath("'~/Documents/A B'"), '~/Documents/A B');
  assert.equal(clipboardPath('C:\\A B'), 'C:\\A B');
  assert.equal(clipboardPath('/first\n/second'), undefined);
  assert.equal(clipboardPath('https://example.com/'), undefined);
});

test('normalizeRotation wraps group rotation into (-180, 180]', async () => {
  const { normalizeRotation } = await import('../src/geometry.ts');
  assert.equal(normalizeRotation(350 + 30), 20);
  assert.equal(normalizeRotation(-190), 170);
  assert.equal(normalizeRotation(-180), 180);
  assert.equal(normalizeRotation(12.345), 12.3);
});

test('Mac Control-click opens the secondary action and Cmd-click stays primary', () => {
  const click = { button: 0, ctrlKey: true, metaKey: false };
  assert.equal(effectiveMouseButton(click, true), 2);
  assert.equal(effectiveMouseButton(click, false), 0);
  assert.equal(effectiveMouseButton({ ...click, ctrlKey: false, metaKey: true }, true), 0);
});

test('Mac Option shortcuts match their base key for symbols and dead keys', () => {
  const modifiers = { ctrlKey: false, metaKey: true, altKey: true, shiftKey: false };
  assert.equal(normalizeKeyEvent({ ...modifiers, key: 'ç', code: 'KeyC' }, true), 'ctrl+alt+c');
  assert.equal(normalizeKeyEvent({ ...modifiers, key: 'Dead', code: 'KeyE' }, true), 'ctrl+alt+e');
});

test('V11.5: pointNearStroke hits anywhere along simplified/straight stroke segments', async () => {
  const { pointNearStroke } = await import('../src/geometry.ts');
  // 2-point Shift straight line spanning 400px horizontally
  const line = {
    id: 'st-line',
    tool: 'pen' as const,
    x: 100,
    y: 200,
    width: 400,
    height: 1,
    points: [0, 0, 400, 0],
    color: '#fff',
    strokeWidth: 4,
    opacity: 1,
  };
  assert.equal(pointNearStroke(300, 200, line, 10), true); // dead center of 400px segment
  assert.equal(pointNearStroke(300, 211, line, 10), true); // within radius + strokeWidth/2 = 12
  assert.equal(pointNearStroke(300, 225, line, 10), false); // outside radius
  assert.equal(pointNearStroke(50, 200, line, 10), false); // past endpoint

  // Single-point dot stroke
  const dot = {
    id: 'st-dot',
    tool: 'pen' as const,
    x: 50,
    y: 60,
    width: 1,
    height: 1,
    points: [0, 0],
    color: '#fff',
    strokeWidth: 6,
    opacity: 1,
  };
  assert.equal(pointNearStroke(55, 60, dot, 10), true);
  assert.equal(pointNearStroke(80, 60, dot, 10), false);
});

test('V11.5: buildSvgExport uses top-left rotation pivot and renders double-headed arrows + labels', async () => {
  const { buildSvgExport } = await import('../src/geometry.ts');
  const a: CanvasNode = { id: 'a', type: 'rect', x: 100, y: 200, width: 120, height: 80, rotation: 45 };
  const b: CanvasNode = { id: 'b', type: 'rect', x: 400, y: 200, width: 120, height: 80 };
  const edge: CanvasEdge = {
    id: 'e1',
    fromNode: 'a',
    toNode: 'b',
    arrowHead: 'both',
    label: 'Syncs',
  };
  const svg = buildSvgExport([a, b], [edge], [], new Map([['a', a], ['b', b]]), false, '#0f1115');
  assert.match(svg, /transform="rotate\(45 100 200\)"/);
  assert.match(svg, /marker-start="url\(#slate-arrow-start\)"/);
  assert.match(svg, /marker-end="url\(#slate-arrow\)"/);
  assert.match(svg, />Syncs<\/text>/);
});

test('V11.6: flipSelectionItems mirrors single & multi-selected nodes, strokes, edges and respects locks', async () => {
  const { buildSvgExport, normalizeNode } = await import('../src/geometry.ts');
  const a: CanvasNode = { id: 'a', type: 'callout', x: 0, y: 0, width: 100, height: 60, rotation: 30 };
  const b: CanvasNode = { id: 'b', type: 'triangle', x: 200, y: 0, width: 100, height: 60 };
  const locked: CanvasNode = { id: 'l', type: 'rect', x: 50, y: 50, width: 40, height: 40, locked: true };
  const st: Stroke = {
    id: 's1',
    tool: 'pen',
    x: 10,
    y: 20,
    width: 40,
    height: 20,
    points: [0, 0, 40, 20],
    color: '#fff',
    strokeWidth: 3,
    opacity: 1,
  };
  const ed: CanvasEdge = {
    id: 'e1',
    fromNode: 'a',
    fromSide: 'right',
    toNode: 'b',
    toSide: 'left',
    bendOffset: [12, -8],
  };

  // Single rotated node horizontal flip preserves visual center, negates rotation, sets flipX
  const cBefore = localToWorld(a.x, a.y, a.rotation || 0, a.width / 2, a.height / 2);
  const single = flipSelectionItems([a], [], [], ['a'], 'horizontal');
  assert.equal(single.changed, true);
  assert.equal(single.nodes[0].flipX, true);
  assert.equal(single.nodes[0].rotation, -30);
  const cAfter = localToWorld(
    single.nodes[0].x,
    single.nodes[0].y,
    single.nodes[0].rotation || 0,
    single.nodes[0].width / 2,
    single.nodes[0].height / 2,
  );
  assertClose(cAfter.x, cBefore.x, 0.1, 'visual center x preserved');
  assertClose(cAfter.y, cBefore.y, 0.1, 'visual center y preserved');

  // Second horizontal flip clears flipX cleanly
  const singleTwice = flipSelectionItems(single.nodes, [], [], ['a'], 'horizontal');
  assert.equal(singleTwice.nodes[0].flipX, undefined);
  assert.equal(singleTwice.nodes[0].rotation, 30);

  // Multi-select horizontal flip swaps positions, mirrors stroke points, flips internal edge sides & bendOffset
  const multi = flipSelectionItems([a, b, locked], [st], [ed], ['a', 'b', 'l', 's1'], 'horizontal');
  assert.equal(multi.changed, true);
  // Locked node untouched
  assert.deepEqual(multi.nodes[2], locked);
  // Stroke local X mirrored: (0,0)->(40,0), (40,20)->(0,20)
  assert.deepEqual(multi.strokes[0].points, [40, 0, 0, 20]);
  // Internal edge sides swapped and bendOffset X negated
  assert.equal(multi.edges[0].fromSide, 'left');
  assert.equal(multi.edges[0].toSide, 'right');
  assert.deepEqual(multi.edges[0].bendOffset, [-12, -8]);

  // Locked-only selection returns changed: false
  const lockedOnly = flipSelectionItems([locked], [], [], ['l'], 'vertical');
  assert.equal(lockedOnly.changed, false);

  // normalizeNode drops non-boolean flipX/flipY and SVG export includes flip transform
  const badNode = normalizeNode({ ...a, flipX: 'yes' as unknown as boolean });
  assert.equal(badNode.flipX, undefined);
  const flippedSvg = buildSvgExport([single.nodes[0]], [], [], new Map([['a', single.nodes[0]]]), false, '#0f1115');
  assert.match(flippedSvg, /scale\(-1 1\)/);
});

test('sticky SVG shares the card fold, defaults and independent text transform', () => {
  const note: CanvasNode = {
    id: 'n', type: 'sticky', x: 10, y: 20, width: 210, height: 180,
    flipX: true, flipY: true, text: 'A & B',
  };
  const svg = (n: CanvasNode) => buildSvgExport([n], [], [], new Map([[n.id, n]]), true, '#000');
  const result = svg(note);
  assert.match(result, /translate\(230 220\) scale\(-1 -1\)/);
  assert.ok(result.includes('points="10,20 220,20 220,178 198,200 10,200" fill="#2b2416" stroke="#f59e0b"'));
  assert.ok(result.includes('points="220,178 198,178 198,200"'));
  assert.ok(result.includes('filter="url(#sticky-shadow)"'));
  assert.match(result, /<\/g>\s*<text [^>]*fill="#fef3c7"[^>]*>A &amp; B<\/text>/);
  const custom = svg({ ...note, color: '#111111', strokeColor: '#222222', textColor: '#333333' });
  assert.ok(custom.includes('fill="#111111" stroke="#222222"'));
  assert.ok(custom.includes('fill="#333333"'));
  const wrapped = buildSvgExport(
    [{ ...note, textAlign: 'right', verticalAlign: 'top' }], [], [], new Map(), true, '#000', undefined,
    (layout) => {
      assert.equal(layout.width, 178);
      return ['one', 'two'];
    },
  );
  assert.ok(wrapped.includes('<text x="204" y="46.125"'));
  assert.ok(wrapped.includes('<text x="204" y="66.375"'));
  assert.ok(wrapped.includes('text-anchor="end"'));
});

test('similar items use only the first reference and exclude locked matches across categories', () => {
  const node: CanvasNode = { id: 'a', type: 'sticky', x: 0, y: 0, width: 10, height: 10, color: '#aBc' };
  const nodes: CanvasNode[] = [
    node, { ...node, id: 'b', color: '#123' }, { ...node, id: 'c', locked: true },
    { ...node, id: 'd', type: 'text', color: '', textColor: '#ABC' },
  ];
  const pen: Stroke = { id: 'p', tool: 'pen', color: '#abc', points: [0, 0, 1, 1], strokeWidth: 1, opacity: 1 };
  const strokes: Stroke[] = [
    pen, { ...pen, id: 'q', locked: true }, { ...pen, id: 'h', tool: 'highlighter' },
  ];
  const edges = [{ id: 'e', color: '#ABC' }, { id: 'f' }, { id: 'g', color: '#abc', locked: true }];
  const find = (ids: string[], mode: 'type' | 'color') => findSimilarItemIds(nodes, strokes, edges, ids, mode);
  assert.deepEqual(find(['b', 'p'], 'type'), ['a', 'b']);
  assert.deepEqual(find(['p'], 'type'), ['p']);
  assert.deepEqual(find(['e'], 'type'), ['e', 'f']);
  for (const id of ['a', 'd', 'p', 'e']) {
    assert.deepEqual(find([id, 'b'], 'color'), ['a', 'd', 'p', 'h', 'e']);
  }
  assert.deepEqual(find(['f'], 'color'), []);
  assert.deepEqual(find([], 'type'), []);
  assert.deepEqual(find(['missing', 'a'], 'type'), []);
});

test('distance measurements preserve exact gaps and round only the labels', () => {
  const a = { x: 0, y: -10, width: 100, height: 20 };
  const b = { ...a, x: 141.7, y: -5, height: 10 };
  const horizontal = [{ axis: 'h', x1: 100, y1: 0, x2: 141.7, y2: 0, label: '42px' }];
  assert.deepEqual(computeDistanceMeasurements(a, b), horizontal);
  assert.deepEqual(computeDistanceMeasurements(b, a), horizontal);
  assert.deepEqual(computeDistanceMeasurements(a, { ...a, y: 25 }), [
    { axis: 'v', x1: 50, y1: 10, x2: 50, y2: 25, label: '15px' },
  ]);
  assert.deepEqual(computeDistanceMeasurements(a, { ...b, y: 25 }).map((m) => m.label), ['42px', '15px']);
  assert.deepEqual(computeDistanceMeasurements(a, { ...b, x: 100.1 }), []);
  assert.deepEqual(computeDistanceMeasurements(a, { ...b, x: 100 }), []);
});

test('nested and overlapping boxes measure corresponding edges and omit aligned sides', () => {
  const outer = { x: 0, y: 0, width: 100, height: 100 };
  const inner = { x: 10, y: 20, width: 60, height: 40 };
  const offsets = computeDistanceMeasurements(outer, inner);
  assert.deepEqual(offsets, [
    { axis: 'h', x1: 0, y1: 40, x2: 10, y2: 40, label: '10px' },
    { axis: 'h', x1: 70, y1: 40, x2: 100, y2: 40, label: '30px' },
    { axis: 'v', x1: 40, y1: 0, x2: 40, y2: 20, label: '20px' },
    { axis: 'v', x1: 40, y1: 60, x2: 40, y2: 100, label: '40px' },
  ]);
  assert.deepEqual(computeDistanceMeasurements(inner, outer), offsets);
  assert.deepEqual(computeDistanceMeasurements(inner, inner), []);
  assert.deepEqual(computeDistanceMeasurements(outer, { ...outer, x: 20 }).map((m) => m.label), ['20px', '20px']);
});

test('V11.10: cycleListFormat cycles bullet -> numbered -> checklist -> plain and preserves indentation', async () => {
  const { cycleListFormat, formatAutoListPrefix, toggleChecklistLine } = await import('../src/geometry.ts');

  const plain = 'Alpha\n  Beta\n\nGamma';
  const bulleted = cycleListFormat(plain);
  assert.equal(bulleted, '• Alpha\n  • Beta\n\n• Gamma');

  const numbered = cycleListFormat(bulleted);
  assert.equal(numbered, '1. Alpha\n  2. Beta\n\n3. Gamma');

  const checklist = cycleListFormat(numbered);
  assert.equal(checklist, '☐ Alpha\n  ☐ Beta\n\n☐ Gamma');

  const toggled = toggleChecklistLine(checklist, 1);
  assert.equal(toggled, '☐ Alpha\n  ☑ Beta\n\n☐ Gamma');
  assert.equal(toggleChecklistLine(toggled!, 1), checklist);
  assert.equal(toggleChecklistLine(plain, 0), null);

  // Cycling checklist back to plain strips both ☐ and ☑
  assert.equal(cycleListFormat(toggled!), plain);

  // Markdown auto-list prefix formatting
  assert.equal(
    formatAutoListPrefix('- item 1\n  [ ] task a\n[] task b\n[x] done\n[X] also done'),
    '• item 1\n  ☐ task a\n☐ task b\n☑ done\n☑ also done',
  );
});

test('V12.2: computeResetRotationPosition preserves rotated visual center without teleporting', async () => {
  const { computeResetRotationPosition, localToWorld } = await import('../src/geometry.ts');

  for (const [x, y, w, h, rot] of [
    [240, 180, 160, 90, 45],
    [-120, 340, 200, 60, -90],
    [500, 250, 120, 120, 180],
    [80, 95, 210, 140, 27],
  ] as const) {
    const origCenter = localToWorld(x, y, rot, w / 2, h / 2);
    const resetPos = computeResetRotationPosition(x, y, w, h, rot);
    const nextCenter = { x: resetPos.x + w / 2, y: resetPos.y + h / 2 };
    assert.ok(Math.abs(nextCenter.x - origCenter.x) <= 1, `x drift for rot=${rot}`);
    assert.ok(Math.abs(nextCenter.y - origCenter.y) <= 1, `y drift for rot=${rot}`);
  }
});

test('V12.2: collectSectionSubtreeWithStrokes includes locked children, internal edges, and inner strokes', async () => {
  const { collectSectionSubtreeWithStrokes, normalizeStroke } = await import('../src/geometry.ts');

  const nodes: CanvasNode[] = [
    { id: 'sec', type: 'section', x: 0, y: 0, width: 400, height: 300, text: 'Artboard' },
    { id: 'in-1', type: 'rect', x: 30, y: 40, width: 100, height: 60, text: 'Inside' },
    { id: 'in-locked', type: 'image', x: 200, y: 50, width: 120, height: 80, locked: true },
    { id: 'out-1', type: 'rect', x: 600, y: 40, width: 100, height: 60, text: 'Outside' },
  ];
  const edges: CanvasEdge[] = [
    { id: 'e-in', fromNode: 'in-1', toNode: 'in-locked' },
    { id: 'e-cross', fromNode: 'in-1', toNode: 'out-1' },
  ];
  const strokes = [
    normalizeStroke({ id: 'st-in', tool: 'pen', points: [40, 180, 160, 220], color: '#fff', strokeWidth: 3, opacity: 1 }),
    normalizeStroke({ id: 'st-out', tool: 'pen', points: [620, 180, 740, 220], color: '#fff', strokeWidth: 3, opacity: 1 }),
  ];

  const sub = collectSectionSubtreeWithStrokes(['sec'], nodes, edges, strokes);
  assert.deepEqual([...sub.nodeIds].sort(), ['in-1', 'in-locked', 'sec']);
  assert.deepEqual([...sub.edgeIds], ['e-in']);
  assert.deepEqual([...sub.strokeIds], ['st-in']);
});

test('V12.2: buildMarkdownExport formats sections, checklists, stickies, links, wikilinks, and connections', async () => {
  const { buildMarkdownExport } = await import('../src/geometry.ts');

  assert.equal(buildMarkdownExport('Empty', [], []), '');

  const nodes: CanvasNode[] = [
    { id: 'sec-2', type: 'section', x: 500, y: 0, width: 320, height: 260, text: 'Next Steps' },
    { id: 'sec-1', type: 'section', x: 0, y: 0, width: 320, height: 260, text: 'Overview' },
    { id: 't1', type: 'text', x: 20, y: 40, width: 220, height: 80, text: '☐ Draft spec\n  ☑ Review PR\n• Bullet item' },
    { id: 'st1', type: 'sticky', x: 520, y: 40, width: 200, height: 120, text: 'Ship v12.2.0\n☐ Verify DMG' },
    { id: 'lnk', type: 'link', x: 520, y: 180, width: 200, height: 48, label: 'Slate Repo', url: 'https://github.com/sscoob/Slate' },
    { id: 'brd', type: 'board', x: 20, y: 340, width: 180, height: 48, boardTarget: 'Roadmap', label: 'Q2 Roadmap' },
  ];
  const edges: CanvasEdge[] = [
    { id: 'e1', fromNode: 't1', toNode: 'st1', label: 'leads to' },
  ];

  const md = buildMarkdownExport('Daily Plan', nodes, edges);
  assert.ok(md.startsWith('# Daily Plan\n\n## Overview\n\n'));
  assert.ok(md.includes('- [ ] Draft spec\n  - [x] Review PR\n- Bullet item'));
  assert.ok(md.includes('## Next Steps\n\n> Ship v12.2.0\n> - [ ] Verify DMG'));
  assert.ok(md.includes('- [Slate Repo](https://github.com/sscoob/Slate)'));
  assert.ok(md.includes('## Notes\n\n- [[Roadmap|Q2 Roadmap]]'));
  assert.ok(md.includes('## Connections\n\n- Draft spec — *leads to* → Ship v12.2.0'));
});
