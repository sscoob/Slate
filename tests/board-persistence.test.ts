import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Vite resolves the application's extensionless imports in production.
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
const { cycleListFormat } = await import('../src/geometry.ts');
hooks.deregister();

const originalIpc = { ...ipc };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test.beforeEach(() => {
  useSlateStore.setState(useSlateStore.getInitialState(), true);
  useSlateStore.setState({ activeBoardId: 'A' });
});
test.afterEach(() => Object.assign(ipc, originalIpc));

test('in-flight board operations expire when switching away and back', async () => {
  ipc.loadBoard = async () => '{}';
  ipc.saveSettings = async () => {};
  useSlateStore.setState({
    settings: { ...useSlateStore.getState().settings, lastBoardId: 'B' },
  });
  const store = useSlateStore.getState();
  const isCurrentBoard = store.captureBoardTarget();
  assert.equal(isCurrentBoard(), true);
  await store.selectBoard('B');
  assert.equal(isCurrentBoard(), false);
  useSlateStore.setState({ settings: { ...useSlateStore.getState().settings, lastBoardId: 'A' } });
  await store.selectBoard('A');
  assert.equal(isCurrentBoard(), false);
  assert.equal(store.captureBoardTarget()(), true);
});

test('inline text editing records one undo step before the first change', async () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({
    nodes: [{ id: 'note', type: 'text', x: 0, y: 0, width: 120, height: 40, text: 'Before' }],
  });
  const store = useSlateStore.getState();
  store.setEditingNodeId('note');
  store.updateNode('note', { text: 'During' });
  store.updateNode('note', { text: 'After', height: 80 });
  store.setEditingNodeId(null);
  assert.equal(useSlateStore.getState().past.length, 1);
  store.undo();
  assert.equal(useSlateStore.getState().nodes[0].text, 'Before');
  assert.equal(useSlateStore.getState().nodes[0].height, 40);
  store.redo();
  assert.equal(useSlateStore.getState().nodes[0].text, 'After');
  await store.flushSaveNow();
});

test('editing a connector no-op leaves history intact and a change is undoable', async () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({ edges: [{ id: 'edge', fromNode: 'a', toNode: 'b', label: 'Before' }] });
  const store = useSlateStore.getState();
  store.setEditingEdgeId('edge');
  store.updateEdge('edge', { label: 'Before' });
  assert.equal(useSlateStore.getState().past.length, 0);
  store.updateEdge('edge', { label: 'After' });
  store.setEditingEdgeId(null);
  store.undo();
  assert.equal(useSlateStore.getState().edges[0].label, 'Before');
  await store.flushSaveNow();
});

test('batch formatting retains distinct text and locked items and undoes together', async () => {
  ipc.saveBoard = async () => {};
  const geometry = { x: 0, y: 0, width: 120, height: 40 };
  useSlateStore.setState({ nodes: [
    { ...geometry, id: 'first', type: 'text', text: 'First' },
    { ...geometry, id: 'second', type: 'text', text: 'Second' },
    { ...geometry, id: 'locked', type: 'text', text: 'Locked', locked: true },
  ] });
  const store = useSlateStore.getState();
  store.updateNodes(new Map(store.nodes.map((node) => [node.id, { text: cycleListFormat(node.text!) }])));
  assert.deepEqual(useSlateStore.getState().nodes.map((node) => node.text), ['• First', '• Second', 'Locked']);
  assert.equal(useSlateStore.getState().past.length, 1);
  store.undo();
  assert.deepEqual(useSlateStore.getState().nodes.map((node) => node.text), ['First', 'Second', 'Locked']);
  await store.flushSaveNow();
});

test('a clean board is not written back over external edits', async () => {
  let writes = 0;
  ipc.saveBoard = async () => { writes++; };
  await useSlateStore.getState().flushSaveNow();
  assert.equal(writes, 0);
});

