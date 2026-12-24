import { dataUrlToBlob } from './imageData';
import { exportStageToPngDataUrl, useSlateStore } from './store';

export async function copyPngToSystemClipboard(
  selectionOnly: boolean,
  opts?: { transparentBg?: boolean; pixelRatio?: number },
): Promise<boolean> {
  const state = useSlateStore.getState();
  if (!(selectionOnly ? state.selectedIds.length : state.nodes.length + state.edges.length + state.strokes.length)) {
    return false;
  }
  const blob = exportStageToPngDataUrl({
    selectionOnly,
    transparentBg: opts?.transparentBg ?? false,
    pixelRatio: opts?.pixelRatio ?? 2,
  }).then((url) => {
    if (!url) throw new Error('Nothing to copy');
    return dataUrlToBlob(url);
  });
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}
