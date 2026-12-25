import { ModalBackdrop } from './ModalBackdrop';
import { isMacOS } from '../platform.ts';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  History,
  Keyboard,
  Palette,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { formatKeybinding, formatRelativeTime, normalizeKeyEvent } from '../geometry';
import { ipc } from '../ipc';
import { useSlateStore } from '../store';
import {
  DEFAULT_KEYBINDINGS,
  STROKE_COLORS,
  type ActionId,
  type BoardBackupMeta,
  type BoardMeta,
  type EdgeLineStyle,
} from '../types';

type SettingsTab = 'workspace' | 'controls' | 'appearance' | 'keys';

interface KeybindGroup {
  id: string;
  title: string;
  items: { id: ActionId; label: string }[];
}

const KEYBIND_GROUPS: KeybindGroup[] = [
  {
    id: 'tools',
    title: 'Tools',
    items: [
      { id: 'toolSelect', label: 'Select / Pan Tool' },
      { id: 'toolShapes', label: 'Shapes Tool' },
      { id: 'toolPen', label: 'Pen Tool' },
      { id: 'toolHighlighter', label: 'Highlighter Tool' },
      { id: 'toolEraser', label: 'Eraser Tool' },
      { id: 'toolText', label: 'Plain Text Tool' },
      { id: 'toolArrow', label: 'Smart Arrow Tool' },
      { id: 'toolLaser', label: 'Laser Pointer Tool' },
    ],
  },
  {
    id: 'insert',
    title: 'Insert',
    items: [
      { id: 'insertImage', label: 'Insert Image' },
      { id: 'insertFile', label: 'Insert Local File Card' },
      { id: 'insertFolder', label: 'Insert Local Folder Card' },
      { id: 'insertApp', label: 'Insert App Launcher' },
    ],
  },
  {
    id: 'editing',
    title: 'Editing & Clipboard',
    items: [
      { id: 'copy', label: 'Copy Selection' },
      { id: 'cut', label: 'Cut Selection' },
      { id: 'paste', label: 'Paste' },
      { id: 'copyStyle', label: 'Copy Style / Format Painter' },
      { id: 'pasteStyle', label: 'Apply Copied Style' },
      { id: 'copyAsPng', label: 'Copy as PNG' },
      { id: 'duplicate', label: 'Duplicate Selection' },
      { id: 'delete', label: 'Delete Selection' },
      { id: 'selectAll', label: 'Select All' },
      { id: 'undo', label: 'Undo' },
      { id: 'redo', label: 'Redo' },
    ],
  },
  {
    id: 'arrange',
    title: 'Arrange & Grouping',
    items: [
      { id: 'group', label: 'Group Selection' },
      { id: 'ungroup', label: 'Ungroup Selection' },
      { id: 'bringForward', label: 'Bring Forward' },
      { id: 'sendBackward', label: 'Send Backward' },
      { id: 'bringToFront', label: 'Bring to Front' },
      { id: 'sendToBack', label: 'Send to Back' },
      { id: 'flipHorizontal', label: 'Flip Horizontal' },
      { id: 'flipVertical', label: 'Flip Vertical' },
      { id: 'toggleLock', label: 'Lock / Unlock' },
    ],
  },
  {
    id: 'viewport',
    title: 'Viewport & App',
    items: [
      { id: 'toggleGrid', label: 'Cycle Grid Style' },
      { id: 'resetView', label: 'Zoom to 100% (again to recenter)' },
      { id: 'zoomFitAll', label: 'Zoom to Fit All' },
      { id: 'zoomFitSelection', label: 'Zoom to Fit Selection' },
      { id: 'zoomIn', label: 'Zoom In' },
      { id: 'zoomOut', label: 'Zoom Out' },
      { id: 'toggleSidebar', label: 'Toggle Boards Sidebar' },
      { id: 'toggleZenMode', label: 'Toggle Zen Mode' },
      { id: 'startPresentation', label: 'Present Board Slides' },
      { id: 'openSettings', label: 'Open Settings' },
      { id: 'commandPalette', label: 'Command Palette' },
      { id: 'findInBoard', label: 'Find on Board' },
      { id: 'showShortcuts', label: 'Shortcuts Cheat Sheet' },
      { id: 'newBoard', label: 'New Board' },
      { id: 'previousBoard', label: 'Jump to Previous Board' },
    ],
  },
];