test('flush waits for edits made during a write and serializes them', async () => {
  const firstWrite = deferred<void>();
  const positions: number[] = [];
  ipc.saveBoard = async (_id, raw) => {
    positions.push(JSON.parse(raw).slate.viewport.x);
    if (positions.length === 1) await firstWrite.promise;
  };
  const store = useSlateStore.getState();
  store.setViewport({ x: 1, y: 0, scale: 1 });
  const first = store.flushSaveNow();
  store.setViewport({ x: 2, y: 0, scale: 1 });
  const second = store.flushSaveNow();
  const writesWhileFirstPending = [...positions];
  firstWrite.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(writesWhileFirstPending, [1]);
  assert.deepEqual(positions, [1, 2]);
});

test('a failed save keeps the current board open when switching', async () => {
  ipc.saveBoard = async () => { throw Error('disk full'); };
  ipc.loadBoard = async () => '{}';
  useSlateStore.setState({ settings: { ...useSlateStore.getState().settings, lastBoardId: 'B' } });
  const store = useSlateStore.getState();
  store.setViewport({ x: 12, y: 0, scale: 1 });
  await store.selectBoard('B');
  assert.equal(useSlateStore.getState().activeBoardId, 'A');
  assert.equal(useSlateStore.getState().saveStatus, 'error');
});

test('deleting the last board clears the active document', async () => {
  ipc.deleteBoard = async () => {};
  ipc.listBoards = async () => [];
  await useSlateStore.getState().deleteBoardById('A');
  assert.equal(useSlateStore.getState().activeBoardId, null);
});

test('late board loads cannot override the latest selection', async () => {
  const oldLoad = deferred<string>();
  ipc.loadBoard = (id) => id === 'B' ? oldLoad.promise : Promise.resolve('{}');
  useSlateStore.setState({ settings: { ...useSlateStore.getState().settings, lastBoardId: 'C' } });
  const store = useSlateStore.getState();
  const oldSelection = store.selectBoard('B');
  await store.selectBoard('C');
  oldLoad.resolve('{}');
  await oldSelection;
  assert.equal(useSlateStore.getState().activeBoardId, 'C');
});

test('an external reload cannot roll back edits made while it is reading', async () => {
  const diskRead = deferred<string>();
  ipc.loadBoard = () => diskRead.promise;
  ipc.saveBoard = async () => {};
  const store = useSlateStore.getState();
  const reload = store.reloadActiveBoardFromDisk();
  store.setViewport({ x: 34, y: 0, scale: 1 });
  diskRead.resolve('{"nodes":[{"id":"stale"}]}');
  await reload;
  assert.deepEqual(useSlateStore.getState().nodes, []);
  assert.equal(useSlateStore.getState().saveStatus, 'saving');
  await store.flushSaveNow();
});

test('malformed board JSON leaves the current board open', async () => {
  ipc.loadBoard = async () => '{';
  useSlateStore.setState({ settings: { ...useSlateStore.getState().settings, lastBoardId: 'B' } });
  await useSlateStore.getState().selectBoard('B');
  assert.equal(useSlateStore.getState().activeBoardId, 'A');
  assert.match(useSlateStore.getState().toast ?? '', /Could not open board/);
});

test('wrong collection types cannot be opened as an empty board', async () => {
  for (const raw of ['{"nodes":{}}', '{"edges":null}', '{"slate":{"strokes":"broken"}}']) {
    ipc.loadBoard = async () => raw;
    await useSlateStore.getState().selectBoard('B');
    assert.equal(useSlateStore.getState().activeBoardId, 'A');
    assert.match(useSlateStore.getState().toast ?? '', /Invalid board item list/);
  }
});

