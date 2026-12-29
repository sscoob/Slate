import { ModalBackdrop } from './ModalBackdrop';
import { formatPlatformHint } from '../platform.ts';
import React from 'react';
import { X } from 'lucide-react';
import { formatKeybinding } from '../geometry';
import { useSlateStore } from '../store';
import type { ActionId } from '../types';

// `actions` always show the user's current bindings; `staticKey` is only for fixed keys and gestures.
const GROUPS: { title: string; items: { label: string; actions?: ActionId[]; staticKey?: string }[] }[] = [
  {
    title: 'Tools',
    items: [
      { label: 'Select / Pan', actions: ['toolSelect'] },
      { label: 'Shapes (dbl-click to lock)', actions: ['toolShapes'] },
      { label: 'Pen', actions: ['toolPen'] },
      { label: 'Highlighter', actions: ['toolHighlighter'] },
      { label: 'Eraser', actions: ['toolEraser'] },
      { label: 'Plain Text', actions: ['toolText'] },
      { label: 'Smart Arrow', actions: ['toolArrow'] },
      { label: 'Laser Pointer', actions: ['toolLaser'] },
    ],
  },
  {
    title: 'Edit & Clipboard',
    items: [
      { label: 'Copy / Cut / Paste', actions: ['copy', 'cut', 'paste'] },
      { label: 'Copy / Paste Style', actions: ['copyStyle', 'pasteStyle'] },
      { label: 'Copy as PNG', actions: ['copyAsPng'] },
      { label: 'Duplicate / Alt+Drag', actions: ['duplicate'] },
      { label: 'Select All', actions: ['selectAll'] },
      { label: 'Undo / Redo', actions: ['undo', 'redo'] },
      { label: 'Commit Text / Plain Paste', staticKey: 'Ctrl+Enter / Ctrl+Shift+V' },
      { label: 'Toggle Checklist Item', staticKey: 'Ctrl+Shift+X' },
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
      { label: 'Group / Ungroup', actions: ['group', 'ungroup'] },
      { label: 'Forward / Backward', actions: ['bringForward', 'sendBackward'] },
      { label: 'Front / Back', actions: ['bringToFront', 'sendToBack'] },
      { label: 'Flip Horizontal / Vertical', actions: ['flipHorizontal', 'flipVertical'] },
      { label: 'Lock / Unlock', actions: ['toggleLock'] },
      { label: 'Zoom to Fit All / Sel', actions: ['zoomFitAll', 'zoomFitSelection'] },
      { label: 'Zoom 100% / again: recenter', actions: ['resetView'] },
      { label: 'Find on Board / Palette', actions: ['findInBoard', 'commandPalette'] },
      { label: 'Zen Mode / Present Slides', actions: ['toggleZenMode', 'startPresentation'] },
      { label: 'Slide Nav / Overview / Exit', staticKey: '←/→/Space · 1-9 · O · Esc' },
      { label: 'Cycle Grid / Sidebar / Settings', actions: ['toggleGrid', 'toggleSidebar', 'openSettings'] },
      { label: 'New Board / Previous Board', actions: ['newBoard', 'previousBoard'] },
    ],
  },
  {
    title: 'Mouse & Trackpad',
    items: [
      { label: 'Pinch to zoom', staticKey: 'Pinch / Ctrl+Wheel' },
      { label: 'Two-finger pan (2D)', staticKey: '2-Finger Scroll' },
      { label: 'Pan canvas', staticKey: 'Left-drag / Space+drag' },
      { label: 'Pan sideways', staticKey: 'Shift+Wheel' },
      { label: 'Cancel drawing / resize / rotate', staticKey: 'Esc' },
      { label: 'Dot with pen', staticKey: 'Click' },
      { label: 'Marquee select', staticKey: 'Shift+drag / Right-drag' },
      { label: 'Straight Pen / Highlighter line', staticKey: 'Shift+Draw' },
      { label: 'Magic Ink (snap drawn shape)', staticKey: 'Hold Pen' },
      { label: 'Resize from center / No snap', staticKey: 'Alt / Ctrl+Resize' },
      { label: 'Reset rotation to 0°', staticKey: 'Dbl-click rotate handle' },
      { label: 'Measure distance to item', staticKey: 'Alt+Hover' },
      { label: 'Toggle checklist on canvas', staticKey: 'Click ☐ / ☑' },
      { label: 'Context menu', staticKey: 'Right-click / 2-Finger tap' },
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
    <ModalBackdrop label="Keyboard shortcuts" onClick={() => setShortcutsOpen(false)}>
      <div
        className="modal-card shortcuts-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span className="sidebar-brand">Keyboard Shortcuts</span>
          <button autoFocus aria-label="Close shortcuts" className="icon-btn" onClick={() => setShortcutsOpen(false)}>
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
                    {it.actions
                      ? it.actions.map((a) => formatKeybinding(kb[a])).join(' / ')
                      : formatPlatformHint(it.staticKey || '')}
                  </kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </ModalBackdrop>
  );
};
