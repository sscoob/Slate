import React from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Clipboard,
  Copy,
  Download,
  FilePlus,
  FolderPlus,
  Group,
  ImagePlus,
  Link2,
  Lock,
  Maximize2,
  RotateCcw,
  Scissors,
  Trash2,
  Ungroup,
} from 'lucide-react';
import { ipc } from '../ipc';
import { exportStageToPngDataUrl, makeId, useSlateStore } from '../store';
import { measureDataUrl } from './Toolbar';

export async function copyPngToSystemClipboard(selectionOnly: boolean): Promise<boolean> {
  const dataUrl = exportStageToPngDataUrl({ selectionOnly, transparentBg: false });
  if (!dataUrl) return false;
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}

export const ContextMenu: React.FC = () => {
  const menu = useSlateStore((s) => s.contextMenu);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const nodes = useSlateStore((s) => s.nodes);
  const clipboard = useSlateStore((s) => s.clipboard);

  const setContextMenu = useSlateStore((s) => s.setContextMenu);
  const copySelection = useSlateStore((s) => s.copySelection);
  const cutSelection = useSlateStore((s) => s.cutSelection);
  const pasteFromInternalClipboard = useSlateStore((s) => s.pasteFromInternalClipboard);
  const duplicateSelected = useSlateStore((s) => s.duplicateSelected);
  const groupSelected = useSlateStore((s) => s.groupSelected);
  const ungroupSelected = useSlateStore((s) => s.ungroupSelected);
  const bringSelectedToFront = useSlateStore((s) => s.bringSelectedToFront);
  const sendSelectedToBack = useSlateStore((s) => s.sendSelectedToBack);
  const toggleLockSelected = useSlateStore((s) => s.toggleLockSelected);
  const deleteSelected = useSlateStore((s) => s.deleteSelected);
  const resetViewport = useSlateStore((s) => s.resetViewport);
  const zoomToFit = useSlateStore((s) => s.zoomToFit);
  const setLinkModalOpen = useSlateStore((s) => s.setLinkModalOpen);
  const setExportModalOpen = useSlateStore((s) => s.setExportModalOpen);
  const addNode = useSlateStore((s) => s.addNode);
  const showToast = useSlateStore((s) => s.showToast);

  if (!menu) return null;

  const close = () => setContextMenu(null);

  const hasGrouped = nodes.some((n) => selectedIds.includes(n.id) && Boolean(n.groupId));

  const insertImageHere = async () => {
    close();
    try {
      const assets = await ipc.pickImageFiles();
      for (let i = 0; i < assets.length; i++) {
        const a = assets[i];
        const dataUrl = await ipc.readImageDataUrl(a.relativePath);
        const dims = await measureDataUrl(dataUrl);
        addNode({
          id: makeId('img'),
          type: 'image',
          x: Math.round(menu.worldX + i * 24),
          y: Math.round(menu.worldY + i * 24),
          width: dims.width,
          height: dims.height,
          file: a.relativePath,
          label: a.name,
        });
      }
    } catch (err) {
      showToast(`Insert image failed: ${String(err)}`);
    }
  };

  const insertFileHere = async () => {
    close();
    try {
      const infos = await ipc.pickLocalFiles();
      for (let i = 0; i < infos.length; i++) {
        const info = infos[i];
        addNode({
          id: makeId('file'),
          type: 'file',
          x: Math.round(menu.worldX + i * 24),
          y: Math.round(menu.worldY + i * 24),
          width: 280,
          height: 122,
          file: info.path,
          label: info.name,
          isDir: info.isDir,
          extension: info.extension,
          color: '#171c26',
        });
      }
    } catch (err) {
      showToast(`Insert file failed: ${String(err)}`);
    }
  };

  const insertFolderHere = async () => {
    close();
    try {
      const info = await ipc.pickLocalFolder();
      if (!info) return;
      addNode({
        id: makeId('file'),
        type: 'file',
        x: Math.round(menu.worldX),
        y: Math.round(menu.worldY),
        width: 280,
        height: 122,
        file: info.path,
        label: info.name,
        isDir: true,
        extension: '',
        color: '#171c26',
      });
    } catch (err) {
      showToast(`Insert folder failed: ${String(err)}`);
    }
  };

  const left = Math.min(menu.x, window.innerWidth - 204);
  const top = Math.min(menu.y, window.innerHeight - 330);

  return (
    <div
      className="context-menu"
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.targetId ? (
        <>
          <button onClick={() => { if (copySelection()) { navigator.clipboard?.writeText('__SLATE_V3__').catch(() => {}); showToast('Copied'); } close(); }}>
            <Copy size={14} /> Copy
          </button>
          <button onClick={() => { if (cutSelection()) { navigator.clipboard?.writeText('__SLATE_V3__').catch(() => {}); } close(); }}>
            <Scissors size={14} /> Cut
          </button>
          <button onClick={() => { duplicateSelected(); close(); }}>
            <Copy size={14} /> Duplicate
          </button>
          <div className="menu-sep" />
          {selectedIds.length >= 2 && (
            <button onClick={() => { groupSelected(); close(); }}>
              <Group size={14} /> Group
            </button>
          )}
          {hasGrouped && (
            <button onClick={() => { ungroupSelected(); close(); }}>
              <Ungroup size={14} /> Ungroup
            </button>
          )}
          <button onClick={() => { bringSelectedToFront(); close(); }}>
            <ArrowUpToLine size={14} /> Bring to Front
          </button>
          <button onClick={() => { sendSelectedToBack(); close(); }}>
            <ArrowDownToLine size={14} /> Send to Back
          </button>
          <button onClick={() => { toggleLockSelected(); close(); }}>
            <Lock size={14} /> Lock / Unlock
          </button>
          <div className="menu-sep" />
          <button
            onClick={() => {
              close();
              copyPngToSystemClipboard(true)
                .then((ok) => showToast(ok ? 'Copied selection as PNG' : 'Nothing to copy'))
                .catch((err) => showToast(`Copy PNG failed: ${String(err)}`));
            }}
          >
            <Copy size={14} /> Copy as PNG
          </button>
          <button onClick={() => { setExportModalOpen(true); close(); }}>
            <Download size={14} /> Export...
          </button>
          <div className="menu-sep" />
          <button className="danger" onClick={() => { deleteSelected(); close(); }}>
            <Trash2 size={14} /> Delete
          </button>
        </>
      ) : (
        <>
          {clipboard && (
            <>
              <button
                onClick={() => {
                  pasteFromInternalClipboard({ x: menu.worldX, y: menu.worldY });
                  close();
                }}
              >
                <Clipboard size={14} /> Paste Here
              </button>
              <div className="menu-sep" />
            </>
          )}
          <button onClick={() => void insertImageHere()}>
            <ImagePlus size={14} /> Insert Image
          </button>
          <button onClick={() => void insertFileHere()}>
            <FilePlus size={14} /> Insert Local File
          </button>
          <button onClick={() => void insertFolderHere()}>
            <FolderPlus size={14} /> Insert Local Folder
          </button>
          <button onClick={() => { setLinkModalOpen(true); close(); }}>
            <Link2 size={14} /> Insert Web / Board Link
          </button>
          <div className="menu-sep" />
          <button onClick={() => { setExportModalOpen(true); close(); }}>
            <Download size={14} /> Export...
          </button>
          <button onClick={() => { zoomToFit(false); close(); }}>
            <Maximize2 size={14} /> Zoom to Fit
          </button>
          <button onClick={() => { resetViewport(); close(); }}>
            <RotateCcw size={14} /> Reset View
          </button>
        </>
      )}
    </div>
  );
};
