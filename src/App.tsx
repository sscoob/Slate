import { clipboardPath, isMacOS, modKeyLabel } from './platform.ts';
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { PhysicalPosition, PhysicalSize } from '@tauri-apps/api/dpi';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { availableMonitors, getCurrentWindow } from '@tauri-apps/api/window';
import { ask } from '@tauri-apps/plugin-dialog';
import { CanvasStage, getLastCursorWorld } from './components/CanvasStage';
import { Sidebar } from './components/Sidebar';
import { Toolbar } from './components/Toolbar';
import { copyPngToSystemClipboard } from './clipboardPng';
import { fileNodeAt, insertFilesAt, insertFolderAt, insertImagesAt, measureDataUrl, spawnAppNodeAt } from './insertActions';
import { computeFanOutPositions, normalizeKeyEvent } from './geometry';
import { ipc } from './ipc';
import { clipboardToast, makeId, useSlateStore } from './store';
import type { ActionId } from './types';

const AppPickerModal = lazy(() =>
  import('./components/AppPickerModal').then((m) => ({ default: m.AppPickerModal })),
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })),
);
const ContextMenu = lazy(() =>
  import('./components/ContextMenu').then((m) => ({ default: m.ContextMenu })),
);
const ExportModal = lazy(() =>
  import('./components/ExportModal').then((m) => ({ default: m.ExportModal })),
);
const FindBar = lazy(() =>
  import('./components/FindBar').then((m) => ({ default: m.FindBar })),
);
const LinkModal = lazy(() =>
  import('./components/LinkModal').then((m) => ({ default: m.LinkModal })),
);
const MiniMap = lazy(() =>
  import('./components/MiniMap').then((m) => ({ default: m.MiniMap })),
);
const PresentationHud = lazy(() =>
  import('./components/PresentationHud').then((m) => ({ default: m.PresentationHud })),
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const ShortcutsModal = lazy(() =>
  import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })),
);

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Text placed on the OS clipboard for a Slate copy: the items' readable text, or a marker. */
function slateClipboardText(): string {
  return useSlateStore.getState().clipboardText || '__SLATE_V3__';
}

