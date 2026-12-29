import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { recognizeDrawnShape } from '../src/shapeRecognizer.ts';
import { computeAdaptiveGrid, orderPresentationSections } from '../src/geometry.ts';
import { BOARD_TEMPLATES, buildBoardTemplate } from '../src/templates.ts';
import type { CanvasNode } from '../src/types.ts';

// Vite resolves extensionless relative imports inside src/.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes('/src/') && /^\.\/[^.]+$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});
const { ipc } = await import('../src/ipc.ts');
const { useSlateStore } = await import('../src/store.ts');
hooks.deregister();

function sampleCircle(cx: number, cy: number, rx: number, ry: number, steps = 48, jitter = 2): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const j = Math.sin(i * 7) * jitter;
    pts.push(cx + Math.cos(a) * (rx + j), cy + Math.sin(a) * (ry + j));
  }
  return pts;
}

function samplePolyline(verts: Array<[number, number]>, stepsPerEdge = 12, jitter = 1.5): number[] {
  const pts: number[] = [];
  for (let e = 0; e < verts.length - 1; e++) {
    const [ax, ay] = verts[e];
    const [bx, by] = verts[e + 1];
    for (let s = 0; s < stepsPerEdge; s++) {
      const t = s / stepsPerEdge;
      const j = Math.sin((e * stepsPerEdge + s) * 5) * jitter;
      pts.push(ax + (bx - ax) * t + j, ay + (by - ay) * t - j);
    }
  }
  const last = verts[verts.length - 1];
  pts.push(last[0], last[1]);
  return pts;
}

test('Magic Ink recognizes circle, ellipse, rectangle, diamond, upright & inverted triangles, and straight lines', () => {
  const circle = recognizeDrawnShape(sampleCircle(200, 180, 60, 58), 1);
  assert.equal(circle?.kind, 'circle');
  assert.equal(circle?.label, 'Circle');
  assert.equal(circle?.width, circle?.height);

  const ellipse = recognizeDrawnShape(sampleCircle(200, 180, 110, 52), 1);
  assert.equal(ellipse?.kind, 'circle');
  assert.equal(ellipse?.label, 'Ellipse');
  assert.ok(ellipse && ellipse.width > ellipse.height * 1.5);

  const rect = recognizeDrawnShape(
    samplePolyline([
      [100, 100],
      [280, 100],
      [280, 210],
      [100, 210],
      [104, 103],
    ]),
    1,
  );
  assert.equal(rect?.kind, 'rect');
  assert.equal(rect?.label, 'Rectangle');

  const diamond = recognizeDrawnShape(
    samplePolyline([
      [200, 80],
      [290, 160],
      [200, 240],
      [110, 160],
      [202, 84],
    ]),
    1,
  );
  assert.equal(diamond?.kind, 'diamond');
  assert.equal(diamond?.label, 'Diamond');

  const triUp = recognizeDrawnShape(
    samplePolyline([
      [200, 60],
      [300, 220],
      [100, 220],
      [198, 65],
    ]),
    1,
  );
  assert.equal(triUp?.kind, 'triangle');
  assert.equal(triUp?.flipY, undefined);

  const triDown = recognizeDrawnShape(
    samplePolyline([
      [100, 60],
      [300, 60],
      [200, 220],
      [102, 64],
    ]),
    1,
  );
  assert.equal(triDown?.kind, 'triangle');
  assert.equal(triDown?.flipY, true);

  // Nearly horizontal straight line snaps cleanly to exact 0°
  const line = recognizeDrawnShape(
    samplePolyline([
      [50, 100],
      [260, 108],
    ], 16, 1),
    1,
  );
  assert.equal(line?.kind, 'line');
  if (line?.kind === 'line') {
    assert.equal(line.points[1], 100);
    assert.equal(line.points[3], 100);
  }
});

test('Magic Ink rejects wavy squiggles, open arcs, and tiny marks', () => {
  // Wavy horizontal squiggle
  const wave: number[] = [];
  for (let i = 0; i < 40; i++) {
    wave.push(i * 8, 100 + Math.sin(i * 0.9) * 32);
  }
  assert.equal(recognizeDrawnShape(wave, 1), null);

  // Open half-circle arc
  const arc: number[] = [];
  for (let i = 0; i <= 20; i++) {
    const a = (i / 20) * Math.PI;
    arc.push(200 + Math.cos(a) * 80, 200 + Math.sin(a) * 80);
  }
  assert.equal(recognizeDrawnShape(arc, 1), null);

  // Tiny mark
  assert.equal(recognizeDrawnShape([0, 0, 5, 2, 10, 4, 12, 5], 1), null);
});