const NAV_ITEMS: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { id: 'workspace', label: 'Workspace', icon: <Sparkles size={14} /> },
  { id: 'controls', label: 'Canvas & Controls', icon: <Sliders size={14} /> },
  { id: 'appearance', label: 'Appearance', icon: <Palette size={14} /> },
  { id: 'keys', label: 'Keybindings', icon: <Keyboard size={14} /> },
];

const ACCENT_PRESETS = ['#38bdf8', '#60a5fa', '#34d399', '#a78bfa', '#fbbf24', '#f87171'];
const BG_PRESETS = [
  { label: 'Obsidian', color: '#0f1115' },
  { label: 'Midnight', color: '#0b1020' },
  { label: 'Graphite', color: '#16181d' },
  { label: 'Warm Dark', color: '#171514' },
];

export const SettingsModal: React.FC = () => {
  const open = useSlateStore((s) => s.settingsOpen);
  const settings = useSlateStore((s) => s.settings);
  const storageDir = useSlateStore((s) => s.storageDir);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const setSettingsOpen = useSlateStore((s) => s.setSettingsOpen);
  const updateSettings = useSlateStore((s) => s.updateSettings);
  const resetKeybindings = useSlateStore((s) => s.resetKeybindings);
  const restoreBoardBackup = useSlateStore((s) => s.restoreBoardBackup);
  const restoreTrashedBoardById = useSlateStore((s) => s.restoreTrashedBoardById);
  const showToast = useSlateStore((s) => s.showToast);

  const [tab, setTab] = useState<SettingsTab>('workspace');
  const [query, setQuery] = useState('');
  const [capturing, setCapturing] = useState<ActionId | null>(null);
  const [storageStats, setStorageStats] = useState<{
    boardCount: number;
    assetCount: number;
    assetBytes: number;
  } | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [backups, setBackups] = useState<BoardBackupMeta[]>([]);
  const [trashedBoards, setTrashedBoards] = useState<BoardMeta[]>([]);
  const [recoveryBusy, setRecoveryBusy] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [tab, query]);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setStorageError(false);
    ipc
      .getStorageStats()
      .then((stats) => {
        if (current) setStorageStats(stats);
      })
      .catch(() => {
        if (current) setStorageError(true);
      });
    if (activeBoardId) {
      ipc
        .listBoardBackups(activeBoardId)
        .then((list) => { if (current) setBackups(list); })
        .catch(() => { if (current) setBackups([]); });
    } else {
      setBackups([]);
    }
    ipc
      .listTrashedBoards()
      .then((list) => { if (current) setTrashedBoards(list); })
      .catch(() => { if (current) setTrashedBoards([]); });
    return () => { current = false; };
  }, [open, activeBoardId]);

  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturing(null);
        return;
      }
      const combo = normalizeKeyEvent(e);
      if (!combo) return;
      updateSettings({
        keybindings: {
          ...settings.keybindings,
          [capturing]: combo,
        },
      });
      setCapturing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, settings.keybindings, updateSettings]);

  const comboCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const val of Object.values(settings.keybindings)) {
      if (!val) continue;
      counts.set(val, (counts.get(val) || 0) + 1);
    }
    return counts;
  }, [settings.keybindings]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const matches = (text: string) => !q || text.toLowerCase().includes(q);
  const activeNavIdx = NAV_ITEMS.findIndex((n) => n.id === tab);

  const resetCategory = (group: KeybindGroup) => {
    const next = { ...settings.keybindings };
    for (const item of group.items) {
      next[item.id] = DEFAULT_KEYBINDINGS[item.id];
    }
    updateSettings({ keybindings: next });
    showToast(`Reset ${group.title} keybindings`);
  };

  const filteredKeyGroups = KEYBIND_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter(
      (item) =>
        matches(item.label) ||
        matches(g.title) ||
        matches(formatKeybinding(settings.keybindings[item.id] || '')),
    ),
  })).filter((g) => g.items.length > 0);

  return (
    <ModalBackdrop label="Settings"
      onClick={() => {
        setCapturing(null);
        setSettingsOpen(false);
      }}
    >
      <div
        className="modal-card settings-modal-v7"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header + Live Search */}
        <div className="settings-v7-header">
          <span className="settings-v7-title">Settings</span>
          <div className="settings-search-wrap">
            <Search size={13} className="muted-icon" />
            <input
              autoFocus
              aria-label="Filter settings or shortcuts"
              type="text"
              placeholder="Filter settings or shortcuts..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                className="mini-icon-btn"
                title="Clear filter"
                onClick={() => setQuery('')}
              >
                <X size={12} />
              </button>
            )}
          </div>
          <button
            className="icon-btn"
            title="Close Settings"
            onClick={() => {
              setCapturing(null);
              setSettingsOpen(false);
            }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Left Sidebar + Right Structured Content */}
        <div className="settings-v7-layout">
          <nav className="settings-v7-nav">
            <div
              className="settings-nav-indicator"
              style={{ transform: `translateY(${Math.max(0, activeNavIdx) * 38}px)` }}
            />
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                className={`settings-nav-item ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="settings-v7-content" ref={contentRef}>
            {/* WORKSPACE TAB */}
            {tab === 'workspace' && (
              <div className="settings-sections">
                <section className="settings-section">
                  <div className="settings-section-title">Storage & Sync</div>
                  {matches('storage folder path documents') && (
                    <div className="setting-row">
                      <div className="setting-meta">
                        <span>Storage folder</span>
                        <small>{storageDir || (isMacOS() ? '~/Documents/Slate' : 'Documents\\Slate')}</small>
                      </div>
                      <button
                        className="btn-secondary sm"
                        onClick={() =>
                          ipc
                            .openLocalPath(storageDir)
                            .catch((err) => showToast(String(err)))
                        }
                      >
                        <FolderOpen size={13} /> Open
                      </button>
                    </div>
                  )}
                  {matches('live sync external cli reload') && (
                    <div className="setting-row">
                      <div className="setting-meta">
                        <span>Live disk sync</span>
                        <small>Auto-reloads changes from external tools &amp; CLI</small>
                      </div>
                      <span className="status-badge live">Active</span>
                    </div>
                  )}
                  {matches('auto save debounce interval') && (
                    <div className="setting-row">
                      <div className="setting-meta">
                        <span>Auto-save delay</span>
                        <small>{settings.autosaveDebounceMs}ms after edits</small>
                      </div>
                      <input
                        type="range"
                        min={200}
                        max={2000}
                        step={100}
                        value={settings.autosaveDebounceMs}
                        onChange={(e) =>
                          updateSettings({ autosaveDebounceMs: Number(e.target.value) })
                        }
                      />
                    </div>
                  )}
                  {matches('storage health clean unused assets') && (
                    <div className="setting-row">
                      <div className="setting-meta">
                        <span>Storage health</span>
                        <small>
                          {storageError ? 'Storage health unavailable' : storageStats
                            ? `${storageStats.boardCount} boards · ${storageStats.assetCount} assets (${(storageStats.assetBytes / (1024 * 1024)).toFixed(2)} MB)`
                            : 'Scanning workspace...'}
                        </small>
                      </div>
                      <button
                        className="btn-secondary sm"
                        disabled={cleaning}
                        onClick={async () => {
                          setCleaning(true);
                          try {
                            const res = await useSlateStore.getState().cleanUnusedAssets();
                            const stats = await ipc.getStorageStats();
                            setStorageStats(stats);
                            setStorageError(false);
                            showToast(
                              res.removedCount > 0
                                ? `Cleaned ${res.removedCount} unused asset${res.removedCount === 1 ? '' : 's'} (${(res.freedBytes / 1024).toFixed(1)} KB freed)`
                                : 'No unused assets found',
                            );
                          } catch (err) {
                            showToast(`Cleanup failed: ${String(err)}`);
                          } finally {
                            setCleaning(false);
                          }
                        }}
                      >
                        {cleaning ? 'Cleaning...' : 'Clean Unused Assets'}
                      </button>
                    </div>
                  )}
                </section>

                {matches('recovery backup history snapshot restore trash deleted') && (
                  <section className="settings-section">
                    <div className="settings-section-header">
                      <span className="settings-section-title">Recovery (Backups &amp; Trash)</span>
                      {trashedBoards.length > 0 && (
                        <button
                          className="mini-pill-btn danger-pill"
                          disabled={Boolean(recoveryBusy)}
                          onClick={async () => {
                            setRecoveryBusy('empty-trash');
                            try {
                              const res = await ipc.emptyTrash();
                              setTrashedBoards([]);
                              showToast(
                                res.removedCount > 0
                                  ? `Emptied ${res.removedCount} trashed board${res.removedCount === 1 ? '' : 's'} (${(res.freedBytes / 1024).toFixed(1)} KB freed)`
                                  : 'Trash is already empty',
                              );
                            } catch (err) {
                              showToast(`Empty trash failed: ${String(err)}`);
                            } finally {
                              setRecoveryBusy(null);
                            }
                          }}
                        >
                          <Trash2 size={11} /> Empty Trash
                        </button>
                      )}
                    </div>

                    <div className="recovery-block">
                      <div className="recovery-subhead">
                        <History size={12} /> Snapshots for {activeBoardId || 'current board'}
                      </div>
                      {backups.length === 0 ? (
                        <div className="recovery-empty">
                          Automatic rolling backups appear here as you edit.
                        </div>
                      ) : (
                        backups.map((bk) => (
                          <div key={bk.fileName} className="setting-row recovery-row">
                            <div className="setting-meta">
                              <span>{new Date(bk.timestampMs).toLocaleString()}</span>
                              <small>
                                {formatRelativeTime(Math.floor(bk.timestampMs / 1000))} · {(bk.sizeBytes / 1024).toFixed(1)} KB
                              </small>
                            </div>
                            <button
                              className="btn-secondary sm"
                              disabled={Boolean(recoveryBusy)}
                              onClick={async () => {
                                setRecoveryBusy(bk.fileName);
                                try {
                                  const ok = await restoreBoardBackup(bk.fileName);
                                  if (ok && activeBoardId) {
                                    const next = await ipc.listBoardBackups(activeBoardId).catch(() => []);
                                    setBackups(next);
                                  }
                                } finally {
                                  setRecoveryBusy(null);
                                }
                              }}
                            >
                              {recoveryBusy === bk.fileName ? 'Restoring...' : 'Restore'}
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="recovery-block">
                      <div className="recovery-subhead">
                        <Trash2 size={12} /> Deleted boards ({trashedBoards.length})
                      </div>
                      {trashedBoards.length === 0 ? (
                        <div className="recovery-empty">Trash is empty.</div>
                      ) : (
                        trashedBoards.map((tb) => (
                          <div key={tb.id} className="setting-row recovery-row">
                            <div className="setting-meta">
                              <span>{tb.name}</span>
                              <small>
                                {tb.updatedAt > 0 ? `Deleted ${formatRelativeTime(tb.updatedAt)}` : 'In trash'}
                              </small>
                            </div>
                            <button
                              className="btn-secondary sm"
                              disabled={Boolean(recoveryBusy)}
                              onClick={async () => {
                                setRecoveryBusy(`trash-${tb.id}`);
                                try {
                                  const ok = await restoreTrashedBoardById(tb.id);
                                  if (ok) {
                                    setTrashedBoards((prev) => prev.filter((item) => item.id !== tb.id));
                                  }
                                } finally {
                                  setRecoveryBusy(null);
                                }
                              }}
                            >
                              {recoveryBusy === `trash-${tb.id}` ? 'Restoring...' : 'Restore'}
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </section>
                )}

                <section className="settings-section">
                  <div className="settings-section-title">Motion & Accessibility</div>
                  {matches('motion animations reduced full') && (
                    <div className="setting-row">
                      <div className="setting-meta">
                        <span>Interface motion</span>
                        <small>Spring transitions, pan momentum &amp; object pop-ins (overrides {isMacOS() ? 'the macOS Reduce Motion setting' : 'the Windows animation setting'})</small>
                      </div>
                      <div className="swatch-row">
                        <button
                          className={`mini-pill-btn ${!settings.reducedMotion ? 'active' : ''}`}
                          onClick={() => updateSettings({ reducedMotion: false })}
                        >
                          Full
                        </button>
                        <button
                          className={`mini-pill-btn ${settings.reducedMotion ? 'active' : ''}`}
                          onClick={() => updateSettings({ reducedMotion: true })}
                        >
                          Reduced
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* CANVAS & CONTROLS TAB */}
            {tab === 'controls' && (
              <div className="settings-sections">
                <section className="settings-section">
                  <div className="settings-section-title">Navigation</div>
                  {matches('navigation mode trackpad mouse laptop pinch scroll two finger pan auto') && (
                    <div className="setting-row">
                      <div className="setting-meta">
                        <span>Navigation mode</span>
                        <small>
                          {settings.navigationMode === 'trackpad'
                            ? '2-finger scroll pans in 2D · Pinch or Ctrl+scroll zooms'
                            : settings.navigationMode === 'mouse'
                              ? 'Wheel zooms · Pinch still zooms · Shift+wheel pans sideways'
                              : 'Auto-detects trackpad 2-finger pan vs mouse wheel zoom · Pinch always zooms'}
                        </small>
                      </div>
                      <select
                        value={settings.navigationMode}
                        onChange={(e) =>
                          updateSettings({
                            navigationMode: e.target.value as 'auto' | 'trackpad' | 'mouse',
                          })
                        }
                      >
                        <option value="auto">Auto (Trackpad + Mouse)</option>
                        <option value="trackpad">Trackpad</option>
                        <option value="mouse">Mouse</option>
                      </select>
                    </div>
                  )}
                  {matches('empty canvas left drag pan marquee') && (
                    <div className="setting-row">
                      <span>Empty-canvas left-drag</span>
                      <select
                        value={settings.emptyDragMode}
                        onChange={(e) =>
                          updateSettings({
                            emptyDragMode: e.target.value as 'pan' | 'marquee',
                          })
                        }
                      >
                        <option value="pan">Pan Canvas (default)</option>
                        <option value="marquee">Marquee Select</option>
                      </select>
                    </div>
                  )}
                  {matches('zoom speed wheel pinch trackpad') && (
                    <div className="setting-row">
                      <span>Zoom speed ({settings.zoomSpeed.toFixed(1)}x)</span>
                      <input
                        type="range"
                        min={0.5}
                        max={2.0}
                        step={0.1}
                        value={settings.zoomSpeed}
                        onChange={(e) =>
                          updateSettings({ zoomSpeed: Number(e.target.value) })
                        }
                      />
                    </div>
                  )}
                  {matches('invert mouse wheel zoom') && (
                    <label className="setting-row clickable-row">
                      <span>Invert mouse-wheel zoom</span>
                      <input
                        type="checkbox"
                        checked={settings.invertZoom}
                        onChange={(e) =>
                          updateSettings({ invertZoom: e.target.checked })
                        }
                      />
                    </label>
                  )}
                </section>

                <section className="settings-section">
                  <div className="settings-section-title">Grid &amp; Snapping</div>
                  {matches('snap objects alignment guides') && (
                    <label className="setting-row clickable-row">
                      <span>Snap to objects &amp; alignment guides</span>
                      <input
                        type="checkbox"
                        checked={settings.snapToObjects}
                        onChange={(e) =>
                          updateSettings({ snapToObjects: e.target.checked })
                        }
                      />
                    </label>
                  )}
                  {matches('snap to grid') && (
                    <label className="setting-row clickable-row">
                      <span>Snap to grid</span>
                      <input
                        type="checkbox"
                        checked={settings.snapToGrid}
                        onChange={(e) =>
                          updateSettings({ snapToGrid: e.target.checked })
                        }
                      />
                    </label>
                  )}
                  {matches('magic ink hold pen snap shapes draw recognize') && (
                    <label className="setting-row clickable-row">
                      <div className="setting-meta">
                        <span>Magic Ink (Hold pen to snap shapes)</span>
                        <small>Pause briefly at the end of a Pen stroke to snap into a clean circle, box, diamond, triangle, or line</small>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.magicInkSnap !== false}
                        onChange={(e) =>
                          updateSettings({ magicInkSnap: e.target.checked })
                        }
                      />
                    </label>
                  )}
                  {matches('grid style dots lines off') && (
                    <div className="setting-row">
                      <span>Grid style</span>
                      <select
                        value={settings.gridStyle}
                        onChange={(e) =>
                          updateSettings({
                            gridStyle: e.target.value as 'dots' | 'lines' | 'off',
                          })
                        }
                      >
                        <option value="dots">Dots</option>
                        <option value="lines">Lines</option>
                        <option value="off">Off</option>
                      </select>
                    </div>
                  )}
                  {matches('grid spacing') && (
                    <div className="setting-row">
                      <span>Grid spacing ({settings.gridSpacing}px)</span>
                      <input
                        type="range"
                        min={16}
                        max={56}
                        step={4}
                        value={settings.gridSpacing}
                        onChange={(e) =>
                          updateSettings({ gridSpacing: Number(e.target.value) })
                        }
                      />
                    </div>
                  )}
                </section>

                <section className="settings-section">
                  <div className="settings-section-title">Editing</div>
                  {matches('text outline hover') && (
                    <label className="setting-row clickable-row">
                      <span>Show text outline on hover</span>
                      <input
                        type="checkbox"
                        checked={settings.showTextHoverOutline}
                        onChange={(e) =>
                          updateSettings({ showTextHoverOutline: e.target.checked })
                        }
                      />
                    </label>
                  )}
                  {matches('default connector arrow style') && (
                    <div className="setting-row">
                      <span>Default connector style</span>
                      <select
                        value={settings.defaultConnectorStyle}
                        onChange={(e) =>
                          updateSettings({
                            defaultConnectorStyle: e.target.value as EdgeLineStyle,
                          })
                        }
                      >
                        <option value="straight">Straight</option>
                        <option value="curved">Curved</option>
                        <option value="elbow">Elbow</option>
                      </select>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* APPEARANCE TAB */}
            {tab === 'appearance' && (
              <div className="settings-sections">
                <section className="settings-section">
                  <div className="settings-section-title">Interface</div>
                  {matches('ui scale zoom interface') && (
                    <div className="setting-row ui-scale-row">
                      <div className="ui-scale-header">
                        <span>UI Scale ({Math.round((settings.uiScale || 1) * 100)}%)</span>
                        <button
                          className="btn-secondary sm"
                          disabled={Math.abs((settings.uiScale || 1) - 1) < 0.005}
                          onClick={() => updateSettings({ uiScale: 1.0 })}
                        >
                          Reset 100%
                        </button>
                      </div>
                      <div className="ui-scale-controls">
                        <div className="swatch-row ui-scale-presets">
                          {[0.85, 1.0, 1.15, 1.25, 1.4, 1.5].map((sc) => (
                            <button
                              key={sc}
                              className={`mini-pill-btn ${Math.abs((settings.uiScale || 1) - sc) < 0.01 ? 'active' : ''}`}
                              onClick={() => updateSettings({ uiScale: sc })}
                            >
                              {Math.round(sc * 100)}%
                            </button>
                          ))}
                        </div>
                        <input
                          type="range"
                          min={0.85}
                          max={1.5}
                          step={0.05}
                          className="ui-scale-slider"
                          value={settings.uiScale || 1}
                          onChange={(e) =>
                            updateSettings({ uiScale: Number(e.target.value) })
                          }
                        />
                      </div>
                    </div>
                  )}

                  {matches('show keybinds toolbar labels shortcuts') && (
                    <label className="setting-row clickable-row">
                      <span>Show keybinds on toolbar</span>
                      <input
                        type="checkbox"
                        checked={settings.showToolbarKeybinds ?? true}
                        onChange={(e) =>
                          updateSettings({ showToolbarKeybinds: e.target.checked })
                        }
                      />
                    </label>
                  )}
                </section>

                <section className="settings-section">
                  <div className="settings-section-title">Theme &amp; Defaults</div>
                  {matches('interface theme light dark appearance') && (
                    <div className="setting-row">
                      <div className="setting-meta">
                        <span>Interface</span>
                        <small>Canvas and drawing colors stay the same.</small>
                      </div>
                      <div className="modal-tabs">
                        {(['dark', 'light'] as const).map(theme => (
                          <button key={theme} aria-pressed={(settings.uiTheme ?? 'dark') === theme}
                            className={(settings.uiTheme ?? 'dark') === theme ? 'active' : ''}
                            onClick={() => updateSettings({ uiTheme: theme })}>
                            {theme === 'dark' ? 'Dark' : 'Light'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {matches('accent color') && (
                    <div className="setting-row">
                      <span>Accent color</span>
                      <div className="swatch-row">
                        {ACCENT_PRESETS.map((c) => (
                          <button
                            key={c}
                            className={`swatch ${settings.accentColor === c ? 'selected' : ''}`}
                            aria-label={`Accent ${c}`}
                            aria-pressed={settings.accentColor === c}
                            style={{ background: c }}
                            onClick={() => updateSettings({ accentColor: c })}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                  {matches('canvas background dark theme') && (
                    <div className="setting-row">
                      <span>Canvas background</span>
                      <div className="swatch-row">
                        {BG_PRESETS.map((p) => (
                          <button
                            key={p.color}
                            className={`mini-pill-btn ${settings.canvasBg === p.color ? 'active' : ''}`}
                            onClick={() => updateSettings({ canvasBg: p.color })}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {matches('default pen color') && (
                    <div className="setting-row">
                      <span>Default pen color</span>
                      <div className="swatch-row">
                        {STROKE_COLORS.slice(0, 6).map((c) => (
                          <button
                            key={c}
                            className={`swatch sm ${settings.defaultPenColor === c ? 'selected' : ''}`}
                            style={{ background: c }}
                            onClick={() => updateSettings({ defaultPenColor: c })}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                  {matches('default shape border') && (
                    <div className="setting-row">
                      <span>Default shape border</span>
                      <div className="swatch-row">
                        {STROKE_COLORS.slice(0, 6).map((c) => (
                          <button
                            key={c}
                            className={`swatch sm ${settings.defaultShapeStroke === c ? 'selected' : ''}`}
                            style={{ background: c }}
                            onClick={() => updateSettings({ defaultShapeStroke: c })}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* KEYBINDINGS TAB */}
            {tab === 'keys' && (
              <div className="settings-sections">
                <div className="settings-top-row">
                  <span className="modal-hint">
                    Click any row to rebind. Press Esc to cancel.
                  </span>
                  <button className="btn-secondary sm" onClick={resetKeybindings}>
                    <RotateCcw size={12} /> Reset All
                  </button>
                </div>

                {filteredKeyGroups.length === 0 ? (
                  <div className="empty-hint">No shortcuts match &ldquo;{query}&rdquo;.</div>
                ) : (
                  filteredKeyGroups.map((group) => (
                    <section key={group.id} className="settings-section">
                      <div className="settings-section-header">
                        <span className="settings-section-title">{group.title}</span>
                        <button
                          className="mini-pill-btn"
                          title={`Reset ${group.title} shortcuts`}
                          onClick={() => resetCategory(group)}
                        >
                          Reset
                        </button>
                      </div>
                      <div className="keybind-group-list">
                        {group.items.map((item) => {
                          const val = settings.keybindings[item.id];
                          const conflict = Boolean(val && (comboCounts.get(val) || 0) > 1);
                          const isCap = capturing === item.id;
                          return (
                            <button
                              key={item.id}
                              className={`keybind-row clickable-row ${isCap ? 'capturing-row' : ''}`}
                              onClick={() => setCapturing(item.id)}
                            >
                              <span>{item.label}</span>
                              <div className="keybind-right">
                                {conflict && <span className="conflict-tag">Duplicate</span>}
                                <span
                                  className={`keybind-btn ${isCap ? 'capturing' : ''} ${conflict ? 'conflict' : ''}`}
                                >
                                  {isCap ? 'Press key...' : formatKeybinding(val)}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </ModalBackdrop>
  );
};