test('saving preserves board fields written by other tools', async () => {
  const node = { id: 'note', type: 'text', x: 0, y: 0, width: 120, height: 40, extra: 'node' };
  ipc.loadBoard = async () => JSON.stringify({
    nodes: [node], edges: [], extension: { revision: 3 }, slate: { extra: ['keep'] },
  });
  ipc.saveSettings = async () => {};
  let saved = '';
  ipc.saveBoard = async (_id, json) => { saved = json; };
  const store = useSlateStore.getState();
  await store.selectBoard('B');
  store.updateNode('note', { text: 'Edited' });
  await store.flushSaveNow();
  const doc = JSON.parse(saved);
  assert.deepEqual(doc.extension, { revision: 3 });
  assert.deepEqual(doc.slate.extra, ['keep']);
  assert.deepEqual(doc.nodes, [{ ...node, text: 'Edited' }]);
});

test('invalid saved zoom or position opens with a usable viewport', async () => {
  for (const viewport of [{ x: 0, y: 0, scale: 0 }, { scale: 1 }]) {
    useSlateStore.setState({ activeBoardId: 'A', settings: { ...useSlateStore.getState().settings, lastBoardId: 'B' } });
    ipc.loadBoard = async () => JSON.stringify({ slate: { viewport } });
    await useSlateStore.getState().selectBoard('B');
    assert.equal(useSlateStore.getState().activeBoardId, 'B');
    assert.deepEqual(useSlateStore.getState().viewport, { x: 0, y: 0, scale: 1 });
  }
});

test('renaming a board persists its new ID for pinning and next launch', async (t) => {
  const meta = { id: 'new', name: 'new', path: 'new.canvas', updatedAt: 0 };
  ipc.renameBoard = async () => meta;
  ipc.listBoards = async () => [meta];
  let saved = '';
  ipc.saveSettings = async (raw) => { saved = raw; };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: { style: { setProperty() {} }, setAttribute() {} },
  } });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  useSlateStore.setState({ settings: { ...useSlateStore.getState().settings, pinnedBoards: ['Z', 'A'], lastBoardId: 'A' } });
  await useSlateStore.getState().renameActiveBoard('A', 'new');
  // Settings writes are debounced; flushing is what close/quit does.
  await useSlateStore.getState().flushSettingsNow();
  assert.equal(useSlateStore.getState().activeBoardId, meta.id);
  assert.equal(JSON.parse(saved).lastBoardId, meta.id);
  assert.deepEqual(JSON.parse(saved).pinnedBoards, ['Z', meta.id]);
});

test('renaming another board patches live links without replacing unsaved edits', async () => {
  const boardA = { id: 'A', name: 'A', path: 'A.canvas', updatedAt: 0 };
  const renamed = { id: 'Renamed', name: 'Renamed', path: 'Renamed.canvas', updatedAt: 0 };
  const link = { id: 'link', type: 'board' as const, boardTarget: 'B', x: 0, y: 0, width: 120, height: 40 };
  useSlateStore.setState({ boards: [boardA], nodes: [link] });
  ipc.renameBoard = async () => renamed;
  ipc.listBoards = async () => [boardA, renamed];
  let loads = 0;
  let saved = '';
  ipc.loadBoard = async () => { loads += 1; return '{}'; };
  ipc.saveBoard = async (_id, json) => { saved = json; };
  const store = useSlateStore.getState();
  store.updateNode('link', { x: 224 }, true);
  await store.renameActiveBoard('B', 'Renamed');
  assert.equal(loads, 0);
  await store.flushSaveNow();
  assert.deepEqual(JSON.parse(saved).nodes, [{ ...link, x: 224, boardTarget: 'Renamed' }]);
  store.undo();
  assert.deepEqual(useSlateStore.getState().nodes, [{ ...link, boardTarget: 'Renamed' }]);
  await store.flushSaveNow();
});

