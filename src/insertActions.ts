// One place for "insert image / file / folder" so the toolbar, shortcuts, command
// palette and right-click menu all behave the same: items fan out around a point,
// the inserted items end up selected, and failures show a toast instead of vanishing.
import { computeFanOutPositions, fitImageSize, type Point } from './geometry';
import { ipc } from './ipc';
import { makeId, useSlateStore } from './store';
import type { CanvasNode } from './types';

export async function measureDataUrl(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => resolve(fitImageSize(img.naturalWidth, img.naturalHeight));
    img.onerror = () => resolve(fitImageSize(0, 0));
    img.src = dataUrl;
  });
}

/** World point at the middle of the window. */
export function viewCenterWorld(): Point {
  const vp = useSlateStore.getState().viewport;
  return {
    x: (window.innerWidth / 2 - vp.x) / vp.scale,
    y: (window.innerHeight / 2 - vp.y) / vp.scale,
  };
}

const FILE_W = 280;
const FILE_H = 122;

export function fileNodeAt(
  pos: Point,
  info: { path: string; name: string; isDir: boolean; extension: string },
): CanvasNode {
  return {
    id: makeId('file'),
    type: 'file',
    x: Math.round(pos.x),
    y: Math.round(pos.y),
    width: FILE_W,
    height: FILE_H,
    file: info.path,
    label: info.name,
    isDir: info.isDir,
    extension: info.extension,
    color: '#171c26',
  };
}

function placeAndSelect(nodes: CanvasNode[]) {
  if (nodes.length === 0) return;
  const state = useSlateStore.getState();
  state.addNodes(nodes);
  state.setSelectedIds(nodes.map((n) => n.id));
  state.pulseNode(nodes[0].id);
}

export async function insertImagesAt(center: Point = viewCenterWorld()) {
  const state = useSlateStore.getState();
  const isCurrentBoard = state.captureBoardTarget();
  try {
    const assets = await ipc.pickImageFiles();
    if (assets.length === 0 || !isCurrentBoard()) return;
    const loaded = await Promise.all(
      assets.map(async (a) => ({ a, dims: await measureDataUrl(await ipc.readImageDataUrl(a.relativePath)) })),
    );
    if (!isCurrentBoard()) return;
    const maxW = Math.max(...loaded.map((l) => l.dims.width));
    const maxH = Math.max(...loaded.map((l) => l.dims.height));
    const positions = computeFanOutPositions(loaded.length, center, maxW, maxH, 24);
    placeAndSelect(loaded.map(({ a, dims }, i) => ({
      id: makeId('img'),
      type: 'image',
      x: positions[i].x,
      y: positions[i].y,
      width: dims.width,
      height: dims.height,
      file: a.relativePath,
      sourcePath: a.sourcePath,
      label: a.name,
    })));
  } catch (err) {
    useSlateStore.getState().showToast(`Insert image failed: ${String(err)}`);
  }
}

export async function insertFilesAt(center: Point = viewCenterWorld()) {
  const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
  try {
    const infos = await ipc.pickLocalFiles();
    if (infos.length === 0 || !isCurrentBoard()) return;
    const positions = computeFanOutPositions(infos.length, center, FILE_W, FILE_H, 24);
    placeAndSelect(infos.map((info, i) => fileNodeAt(positions[i], info)));
  } catch (err) {
    useSlateStore.getState().showToast(`Insert file failed: ${String(err)}`);
  }
}

export async function insertFolderAt(center: Point = viewCenterWorld()) {
  const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
  try {
    const info = await ipc.pickLocalFolder();
    if (!info || !isCurrentBoard()) return;
    placeAndSelect([fileNodeAt({ x: center.x - FILE_W / 2, y: center.y - FILE_H / 2 }, { ...info, isDir: true, extension: '' })]);
  } catch (err) {
    useSlateStore.getState().showToast(`Insert folder failed: ${String(err)}`);
  }
}

export async function spawnAppNodeAt(
  name: string,
  appPath: string,
  wx: number,
  wy: number,
) {
  const { addNode, pulseNode, showToast, captureBoardTarget } = useSlateStore.getState();
  const isCurrentBoard = captureBoardTarget();
  let iconFile: string | undefined;
  try {
    const extracted = await ipc.extractAppIcon(appPath);
    if (extracted) iconFile = extracted.relativePath;
  } catch {
    // Graceful fallback to generic app icon
  }
  if (!isCurrentBoard()) return;
  const id = makeId('app');
  addNode({
    id,
    type: 'app',
    x: Math.round(wx - 54),
    y: Math.round(wy - 62),
    width: 108,
    height: 124,
    label: name,
    appPath,
    iconFile,
    appStyle: 'tile',
    cardScale: 1,
    color: '#171c26',
  });
  pulseNode(id);
  showToast(`Added ${name}`);
}
