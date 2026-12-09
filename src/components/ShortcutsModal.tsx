import { formatPlatformHint, isMacOS } from '../platform.ts';
import React from 'react';
import { X } from 'lucide-react';
import { formatKeybinding } from '../geometry';
import { useSlateStore } from '../store';
import type { ActionId } from '../types';

const GROUPS: { title: string; items: { label: string; action?: ActionId; staticKey?: string }[] }[] = [
  {
    title: 'Tools',
    items: [
      { label: 'Select / Pan', action: 'toolSelect' },
      { label: 'Shapes (dbl-click to lock)', action: 'toolShapes' },
      { label: 'Pen', action: 'toolPen' },
      { label: 'Highlighter', action: 'toolHighlighter' },
      { label: 'Eraser', action: 'toolEraser' },
      { label: 'Plain Text', action: 'toolText' },
      { label: 'Smart Arrow', action: 'toolArrow' },
    ],
  },
  {
    title: 'Edit & Clipboard',
    items: [
      { label: 'Copy / Cut / Paste', staticKey: 'Ctrl+C / X / V' },
      { label: 'Copy as PNG', action: 'copyAsPng' },
      { label: 'Duplicate / Alt+Drag', action: 'duplicate' },
      { label: 'Select All', action: 'selectAll' },
      { label: 'Undo / Redo', staticKey: isMacOS() ? 'Cmd+Z / Cmd+Shift+Z' : 'Ctrl+Z / Ctrl+Y' },
      { label: 'Commit Text / Plain Paste', staticKey: 'Ctrl+Enter / Ctrl+Shift+V' },
      { label: 'Indent / Outdent List', staticKey: 'Tab / Shift+Tab' },
      { label: 'Edit Selected / Rename Card', staticKey: 'Enter / F2' },
      { label: 'Cycle Canvas Selection', staticKey: 'Tab / Shift+Tab' },
      { label: 'Nudge 1px / 10px', staticKey: 'Arrows / Shift+Arrows' },
      { label: 'Delete', staticKey: 'Del / Backspace' },
    ],
  },
  {
    title: 'Arrange & View',
    items: [
      { label: 'Group / Ungroup', staticKey: 'Ctrl+G / Ctrl+Shift+G' },
      { label: 'Forward / Backward', staticKey: 'Ctrl+] / Ctrl+[' },
      { label: 'Front / Back', staticKey: 'Ctrl+Shift+] / [' },
      { label: 'Lock / Unlock', action: 'toggleLock' },
      { label: 'Zoom to Fit All / Sel', staticKey: 'Shift+1 / Shift+2' },
      { label: 'Reset View', action: 'resetView' },
      { label: 'Find on Board / Palette', staticKey: 'Ctrl+F / Ctrl+K' },
      { label: 'Zen Mode', action: 'toggleZenMode' },
      { label: 'Cycle Grid / Sidebar / Settings', staticKey: 'G / Ctrl+B / Ctrl+,' },
    ],
  },
  {
    title: 'Mouse Gestures',
    items: [
      { label: 'Pan canvas', staticKey: 'Left-drag / Space+drag' },
      { label: 'Pan sideways', staticKey: 'Shift+Wheel' },
      { label: 'Cancel drawing / shape / arrow', staticKey: 'Esc' },
      { label: 'Dot with pen', staticKey: 'Click' },
      { label: 'Marquee select', staticKey: 'Right-drag / Shift+drag' },
      { label: 'Straight Pen / Highlighter line', staticKey: 'Shift+Draw' },
      { label: 'Resize from center / No snap', staticKey: 'Alt / Ctrl+Resize' },
      { label: 'Context menu', staticKey: 'Right-click' },
      { label: 'Quick text', staticKey: 'Double-click empty' },
      { label: 'Edit shape text / label', staticKey: 'Double-click item' },
    ],
  },
];

export const ShortcutsModal: React.FC = () => {
  const open = useSlateStore((s) => s.shortcutsOpen);
  const setShortcutsOpen = useSlateStore((s) => s.setShortcutsOpen);
  const kb = useSlateStore((s) => s.settings.keybindings);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={() => setShortcutsOpen(false)}>
      <div
        className="modal-card shortcuts-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span className="sidebar-brand">Keyboard Shortcuts</span>
          <button className="icon-btn" onClick={() => setShortcutsOpen(false)}>
            <X size={15} />
          </button>
        </div>

        <div className="shortcuts-grid">
          {GROUPS.map((g) => (
            <div key={g.title} className="shortcut-group">
              <div className="shortcut-group-title">{g.title}</div>
              {g.items.map((it) => (
                <div key={it.label} className="shortcut-row">
                  <span>{formatPlatformHint(it.label)}</span>
                  <kbd>
                    {it.action ? formatKeybinding(kb[it.action]) : formatPlatformHint(it.staticKey || '')}
                  </kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