test('cleanup protects current, undo, redo and copied assets', async () => {
  const snapshot = (file: string) => ({
    nodes: [{ id: file, type: 'image' as const, x: 0, y: 0, width: 10, height: 10, file }],
    edges: [], strokes: [],
  });
  useSlateStore.setState({
    nodes: snapshot('assets/current.png').nodes,
    past: [snapshot('assets/undo.png')],
    future: [snapshot('assets/redo.png')],
    clipboard: snapshot('assets/copied.png'),
  });
  let protectedPaths: string[] = [];
  ipc.cleanUnusedAssets = async (paths) => {
    protectedPaths = paths;
    return { removedCount: 0, freedBytes: 0 };
  };
  await useSlateStore.getState().cleanUnusedAssets();
  assert.deepEqual(protectedPaths.sort(), [
    'assets/copied.png', 'assets/current.png', 'assets/redo.png', 'assets/undo.png',
  ]);
});

test('an empty text box is removed when editing ends, along with its creation undo step', () => {
  ipc.saveBoard = async () => {};
  const store = useSlateStore.getState();
  store.addNode({ id: 'stray', type: 'text', x: 0, y: 0, width: 240, height: 44, text: '' });
  store.setEditingNodeId('stray');
  store.updateNode('stray', { text: 'a' });
  store.updateNode('stray', { text: '' });
  store.setEditingNodeId(null);
  const s = useSlateStore.getState();
  assert.equal(s.nodes.length, 0);
  assert.equal(s.past.length, 0);
});

test('a text box that had text keeps an undo step back to that text when emptied', () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({
    nodes: [{ id: 'note', type: 'text', x: 0, y: 0, width: 120, height: 40, text: 'Keep me' }],
  });
  const store = useSlateStore.getState();
  store.setEditingNodeId('note');
  store.updateNode('note', { text: '' });
  store.setEditingNodeId(null);
  assert.equal(useSlateStore.getState().nodes.length, 0);
  useSlateStore.getState().undo();
  assert.equal(useSlateStore.getState().nodes[0]?.text, 'Keep me');
});

test('text with a background pill or real text is never auto-removed', () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({
    nodes: [
      { id: 'pill', type: 'text', x: 0, y: 0, width: 120, height: 40, text: '', hasBackground: true },
      { id: 'shape', type: 'rect', x: 0, y: 0, width: 120, height: 40, text: '' },
    ],
  });
  const store = useSlateStore.getState();
  store.setEditingNodeId('pill');
  store.setEditingNodeId('shape');
  store.setEditingNodeId(null);
  assert.equal(useSlateStore.getState().nodes.length, 2);
});

test('a new toast drops the previous toast action so Undo never sticks to other messages', () => {
  const store = useSlateStore.getState();
  let ran = 0;
  store.showToast('Deleted "X"', { label: 'Undo', run: () => { ran += 1; } });
  assert.equal(useSlateStore.getState().toastAction?.label, 'Undo');
  store.showToast('Copied');
  assert.equal(useSlateStore.getState().toastAction, null);
  assert.equal(useSlateStore.getState().undoDeleteBoard, null);
  assert.equal(ran, 0);
});

test('deleting items offers an Undo that only reverts that delete', () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({
    nodes: [
      { id: 'a', type: 'rect', x: 0, y: 0, width: 10, height: 10 },
      { id: 'b', type: 'rect', x: 20, y: 0, width: 10, height: 10, locked: true },
    ],
    selectedIds: ['a', 'b'],
  });
  useSlateStore.getState().deleteSelected();
  const s = useSlateStore.getState();
  assert.equal(s.toast, 'Deleted 1 item');
  assert.deepEqual(s.nodes.map((n) => n.id), ['b']);
  s.toastAction?.run();
  assert.deepEqual(useSlateStore.getState().nodes.map((n) => n.id), ['a', 'b']);

  // Only locked items: nothing is deleted and no empty undo step is added.
  useSlateStore.setState({ selectedIds: ['b'], past: [] });
  useSlateStore.getState().deleteSelected();
  assert.equal(useSlateStore.getState().past.length, 0);
  assert.equal(useSlateStore.getState().nodes.length, 2);
});

