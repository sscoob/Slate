import { ModalBackdrop } from './ModalBackdrop';
import { copyPngToSystemClipboard } from '../clipboardPng';
import { buildMarkdownExport, collectSectionSubtreeWithStrokes, formatKeybinding, fuzzyScore, searchExcerpt, SWAPPABLE_SHAPE_KINDS } from '../geometry';
import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  Crosshair,
  Download,
  FileText,
  FlipHorizontal2,
  FlipVertical2,
  Frame,
  History,
  Lock,
  Magnet,
  Moon,
  MousePointer2,
  StickyNote,
  Sun,
  Palette,
  PanelLeft,
  Pencil,
  Play,
  Presentation,
  Redo2,
  RotateCcw,
  Shapes,
  Undo2,
  Grid3X3,
  Keyboard,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Plus,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { useSlateStore } from '../store';
import { BOARD_TEMPLATES } from '../templates';

interface PaletteItem {
  id: string;
  group: 'Actions' | 'Boards' | 'Sections' | 'On This Board';
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC = () => {
  const open = useSlateStore((s) => s.commandPaletteOpen);
  if (!open) return null;
  return <CommandPaletteInner />;
};

const CommandPaletteInner: React.FC = () => {
  const boards = useSlateStore((s) => s.boards);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const nodes = useSlateStore((s) => s.nodes);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const minimapOpen = useSlateStore((s) => s.minimapOpen);
  const zenMode = useSlateStore((s) => s.zenMode);
  const toggleZenMode = useSlateStore((s) => s.toggleZenMode);

  const setCommandPaletteOpen = useSlateStore((s) => s.setCommandPaletteOpen);
  const selectBoard = useSlateStore((s) => s.selectBoard);
  const createNewBoard = useSlateStore((s) => s.createNewBoard);
  const jumpToNode = useSlateStore((s) => s.jumpToNode);
  const zoomToNode = useSlateStore((s) => s.zoomToNode);
  const tidyUpSelected = useSlateStore((s) => s.tidyUpSelected);
  const zoomToFit = useSlateStore((s) => s.zoomToFit);
  const toggleGrid = useSlateStore((s) => s.toggleGrid);
  const setMinimapOpen = useSlateStore((s) => s.setMinimapOpen);
  const setExportModalOpen = useSlateStore((s) => s.setExportModalOpen);
  const setSettingsOpen = useSlateStore((s) => s.setSettingsOpen);
  const setShortcutsOpen = useSlateStore((s) => s.setShortcutsOpen);
  const settings = useSlateStore((s) => s.settings);
  const sidebarOpen = useSlateStore((s) => s.sidebarOpen);
  const pastLen = useSlateStore((s) => s.past.length);
  const futureLen = useSlateStore((s) => s.future.length);

  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const items = useMemo<PaletteItem[]>(() => {
    const close = () => setCommandPaletteOpen(false);
    const list: PaletteItem[] = [
      {
        id: 'act-new-board',
        group: 'Actions',
        label: query.trim() ? `Create Board "${query.trim()}"` : 'Create New Board',
        hint: formatKeybinding(settings.keybindings.newBoard),
        icon: <Plus size={14} />,
        run: () => {
          close();
          void createNewBoard(query.trim() || 'Untitled Board');
        },
      },
      {
        id: 'act-prev-board',
        group: 'Actions',
        label: 'Jump to Previous Board',
        hint: formatKeybinding(settings.keybindings.previousBoard),
        icon: <ArrowLeftRight size={14} />,
        run: () => {
          close();
          void useSlateStore.getState().selectPreviousBoard();
        },
      },
      {
        id: 'act-insert-sticky',
        group: 'Actions',
        label: 'Insert Sticky Note',
        icon: <StickyNote size={14} />,
        run: () => { close(); useSlateStore.getState().insertSticky(); },
      },
      ...(selectedIds.length >= 2
        ? [
            {
              id: 'act-tidy',
              group: 'Actions' as const,
              label: 'Tidy Up Selection',
              hint: 'Auto-space & align',
              icon: <Sparkles size={14} />,
              run: () => {
                close();
                tidyUpSelected();
              },
            },
          ]
        : []),
      ...(pastLen > 0
        ? [{
            id: 'act-undo',
            group: 'Actions' as const,
            label: 'Undo',
            hint: formatKeybinding(settings.keybindings.undo),
            icon: <Undo2 size={14} />,
            run: () => { close(); useSlateStore.getState().undo(); },
          }]
        : []),
      ...(futureLen > 0
        ? [{
            id: 'act-redo',
            group: 'Actions' as const,
            label: 'Redo',
            hint: formatKeybinding(settings.keybindings.redo),
            icon: <Redo2 size={14} />,
            run: () => { close(); useSlateStore.getState().redo(); },
          }]
        : []),
      ...(selectedIds.length > 0
        ? [
            {
              id: 'act-same-type',
              group: 'Actions' as const,
              label: 'Select Same Type',
              icon: <MousePointer2 size={14} />,
              run: () => { close(); useSlateStore.getState().selectSimilar('type'); },
            },
            {
              id: 'act-same-color',
              group: 'Actions' as const,
              label: 'Select Same Color',
              icon: <Palette size={14} />,
              run: () => { close(); useSlateStore.getState().selectSimilar('color'); },
            },
            {
              id: 'act-zoom-sel',
              group: 'Actions' as const,
              label: 'Zoom to Selection',
              hint: formatKeybinding(settings.keybindings.zoomFitSelection),
              icon: <Crosshair size={14} />,
              run: () => { close(); zoomToFit(true); },
            },
            {
              id: 'act-lock',
              group: 'Actions' as const,
              label: 'Lock / Unlock Selection',
              hint: formatKeybinding(settings.keybindings.toggleLock),
              icon: <Lock size={14} />,
              run: () => { close(); useSlateStore.getState().toggleLockSelected(); },
            },
            {
              id: 'act-copy-png-sel',
              group: 'Actions' as const,
              label: 'Copy Selection as PNG',
              icon: <Copy size={14} />,
              run: () => {
                close();
                const { showToast } = useSlateStore.getState();
                copyPngToSystemClipboard(true)
                  .then((ok) => showToast(ok ? 'Copied selection as PNG' : 'Nothing to copy'))
                  .catch((err) => showToast(`Copy PNG failed: ${String(err)}`));
              },
            },
            {
              id: 'act-flip-h',
              group: 'Actions' as const,
              label: 'Flip Selection Horizontally',
              hint: formatKeybinding(settings.keybindings.flipHorizontal),
              icon: <FlipHorizontal2 size={14} />,
              run: () => {
                close();
                useSlateStore.getState().flipSelected('horizontal');
              },
            },
            {
              id: 'act-flip-v',
              group: 'Actions' as const,
              label: 'Flip Selection Vertically',
              hint: formatKeybinding(settings.keybindings.flipVertical),
              icon: <FlipVertical2 size={14} />,
              run: () => {
                close();
                useSlateStore.getState().flipSelected('vertical');
              },
            },
            ...(nodes.some(
              (n) =>
                selectedIds.includes(n.id) &&
                !n.locked &&
                SWAPPABLE_SHAPE_KINDS.includes(n.type as (typeof SWAPPABLE_SHAPE_KINDS)[number]),
            )
              ? SWAPPABLE_SHAPE_KINDS.map((kind) => ({
                  id: `act-swap-shape-${kind}`,
                  group: 'Actions' as const,
                  label: `Convert Shape to ${kind.replace('-', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`,
                  icon: <Shapes size={14} />,
                  run: () => {
                    close();
                    useSlateStore.getState().convertSelectedShapes(kind);
                  },
                }))
              : []),
          ]
        : []),
      {
        id: 'act-tool-laser',
        group: 'Actions',
        label: 'Laser Pointer Tool',
        hint: formatKeybinding(settings.keybindings.toolLaser),
        icon: <Crosshair size={14} />,
        run: () => {
          close();
          useSlateStore.getState().setTool('laser');
        },
      },
      {
        id: 'act-select-all',
        group: 'Actions',
        label: 'Select All',
        hint: formatKeybinding(settings.keybindings.selectAll),
        icon: <MousePointer2 size={14} />,
        run: () => { close(); useSlateStore.getState().selectAllUnlocked(); },
      },
      {
        id: 'act-fit',
        group: 'Actions',
        label: 'Zoom to Fit All',
        hint: formatKeybinding(settings.keybindings.zoomFitAll),
        icon: <Maximize2 size={14} />,
        run: () => {
          close();
          zoomToFit(false);
        },
      },
      {
        id: 'act-reset-view',
        group: 'Actions',
        label: 'Zoom to 100% (again to recenter)',
        hint: formatKeybinding(settings.keybindings.resetView),
        icon: <RotateCcw size={14} />,
        run: () => { close(); useSlateStore.getState().resetViewport(); },
      },
      {
        id: 'act-copy-png-board',
        group: 'Actions',
        label: 'Copy Board as PNG',
        hint: formatKeybinding(settings.keybindings.copyAsPng),
        icon: <Copy size={14} />,
        run: () => {
          close();
          const { showToast } = useSlateStore.getState();
          copyPngToSystemClipboard(false)
            .then((ok) => showToast(ok ? 'Copied board as PNG' : 'Nothing to copy'))
            .catch((err) => showToast(`Copy PNG failed: ${String(err)}`));
        },
      },
      {
        id: 'act-copy-md-board',
        group: 'Actions',
        label: 'Copy Board as Markdown',
        hint: 'Obsidian outline',
        icon: <FileText size={14} />,
        run: () => {
          close();
          const s = useSlateStore.getState();
          const title = s.boards.find((b) => b.id === s.activeBoardId)?.name || s.activeBoardId || 'Slate Board';
          const md = buildMarkdownExport(title, s.nodes, s.edges);
          if (!md) {
            s.showToast('Nothing to copy');
            return;
          }
          navigator.clipboard
            .writeText(md)
            .then(() => s.showToast('Copied Markdown outline'))
            .catch((err) => s.showToast(`Copy Markdown failed: ${String(err)}`));
        },
      },
      ...(selectedIds.length > 0
        ? [
            {
              id: 'act-copy-md-sel',
              group: 'Actions' as const,
              label: 'Copy Selection as Markdown',
              icon: <FileText size={14} />,
              run: () => {
                close();
                const s = useSlateStore.getState();
                const title = s.boards.find((b) => b.id === s.activeBoardId)?.name || s.activeBoardId || 'Slate Board';
                const sub = collectSectionSubtreeWithStrokes(s.selectedIds, s.nodes, s.edges, s.strokes);
                const md = buildMarkdownExport(
                  title,
                  s.nodes.filter((n) => sub.nodeIds.has(n.id)),
                  s.edges.filter((e) => sub.edgeIds.has(e.id)),
                );
                if (!md) {
                  s.showToast('Nothing to copy');
                  return;
                }
                navigator.clipboard
                  .writeText(md)
                  .then(() => s.showToast('Copied selection as Markdown'))
                  .catch((err) => s.showToast(`Copy Markdown failed: ${String(err)}`));
              },
            },
          ]
        : []),
      {
        id: 'act-export',
        group: 'Actions',
        label: 'Export PNG / SVG / Markdown...',
        icon: <Download size={14} />,
        run: () => {
          close();
          setExportModalOpen(true);
        },
      },
      {
        id: 'act-grid',
        group: 'Actions',
        label: 'Cycle Grid Style',
        hint: formatKeybinding(settings.keybindings.toggleGrid),
        icon: <Grid3X3 size={14} />,
        run: () => {
          close();
          toggleGrid();
        },
      },
      {
        id: 'act-zen',
        group: 'Actions',
        label: zenMode ? 'Exit Zen Mode' : 'Enter Zen Mode',
        hint: formatKeybinding(settings.keybindings.toggleZenMode),
        icon: <Maximize2 size={14} />,
        run: () => {
          close();
          toggleZenMode();
        },
      },
      {
        id: 'act-present',
        group: 'Actions',
        label: 'Present Board Slides',
        hint: formatKeybinding(settings.keybindings.startPresentation),
        icon: <Play size={14} />,
        run: () => {
          close();
          useSlateStore.getState().startPresentation();
        },
      },
      ...BOARD_TEMPLATES.map((tpl) => ({
        id: `act-tpl-${tpl.id}`,
        group: 'Actions' as const,
        label: `Insert Template: ${tpl.label}`,
        hint: tpl.subtitle,
        icon: <Presentation size={14} />,
        run: () => {
          close();
          useSlateStore.getState().insertTemplate(tpl.id);
        },
      })),
      {
        id: 'act-map',
        group: 'Actions',
        label: minimapOpen ? 'Hide Mini-Map' : 'Show Mini-Map',
        icon: <MapIcon size={14} />,
        run: () => {
          close();
          setMinimapOpen(!minimapOpen);
        },
      },
      {
        id: 'act-sidebar',
        group: 'Actions',
        label: sidebarOpen ? 'Hide Boards Sidebar' : 'Show Boards Sidebar',
        hint: formatKeybinding(settings.keybindings.toggleSidebar),
        icon: <PanelLeft size={14} />,
        run: () => { close(); useSlateStore.getState().setSidebarOpen(!sidebarOpen); },
      },
      {
        id: 'act-nav-mode',
        group: 'Actions',
        label: `Switch Navigation Mode (${
          settings.navigationMode === 'trackpad'
            ? 'Trackpad -> Mouse'
            : settings.navigationMode === 'mouse'
              ? 'Mouse -> Auto'
              : 'Auto -> Trackpad'
        })`,
        hint: `Current: ${settings.navigationMode}`,
        icon: <MousePointer2 size={14} />,
        run: () => {
          close();
          const next =
            settings.navigationMode === 'auto'
              ? 'trackpad'
              : settings.navigationMode === 'trackpad'
                ? 'mouse'
                : 'auto';
          const st = useSlateStore.getState();
          st.updateSettings({ navigationMode: next });
          st.showToast(
            next === 'trackpad'
              ? 'Navigation: Trackpad (2-finger pan, pinch zoom)'
              : next === 'mouse'
                ? 'Navigation: Mouse (wheel zoom)'
                : 'Navigation: Auto (Trackpad + Mouse)',
          );
        },
      },
      {
        id: 'act-snap-grid',
        group: 'Actions',
        label: settings.snapToGrid ? 'Turn Off Snap to Grid' : 'Turn On Snap to Grid',
        icon: <Magnet size={14} />,
        run: () => { close(); useSlateStore.getState().updateSettings({ snapToGrid: !settings.snapToGrid }); },
      },
      {
        id: 'act-snap-objects',
        group: 'Actions',
        label: settings.snapToObjects ? 'Turn Off Smart Guides' : 'Turn On Smart Guides',
        icon: <Magnet size={14} />,
        run: () => { close(); useSlateStore.getState().updateSettings({ snapToObjects: !settings.snapToObjects }); },
      },
      ...(activeBoardId
        ? [
            {
              id: 'act-dup-board',
              group: 'Actions' as const,
              label: 'Duplicate This Board',
              icon: <Copy size={14} />,
              run: () => { close(); void useSlateStore.getState().duplicateBoardById(activeBoardId); },
            },
            ...(query.trim() && query.trim() !== activeBoardId
              ? [{
                  id: 'act-rename-board',
                  group: 'Actions' as const,
                  label: `Rename This Board to "${query.trim()}"`,
                  icon: <Pencil size={14} />,
                  run: () => { close(); void useSlateStore.getState().renameActiveBoard(activeBoardId, query.trim()); },
                }]
              : []),
          ]
        : []),
      {
        id: 'act-ui-theme',
        group: 'Actions',
        label: (settings.uiTheme ?? 'dark') === 'light' ? 'Switch to Dark Interface' : 'Switch to Light Interface',
        hint: `Current: ${(settings.uiTheme ?? 'dark') === 'light' ? 'Light' : 'Dark'}`,
        icon: (settings.uiTheme ?? 'dark') === 'light' ? <Moon size={14} /> : <Sun size={14} />,
        run: () => {
          close();
          const next = (settings.uiTheme ?? 'dark') === 'light' ? 'dark' : 'light';
          const st = useSlateStore.getState();
          st.updateSettings({ uiTheme: next });
          st.showToast(`Switched to ${next === 'light' ? 'Light' : 'Dark'} interface`);
        },
      },
      {
        id: 'act-recovery',
        group: 'Actions',
        label: 'Board Recovery (Backups & Trash)',
        hint: 'Settings',
        icon: <History size={14} />,
        run: () => {
          close();
          setSettingsOpen(true);
        },
      },
      {
        id: 'act-settings',
        group: 'Actions',
        label: 'Open Settings',
        hint: formatKeybinding(settings.keybindings.openSettings),
        icon: <Settings size={14} />,
        run: () => {
          close();
          setSettingsOpen(true);
        },
      },
      {
        id: 'act-shortcuts',
        group: 'Actions',
        label: 'Keyboard Shortcuts',
        hint: formatKeybinding(settings.keybindings.showShortcuts),
        icon: <Keyboard size={14} />,
        run: () => {
          close();
          setShortcutsOpen(true);
        },
      },
    ];

    for (const b of boards) {
      list.push({
        id: `board-${b.id}`,
        group: 'Boards',
        label: b.name,
        hint: b.id === activeBoardId ? 'Current' : 'Switch',
        icon: <LayoutGrid size={14} />,
        run: () => {
          close();
          void selectBoard(b.id);
        },
      });
    }

    for (const n of nodes) {
      if (n.type !== 'section') continue;
      const label = (n.text || n.label || 'Untitled Section').trim();
      list.push({
        id: `section-${n.id}`,
        group: 'Sections',
        label,
        hint: 'Zoom to section',
        icon: <Frame size={14} />,
        run: () => {
          close();
          zoomToNode(n.id);
        },
      });
    }

    const q = query.trim();
    if (q) {
      for (const n of nodes) {
        if (n.type === 'section') continue;
        const label = (n.text || n.label || n.file || n.url || n.appPath || n.boardTarget || '').trim();
        if (!label) continue;
        list.push({
          id: `node-${n.id}`,
          group: 'On This Board',
          label: searchExcerpt(label, q),
          hint: n.type,
          icon: <FileText size={14} />,
          run: () => {
            close();
            jumpToNode(n.id);
          },
        });
      }
    }
    if (!q) {
      // Empty query: current board's sections, recent other boards, then every command.
      return [
        ...list.filter((it) => it.group === 'Sections').slice(0, 5),
        ...list.filter((it) => it.group === 'Boards' && it.hint !== 'Current').slice(0, 5),
        ...list.filter((it) => it.group === 'Actions' && it.id !== 'act-rename-board'),
      ];
    }
    // Best matches first; "Create"/"Rename" offers stay available at the bottom.
    const offers = list.filter((it) => it.id === 'act-new-board' || it.id === 'act-rename-board');
    const ranked = list
      .filter((it) => !offers.includes(it))
      .map((it) => ({
        it,
        score: Math.max(
          fuzzyScore(it.label, q),
          fuzzyScore(it.hint || '', q) - 200,
          it.group.toLowerCase().startsWith(q.toLowerCase()) ? 50 : -1,
        ),
      }))
      .filter((r) => r.score >= 0)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.it);
    return [...ranked.slice(0, 20), ...offers];
  }, [
    query,
    boards,
    activeBoardId,
    nodes,
    selectedIds,
    minimapOpen,
    zenMode,
    toggleZenMode,
    setCommandPaletteOpen,
    createNewBoard,
    tidyUpSelected,
    zoomToFit,
    settings,
    sidebarOpen,
    pastLen,
    futureLen,
    setExportModalOpen,
    toggleGrid,
    setMinimapOpen,
    setSettingsOpen,
    setShortcutsOpen,
    selectBoard,
    jumpToNode,
    zoomToNode,
  ]);

