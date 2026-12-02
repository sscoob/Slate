import React, { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { AppPickerModal, spawnAppNodeAt } from './components/AppPickerModal';
import { CanvasStage, getLastCursorWorld } from './components/CanvasStage';
import { CommandPalette } from './components/CommandPalette';
import { ContextMenu, copyPngToSystemClipboard } from './components/ContextMenu';
import { ExportModal } from './components/ExportModal';
import { LinkModal } from './components/LinkModal';
import { MiniMap } from './components/MiniMap';
import { SettingsModal } from './components/SettingsModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { Sidebar } from './components/Sidebar';
import { measureDataUrl, Toolbar } from './components/Toolbar';
import { computeFanOutPositions, normalizeKeyEvent } from './geometry';
import { ipc } from './ipc';
import { makeId, useSlateStore } from './store';
import type { ActionId } from './types';

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export const App: React.FC = () => {
  const init = useSlateStore((s) => s.init);
  const toast = useSlateStore((s) => s.toast);
  const sidebarOpen = useSlateStore((s) => s.sidebarOpen);
  const [spacePressed, setSpacePressed] = useState(false);

  useEffect(() => {
    void init();
  }, [init]);

  // Live external-change sync (e.g. edits made by cli-anything-slate)
  useEffect(() => {
    let unlistenBoards: (() => void) | null = null;
    let unlistenBoard: (() => void) | null = null;
    let unlistenSettings: (() => void) | null = null;

    listen('slate:boards-changed', () => {
      void useSlateStore.getState().refreshBoardsFromDisk();
    })
      .then((fn) => {
        unlistenBoards = fn;
      })
      .catch(() => {});

    listen<string>('slate:board-external-change', (ev) => {
      const st = useSlateStore.getState();
      if (ev.payload === st.activeBoardId) {
        void st.reloadActiveBoardFromDisk();
      }
    })
      .then((fn) => {
        unlistenBoard = fn;
      })
      .catch(() => {});

    listen('slate:settings-external-change', () => {
      void useSlateStore.getState().reloadSettingsFromDisk();
    })
      .then((fn) => {
        unlistenSettings = fn;
      })
      .catch(() => {});

    return () => {
      if (unlistenBoards) unlistenBoards();
      if (unlistenBoard) unlistenBoard();
      if (unlistenSettings) unlistenSettings();
    };
  }, []);

  // Flush save before window closes
  useEffect(() => {
    const onBeforeUnload = () => {
      void useSlateStore.getState().flushSaveNow();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Customizable keyboard shortcuts + arrow nudge + progressive Esc
  useEffect(() => {
    const runAction = async (action: ActionId) => {
      const state = useSlateStore.getState();
      const vp = state.viewport;
      const cx = (window.innerWidth / 2 - vp.x) / vp.scale;
      const cy = (window.innerHeight / 2 - vp.y) / vp.scale;

      switch (action) {
        case 'toolSelect':
          state.setTool('select');
          break;
        case 'toolShapes':
          state.setTool('shapes');
          break;
        case 'toolPen':
          state.setTool('pen');
          break;
        case 'toolHighlighter':
          state.setTool('highlighter');
          state.setStrokeColor(state.settings.defaultHighlighterColor);
          break;
        case 'toolEraser':
          state.setTool('eraser');
          break;
        case 'toolText':
          state.setTool('text');
          break;
        case 'toolArrow':
          state.setTool('arrow');
          break;
        case 'insertImage': {
          const assets = await ipc.pickImageFiles().catch(() => []);
          for (let i = 0; i < assets.length; i++) {
            const dataUrl = await ipc.readImageDataUrl(assets[i].relativePath);
            const dims = await measureDataUrl(dataUrl);
            state.addNode({
              id: makeId('img'),
              type: 'image',
              x: Math.round(cx - dims.width / 2 + i * 24),
              y: Math.round(cy - dims.height / 2 + i * 24),
              width: dims.width,
              height: dims.height,
              file: assets[i].relativePath,
              label: assets[i].name,
            });
          }
          break;
        }
        case 'insertFile': {
          const infos = await ipc.pickLocalFiles().catch(() => []);
          for (let i = 0; i < infos.length; i++) {
            state.addNode({
              id: makeId('file'),
              type: 'file',
              x: Math.round(cx - 140 + i * 24),
              y: Math.round(cy - 60 + i * 24),
              width: 280,
              height: 122,
              file: infos[i].path,
              label: infos[i].name,
              isDir: infos[i].isDir,
              extension: infos[i].extension,
              color: '#171c26',
            });
          }
          break;
        }
        case 'insertFolder': {
          const info = await ipc.pickLocalFolder().catch(() => null);
          if (info) {
            state.addNode({
              id: makeId('file'),
              type: 'file',
              x: Math.round(cx - 140),
              y: Math.round(cy - 60),
              width: 280,
              height: 122,
              file: info.path,
              label: info.name,
              isDir: true,
              extension: '',
              color: '#171c26',
            });
          }
          break;
        }
        case 'insertApp': {
          state.setAppPickerOpen(true);
          break;
        }
        case 'copy':
          if (state.copySelection()) {
            navigator.clipboard?.writeText('__SLATE_V3__').catch(() => {});
            state.showToast('Copied to Slate clipboard');
          }
          break;
        case 'cut':
          if (state.cutSelection()) {
            navigator.clipboard?.writeText('__SLATE_V3__').catch(() => {});
            state.showToast('Cut to Slate clipboard');
          }
          break;
        case 'paste':
          // Handled in native paste listener when Ctrl+V, or directly if rebound
          state.pasteFromInternalClipboard(getLastCursorWorld());
          break;
        case 'copyStyle':
          state.copyStyleFromSelection(false);
          break;
        case 'pasteStyle':
          state.applyCopiedStyleTo(state.selectedIds);
          break;
        case 'copyAsPng':
          try {
            const ok = await copyPngToSystemClipboard(state.selectedIds.length > 0);
            state.showToast(
              ok
                ? state.selectedIds.length > 0
                  ? 'Copied selection as PNG'
                  : 'Copied board as PNG'
                : 'Nothing to copy',
            );
          } catch (err) {
            state.showToast(`Copy PNG failed: ${String(err)}`);
          }
          break;
        case 'selectAll':
          state.selectAllUnlocked();
          break;
        case 'undo':
          state.undo();
          break;
        case 'redo':
          state.redo();
          break;
        case 'duplicate':
          state.duplicateSelected();
          break;
        case 'delete':
          state.deleteSelected();
          break;
        case 'group':
          state.groupSelected();
          break;
        case 'ungroup':
          state.ungroupSelected();
          break;
        case 'bringForward':
          state.bringSelectedForward();
          break;
        case 'sendBackward':
          state.sendSelectedBackward();
          break;
        case 'bringToFront':
          state.bringSelectedToFront();
          break;
        case 'sendToBack':
          state.sendSelectedToBack();
          break;
        case 'toggleLock':
          state.toggleLockSelected();
          break;
        case 'toggleGrid':
          state.toggleGrid();
          break;
        case 'resetView':
          state.resetViewport();
          break;
        case 'zoomFitAll':
          state.zoomToFit(false);
          break;
        case 'zoomFitSelection':
          state.zoomToFit(state.selectedIds.length > 0);
          break;
        case 'zoomIn':
          state.zoomBy(1.18);
          break;
        case 'zoomOut':
          state.zoomBy(0.85);
          break;
        case 'toggleSidebar':
          state.setSidebarOpen(!state.sidebarOpen);
          break;
        case 'openSettings':
          state.setSettingsOpen(!state.settingsOpen);
          break;
        case 'commandPalette':
          state.setCommandPaletteOpen(!state.commandPaletteOpen);
          break;
        case 'showShortcuts':
          state.setShortcutsOpen(!state.shortcutsOpen);
          break;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const state = useSlateStore.getState();

      // Close modals on Escape
      if (e.key === 'Escape') {
        if (state.appPickerOpen) {
          state.setAppPickerOpen(false);
          return;
        }
        if (state.commandPaletteOpen) {
          state.setCommandPaletteOpen(false);
          return;
        }
        if (state.shortcutsOpen) {
          state.setShortcutsOpen(false);
          return;
        }
        if (state.exportModalOpen) {
          state.setExportModalOpen(false);
          return;
        }
        if (state.formatPainterActive) {
          state.setFormatPainterActive(false);
          return;
        }
      }

      // Allow Ctrl+K to toggle Command Palette even from anywhere except keybind capture
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !state.settingsOpen) {
        e.preventDefault();
        state.setCommandPaletteOpen(!state.commandPaletteOpen);
        return;
      }

      if (
        state.settingsOpen ||
        state.linkModalOpen ||
        state.appPickerOpen ||
        state.exportModalOpen ||
        state.commandPaletteOpen ||
        state.croppingNodeId ||
        isTypingTarget(e.target)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      // Progressive Esc: close menu -> step out of drilled group child -> exit edit -> clear selection -> return to Select (V)
      if (e.key === 'Escape') {
        e.preventDefault();
        if (state.contextMenu) {
          state.setContextMenu(null);
        } else if (state.drilledGroupNodeId) {
          const child = state.nodes.find((n) => n.id === state.drilledGroupNodeId);
          state.setDrilledGroupNodeId(null);
          if (child?.groupId) {
            state.setSelectedIds(state.expandGroupSelection([child.id]));
          }
        } else if (state.editingNodeId || state.editingEdgeId) {
          state.setEditingNodeId(null);
          state.setEditingEdgeId(null);
        } else if (state.selectedIds.length > 0) {
          state.setSelectedIds([]);
        } else if (state.tool !== 'select') {
          state.setTool('select');
        }
        return;
      }

      // Arrow keys: nudge selection 1px (Shift+Arrow = 10px)
      if (
        state.selectedIds.length > 0 &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        state.nudgeSelected(dx, dy);
        return;
      }

      const combo = normalizeKeyEvent(e);
      if (!combo) return;

      // Let native paste event handle Ctrl+V so OS clipboard (images, URLs, external text) works seamlessly
      if (combo === 'ctrl+v' && state.settings.keybindings.paste === 'ctrl+v') {
        return;
      }

      // Universal fallbacks for Redo (Ctrl+Shift+Z) and Delete (Backspace)
      if (combo === 'ctrl+shift+z') {
        e.preventDefault();
        state.redo();
        return;
      }
      if (combo === 'backspace' && state.selectedIds.length > 0) {
        e.preventDefault();
        state.deleteSelected();
        return;
      }

      const entries = Object.entries(state.settings.keybindings) as [ActionId, string][];
      for (const [action, bound] of entries) {
        if (bound && bound === combo) {
          e.preventDefault();
          void runAction(action);
          return;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Unified Smart Paste (OS image/URL/plain text + internal Slate objects across boards)
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const state = useSlateStore.getState();
      if (state.settingsOpen || state.linkModalOpen || state.exportModalOpen) return;

      const items = e.clipboardData?.items;
      const cursor = getLastCursorWorld();
      const vp = state.viewport;
      const cx = cursor ? cursor.x : (window.innerWidth / 2 - vp.x) / vp.scale;
      const cy = cursor ? cursor.y : (window.innerHeight / 2 - vp.y) / vp.scale;

      // 1. OS clipboard image (screenshots, copied images) always wins if present
      if (items) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            e.preventDefault();
            const blob = item.getAsFile();
            if (!blob) continue;
            try {
              const dataUrl = await readBlobAsBase64(blob);
              const ext = item.type.split('/')[1] || 'png';
              const saved = await ipc.saveImageAsset(dataUrl, ext);
              const dims = await measureDataUrl(dataUrl);
              state.addNode({
                id: makeId('img'),
                type: 'image',
                x: Math.round(cx - dims.width / 2),
                y: Math.round(cy - dims.height / 2),
                width: dims.width,
                height: dims.height,
                file: saved.relativePath,
                label: saved.name,
              });
              state.showToast('Pasted image saved to Slate assets');
            } catch (err) {
              state.showToast(`Paste failed: ${String(err)}`);
            }
            return;
          }
        }
      }

      // 2. Internal Slate clipboard (when latest copy was from Slate, or OS clipboard is empty)
      const text = e.clipboardData?.getData('text/plain')?.trim() || '';
      if (state.clipboard && (!text || text === '__SLATE_V3__')) {
        e.preventDefault();
        state.pasteFromInternalClipboard(cursor);
        return;
      }

      // 3. External OS text / URL
      if (!text) return;
      e.preventDefault();

      if (text.startsWith('https://') || text.startsWith('http://')) {
        state.addNode({
          id: makeId('link'),
          type: 'link',
          x: Math.round(cx - 130),
          y: Math.round(cy - 55),
          width: 260,
          height: 110,
          url: text,
          label: text.replace(/^https?:\/\//, ''),
        });
      } else {
        const lines = text.split('\n');
        const longest = Math.max(...lines.map((l) => l.length));
        const width = Math.min(480, Math.max(180, longest * 9 + 24));
        const height = Math.min(400, Math.max(44, lines.length * 24 + 16));
        const id = makeId('text');
        state.addNode({
          id,
          type: 'text',
          x: Math.round(cx - width / 2),
          y: Math.round(cy - height / 2),
          width,
          height,
          text,
          hasBackground: false,
          fontSize: 16,
          fontFamily: 'sans',
          textColor: state.settings.defaultTextColor,
          textAlign: 'left',
        });
        state.setSelectedIds([id]);
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  // Native Tauri v2 file/folder drag-and-drop
  useEffect(() => {
    let unlisten: (() => void) | null = null;

    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type !== 'drop') return;
        const paths = event.payload.paths;
        if (!paths || paths.length === 0) return;

        const state = useSlateStore.getState();
        const vp = state.viewport;
        const dpr = window.devicePixelRatio || 1;
        const dropX = event.payload.position.x / dpr;
        const dropY = event.payload.position.y / dpr;
        const wx = (dropX - vp.x) / vp.scale;
        const wy = (dropY - vp.y) / vp.scale;

        const positions = computeFanOutPositions(paths.length, { x: wx, y: wy }, 280, 140, 26);
        const appExts = new Set(['exe', 'lnk', 'bat', 'cmd', 'url']);

        for (let i = 0; i < paths.length; i++) {
          try {
            const info = await ipc.inspectLocalPath(paths[i]);
            const pos = positions[i];
            if (info.isImage) {
              const saved = await ipc.importImageFile(info.path);
              const dataUrl = await ipc.readImageDataUrl(saved.relativePath);
              const dims = await measureDataUrl(dataUrl);
              const id = makeId('img');
              state.addNode({
                id,
                type: 'image',
                x: pos.x,
                y: pos.y,
                width: dims.width,
                height: dims.height,
                file: saved.relativePath,
                label: info.name,
              });
              if (i === 0) state.pulseNode(id);
            } else if (!info.isDir && appExts.has(info.extension.toLowerCase())) {
              const cleanName = info.name.replace(/\.(exe|lnk|bat|cmd|url)$/i, '');
              await spawnAppNodeAt(cleanName || info.name, info.path, pos.x + 54, pos.y + 62);
            } else {
              const id = makeId('file');
              state.addNode({
                id,
                type: 'file',
                x: pos.x,
                y: pos.y,
                width: 280,
                height: 122,
                file: info.path,
                label: info.name,
                isDir: info.isDir,
                extension: info.extension,
                color: '#171c26',
              });
              if (i === 0) state.pulseNode(id);
            }
          } catch (err) {
            state.showToast(`Drop failed: ${String(err)}`);
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  return (
    <div className="slate-app" data-sidebar-open={sidebarOpen ? 'true' : 'false'}>
      <CanvasStage spacePressed={spacePressed} />
      <Toolbar />
      <Sidebar />
      <MiniMap />
      <ContextMenu />
      <CommandPalette />
      <LinkModal />
      <AppPickerModal />
      <SettingsModal />
      <ExportModal />
      <ShortcutsModal />
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

export default App;