test('leaving the highlighter gives the pen its own color back', () => {
  const store = useSlateStore.getState();
  store.setTool('pen');
  store.setStrokeColor('#60a5fa');
  store.setTool('highlighter');
  useSlateStore.getState().setStrokeColor('#fbbf24');
  useSlateStore.getState().setTool('pen');
  assert.equal(useSlateStore.getState().strokeColor, '#60a5fa');
});

test('erasing several strokes in one drag is a single undo step', () => {
  ipc.saveBoard = async () => {};
  const stroke = (id: string) => ({
    id, tool: 'pen' as const, x: 0, y: 0, width: 10, height: 10, points: [0, 0, 5, 5], color: '#fff', strokeWidth: 2, opacity: 1,
  });
  useSlateStore.setState({ strokes: [stroke('s1'), stroke('s2'), stroke('s3')] });
  const store = useSlateStore.getState();
  store.removeStroke('s1', true);
  store.removeStroke('s2', false);
  store.removeStroke('s3', false);
  assert.equal(useSlateStore.getState().past.length, 1);
  useSlateStore.getState().undo();
  assert.equal(useSlateStore.getState().strokes.length, 3);
});

test('settings writes serialize and a delayed reload cannot roll back completed edits', async (t) => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: { style: { setProperty() {} }, setAttribute() {} },
  } });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const read = deferred<string>();
  const first = deferred<void>();
  const writes: number[] = [];
  ipc.loadSettings = () => read.promise;
  ipc.saveSettings = async raw => {
    writes.push(JSON.parse(raw).uiScale);
    if (writes.length === 1) await first.promise;
  };
  const store = useSlateStore.getState();
  const reload = store.reloadSettingsFromDisk();
  store.updateSettings({ uiScale: 1.2 });
  const saving = store.flushSettingsNow();
  store.updateSettings({ uiScale: 1.4 });
  const next = store.flushSettingsNow();
  assert.deepEqual(writes, [1.2]);
  first.resolve();
  await Promise.all([saving, next]);
  read.resolve('{"uiScale":1,"reducedMotion":true}');
  await reload;
  assert.deepEqual(writes, [1.2, 1.4]);
  assert.equal(useSlateStore.getState().settings.uiScale, 1.4);
});

test('search opens the matching connector and preserves viewport extensions on navigation', async t => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { innerWidth: 1280, innerHeight: 800 } });
  t.after(() => Reflect.deleteProperty(globalThis, 'window'));
  const store = useSlateStore.getState();
  useSlateStore.setState({ settings: { ...store.settings, reducedMotion: true, lastBoardId: 'B' } });
  ipc.loadBoard = async () => JSON.stringify({
    edges: [{ id: 'edge', label: 'Needle', fromPoint: [100, 100], toPoint: [300, 100] }],
    slate: { viewport: { scale: 1, extension: 123 } },
  });
  let saved = '';
  ipc.saveBoard = async (_, raw) => { saved = raw; };
  await store.selectBoard('B', 'needle');
  assert.deepEqual(useSlateStore.getState().selectedIds, ['edge']);
  await store.flushSaveNow();
  assert.deepEqual(JSON.parse(saved).slate.viewport, { x: 440, y: 300, scale: 1, extension: 123 });
});

test('settings changes are written once after a burst, and a pending write blocks stale reloads', async (t) => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: { style: { setProperty() {} }, setAttribute() {} },
  } });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  const writes: string[] = [];
  let loads = 0;
  ipc.saveSettings = async (raw) => { writes.push(raw); };
  ipc.loadSettings = async () => { loads += 1; return '{"uiScale": 1}'; };
  const store = useSlateStore.getState();
  for (const scale of [1.1, 1.2, 1.3]) store.updateSettings({ uiScale: scale });
  assert.equal(writes.length, 0);
  await store.reloadSettingsFromDisk();
  assert.equal(loads, 0);
  assert.equal(useSlateStore.getState().settings.uiScale, 1.3);
  await store.flushSettingsNow();
  assert.equal(writes.length, 1);
  assert.equal(JSON.parse(writes[0]).uiScale, 1.3);
});

