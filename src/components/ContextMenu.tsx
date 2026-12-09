import { dataUrlToBlob } from '../imageData';
import { revealFileLabel } from '../platform.ts';
import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowDownToLine,
  ArrowUpToLine,
  Clipboard,
  Copy,
  Download,
  ExternalLink,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Group,
  ImagePlus,
  Link2,
  Lock,
  Maximize2,
  MousePointer2,
  Paintbrush,
  Pencil,
  RotateCcw,
  Scissors,
  Trash2,
  Type,
  Ungroup,
  ZoomIn,
} from 'lucide-react';
import { ipc } from '../ipc';
import { exportStageToPngDataUrl, makeId, useSlateStore } from '../store';
import { measureDataUrl } from './Toolbar';

export async function copyPngToSystemClipboard(selectionOnly: boolean): Promise<boolean> {
  const state = useSlateStore.getState();
  if (!(selectionOnly ? state.selectedIds.length : state.nodes.length + state.edges.length + state.strokes.length)) return false;
  const blob = exportStageToPngDataUrl({ selectionOnly, transparentBg: false }).then((url) => {
    if (!url) throw new Error('Nothing to copy');
    return dataUrlToBlob(url);
  });
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}

export const ContextMenu: React.FC = () => {
  const menu = useSlateStore((s) => s.contextMenu);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const nodes = useSlateStore((s) => s.nodes);
  const clipboard = useSlateStore((s) => s.clipboard);
  const uiScale = useSlateStore((s) => s.settings.uiScale || 1);

  const setContextMenu = useSlateStore((s) => s.setContextMenu);
  const copySelection = useSlateStore((s) => s.copySelection);
  const cutSelection = useSlateStore((s) => s.cutSelection);
  const pasteFromInternalClipboard = useSlateStore((s) => s.pasteFromInternalClipboard);
  const duplicateSelected = useSlateStore((s) => s.duplicateSelected);
  const groupSelected = useSlateStore((s) => s.groupSelected);
  const ungroupSelected = useSlateStore((s) => s.ungroupSelected);
  const matchSelectedSize = useSlateStore((s) => s.matchSelectedSize);
  const bringSelectedToFront = useSlateStore((s) => s.bringSelectedToFront);
  const sendSelectedToBack = useSlateStore((s) => s.sendSelectedToBack);
  const toggleLockSelected = useSlateStore((s) => s.toggleLockSelected);
  const deleteSelected = useSlateStore((s) => s.deleteSelected);
  const resetViewport = useSlateStore((s) => s.resetViewport);
  const zoomToFit = useSlateStore((s) => s.zoomToFit);
  const setLinkModalOpen = useSlateStore((s) => s.setLinkModalOpen);
  const setAppPickerOpen = useSlateStore((s) => s.setAppPickerOpen);
  const setExportModalOpen = useSlateStore((s) => s.setExportModalOpen);
  const setEditingNodeId = useSlateStore((s) => s.setEditingNodeId);
  const updateNode = useSlateStore((s) => s.updateNode);
  const pulseNode = useSlateStore((s) => s.pulseNode);
  const fitSectionToContents = useSlateStore((s) => s.fitSectionToContents);
  const addNode = useSlateStore((s) => s.addNode);
  const showToast = useSlateStore((s) => s.showToast);
  const copiedStyle = useSlateStore((s) => s.copiedStyle);
  const settings = useSlateStore((s) => s.settings);

  // Keep the whole menu on screen: measure its real size instead of guessing.
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) {
      setPos(null);
      return;
    }
    // offset* ignores the open animation's transform; the menu is drawn at uiScale.
    const rect = { width: el.offsetWidth * uiScale, height: el.offsetHeight * uiScale };
    const margin = 8;
    const left = menu.x + rect.width > window.innerWidth - margin
      ? Math.max(margin, menu.x - rect.width)
      : menu.x;
    const top = menu.y + rect.height > window.innerHeight - margin
      ? Math.max(margin, Math.min(menu.y - rect.height, window.innerHeight - margin - rect.height))
      : menu.y;
    setPos({ left: Math.max(margin, left), top: Math.max(margin, top) });
  }, [menu, selectedIds.length, uiScale]);

  if (!menu) return null;

  const close = () => setContextMenu(null);

  const hasGrouped = nodes.some((n) => selectedIds.includes(n.id) && Boolean(n.groupId));
  const targetAppNode = menu.targetId
    ? nodes.find((n) => n.id === menu.targetId && n.type === 'app')
    : undefined;
  const targetSectionNode = menu.targetId
    ? nodes.find((n) => n.id === menu.targetId && n.type === 'section')
    : undefined;
  const targetImageNode = menu.targetId
    ? nodes.find((n) => n.id === menu.targetId && n.type === 'image')
    : undefined;

  const insertImageHere = async () => {
    const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
    close();
    try {
      const assets = await ipc.pickImageFiles();
      for (let i = 0; i < assets.length; i++) {
        if (!isCurrentBoard()) return;
        const a = assets[i];
        const dataUrl = await ipc.readImageDataUrl(a.relativePath);
        const dims = await measureDataUrl(dataUrl);
        if (!isCurrentBoard()) return;
        addNode({
          id: makeId('img'),
          type: 'image',
          x: Math.round(menu.worldX + i * 24),
          y: Math.round(menu.worldY + i * 24),
          width: dims.width,
          height: dims.height,
          file: a.relativePath,
          sourcePath: a.sourcePath,
          label: a.name,
        });
      }
    } catch (err) {
      showToast(`Insert image failed: ${String(err)}`);
    }
  };

  const insertFileHere = async () => {
    const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
    close();
    try {
      const infos = await ipc.pickLocalFiles();
      if (!isCurrentBoard()) return;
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
    const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
    close();
    try {
      const info = await ipc.pickLocalFolder();
      if (!info || !isCurrentBoard()) return;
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

  const slateText = () => useSlateStore.getState().clipboardText || '__SLATE_V3__';
  const targetNode = menu.targetId ? nodes.find((n) => n.id === menu.targetId) : undefined;
  const canEditText = Boolean(
    targetNode && !targetNode.locked && selectedIds.length === 1 &&
    (targetNode.type === 'text' || (targetNode.type !== 'line' && ['rect', 'rounded-rect', 'circle', 'triangle', 'diamond', 'pill', 'star', 'callout', 'section', 'file', 'link', 'board'].includes(targetNode.type))),
  );

  const addTextHere = () => {
    close();
    const state = useSlateStore.getState();
    const id = makeId('text');
    addNode({
      id,
      type: 'text',
      x: Math.round(menu.worldX),
      y: Math.round(menu.worldY),
      width: 240,
      height: 44,
      text: '',
      hasBackground: false,
      fontSize: 16,
      fontFamily: 'sans',
      textColor: settings.defaultTextColor,
      textAlign: 'left',
    });
    state.setSelectedIds([id]);
    state.setEditingNodeId(id);
  };

  return (
    <div
      ref={menuRef}
      className="context-menu"
      style={pos ?? { left: menu.x, top: menu.y, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.targetId ? (
        <>
          {targetImageNode && (
            <>
              <button
                onClick={async () => {
                  close();
                  const src = targetImageNode.sourcePath;
                  if (!src) {
                    showToast('File not found');
                    return;
                  }
                  try {
                    const missing = await ipc.checkPathsExist([src]);
                    if (missing.includes(src)) {
                      showToast('File not found');
                      return;
                    }
                    await ipc.revealInExplorer(src);
                  } catch {
                    showToast('File not found');
                  }
                }}
              >
                <FolderOpen size={14} /> {revealFileLabel()}
              </button>
              <div className="menu-sep" />
            </>
          )}
          {targetSectionNode && (
            <>
              <button
                onClick={() => {
                  fitSectionToContents(targetSectionNode.id);
                  close();
                }}
              >
                <Maximize2 size={14} /> Fit to Contents
              </button>
              <div className="menu-sep" />
            </>
          )}
          {targetAppNode && (
            <>
              <button
                onClick={() => {
                  close();
                  if (targetAppNode.appPath) {
                    pulseNode(targetAppNode.id);
                    ipc
                      .launchApp(targetAppNode.appPath)
                      .then(() => showToast(`Launched ${targetAppNode.label || 'App'}`))
                      .catch((err) => showToast(String(err)));
                  }
                }}
              >
                <ExternalLink size={14} /> Launch App
              </button>
              <button
                onClick={() => {
                  close();
                  if (targetAppNode.appPath) {
                    ipc
                      .revealInExplorer(targetAppNode.appPath)
                      .catch((err) => showToast(String(err)));
                  }
                }}
              >
                <FolderOpen size={14} /> {revealFileLabel()}
              </button>
              <button
                onClick={() => {
                  close();
                  setEditingNodeId(targetAppNode.id);
                }}
              >
                <Pencil size={14} /> Rename Label
              </button>
              <button
                onClick={async () => {
                  const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
                  close();
                  try {
                    const imgs = await ipc.pickImageFiles();
                    if (imgs.length > 0 && isCurrentBoard()) {
                      updateNode(targetAppNode.id, { iconFile: imgs[0].relativePath }, true);
                    }
                  } catch (err) {
                    showToast(String(err));
                  }
                }}
              >
                <ImagePlus size={14} /> Change Icon
              </button>
              <div className="menu-sep" />
            </>
          )}
          {canEditText && targetNode && (
            <>
              <button onClick={() => { close(); setEditingNodeId(targetNode.id); }}>
                <Pencil size={14} /> {['file', 'link', 'board'].includes(targetNode.type) ? 'Rename' : 'Edit Text'}
              </button>
              <div className="menu-sep" />
            </>
          )}
          <button onClick={() => { if (copySelection()) { navigator.clipboard?.writeText(slateText()).catch(() => {}); showToast('Copied'); } close(); }}>
            <Copy size={14} /> Copy
          </button>
          <button onClick={() => { if (cutSelection()) { navigator.clipboard?.writeText(slateText()).catch(() => {}); showToast('Cut'); } close(); }}>
            <Scissors size={14} /> Cut
          </button>
          <button onClick={() => { duplicateSelected(); close(); }}>
            <Copy size={14} /> Duplicate
          </button>
          <button onClick={() => { useSlateStore.getState().copyStyleFromSelection(false); close(); }}>
            <Paintbrush size={14} /> Copy Style
          </button>
          {copiedStyle && (
            <button onClick={() => { useSlateStore.getState().applyCopiedStyleTo(selectedIds); close(); }}>
              <Paintbrush size={14} /> Paste Style
            </button>
          )}
          <button onClick={() => { zoomToFit(true); close(); }}>
            <ZoomIn size={14} /> Zoom to Selection
          </button>
          <div className="menu-sep" />
          {selectedIds.length >= 2 && (
            <>
              <button onClick={() => { groupSelected(); close(); }}>
                <Group size={14} /> Group
              </button>
              <button onClick={() => { matchSelectedSize('width'); close(); }}>
                <Maximize2 size={14} /> Match Width
              </button>
              <button onClick={() => { matchSelectedSize('height'); close(); }}>
                <Maximize2 size={14} /> Match Height
              </button>
              <button onClick={() => { matchSelectedSize('both'); close(); }}>
                <Maximize2 size={14} /> Match Size
              </button>
            </>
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
          <button onClick={addTextHere}>
            <Type size={14} /> Add Text Here
          </button>
          <button onClick={() => void insertImageHere()}>
            <ImagePlus size={14} /> Insert Image
          </button>
          <button onClick={() => void insertFileHere()}>
            <FilePlus size={14} /> Insert Local File
          </button>
          <button onClick={() => void insertFolderHere()}>
            <FolderPlus size={14} /> Insert Local Folder
          </button>
          <button onClick={() => { setAppPickerOpen(true); close(); }}>
            <AppWindow size={14} /> Insert App Launcher...
          </button>
          <button onClick={() => { setLinkModalOpen(true); close(); }}>
            <Link2 size={14} /> Insert Web / Board Link
          </button>
          <div className="menu-sep" />
          <button onClick={() => { setExportModalOpen(true); close(); }}>
            <Download size={14} /> Export...
          </button>
          <button onClick={() => { useSlateStore.getState().selectAllUnlocked(); close(); }}>
            <MousePointer2 size={14} /> Select All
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
