import { dataUrlToBlob } from './imageData';
import { exportStageToPngDataUrl, useSlateStore } from './store';

export async function copyPngToSystemClipboard(selectionOnly: boolean): Promise<boolean> {
  const state = useSlateStore.getState();
  if (!(selectionOnly ? state.selectedIds.length : state.nodes.length + state.edges.length + state.strokes.length)) {
    return false;
  }
  const blob = exportStageToPngDataUrl({ selectionOnly, transparentBg: false }).then((url) => {
    if (!url) throw new Error('Nothing to copy');
    return dataUrlToBlob(url);
  });
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}
