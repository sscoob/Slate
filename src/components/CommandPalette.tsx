import { formatPlatformHint } from '../platform.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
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

interface PaletteItem {
  id: string;
  group: 'Actions' | 'Boards' | 'On This Board';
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
  const open = true;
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
  const tidyUpSelected = useSlateStore((s) => s.tidyUpSelected);
  const zoomToFit = useSlateStore((s) => s.zoomToFit);
  const toggleGrid = useSlateStore((s) => s.toggleGrid);
  const setMinimapOpen = useSlateStore((s) => s.setMinimapOpen);
  const setExportModalOpen = useSlateStore((s) => s.setExportModalOpen);
  const setSettingsOpen = useSlateStore((s) => s.setSettingsOpen);
  const setShortcutsOpen = useSlateStore((s) => s.setShortcutsOpen);

  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return [];
    const close = () => setCommandPaletteOpen(false);
    const list: PaletteItem[] = [
      {
        id: 'act-new-board',
        group: 'Actions',
        label: query.trim() ? `Create Board "${query.trim()}"` : 'Create New Board',
        icon: <Plus size={14} />,
        run: () => {
          close();
          void createNewBoard(query.trim() || 'Untitled Board');
        },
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
      {
        id: 'act-fit',
        group: 'Actions',
        label: 'Zoom to Fit All',
        hint: 'Shift+1',
        icon: <Maximize2 size={14} />,
        run: () => {
          close();
          zoomToFit(false);
        },
      },
      {
        id: 'act-export',
        group: 'Actions',
        label: 'Export PNG / SVG...',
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
        hint: 'G',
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
        hint: formatPlatformHint('Ctrl+\\'),
        icon: <Maximize2 size={14} />,
        run: () => {
          close();
          toggleZenMode();
        },
      },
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
        id: 'act-settings',
        group: 'Actions',
        label: 'Open Settings',
        hint: formatPlatformHint('Ctrl+,'),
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
        hint: '?',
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
      const label = (n.text || n.label || n.file || n.url || '').trim();
      if (!label) continue;
      list.push({
        id: `node-${n.id}`,
        group: 'On This Board',
        label: label.replace(/\n/g, ' ').slice(0, 64),
        hint: n.type,
        icon: <FileText size={14} />,
        run: () => {
          close();
          jumpToNode(n.id);
        },
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 14);
    return list
      .filter(
        (it) =>
          it.id === 'act-new-board' ||
          it.label.toLowerCase().includes(q) ||
          (it.hint || '').toLowerCase().includes(q) ||
          it.group.toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [
    open,
    query,
    boards,
    activeBoardId,
    nodes,
    selectedIds.length,
    minimapOpen,
    zenMode,
    toggleZenMode,
    setCommandPaletteOpen,
    createNewBoard,
    tidyUpSelected,
    zoomToFit,
    setExportModalOpen,
    toggleGrid,
    setMinimapOpen,
    setSettingsOpen,
    setShortcutsOpen,
    selectBoard,
    jumpToNode,
  ]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={() => setCommandPaletteOpen(false)}>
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
            setActiveIdx((i) => Math.min(items.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' && e.target === inputRef.current && items[activeIdx]) {
            e.preventDefault();
            items[activeIdx].run();
          }
        }}
      >
        <div className="palette-input-row">
          <Search size={15} className="muted-icon" />
          <input
            ref={inputRef}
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

        <div className="palette-list">
          {items.length === 0 ? (
            <div className="sidebar-empty">No matches</div>
          ) : (
            items.map((it, idx) => (
              <button
                key={it.id}
                className={`palette-row ${idx === activeIdx ? 'active' : ''}`}
                onMouseEnter={() => setActiveIdx(idx)}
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
    </div>
  );
};
