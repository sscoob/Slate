import { isMacOS } from '../platform.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, FolderOpen, Search, X } from 'lucide-react';
import { spawnAppNodeAt } from '../insertActions';
import { ipc } from '../ipc';
import { useSlateStore } from '../store';
import type { InstalledAppInfo } from '../types';

export const AppPickerModal: React.FC = () => {
  const open = useSlateStore((s) => s.appPickerOpen);
  if (!open) return null;
  return <AppPickerModalInner />;
};

const AppPickerModalInner: React.FC = () => {
  const setAppPickerOpen = useSlateStore((s) => s.setAppPickerOpen);
  const showToast = useSlateStore((s) => s.showToast);

  const [apps, setApps] = useState<InstalledAppInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setQuery('');
    setActiveIdx(0);
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 20);
    setLoading(true);
    ipc
      .listInstalledApps()
      .then((list) => {
        if (!cancelled) setApps(list);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps.slice(0, 60);
    return apps.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 60);
  }, [apps, query]);

  const centerWorld = () => {
    const vp = useSlateStore.getState().viewport;
    return {
      x: (window.innerWidth / 2 - vp.x) / vp.scale,
      y: (window.innerHeight / 2 - vp.y) / vp.scale,
    };
  };

  const handleSelectApp = async (app: InstalledAppInfo) => {
    setAppPickerOpen(false);
    const c = centerWorld();
    await spawnAppNodeAt(app.name, app.path, c.x, c.y);
  };

  const handleBrowse = async () => {
    const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
    try {
      const info = await ipc.pickAppFile();
      if (!info || !isCurrentBoard()) return;
      setAppPickerOpen(false);
      const cleanName = info.name.replace(/\.(exe|lnk|bat|cmd|url|app)$/i, '');
      const c = centerWorld();
      await spawnAppNodeAt(cleanName || info.name, info.path, c.x, c.y);
    } catch (err) {
      showToast(`Pick app failed: ${String(err)}`);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => setAppPickerOpen(false)}>
      <div
        className="palette-card app-picker-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="palette-input-row">
          <Search size={15} className="muted-icon" />
          <input
            ref={inputRef}
            type="text"
            placeholder={isMacOS() ? 'Search Applications...' : 'Search installed Windows apps (VS Code, Obsidian, Brave...)'}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                setAppPickerOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[activeIdx]) {
                e.preventDefault();
                void handleSelectApp(filtered[activeIdx]);
              }
            }}
          />
          <button
            className="btn-secondary sm"
            title={isMacOS() ? 'Browse for an .app bundle' : 'Browse for any .exe, .lnk, .bat, .cmd, or .url'}
            onClick={() => void handleBrowse()}
          >
            <FolderOpen size={13} /> Browse...
          </button>
          <button
            className="icon-btn sm"
            onClick={() => setAppPickerOpen(false)}
          >
            <X size={14} />
          </button>
        </div>

        <div className="palette-list">
          {loading ? (
            <div className="empty-hint">Scanning installed apps...</div>
          ) : filtered.length === 0 ? (
            <div className="empty-hint">
              No matching {isMacOS() ? 'applications' : 'Start Menu apps'}. Click <strong>Browse...</strong> to choose an app.
            </div>
          ) : (
            filtered.map((app, idx) => (
              <button
                key={app.path}
                className={`palette-row ${idx === activeIdx ? 'active' : ''}`}
                ref={idx === activeIdx ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                onMouseMove={() => { if (idx !== activeIdx) setActiveIdx(idx); }}
                onClick={() => void handleSelectApp(app)}
              >
                <span className="palette-left">
                  <AppWindow size={14} className="muted-icon" />
                  <span className="palette-label">{app.name}</span>
                </span>
                <span className="palette-group">App</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