  const current = Math.max(0, Math.min(items.length - 1, activeIdx));

  return (
    <ModalBackdrop label="Command palette" onClick={() => setCommandPaletteOpen(false)}>
      <div
        className="palette-card"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            setCommandPaletteOpen(false);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx((current + 1) % Math.max(1, items.length));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx(current > 0 ? current - 1 : Math.max(0, items.length - 1));
          } else if (e.key === 'Enter' && e.target === inputRef.current && items[current]) {
            e.preventDefault();
            items[current].run();
          }
        }}
      >
        <div className="palette-input-row">
          <Search size={15} className="muted-icon" />
          <input
            ref={inputRef}
            autoFocus
            role="combobox"
            aria-label="Search boards, items and commands"
            aria-controls="palette-options"
            aria-expanded="true"
            aria-activedescendant={items[current] ? `palette-option-${current}` : undefined}
            type="text"
            placeholder="Jump to board, item, or command..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
          />
          <kbd className="palette-esc">Esc</kbd>
        </div>

        <div className="palette-list" role="listbox" id="palette-options" aria-label="Results">
          {items.length === 0 ? (
            <div className="sidebar-empty">No matches</div>
          ) : (
            items.map((it, idx) => (
              <button
                key={it.id}
                role="option"
                id={`palette-option-${idx}`}
                aria-selected={idx === current}
                tabIndex={-1}
                onMouseDown={e => e.preventDefault()}
                className={`palette-row ${idx === current ? 'active' : ''}`}
                ref={idx === current ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                onMouseMove={() => { if (idx !== current) setActiveIdx(idx); }}
                onClick={it.run}
              >
                <span className="palette-left">
                  {it.icon}
                  <span className="palette-label">{it.label}</span>
                </span>
                <span className="palette-meta">
                  {it.hint && <span className="palette-hint">{it.hint}</span>}
                  <span className="palette-group">{it.group}</span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </ModalBackdrop>
  );
};