test('orderPresentationSections orders frames row-by-row left-to-right and computeAdaptiveGrid prevents crowding', () => {
  const mkSec = (id: string, text: string, x: number, y: number): CanvasNode => ({
    id,
    type: 'section',
    text,
    x,
    y,
    width: 400,
    height: 260,
  });
  const ordered = orderPresentationSections([
    mkSec('s4', 'Row 2 Right', 520, 420),
    mkSec('s2', 'Row 1 Right', 500, 40),
    mkSec('s3', 'Row 2 Left', 40, 400),
    mkSec('s1', 'Row 1 Left', 20, 15),
  ]);
  assert.deepEqual(
    ordered.map((s) => s.id),
    ['s1', 's2', 's3', 's4'],
  );

  // Adaptive grid keeps spacing readable even at 15% zoom
  const zoomedOut = computeAdaptiveGrid(28, 0.15);
  assert.ok(zoomedOut.spacingPx >= 16 && zoomedOut.spacingPx <= 120);
  assert.ok(zoomedOut.opacity < 1);
  const normal = computeAdaptiveGrid(28, 1);
  assert.equal(normal.spacingPx, 28);
  assert.equal(normal.opacity, 1);
});

test('board templates build valid layouts and Presentation Mode + Magic Ink revert work cleanly in store', async () => {
  ipc.saveBoard = async () => {};
  let seq = 0;
  for (const tpl of BOARD_TEMPLATES) {
    const built = buildBoardTemplate(tpl.id, { x: 400, y: 300 }, '#38bdf8', (p) => `${p}-${++seq}`);
    assert.ok(built.nodes.length >= 4, `${tpl.id} should create nodes`);
    const ids = new Set(built.nodes.map((n) => n.id));
    assert.equal(ids.size, built.nodes.length);
  }

  useSlateStore.setState({
    nodes: [],
    edges: [],
    strokes: [],
    selectedIds: [],
    past: [],
    future: [],
    tool: 'select',
    viewport: { x: 10, y: 20, scale: 1 },
    settings: { ...useSlateStore.getState().settings, reducedMotion: true },
    presenting: false,
    presentSlides: [],
    presentSlideIndex: 0,
    presentRestore: null,
  });

  const store = useSlateStore.getState();
  store.insertTemplate('slides');
  assert.equal(useSlateStore.getState().past.length, 1);
  assert.equal(useSlateStore.getState().nodes.filter((n) => n.type === 'section').length, 3);

  // Start presentation -> enters laser tool with 3 slides, steps cleanly, and exits restoring viewport/tool
  useSlateStore.getState().startPresentation();
  assert.equal(useSlateStore.getState().presenting, true);
  assert.equal(useSlateStore.getState().tool, 'laser');
  assert.equal(useSlateStore.getState().presentSlides.length, 3);
  assert.equal(useSlateStore.getState().presentSlideIndex, 0);

  useSlateStore.getState().stepPresentation(1);
  assert.equal(useSlateStore.getState().presentSlideIndex, 1);

  useSlateStore.getState().stopPresentation();
  assert.equal(useSlateStore.getState().presenting, false);
  assert.equal(useSlateStore.getState().tool, 'select');

  // Magic Ink "Keep Sketch" swaps a snapped shape back to the original raw stroke
  useSlateStore.getState().addNode({
    id: 'magic-1',
    type: 'circle',
    x: 100,
    y: 100,
    width: 80,
    height: 80,
  });
  useSlateStore.getState().replaceMagicInkNodeWithStroke('magic-1', {
    id: 'raw-1',
    tool: 'pen',
    points: [100, 100, 180, 100, 180, 180, 100, 180],
    color: '#fff',
    strokeWidth: 4,
    opacity: 1,
  });
  assert.equal(useSlateStore.getState().nodes.some((n) => n.id === 'magic-1'), false);
  assert.equal(useSlateStore.getState().strokes.some((s) => s.id === 'raw-1'), true);
  await store.flushSaveNow();
});

test('Magic Ink recognizes a single-stroke hand-drawn Arrow and ignores straight lines', () => {
  // Shaft from (100, 200) -> (340, 200) + chevron head back to (312, 178) -> (340, 200) -> (312, 222)
  const arrowPts: number[] = [];
  for (let i = 0; i <= 12; i++) {
    arrowPts.push(100 + i * 20, 200 + Math.sin(i * 0.4) * 1.2);
  }
  arrowPts.push(326, 189, 312, 178, 326, 189, 340, 200, 326, 211, 312, 222);
  const hit = recognizeDrawnShape(arrowPts, 1);
  assert.ok(hit && hit.kind === 'arrow', `Expected arrow, got ${hit?.kind}`);
  assert.equal(hit.fromPoint[0], 100);
  assert.equal(hit.fromPoint[1], 200);
  assert.ok(Math.abs(hit.toPoint[0] - 340) <= 2);
  assert.ok(Math.abs(hit.toPoint[1] - 200) <= 2);
});