test('copying items stores readable text for other apps', () => {
  useSlateStore.setState({
    nodes: [{ id: 't', type: 'text', x: 0, y: 0, width: 10, height: 10, text: 'Hello world' }],
    selectedIds: ['t'],
  });
  assert.equal(useSlateStore.getState().copySelection(), true);
  assert.equal(useSlateStore.getState().clipboardText, 'Hello world');
});

test('pressing a handle without moving leaves no undo step and keeps redo', async () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({ nodes: [{ id: 'n', type: 'rect', x: 0, y: 0, width: 50, height: 50 }] });
  const store = useSlateStore.getState();
  store.pushHistory();
  store.updateNode('n', { x: 10 }, false);
  store.undo();
  assert.equal(useSlateStore.getState().future.length, 1);
  store.pushHistory();
  store.discardHistoryIfUnchanged();
  assert.equal(useSlateStore.getState().past.length, 0);
  assert.equal(useSlateStore.getState().future.length, 1);
  store.redo();
  assert.equal(useSlateStore.getState().nodes[0].x, 10);
  // A real change is kept.
  store.pushHistory();
  store.updateNode('n', { x: 20 }, false);
  store.discardHistoryIfUnchanged();
  assert.equal(useSlateStore.getState().past.length, 2);
  await store.flushSaveNow();
});

test('Esc mid-gesture restores the board and leaves no redo step', async () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({ nodes: [{ id: 'n', type: 'rect', x: 0, y: 0, width: 50, height: 50 }] });
  const store = useSlateStore.getState();
  store.pushHistory();
  store.applyLiveTransform(new Map([['n', { width: 300 }]]), new Map());
  store.cancelHistoryGesture();
  const s = useSlateStore.getState();
  assert.equal(s.nodes[0].width, 50);
  assert.equal(s.past.length, 0);
  assert.equal(s.future.length, 0);
  await store.flushSaveNow();
});

test('previous board toggles between the last two boards and survives a rename', async () => {
  ipc.loadBoard = async () => '{}';
  ipc.saveBoard = async () => {};
  ipc.saveSettings = async () => {};
  const meta = (id: string) => ({ id, name: id, path: `${id}.canvas`, updatedAt: 0 });
  useSlateStore.setState({ boards: [meta('A'), meta('B')] });
  const store = useSlateStore.getState();
  await store.selectPreviousBoard();
  assert.equal(useSlateStore.getState().activeBoardId, 'A');
  assert.match(useSlateStore.getState().toast ?? '', /No previous board/);
  await store.selectBoard('B');
  await store.selectPreviousBoard();
  assert.equal(useSlateStore.getState().activeBoardId, 'A');
  await store.selectPreviousBoard();
  assert.equal(useSlateStore.getState().activeBoardId, 'B');
  await store.flushSettingsNow();
});

test('bringSelectedForward/sendSelectedBackward reorder strokes and skip no-op undo steps', async () => {
  ipc.saveBoard = async () => {};
  const st = (id: string) => ({
    id, tool: 'pen' as const, x: 0, y: 0, width: 10, height: 10, points: [0, 0, 5, 5], color: '#fff', strokeWidth: 2, opacity: 1,
  });
  useSlateStore.setState({ strokes: [st('s1'), st('s2')], selectedIds: ['s1'], past: [], future: [] });
  const store = useSlateStore.getState();
  store.bringSelectedForward();
  assert.deepEqual(useSlateStore.getState().strokes.map((s) => s.id), ['s2', 's1']);
  assert.equal(useSlateStore.getState().past.length, 1);
  // Already at top: calling again must not push a no-op undo entry
  store.bringSelectedForward();
  assert.equal(useSlateStore.getState().past.length, 1);
  store.sendSelectedBackward();
  assert.deepEqual(useSlateStore.getState().strokes.map((s) => s.id), ['s1', 's2']);
  assert.equal(useSlateStore.getState().past.length, 2);
  await store.flushSaveNow();
});

