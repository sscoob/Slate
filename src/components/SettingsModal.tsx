import React, { useEffect, useState } from 'react';
import { FolderOpen, RotateCcw, X } from 'lucide-react';
import { formatKeybinding, normalizeKeyEvent } from '../geometry';
import { ipc } from '../ipc';
import { useSlateStore } from '../store';
import {
  STROKE_COLORS,
  type ActionId,
  type EdgeLineStyle,
} from '../types';

const ACTION_LABELS: { id: ActionId; label: string }[] = [
  { id: 'toolSelect', label: 'Select / Pan Tool' },
  { id: 'toolShapes', label: 'Shapes Tool' },
  { id: 'toolPen', label: 'Pen Tool' },
  { id: 'toolHighlighter', label: 'Highlighter Tool' },
  { id: 'toolEraser', label: 'Eraser Tool' },
  { id: 'toolText', label: 'Text Tool' },
  { id: 'toolArrow', label: 'Arrow / Connector Tool' },
  { id: 'insertImage', label: 'Insert Image' },
  { id: 'insertFile', label: 'Insert Local File' },
  { id: 'insertFolder', label: 'Insert Local Folder' },
  { id: 'copy', label: 'Copy Selection' },
  { id: 'cut', label: 'Cut Selection' },
  { id: 'paste', label: 'Paste' },
  { id: 'copyStyle', label: 'Copy Style / Format Painter' },
  { id: 'pasteStyle', label: 'Apply Copied Style' },
  { id: 'copyAsPng', label: 'Copy as PNG' },
  { id: 'selectAll', label: 'Select All' },
  { id: 'undo', label: 'Undo' },
  { id: 'redo', label: 'Redo' },
  { id: 'duplicate', label: 'Duplicate Selection' },
  { id: 'delete', label: 'Delete Selection' },
  { id: 'group', label: 'Group Selection' },
  { id: 'ungroup', label: 'Ungroup Selection' },
  { id: 'bringForward', label: 'Bring Forward' },
  { id: 'sendBackward', label: 'Send Backward' },
  { id: 'bringToFront', label: 'Bring to Front' },
  { id: 'sendToBack', label: 'Send to Back' },
  { id: 'toggleLock', label: 'Lock / Unlock' },
  { id: 'toggleGrid', label: 'Cycle Grid Style' },
  { id: 'resetView', label: 'Reset View (100%)' },
  { id: 'zoomFitAll', label: 'Zoom to Fit All' },
  { id: 'zoomFitSelection', label: 'Zoom to Fit Selection' },
  { id: 'zoomIn', label: 'Zoom In' },
  { id: 'zoomOut', label: 'Zoom Out' },
  { id: 'toggleSidebar', label: 'Toggle Sidebar' },
  { id: 'openSettings', label: 'Open Settings' },
  { id: 'commandPalette', label: 'Command Palette' },
  { id: 'showShortcuts', label: 'Shortcuts Cheat Sheet' },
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
  const setSettingsOpen = useSlateStore((s) => s.setSettingsOpen);
  const updateSettings = useSlateStore((s) => s.updateSettings);
  const resetKeybindings = useSlateStore((s) => s.resetKeybindings);
  const showToast = useSlateStore((s) => s.showToast);

  const [tab, setTab] = useState<'keys' | 'controls' | 'appearance'>('keys');
  const [capturing, setCapturing] = useState<ActionId | null>(null);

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

  if (!open) return null;

  // Detect duplicate keybindings
  const comboCounts = new Map<string, number>();
  for (const val of Object.values(settings.keybindings)) {
    if (!val) continue;
    comboCounts.set(val, (comboCounts.get(val) || 0) + 1);
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        setCapturing(null);
        setSettingsOpen(false);
      }}
    >
      <div
        className="modal-card settings-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-tabs">
            <button
              className={tab === 'keys' ? 'active' : ''}
              onClick={() => setTab('keys')}
            >
              Keybindings
            </button>
            <button
              className={tab === 'controls' ? 'active' : ''}
              onClick={() => setTab('controls')}
            >
              Controls & Canvas
            </button>
            <button
              className={tab === 'appearance' ? 'active' : ''}
              onClick={() => setTab('appearance')}
            >
              Appearance
            </button>
          </div>
          <button
            className="icon-btn"
            onClick={() => {
              setCapturing(null);
              setSettingsOpen(false);
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="settings-body">
          {tab === 'keys' && (
            <>
              <div className="settings-top-row">
                <span className="modal-hint">
                  Click any binding and press a new key or combo (Esc cancels).
                </span>
                <button className="btn-secondary sm" onClick={resetKeybindings}>
                  <RotateCcw size={12} /> Reset Defaults
                </button>
              </div>
              <div className="keybind-list">
                {ACTION_LABELS.map((item) => {
                  const val = settings.keybindings[item.id];
                  const conflict = Boolean(val && (comboCounts.get(val) || 0) > 1);
                  const isCap = capturing === item.id;
                  return (
                    <div key={item.id} className="keybind-row">
                      <span>{item.label}</span>
                      <div className="keybind-right">
                        {conflict && <span className="conflict-tag">Duplicate</span>}
                        <button
                          className={`keybind-btn ${isCap ? 'capturing' : ''} ${conflict ? 'conflict' : ''}`}
                          onClick={() => setCapturing(item.id)}
                        >
                          {isCap ? 'Press key...' : formatKeybinding(val)}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'controls' && (
            <div className="settings-grid">
              <div className="setting-row">
                <span>Empty-canvas left-drag</span>
                <select
                  value={settings.emptyDragMode}
                  onChange={(e) =>
                    updateSettings({ emptyDragMode: e.target.value as 'pan' | 'marquee' })
                  }
                >
                  <option value="pan">Pan Canvas (default)</option>
                  <option value="marquee">Marquee Select</option>
                </select>
              </div>

              <div className="setting-row">
                <span>Zoom speed ({settings.zoomSpeed.toFixed(1)}x)</span>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.1}
                  value={settings.zoomSpeed}
                  onChange={(e) => updateSettings({ zoomSpeed: Number(e.target.value) })}
                />
              </div>

              <label className="setting-row">
                <span>Invert mouse-wheel zoom</span>
                <input
                  type="checkbox"
                  checked={settings.invertZoom}
                  onChange={(e) => updateSettings({ invertZoom: e.target.checked })}
                />
              </label>

              <label className="setting-row">
                <span>Snap to objects & alignment guides</span>
                <input
                  type="checkbox"
                  checked={settings.snapToObjects}
                  onChange={(e) => updateSettings({ snapToObjects: e.target.checked })}
                />
              </label>

              <label className="setting-row">
                <span>Snap to grid</span>
                <input
                  type="checkbox"
                  checked={settings.snapToGrid}
                  onChange={(e) => updateSettings({ snapToGrid: e.target.checked })}
                />
              </label>

              <label className="setting-row">
                <span>Show text outline on hover</span>
                <input
                  type="checkbox"
                  checked={settings.showTextHoverOutline}
                  onChange={(e) =>
                    updateSettings({ showTextHoverOutline: e.target.checked })
                  }
                />
              </label>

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

              <div className="setting-row">
                <span>Grid spacing ({settings.gridSpacing}px)</span>
                <input
                  type="range"
                  min={16}
                  max={56}
                  step={4}
                  value={settings.gridSpacing}
                  onChange={(e) => updateSettings({ gridSpacing: Number(e.target.value) })}
                />
              </div>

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
            </div>
          )}

          {tab === 'appearance' && (
            <div className="settings-grid">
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

              <div className="setting-row">
                <span>Accent color</span>
                <div className="swatch-row">
                  {ACCENT_PRESETS.map((c) => (
                    <button
                      key={c}
                      className={`swatch ${settings.accentColor === c ? 'selected' : ''}`}
                      style={{ background: c }}
                      onClick={() => updateSettings({ accentColor: c })}
                    />
                  ))}
                </div>
              </div>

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

              <div className="setting-row">
                <span>Auto-save debounce ({settings.autosaveDebounceMs}ms)</span>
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

              <div className="setting-row">
                <span>Storage folder</span>
                <button
                  className="btn-secondary sm"
                  onClick={() =>
                    ipc.openLocalPath(storageDir).catch((err) => showToast(String(err)))
                  }
                >
                  <FolderOpen size={13} /> {storageDir || 'Documents\\Slate'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