function isSlateClipboardText(text: string): boolean {
  const own = useSlateStore.getState().clipboardText;
  return text === '__SLATE_V3__' || (!!own && text === own.trim());
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** A dialog, palette or crop session owns the keyboard and clipboard right now. */
function anyModalOpen(): boolean {
  const s = useSlateStore.getState();
  return s.settingsOpen || s.linkModalOpen || s.appPickerOpen || s.exportModalOpen ||
    s.commandPaletteOpen || s.shortcutsOpen || !!s.croppingNodeId;
}

async function placeLocalPathsAt(
  paths: string[], wx: number, wy: number,
  isCurrentBoard = useSlateStore.getState().captureBoardTarget(),
) {
  if (paths.length === 0) return;
  const state = useSlateStore.getState();
  const positions = computeFanOutPositions(paths.length, { x: wx, y: wy }, 280, 140, 26);
  const appExts = new Set(['exe', 'lnk', 'bat', 'cmd', 'url', 'app']);

  for (let i = 0; i < paths.length; i++) {
    if (!isCurrentBoard()) return;
    try {
      const info = await ipc.inspectLocalPath(paths[i]);
      if (!isCurrentBoard()) return;
      const pos = positions[i];
      if (info.isImage) {
        const saved = await ipc.importImageFile(info.path);
        const dataUrl = await ipc.readImageDataUrl(saved.relativePath);
        const dims = await measureDataUrl(dataUrl);
        if (!isCurrentBoard()) return;
        const id = makeId('img');
        state.addNode({
          id,
          type: 'image',
          x: pos.x,
          y: pos.y,
          width: dims.width,
          height: dims.height,
          file: saved.relativePath,
          sourcePath: saved.sourcePath || info.path,
          label: info.name,
        });
        if (i === 0) state.pulseNode(id);
      } else if (!info.isDir && appExts.has(info.extension.toLowerCase())) {
        const cleanName = info.name.replace(/\.(exe|lnk|bat|cmd|url|app)$/i, '');
        await spawnAppNodeAt(cleanName || info.name, info.path, pos.x + 54, pos.y + 62);
      } else {
        const fileNode = fileNodeAt(pos, info);
        const id = fileNode.id;
        state.addNode(fileNode);
        if (i === 0) state.pulseNode(id);
      }
    } catch (err) {
      state.showToast(`Drop failed: ${String(err)}`);
    }
  }
}

export const App: React.FC = () => {
  const init = useSlateStore((s) => s.init);
  const toast = useSlateStore((s) => s.toast);
  const toastAction = useSlateStore((s) => s.toastAction);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const saveStatus = useSlateStore((s) => s.saveStatus);
  const sidebarOpen = useSlateStore((s) => s.sidebarOpen);
  const zenMode = useSlateStore((s) => s.zenMode);
  const setZenMode = useSlateStore((s) => s.setZenMode);
  const presenting = useSlateStore((s) => s.presenting);
  const linkModalOpen = useSlateStore((s) => s.linkModalOpen);
  const appPickerOpen = useSlateStore((s) => s.appPickerOpen);
  const settingsOpen = useSlateStore((s) => s.settingsOpen);
  const exportModalOpen = useSlateStore((s) => s.exportModalOpen);
  const shortcutsOpen = useSlateStore((s) => s.shortcutsOpen);
  const commandPaletteOpen = useSlateStore((s) => s.commandPaletteOpen);
  const findOpen = useSlateStore((s) => s.findOpen);
  const minimapOpen = useSlateStore((s) => s.minimapOpen);
  const contextMenuOpen = useSlateStore((s) => Boolean(s.contextMenu));
  const [spacePressed, setSpacePressed] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  // Init store, restore saved window geometry, and reveal hidden window cleanly on first dark paint (zero white flash)
  useEffect(() => {
    let mounted = true;
    const boot = async () => {
      try {
        await init();
        if (!mounted) return;
        try {
          const win = getCurrentWindow();
          const ws = useSlateStore.getState().settings.windowState;
          if (ws && ws.width >= 800 && ws.height >= 600) {
            await win.setSize(new PhysicalSize(ws.width, ws.height));
            const monitors = await availableMonitors().catch(() => []);
            const onConnectedMonitor =
              monitors.length === 0
                ? ws.x >= -100 && ws.y >= -100 && ws.x < 6000 && ws.y < 4000
                : monitors.some((m) => {
                    const mx = m.position.x;
                    const my = m.position.y;
                    const mw = m.size.width;
                    const mh = m.size.height;
                    return (
                      ws.x + ws.width > mx + 80 &&
                      ws.x < mx + mw - 80 &&
                      ws.y + ws.height > my + 60 &&
                      ws.y < my + mh - 60
                    );
                  });
            if (onConnectedMonitor) {
              await win.setPosition(new PhysicalPosition(ws.x, ws.y));
            }
            if (ws.maximized) {
              await win.maximize();
            }
          }
        } catch {
          // Non-Tauri or platform fallback
        }
      } finally {
        // Never gate on requestAnimationFrame: Chromium/WebView2 pauses rAF while a window is hidden.
        setTimeout(() => {
          ipc.revealMainWindow().catch(() => {});
        }, 0);
      }
    };
    void boot();
    return () => {
      mounted = false;
    };
  }, [init]);

  // Window / taskbar title shows the open board and a dot while changes are unsaved.
  useEffect(() => {
    const title = activeBoardId
      ? `${saveStatus === 'saved' ? '' : '• '}${activeBoardId} — Slate`
      : 'Slate';
    document.title = title;
    if (!isTauri()) return;
    const timer = setTimeout(() => {
      getCurrentWindow().setTitle(title).catch(() => {});
    }, saveStatus === 'saving' ? 400 : 0);
    return () => clearTimeout(timer);
  }, [activeBoardId, saveStatus]);

  // Persist window size, position, and maximized state (debounced)
  useEffect(() => {
    let disposed = false;
    let unlistenResize: (() => void) | null = null;
    let unlistenMove: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedulePersist = () => {
      if (disposed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const win = getCurrentWindow();
          const [maximized, size, pos] = await Promise.all([
            win.isMaximized(),
            win.outerSize(),
            win.outerPosition(),
          ]);
          if (disposed) return;
          const prev = useSlateStore.getState().settings.windowState;
          const next = maximized && prev
            ? { ...prev, maximized: true }
            : { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized };
          useSlateStore.getState().updateSettings({ windowState: next });
        } catch {
          // Ignore outside Tauri
        }
      }, 600);
    };

    try {
      const win = getCurrentWindow();
      win.onResized(schedulePersist).then((fn) => {
        if (disposed) fn();
        else unlistenResize = fn;
      }).catch(() => {});
      win.onMoved(schedulePersist).then((fn) => {
        if (disposed) fn();
        else unlistenMove = fn;
      }).catch(() => {});
    } catch {
      // Ignore outside Tauri
    }

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      if (unlistenResize) unlistenResize();
      if (unlistenMove) unlistenMove();
    };
  }, []);

  // Live external-change sync (e.g. edits made by cli-anything-slate)
  useEffect(() => {
    let disposed = false;
    let unlistenBoards: (() => void) | null = null;
    let unlistenBoard: (() => void) | null = null;
    let unlistenSettings: (() => void) | null = null;

    listen('slate:boards-changed', () => {
      void useSlateStore.getState().refreshBoardsFromDisk();
    })
      .then((fn) => {
      if (disposed) fn();
      else unlistenBoards = fn;
      })
      .catch(() => {});

    listen<string>('slate:board-external-change', (ev) => {
      const st = useSlateStore.getState();
      if (ev.payload === st.activeBoardId) {
        void st.reloadActiveBoardFromDisk();
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenBoard = fn;
      })
      .catch(() => {});

    listen('slate:settings-external-change', () => {
      void useSlateStore.getState().reloadSettingsFromDisk();
    })
      .then((fn) => {
      if (disposed) fn();
      else unlistenSettings = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (unlistenBoards) unlistenBoards();
      if (unlistenBoard) unlistenBoard();
      if (unlistenSettings) unlistenSettings();
    };
  }, []);

  // Wait for the native save before allowing WebView teardown.
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let closing = false;
    let unlisten: (() => void) | undefined;
    const win = getCurrentWindow();
    win.onCloseRequested(async (event) => {
      event.preventDefault();
      if (disposed || closing) return;
      closing = true;
      try {
        const state = useSlateStore.getState();
        await state.flushSettingsNow();
        if (await state.flushSaveNow()) {
          await win.destroy();
        } else if (useSlateStore.getState().saveStatus === 'error' && await ask(
          'Slate could not save this board. Close and discard the unsaved changes?',
          { title: 'Close Slate', kind: 'warning', okLabel: 'Discard and close', cancelLabel: 'Keep editing' },
        )) {
          await win.destroy();
        }
      } catch (err) {
        useSlateStore.getState().showToast(`Close failed: ${String(err)}`);
      } finally {
        closing = false;
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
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
        case 'toolLaser':
          state.setTool('laser');
          break;
        case 'newBoard':
          await state.createNewBoard();
          break;
        case 'previousBoard':
          await state.selectPreviousBoard();
          break;
        case 'insertImage':
          await insertImagesAt({ x: cx, y: cy });
          break;
        case 'insertFile':
          await insertFilesAt({ x: cx, y: cy });
          break;
        case 'insertFolder':
          await insertFolderAt({ x: cx, y: cy });
          break;
        case 'insertApp': {
          state.setAppPickerOpen(true);
          break;
        }
        case 'copy':
          if (state.copySelection()) {
            navigator.clipboard?.writeText(slateClipboardText()).catch(() => {});
            state.showToast(clipboardToast('Copied'));
          }
          break;
        case 'cut':
          if (state.cutSelection()) {
            navigator.clipboard?.writeText(slateClipboardText()).catch(() => {});
            state.showToast(clipboardToast('Cut'));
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
        case 'flipHorizontal':
          state.flipSelected('horizontal');
          break;
        case 'flipVertical':
          state.flipSelected('vertical');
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
        case 'toggleZenMode':
          state.toggleZenMode();
          break;
        case 'startPresentation':
          if (state.presenting) state.stopPresentation();
          else state.startPresentation();
          break;
        case 'openSettings':
          state.setSettingsOpen(!state.settingsOpen);
          break;
        case 'commandPalette':
          state.setCommandPaletteOpen(!state.commandPaletteOpen);
          break;
        case 'findInBoard':
          state.setFindOpen(true);
          break;
        case 'showShortcuts':
          state.setShortcutsOpen(!state.shortcutsOpen);
          break;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const state = useSlateStore.getState();

      // Presentation Mode owns navigation keys cleanly (no accidental board edits)
      if (state.presenting) {
        const presentCombo = normalizeKeyEvent(e);
        if (
          e.key === 'Escape' ||
          e.key === 'F5' ||
          (presentCombo && presentCombo === state.settings.keybindings.startPresentation)
        ) {
          e.preventDefault();
          state.stopPresentation();
          return;
        }
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
          e.preventDefault();
          state.stepPresentation(1);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Backspace') {
          e.preventDefault();
          state.stepPresentation(-1);
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          state.goToPresentationSlide(0);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          state.goToPresentationSlide(state.presentSlides.length - 1);
          return;
        }
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          if (e.key === 'o' || e.key === 'O' || e.key === 'g' || e.key === 'G') {
            e.preventDefault();
            state.togglePresentationOverview();
            return;
          }
          if (e.key >= '1' && e.key <= '9') {
            const targetIdx = Number(e.key) - 1;
            if (targetIdx < state.presentSlides.length) {
              e.preventDefault();
              state.goToPresentationSlide(targetIdx);
            }
            return;
          }
        }
        return;
      }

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
        if (state.settingsOpen) {
          state.setSettingsOpen(false);
          return;
        }
        if (state.linkModalOpen) {
          state.setLinkModalOpen(false);
          return;
        }
        if (isTypingTarget(e.target)) return;
        if (state.findOpen) {
          state.setFindOpen(false);
          return;
        }
        if (state.formatPainterActive) {
          state.setFormatPainterActive(false);
          return;
        }
      }

      if (isTypingTarget(e.target) || anyModalOpen()) return;
      const combo = normalizeKeyEvent(e);
      if (combo && combo === state.settings.keybindings.findInBoard && state.findOpen) {
        e.preventDefault();
        const field = document.querySelector<HTMLInputElement>('.find-bar:not(.slate-ghost) .find-input');
        field?.focus();
        field?.select();
        return;
      }
      if (
        (e.key === 'Tab' || e.key === 'Enter' || e.code === 'Space') &&
        e.target instanceof HTMLElement &&
        e.target.closest('button, a[href], [role="button"]')
      ) return;

      if (combo === 'space') {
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
        } else if (state.zenMode) {
          state.setZenMode(false);
        } else if (state.tool !== 'select') {
          state.setTool('select');
        }
        return;
      }

      // Tab / Shift+Tab: cycle selection cleanly across board items
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        state.cycleSelection(e.shiftKey);
        return;
      }

      // Enter on a selected text, shape, or arrow directly enters inline text/label editing
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && state.selectedIds.length === 1) {
        const selId = state.selectedIds[0];
        const selNode = state.nodes.find((n) => n.id === selId && !n.locked);
        if (
          selNode &&
          (selNode.type === 'text' ||
            selNode.type === 'section' ||
            selNode.type === 'rect' ||
            selNode.type === 'rounded-rect' ||
            selNode.type === 'circle' ||
            selNode.type === 'triangle' ||
            selNode.type === 'diamond' ||
            selNode.type === 'sticky' ||
            selNode.type === 'pill' ||
            selNode.type === 'star' ||
            selNode.type === 'callout')
        ) {
          e.preventDefault();
          state.setEditingNodeId(selNode.id);
          return;
        }
        const selEdge = state.edges.find((ed) => ed.id === selId && !ed.locked);
        if (selEdge) {
          e.preventDefault();
          state.setEditingEdgeId(selEdge.id);
          return;
        }
      }

      // F2 on a selected App Launcher, File/Folder/Link/Board card, or Section opens quick inline rename
      if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && state.selectedIds.length === 1) {
        const selNode = state.nodes.find((n) => n.id === state.selectedIds[0] && !n.locked);
        if (
          selNode &&
          (selNode.type === 'app' ||
            selNode.type === 'file' ||
            selNode.type === 'link' ||
            selNode.type === 'board' ||
            selNode.type === 'section')
        ) {
          e.preventDefault();
          state.setEditingNodeId(selNode.id);
          return;
        }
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

      if (!combo) return;

      // Let native paste event handle Ctrl+V so OS clipboard (images, URLs, external text) works seamlessly
      if (combo === 'ctrl+v' && state.settings.keybindings.paste === 'ctrl+v') {
        return;
      }

      const entries = Object.entries(state.settings.keybindings) as [ActionId, string][];
      for (const [action, bound] of entries) {
        if (bound && bound === combo) {
          if (action === 'copy' || action === 'cut') {
            if (window.getSelection()?.toString()) return;
            // Let standard shortcuts dispatch one native clipboard event.
            if (isMacOS() && combo === (action === 'copy' ? 'ctrl+c' : 'ctrl+x')) return;
          }
          e.preventDefault();
          void runAction(action).catch((err) => state.showToast(`Action failed: ${String(err)}`));
          return;
        }
      }

      // Universal fallbacks for Redo (Ctrl+Shift+Z) and Delete (Backspace) when not rebound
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
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    const onBlur = () => setSpacePressed(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => {
    const onClipboard = (event: ClipboardEvent) => {
      if (event.defaultPrevented || isTypingTarget(event.target) || anyModalOpen() ||
          window.getSelection()?.toString() || !event.clipboardData) return;
      const state = useSlateStore.getState();
      const copied = event.type === 'cut' ? state.cutSelection() : state.copySelection();
      if (copied) {
        event.preventDefault();
        event.clipboardData.setData('text/plain', slateClipboardText());
        state.showToast(clipboardToast(event.type === 'cut' ? 'Cut' : 'Copied'));
      }
    };
    window.addEventListener('copy', onClipboard);
    window.addEventListener('cut', onClipboard);
    const preventPageZoom = (event: Event) => event.preventDefault();
    // Block native WebView2/WKWebView browser zoom when pinching over chrome or modals.
    const preventWheelPageZoom = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    };
    window.addEventListener('wheel', preventWheelPageZoom, { passive: false });
    if (isMacOS()) {
      window.addEventListener('gesturestart', preventPageZoom, { passive: false });
      window.addEventListener('gesturechange', preventPageZoom, { passive: false });
    }
    let disposed = false;
    const menu = isTauri() ? listen<'undo' | 'redo' | 'selectAll' | 'openSettings'>(
      'slate:menu-action', ({ payload }) => {
        if (disposed) return;
        const active = document.activeElement;
        if (isTypingTarget(active)) {
          if (payload === 'openSettings') return;
          if (payload === 'selectAll' &&
              (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) active.select();
          else document.execCommand(payload);
          return;
        }
        if (anyModalOpen()) return;
        const state = useSlateStore.getState();
        if (payload === 'openSettings') state.setSettingsOpen(true);
        else if (payload === 'selectAll') state.selectAllUnlocked();
        else if (payload === 'undo' || payload === 'redo') state[payload]();
      },
    ).catch(err => {
      if (!disposed) useSlateStore.getState().showToast('Menu shortcuts unavailable: ' + String(err));
    }) : undefined;
    return () => {
      disposed = true;
      void menu?.then(unlisten => unlisten?.());
      window.removeEventListener('copy', onClipboard);
      window.removeEventListener('cut', onClipboard);
      window.removeEventListener('wheel', preventWheelPageZoom);
      window.removeEventListener('gesturestart', preventPageZoom);
      window.removeEventListener('gesturechange', preventPageZoom);
    };
  }, []);

  // Unified Smart Paste (OS image/URL/plain text + Explorer CF_HDROP + internal Slate objects)
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const state = useSlateStore.getState();
      const isCurrentBoard = state.captureBoardTarget();
      if (!isCurrentBoard()) return;
      if (anyModalOpen()) return;

      // CRITICAL: Snapshot e.clipboardData SYNCHRONOUSLY before any `await`!
      // Chromium/WebView2 clears DataTransfer items as soon as the event handler yields.
      const pastedImages: { blob: Blob; ext: string }[] = [];
      const cd = e.clipboardData;
      if (cd?.items) {
        for (const item of Array.from(cd.items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              pastedImages.push({ blob: file, ext: item.type.split('/')[1] || 'png' });
            }
          }
        }
      }
      if (pastedImages.length === 0 && cd?.files) {
        for (const file of Array.from(cd.files)) {
          if (file.type.startsWith('image/')) {
            pastedImages.push({ blob: file, ext: file.type.split('/')[1] || 'png' });
          }
        }
      }
      const rawText = cd?.getData('text/plain') || '';
      const text = rawText.trim();
      const localPath = clipboardPath(rawText);

      e.preventDefault();

      const cursor = getLastCursorWorld();
      const vp = state.viewport;
      const cx = cursor ? cursor.x : (window.innerWidth / 2 - vp.x) / vp.scale;
      const cy = cursor ? cursor.y : (window.innerHeight / 2 - vp.y) / vp.scale;

      // 0. Native Windows Explorer CF_HDROP file/folder/image/app paste (preserves sourcePath)
      try {
        const clipPaths = await ipc.readClipboardFilePaths();
        if (!isCurrentBoard()) return;
        if (clipPaths.length > 0) {
          await placeLocalPathsAt(clipPaths, cx, cy, isCurrentBoard);
          return;
        }
      } catch {
        // Fall back to captured clipboard items
      }

      // 1. OS clipboard image (Snipping Tool, browser Copy Image, etc.)
      let imagesToInsert = pastedImages;
      if (imagesToInsert.length === 0 && !text && navigator.clipboard?.read) {
        try {
          const clipItems = await navigator.clipboard.read();
          for (const ci of clipItems) {
            const imgType = ci.types.find((t) => t.startsWith('image/'));
            if (imgType) {
              const blob = await ci.getType(imgType);
              imagesToInsert.push({ blob, ext: imgType.split('/')[1] || 'png' });
            }
          }
        } catch {
          // Clipboard read permission denied or unsupported
        }
      }

      if (!isCurrentBoard()) return;
      if (imagesToInsert.length > 0) {
        try {
          const newIds: string[] = [];
          for (let i = 0; i < imagesToInsert.length; i++) {
            const { blob, ext } = imagesToInsert[i];
            const dataUrl = await readBlobAsBase64(blob);
            const saved = await ipc.saveImageAsset(dataUrl, ext);
            const dims = await measureDataUrl(dataUrl);
            if (!isCurrentBoard()) return;
            const id = makeId('img');
            state.addNode({
              id,
              type: 'image',
              x: Math.round(cx - dims.width / 2 + i * 24),
              y: Math.round(cy - dims.height / 2 + i * 24),
              width: dims.width,
              height: dims.height,
              file: saved.relativePath,
              label: saved.name,
            });
            newIds.push(id);
          }
          if (newIds.length > 0) {
            state.setSelectedIds(newIds);
            state.pulseNode(newIds[0]);
          }
          state.showToast(
            newIds.length > 1
              ? `Pasted ${newIds.length} images to Slate`
              : 'Pasted image saved to Slate assets',
          );
        } catch (err) {
          state.showToast(`Paste failed: ${String(err)}`);
        }
        return;
      }

      // 2. Internal Slate clipboard (when latest copy was from Slate, or OS clipboard is empty)
      // Whitespace-only OS text is still an external copy: don't fall back to a stale Slate copy.
      if (state.clipboard && (!rawText || isSlateClipboardText(text))) {
        state.pasteFromInternalClipboard(cursor);
        return;
      }

      // 3. External OS text / URL / local path
      if (!text) return;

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
      } else if (localPath) {
        try {
          let cleaned = localPath;
          if (cleaned.startsWith('~/')) {
            const { homeDir, join } = await import('@tauri-apps/api/path');
            cleaned = await join(await homeDir(), cleaned.slice(2));
          }
          await ipc.inspectLocalPath(cleaned);
          await placeLocalPathsAt([cleaned], cx, cy, isCurrentBoard);
        } catch {
          if (!isCurrentBoard()) return;
          const id = makeId('text');
          state.addNode({
            id,
            type: 'text',
            x: Math.round(cx - 140),
            y: Math.round(cy - 22),
            width: Math.min(480, Math.max(180, localPath.length * 9 + 24)),
            height: 44,
            text: localPath,
            hasBackground: false,
            fontSize: 16,
            fontFamily: 'sans',
            textColor: state.settings.defaultTextColor,
            textAlign: 'left',
          });
          state.setSelectedIds([id]);
        }
      } else {
        // Keep first-line indentation (e.g. code); only drop leading blank lines and trailing whitespace.
        const body = rawText.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
        const lines = body.split('\n');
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
          text: body,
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

  // Native Tauri v2 file/folder drag-and-drop + tactile drop halo
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    try {
      getCurrentWebview()
        .onDragDropEvent(async (event) => {
          if (event.payload.type === 'enter' || event.payload.type === 'over') {
            setIsDragOver(true);
            return;
          }
          if (event.payload.type === 'leave') {
            setIsDragOver(false);
            return;
          }
          if (event.payload.type !== 'drop') return;
          setIsDragOver(false);
          const paths = event.payload.paths;
          if (!paths || paths.length === 0) return;

          const state = useSlateStore.getState();
          const vp = state.viewport;
          // Wry on macOS reports drag-drop positions in logical AppKit points; Windows reports physical pixels.
          const dpr = isMacOS() ? 1 : window.devicePixelRatio || 1;
          const dropX = event.payload.position.x / dpr;
          const dropY = event.payload.position.y / dpr;
          const wx = (dropX - vp.x) / vp.scale;
          const wy = (dropY - vp.y) / vp.scale;

          await placeLocalPathsAt(paths, wx, wy);
        })
        .then((fn) => {
          if (disposed) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // Ignore outside Tauri
    }

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  return (
    <div
      className={`slate-app ${zenMode ? 'zen-mode' : ''}`}
      data-sidebar-open={sidebarOpen ? 'true' : 'false'}
      data-presenting={presenting ? 'true' : undefined}
    >
      <CanvasStage spacePressed={spacePressed} />
      <Toolbar />
      <Sidebar />
      <Suspense fallback={null}>
        {presenting && <PresentationHud />}
        {findOpen && <FindBar />}
        {minimapOpen && <MiniMap />}
        {contextMenuOpen && <ContextMenu />}
        {commandPaletteOpen && <CommandPalette />}
        {appPickerOpen && <AppPickerModal />}
        {linkModalOpen && <LinkModal />}
        {settingsOpen && <SettingsModal />}
        {exportModalOpen && <ExportModal />}
        {shortcutsOpen && <ShortcutsModal />}
      </Suspense>
      {zenMode && (
        <div className="zen-reveal-zone">
          <button
            className="zen-reveal-pill"
            title={'Exit Zen Mode (' + modKeyLabel() + '+\\ or Esc)'}
            onClick={() => setZenMode(false)}
          >
            Exit Zen Mode · {modKeyLabel()}+\
          </button>
        </div>
      )}
      {isDragOver && (
        <div className="drop-halo-overlay" aria-hidden="true">
          <div className="drop-halo-pill">Drop to place on board</div>
        </div>
      )}
      {toast && (
        <div className={`toast ${toastAction ? 'toast-interactive' : ''}`} role="status">
          <span>{toast}</span>
          {toastAction && (
            <button
              className="toast-undo-btn"
              onClick={() => {
                useSlateStore.setState({ toast: null, toastAction: null });
                toastAction.run();
              }}
            >
              {toastAction.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default App;