test('animateViewportTo snaps immediately when reducedMotion is enabled', async () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState((s) => ({
    settings: { ...s.settings, reducedMotion: true },
    viewport: { x: 0, y: 0, scale: 1 },
  }));
  useSlateStore.getState().animateViewportTo({ x: 250, y: -120, scale: 1.5 });
  assert.deepEqual(useSlateStore.getState().viewport, { x: 250, y: -120, scale: 1.5 });
  await useSlateStore.getState().flushSaveNow();
});

test('failed settings save stays dirty and retries on next flush', async (t) => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: { style: { setProperty() {} }, setAttribute() {} },
  } });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  let attempts = 0;
  ipc.saveSettings = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('disk busy');
  };
  const store = useSlateStore.getState();
  store.updateSettings({ uiScale: 1.25 });
  await store.flushSettingsNow();
  assert.equal(attempts, 1);
  // Second flush must retry because the first failed
  await store.flushSettingsNow();
  assert.equal(attempts, 2);
});

test('cutSelection returns false on locked items and no-op ungroup/z-order skip undo', async () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({
    nodes: [{ id: 'n1', type: 'rect', x: 0, y: 0, width: 50, height: 50, locked: true }],
    selectedIds: ['n1'],
    clipboard: null,
    past: [],
    future: [],
  });
  const store = useSlateStore.getState();
  assert.equal(store.cutSelection(), false);
  assert.equal(useSlateStore.getState().clipboard, null);
  assert.equal(useSlateStore.getState().nodes.length, 1);

  // No-op ungroup, bringToFront, sendToBack on a single ungrouped node push 0 undo steps
  store.ungroupSelected();
  store.bringSelectedToFront();
  store.sendSelectedToBack();
  assert.equal(useSlateStore.getState().past.length, 0);
  await store.flushSaveNow();
});

test('convertSelectedShapes swaps unlocked shapes in-place, skips sections/locked, and records one undo', async () => {
  ipc.saveBoard = async () => {};
  useSlateStore.setState({
    nodes: [
      { id: 'n1', type: 'rect', x: 10, y: 20, width: 120, height: 80, text: 'Decision', color: '#1e293b' },
      { id: 'sec', type: 'section', x: 0, y: 0, width: 400, height: 300, text: 'Frame' },
      { id: 'lk', type: 'rect', x: 200, y: 20, width: 80, height: 80, locked: true },
    ],
    edges: [{ id: 'e1', fromNode: 'n1', toNode: 'lk' }],
    selectedIds: ['n1', 'sec', 'lk'],
    past: [],
    future: [],
  });
  const store = useSlateStore.getState();
  store.convertSelectedShapes('diamond');
  const after = useSlateStore.getState();
  assert.equal(after.nodes[0].type, 'diamond');
  assert.equal(after.nodes[0].text, 'Decision');
  assert.equal(after.nodes[0].color, '#1e293b');
  assert.equal(after.nodes[1].type, 'section');
  assert.equal(after.nodes[2].type, 'rect');
  assert.equal(after.edges[0].fromNode, 'n1');
  assert.equal(after.past.length, 1);

  // Repeating same target shape is a no-op (no extra undo step)
  store.convertSelectedShapes('diamond');
  assert.equal(useSlateStore.getState().past.length, 1);

  // Flip selected pushes 1 undo step and toggles flipX
  store.flipSelected('horizontal');
  assert.equal(useSlateStore.getState().nodes[0].flipX, true);
  assert.equal(useSlateStore.getState().past.length, 2);
  await store.flushSaveNow();
});