test('Presentation overview toggles cleanly and Pros & Cons starter + Magic Ink arrow undo work', async () => {
  ipc.saveBoard = async () => {};
  ipc.saveSettings = async () => {};
  useSlateStore.setState({
    activeBoardId: 'DecisionBoard',
    nodes: [],
    edges: [],
    strokes: [],
    selectedIds: [],
    past: [],
    future: [],
    tool: 'select',
    viewport: { x: 0, y: 0, scale: 1 },
    settings: { ...useSlateStore.getState().settings, reducedMotion: true },
    presenting: false,
    presentSlides: [],
    presentSlideIndex: 0,
    presentOverview: false,
    presentRestore: null,
  });

  // Pros & Cons starter creates 2 sections, 2 checklist text nodes, and 1 verdict sticky
  useSlateStore.getState().insertTemplate('pros-cons');
  const s1 = useSlateStore.getState();
  assert.equal(s1.nodes.filter((n) => n.type === 'section').length, 2);
  assert.equal(s1.nodes.filter((n) => n.type === 'sticky').length, 1);
  assert.ok(s1.nodes.some((n) => n.type === 'text' && (n.text || '').includes('☐')));

  // Presentation overview toggles on/off and resets when jumping slides
  useSlateStore.getState().startPresentation();
  assert.equal(useSlateStore.getState().presentOverview, false);
  useSlateStore.getState().togglePresentationOverview();
  assert.equal(useSlateStore.getState().presentOverview, true);
  useSlateStore.getState().goToPresentationSlide(1);
  assert.equal(useSlateStore.getState().presentOverview, false);
  assert.equal(useSlateStore.getState().presentSlideIndex, 1);
  useSlateStore.getState().stopPresentation();
  assert.equal(useSlateStore.getState().presenting, false);

  // Magic Ink Arrow "Keep Sketch" replaces snapped edge with original stroke
  useSlateStore.getState().addEdge({
    id: 'magic-edge-1',
    fromPoint: [100, 100],
    toPoint: [300, 100],
    arrowHead: 'end',
  });
  useSlateStore.getState().replaceMagicInkEdgeWithStroke('magic-edge-1', {
    id: 'raw-arrow-1',
    tool: 'pen',
    points: [100, 100, 300, 100, 280, 85],
    color: '#fff',
    strokeWidth: 3,
    opacity: 1,
  });
  assert.equal(useSlateStore.getState().edges.some((e) => e.id === 'magic-edge-1'), false);
  assert.equal(useSlateStore.getState().strokes.some((st) => st.id === 'raw-arrow-1'), true);
  await useSlateStore.getState().flushSaveNow();
});

test('V12.2: replaceMagicInkStroke swaps in 1 undo step, ignores missing stroke, and stopPresentation clears modal/edit state', async () => {
  const { STICKY_STYLE, STICKY_THEMES } = await import('../src/geometry.ts');
  assert.equal(STICKY_THEMES.length, 6);
  assert.equal(STICKY_STYLE.color, STICKY_THEMES[0].color);
  assert.equal(STICKY_STYLE.strokeColor, STICKY_THEMES[0].strokeColor);

  ipc.saveBoard = async () => {};
  useSlateStore.setState({
    activeBoardId: 'MagicStrokeTest',
    nodes: [{ id: 'sec-1', type: 'section', x: 0, y: 0, width: 400, height: 240, text: 'S1' }],
    edges: [],
    strokes: [],
    selectedIds: [],
    past: [],
    future: [],
    presenting: false,
    presentSlides: [],
    presentSlideIndex: 0,
    presentRestore: null,
  });

  // Add snapped straight line, then revert via replaceMagicInkStroke
  useSlateStore.getState().addStroke({
    id: 'line-1',
    tool: 'pen',
    points: [0, 0, 200, 0],
    color: '#fff',
    strokeWidth: 3,
    opacity: 1,
  });
  assert.equal(useSlateStore.getState().past.length, 1);

  useSlateStore.getState().replaceMagicInkStroke('line-1', {
    id: 'line-1-raw',
    tool: 'pen',
    points: [0, 0, 100, 14, 200, 0],
    color: '#fff',
    strokeWidth: 3,
    opacity: 1,
  });
  assert.equal(useSlateStore.getState().past.length, 2, 'Should record exactly 1 undo step for Keep Sketch');
  assert.equal(useSlateStore.getState().strokes.length, 1);
  assert.equal(useSlateStore.getState().strokes[0].id, 'line-1-raw');

  // Calling again on an already-replaced/deleted stroke must be a safe no-op (no resurrection)
  useSlateStore.getState().replaceMagicInkStroke('line-1', {
    id: 'should-not-appear',
    tool: 'pen',
    points: [0, 0, 50, 50],
    color: '#fff',
    strokeWidth: 3,
    opacity: 1,
  });
  assert.equal(useSlateStore.getState().strokes.length, 1);
  assert.equal(useSlateStore.getState().strokes[0].id, 'line-1-raw');

  // stopPresentation clears any stray editing/crop/menu state
  useSlateStore.getState().startPresentation();
  useSlateStore.setState({
    editingNodeId: 'sec-1',
    editingEdgeId: 'e-ghost',
    croppingNodeId: 'img-ghost',
    contextMenu: { x: 10, y: 10, worldX: 10, worldY: 10 },
  });
  useSlateStore.getState().stopPresentation();
  const after = useSlateStore.getState();
  assert.equal(after.presenting, false);
  assert.equal(after.editingNodeId, null);
  assert.equal(after.editingEdgeId, null);
  assert.equal(after.croppingNodeId, null);
  assert.equal(after.contextMenu, null);
  await after.flushSaveNow();
});
