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