test('sticky insertion selects the new note for inline editing and survives serialization', async () => {
  let saved = '';
  ipc.saveBoard = async (_, raw) => { saved = raw; };
  ipc.loadBoard = async () => saved;
  ipc.saveSettings = async () => {};
  useSlateStore.setState({ tool: 'pen' });
  useSlateStore.getState().insertSticky({ x: 12, y: 34 });
  const s = useSlateStore.getState();
  const [note] = s.nodes;
  assert.equal(await s.flushSaveNow(), true);
  assert.deepEqual(JSON.parse(saved).nodes, [note]);
  await s.selectBoard('B');
  assert.equal(useSlateStore.getState().activeBoardId, 'B');
  assert.deepEqual(useSlateStore.getState().nodes, [note]);
  assert.equal(s.tool, 'select');
  assert.deepEqual(s.selectedIds, [note.id]);
  assert.equal(s.editingNodeId, note.id);
  assert.equal(note.type, 'sticky');
  assert.deepEqual([note.x, note.y, note.width, note.height], [12, 34, 210, 180]);
  assert.deepEqual([note.color, note.strokeColor, note.textColor], ['#2b2416', '#f59e0b', '#fef3c7']);
});

test('selectSimilar replaces selection, reports count and leaves board content unchanged', () => {
  const note = { id: 'a', type: 'sticky' as const, x: 0, y: 0, width: 210, height: 180, color: '#abc' };
  const nodes = [note, { ...note, id: 'b', color: '#def' }, { ...note, id: 'c', locked: true }];
  useSlateStore.setState({ nodes, edges: [{ id: 'e', color: '#ABC' }], selectedIds: ['a', 'e'] });
  const s = useSlateStore.getState();
  s.selectSimilar('type');
  assert.deepEqual(useSlateStore.getState().selectedIds, ['a', 'b']);
  s.selectSimilar('color');
  assert.deepEqual(useSlateStore.getState().selectedIds, ['a', 'e']);
  assert.equal(useSlateStore.getState().toast, 'Selected 2 matching items');
  assert.equal(useSlateStore.getState().nodes, nodes);
  assert.equal(useSlateStore.getState().past, s.past);
});

test('moveSelectionBy preserves untouched collection refs and setViewport avoids duplicate saveStatus notifications', async () => {
  ipc.saveBoard = async () => {};
  const strokes = [{ id: 's1', tool: 'pen' as const, x: 0, y: 0, width: 10, height: 10, points: [0, 0, 5, 5], color: '#fff', strokeWidth: 2, opacity: 1 }];
  const edges = [{ id: 'e1', fromNode: 'n1', toNode: 'n2' }];
  useSlateStore.setState({
    nodes: [{ id: 'n1', type: 'rect', x: 10, y: 20, width: 50, height: 50 }],
    strokes,
    edges,
    selectedIds: ['n1'],
    saveStatus: 'saved',
  });
  useSlateStore.getState().moveSelectionBy(15, 25, false);
  const afterMove = useSlateStore.getState();
  assert.equal(afterMove.nodes[0].x, 25);
  assert.equal(afterMove.strokes, strokes);
  assert.equal(afterMove.edges, edges);

  // Subsequent setViewport while already saving fires only 1 subscriber notification (not 2)
  let notifications = 0;
  const unsub = useSlateStore.subscribe(() => { notifications += 1; });
  useSlateStore.getState().setViewport({ x: 100, y: 200, scale: 1.2 });
  unsub();
  assert.equal(notifications, 1);
  await useSlateStore.getState().flushSaveNow();

  // Even the very first setViewport from saved -> saving fires only 1 combined notification
  assert.equal(useSlateStore.getState().saveStatus, 'saved');
  let firstPanNotes = 0;
  const unsub2 = useSlateStore.subscribe(() => { firstPanNotes += 1; });
  useSlateStore.getState().setViewport({ x: 140, y: 240, scale: 1.2 });
  unsub2();
  assert.equal(firstPanNotes, 1);
  assert.equal(useSlateStore.getState().saveStatus, 'saving');
  await useSlateStore.getState().flushSaveNow();
});
