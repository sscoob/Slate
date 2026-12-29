import React, { useEffect, useRef, useState } from 'react';
import { Copy, Download, FolderOpen, Pencil, Pin, Plus, Search, Settings, Trash2, X } from 'lucide-react';
import { formatRelativeTime } from '../geometry';
import { ipc } from '../ipc';
import { useSlateStore } from '../store';
import type { SearchHit } from '../types';

const EMPTY_PINNED_BOARDS: string[] = [];

export const Sidebar: React.FC = () => {
  const open = useSlateStore((s) => s.sidebarOpen);
  const boards = useSlateStore((s) => s.boards);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const storageDir = useSlateStore((s) => s.storageDir);
  const pinnedBoards = useSlateStore((s) => s.settings.pinnedBoards ?? EMPTY_PINNED_BOARDS);

  const setSidebarOpen = useSlateStore((s) => s.setSidebarOpen);
  const setSettingsOpen = useSlateStore((s) => s.setSettingsOpen);
  const setExportModalOpen = useSlateStore((s) => s.setExportModalOpen);
  const selectBoard = useSlateStore((s) => s.selectBoard);
  const createNewBoard = useSlateStore((s) => s.createNewBoard);
  const renameActiveBoard = useSlateStore((s) => s.renameActiveBoard);
  const deleteBoardById = useSlateStore((s) => s.deleteBoardById);
  const duplicateBoardById = useSlateStore((s) => s.duplicateBoardById);
  const togglePinBoard = useSlateStore((s) => s.togglePinBoard);
  const showToast = useSlateStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const openHit = (hit: SearchHit) => {
    input.current?.blur();
    void selectBoard(hit.boardId, query.trim());
    setQuery('');
  };
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');

  useEffect(() => {
    const trimmed = query.trim();
    setHits([]);
    setActive(0);
    setStatus('loading');
    if (!open || !trimmed) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      ipc
        .searchBoards(trimmed)
        .then((results) => {
          if (cancelled) return;
          setHits(results);
          setStatus('ready');
        })
        .catch(() => { if (!cancelled) setStatus('error'); });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, boards]);

  // F2 in sidebar starts inline rename on active board (when no canvas item is selected)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F2' || e.defaultPrevented || e.isComposing || renamingId) return;
      const state = useSlateStore.getState();
      if (state.settingsOpen || state.linkModalOpen || state.appPickerOpen ||
          state.exportModalOpen || state.commandPaletteOpen || state.shortcutsOpen ||
          state.croppingNodeId || query.trim()) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (state.selectedIds.length > 0) return;
      const active = boards.find((b) => b.id === activeBoardId);
      if (active) {
        e.preventDefault();
        setRenamingId(active.id);
        setRenameVal(active.name);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, renamingId, boards, activeBoardId, query]);

  if (!open) return null;

  const commitRename = async (id: string) => {
    const next = renameVal.trim();
    setRenamingId(null);
    const current = boards.find((b) => b.id === id)?.name ?? id;
    if (next && next !== current) {
      await renameActiveBoard(id, next);
    }
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-brand">
          Slate Boards <span className="sidebar-count">{boards.length}</span>
        </span>
        <div className="sidebar-actions">
          <button
            className="icon-btn"
            title="New Board"
            onClick={() => void createNewBoard('Untitled Board')}
          >
            <Plus size={16} />
          </button>
          <button
            className="icon-btn"
            title="Close Sidebar"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="sidebar-search">
        <Search size={14} className="search-icon" />
        <input
          type="text"
          ref={input}
          role="combobox"
          aria-label="Search all boards"
          aria-expanded={!!query.trim()}
          aria-controls={query.trim() ? 'board-results' : undefined}
          aria-activedescendant={hits[active] ? `board-hit-${active}` : undefined}
          placeholder="Search all boards…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape') {
              e.preventDefault();
              if (query) setQuery('');
              else e.currentTarget.blur();
            } else if (hits.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive(i => (i + step + hits.length) % hits.length);
            } else if (e.key === 'Enter' && hits[active]) {
              e.preventDefault();
              openHit(hits[active]);
            }
          }}
        />
        {query && (
          <button className="clear-search" aria-label="Clear search" onMouseDown={e => e.preventDefault()} onClick={() => setQuery('')}>
            <X size={12} />
          </button>
        )}
      </div>

      <div className="sidebar-list" id="board-results" role={query.trim() ? 'listbox' : undefined}
        aria-label={query.trim() ? 'Matching boards' : undefined}>
        {query.trim() ? (
          hits.length === 0 ? (
            <div className="sidebar-empty" role="status">
              {status === 'loading' ? 'Searching…' : status === 'error' ? 'Could not search boards' : 'No matches. Try a shorter phrase.'}
            </div>
          ) : (
            hits.map((h, i) => (
              <button
                key={h.boardId}
                id={`board-hit-${i}`}
                role="option"
                aria-selected={i === active}
                tabIndex={-1}
                ref={i === active ? el => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                className={`board-row search-hit${i === active ? ' active' : ''}`}
                onMouseMove={() => setActive(i)}
                onClick={() => openHit(h)}
              >
                <div className="board-row-name">{h.boardName}</div>
                <div className="board-row-snippet">{h.snippet}</div>
              </button>
            ))
          )
        ) : (
          [...boards]
            .sort((a, b) => {
              const pa = pinnedBoards.includes(a.id) ? 0 : 1;
              const pb = pinnedBoards.includes(b.id) ? 0 : 1;
              return pa - pb;
            })
            .map((b) => {
              const isPinned = pinnedBoards.includes(b.id);
              return (
            <div
              key={b.id}
              className={`board-row ${b.id === activeBoardId ? 'active' : ''}`}
            >
              {renamingId === b.id ? (
                <input
                  className="rename-input"
                  autoFocus
                  aria-label="Board name"
                  onFocus={e => e.currentTarget.select()}
                  value={renameVal}
                  onChange={(e) => setRenameVal(e.target.value)}
                  onBlur={() => void commitRename(b.id)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setRenamingId(null);
                    }
                  }}
                />
              ) : (
                <>
                  <button
                    className="board-row-main"
                    aria-current={b.id === activeBoardId ? 'page' : undefined}
                    onClick={() => void selectBoard(b.id)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setRenamingId(b.id);
                      setRenameVal(b.name);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setRenamingId(b.id);
                      setRenameVal(b.name);
                    }}
                    title={`Click to open · Double-click to rename${b.updatedAt ? ` · Edited ${formatRelativeTime(b.updatedAt)}` : ''}`}
                  >
                    <span className="board-row-title">
                      {isPinned && <Pin size={11} className="pin-indicator" />}
                      <span className="board-row-name">{b.name}</span>
                    </span>
                    {b.updatedAt > 0 && (
                      <span className="board-row-time">{formatRelativeTime(b.updatedAt)}</span>
                    )}
                  </button>
                  <div className="board-row-controls">
                    <button
                      className={`mini-btn ${isPinned ? 'active' : ''}`}
                      title={isPinned ? 'Unpin Board' : 'Pin Board to Top'}
                      onClick={() => togglePinBoard(b.id)}
                    >
                      <Pin size={13} />
                    </button>
                    <button
                      className="mini-btn"
                      title="Duplicate Board"
                      onClick={() => void duplicateBoardById(b.id)}
                    >
                      <Copy size={13} />
                    </button>
                    <button
                      className="mini-btn"
                      title="Rename"
                      onClick={() => {
                        setRenamingId(b.id);
                        setRenameVal(b.name);
                      }}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      className="mini-btn danger"
                      title="Delete Board"
                      onClick={() => {
                        if (boards.length <= 1) {
                          showToast('Keep at least one board.');
                          return;
                        }
                        void deleteBoardById(b.id);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </>
              )}
            </div>
              );
            })
        )}
      </div>

      <div className="sidebar-footer">
        <button
          className="folder-btn"
          title={storageDir}
          onClick={() => {
            if (storageDir) {
              ipc.openLocalPath(storageDir).catch((err) => showToast(String(err)));
            }
          }}
        >
          <FolderOpen size={14} />
          <span>Open Slate Folder</span>
        </button>
        <button
          className="settings-gear-btn"
          title="Export Board (PNG / SVG)"
          onClick={() => setExportModalOpen(true)}
        >
          <Download size={15} />
        </button>
        <button
          className="settings-gear-btn"
          title="Settings"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={15} />
        </button>
      </div>
    </aside>
  );
};
