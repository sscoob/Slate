import { revealFileLabel } from '../platform.ts';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  AppWindow,
  ArrowLeftRight,
  ArrowUpRight,
  Bold,
  Circle,
  Copy,
  Crop,
  Crosshair,
  Diamond,
  StickyNote,
  Eraser,
  ExternalLink,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Frame,
  Grid3X3,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  Map as MapIcon,
  Maximize2,
  Menu,
  MessageSquare,
  Minus,
  MousePointer2,
  Pencil,
  Pipette,
  Play,
  Plus,
  RectangleHorizontal,
  Redo2,
  Shapes,
  Slash,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Strikethrough,
  Trash2,
  Triangle,
  Type,
  Underline,
  Undo2,
  Unlock,
} from 'lucide-react';
import {
  applyTextCase,
  computeBoundsForItems,
  cycleListFormat,
  extractDocumentColors,
  formatCompactKeybind,
  formatKeybinding,
  measureTightTextHeight,
  normalizeHexColor,
  STICKY_THEMES,
  SWAPPABLE_SHAPE_KINDS,
} from '../geometry';
import { ipc } from '../ipc';
import { insertFilesAt, insertFolderAt, insertImagesAt } from '../insertActions';
import { useSlateStore } from '../store';
import {
  FILL_COLORS,
  FONT_FAMILIES,
  fontCss,
  FONT_SIZES,
  isShapeType,
  STROKE_COLORS,
  STROKE_WIDTHS,
  type ArrowHeadMode,
  type CanvasEdge,
  type CanvasNode,
  type EdgeLineStyle,
  type FontFamilyKey,
  type ShapeKind,
  type Stroke,
} from '../types';

const SHAPE_OPTIONS: { kind: ShapeKind; label: string; icon: React.ReactNode }[] = [
  { kind: 'rect', label: 'Rectangle', icon: <Square size={15} /> },
  { kind: 'rounded-rect', label: 'Rounded', icon: <RectangleHorizontal size={15} /> },
  { kind: 'circle', label: 'Circle / Ellipse', icon: <Circle size={15} /> },
  { kind: 'triangle', label: 'Triangle', icon: <Triangle size={15} /> },
  { kind: 'sticky', label: 'Sticky Note', icon: <StickyNote size={15} /> },
  { kind: 'diamond', label: 'Diamond', icon: <Diamond size={15} /> },
  { kind: 'pill', label: 'Pill', icon: <span className="pill-glyph" /> },
  { kind: 'star', label: 'Star', icon: <Star size={15} /> },
  { kind: 'callout', label: 'Callout', icon: <MessageSquare size={15} /> },
  { kind: 'line', label: 'Line', icon: <Slash size={15} /> },
  { kind: 'section', label: 'Section Frame', icon: <Frame size={15} /> },
];

const SWAPPABLE_SHAPE_OPTIONS = SHAPE_OPTIONS.filter((opt) =>
  SWAPPABLE_SHAPE_KINDS.includes(opt.kind),
);

const EMPTY_RECENT_COLORS: string[] = [];

interface ToolbarSelectionData {
  selectedNodes: CanvasNode[];
  selectedStrokes: Stroke[];
  editingNode: CanvasNode | undefined;
  primaryEdge: CanvasEdge | undefined;
  anySelectedLocked: boolean;
}

const EMPTY_TOOLBAR_SELECTION: ToolbarSelectionData = {
  selectedNodes: [],
  selectedStrokes: [],
  editingNode: undefined,
  primaryEdge: undefined,
  anySelectedLocked: false,
};

function nodeToolbarSignature(n: CanvasNode): string {
  return `${n.id}|${n.type}|${n.locked ? 1 : 0}|${n.color ?? ''}|${n.strokeColor ?? ''}|${n.strokeWidth ?? ''}|${n.strokeStyle ?? ''}|${n.opacity ?? ''}|${n.fontSize ?? ''}|${n.fontFamily ?? ''}|${n.fontWeight ?? ''}|${n.fontStyle ?? ''}|${n.textDecoration ?? ''}|${n.textColor ?? ''}|${n.textAlign ?? ''}|${n.verticalAlign ?? ''}|${n.lineHeight ?? ''}|${n.letterSpacing ?? ''}|${n.textCase ?? ''}|${n.hasBackground ? 1 : 0}|${n.bgOpacity ?? ''}|${n.cornerRadius ?? ''}|${n.appStyle ?? ''}|${n.file ?? ''}|${n.appPath ?? ''}|${n.text ? 1 : 0}|${n.label ?? ''}|${n.cropX ?? ''}|${n.cropY ?? ''}|${n.cropWidth ?? ''}|${n.cropHeight ?? ''}`;
}

function strokeToolbarSignature(st: Stroke): string {
  return `${st.id}|${st.locked ? 1 : 0}|${st.color}|${st.strokeWidth}|${st.opacity}|${st.tool}`;
}

function edgeToolbarSignature(e: CanvasEdge): string {
  return `${e.id}|${e.locked ? 1 : 0}|${e.color ?? ''}|${e.strokeWidth ?? ''}|${e.strokeStyle ?? ''}|${e.lineStyle ?? ''}|${e.arrowHead ?? ''}|${e.label ?? ''}`;
}

let cachedToolbarSig = '';
let cachedToolbarData: ToolbarSelectionData = EMPTY_TOOLBAR_SELECTION;

// Isolates Toolbar from 60fps x/y/width/height/rotation updates during drag & resize.
function selectToolbarSelection(s: ReturnType<typeof useSlateStore.getState>): ToolbarSelectionData {
  const { selectedIds, editingNodeId, nodes, edges, strokes } = s;
  if (selectedIds.length === 0 && !editingNodeId) {
    cachedToolbarSig = '';
    cachedToolbarData = EMPTY_TOOLBAR_SELECTION;
    return EMPTY_TOOLBAR_SELECTION;
  }
  const selSet = new Set(selectedIds);
  const selectedNodes: CanvasNode[] = [];
  let editingNode: CanvasNode | undefined;
  let sig = `${editingNodeId ?? ''};`;
  let anyLocked = false;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (editingNodeId && n.id === editingNodeId) editingNode = n;
    if (selSet.has(n.id)) {
      selectedNodes.push(n);
      if (n.locked) anyLocked = true;
      sig += nodeToolbarSignature(n) + ';';
    }
  }
  if (editingNode && !selSet.has(editingNode.id)) {
    sig += 'E:' + nodeToolbarSignature(editingNode) + ';';
  }
  const selectedStrokes: Stroke[] = [];
  for (let i = 0; i < strokes.length; i++) {
    const st = strokes[i];
    if (selSet.has(st.id)) {
      if (st.locked) anyLocked = true;
      else selectedStrokes.push(st);
      sig += strokeToolbarSignature(st) + ';';
    }
  }
  let primaryEdge: CanvasEdge | undefined;
  const singleId = selectedIds.length === 1 ? selectedIds[0] : null;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (selSet.has(e.id)) {
      if (e.locked) anyLocked = true;
      if (singleId === e.id) {
        primaryEdge = e;
        sig += edgeToolbarSignature(e) + ';';
      } else {
        sig += `${e.id}:${e.locked ? 1 : 0};`;
      }
    }
  }
  if (sig === cachedToolbarSig) return cachedToolbarData;
  cachedToolbarSig = sig;
  cachedToolbarData = {
    selectedNodes,
    selectedStrokes,
    editingNode,
    primaryEdge,
    anySelectedLocked: anyLocked,
  };
  return cachedToolbarData;
}

/** Closes a popover when the user clicks anywhere outside it or presses Esc. */
function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    // pointerdown (not mousedown) also fires over disabled buttons.
    const onDown = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, ref]);
}

/** Number box that lets you type freely and commits on Enter, blur, or the arrow keys. */
const FontSizeInput: React.FC<{ value: number; onCommit: (size: number) => void }> = ({ value, onCommit }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (raw: string) => {
    const n = Math.round(Number(raw));
    setDraft(null);
    if (Number.isFinite(n) && n >= 6 && n !== value) onCommit(Math.min(400, n));
  };
  return (
    <input
      type="number"
      min={6}
      max={400}
      className="font-size-input"
      list="slate-font-sizes"
      title="Font size (px) - type and press Enter"
      value={draft ?? String(value)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const native = e.nativeEvent as InputEvent;
        // Spinner arrows and datalist picks commit at once; typing waits for Enter/blur.
        if (!native.inputType || native.inputType === 'insertReplacementText') commit(e.target.value);
        else setDraft(e.target.value);
      }}
      onBlur={(e) => { if (draft !== null) commit(e.currentTarget.value); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(e.currentTarget.value);
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
    />
  );
};

interface ColorPopoverProps {
  value: string;
  title: string;
  docColors: string[];
  recentColors: string[];
  hasEyeDropper: boolean;
  onEyedropper: (cb: (hex: string) => void) => void;
  onSelect: (hex: string) => void;
}

const ColorPopoverButton: React.FC<ColorPopoverProps> = ({
  value,
  title,
  docColors,
  recentColors,
  hasEyeDropper,
  onEyedropper,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [hexInput, setHexInput] = useState(value);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  useDismiss(open, anchorRef, () => setOpen(false));

  const commitHex = (raw: string) => {
    const norm = normalizeHexColor(raw);
    if (norm) {
      onSelect(norm);
      setHexInput(norm);
    }
  };

  return (
    <div className="popover-anchor" ref={anchorRef}>
      <button
        className={`mini-pill-btn color-hex-trigger ${open ? 'active' : ''}`}
        title={`${title} (Hex & Recent Colors)`}
        onClick={() => {
          setHexInput(value === 'transparent' ? '#1b1f27' : value);
          setOpen((v) => !v);
        }}
      >
        <span
          className="hex-dot"
          style={{ background: value === 'transparent' ? 'transparent' : value }}
        />
        #
      </button>
      {open && (
        <div
          className="popover-panel color-hex-popover"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="color-hex-row">
            <input
              type="text"
              className="hex-input"
              value={hexInput}
              placeholder="#38bdf8"
              maxLength={7}
              onChange={(e) => {
                const v = e.target.value;
                setHexInput(v);
                const norm = normalizeHexColor(v);
                if (norm && v.replace(/^#/, '').length === 6) {
                  onSelect(norm);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitHex(hexInput);
                  setOpen(false);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setOpen(false);
                }
              }}
              onBlur={() => commitHex(hexInput)}
            />
            {hasEyeDropper && (
              <button
                className="mini-icon-btn"
                title="Sample Color (Eyedropper)"
                onClick={() =>
                  onEyedropper((hex) => {
                    setHexInput(hex);
                    onSelect(hex);
                    setOpen(false);
                  })
                }
              >
                <Pipette size={13} />
              </button>
            )}
          </div>
          {recentColors.length > 0 && (
            <div className="color-section">
              <span className="sub-label">Recent</span>
              <div className="color-swatch-row">
                {recentColors.slice(0, 8).map((c) => (
                  <button
                    key={`rec-${c}`}
                    className={`swatch sm ${value.toLowerCase() === c.toLowerCase() ? 'selected' : ''}`}
                    style={{ background: c }}
                    title={`Recent: ${c}`}
                    onClick={() => {
                      setHexInput(c);
                      onSelect(c);
                      setOpen(false);
                    }}
                  />
                ))}
              </div>
            </div>
          )}
          {docColors.length > 0 && (
            <div className="color-section">
              <span className="sub-label">On This Board</span>
              <div className="color-swatch-row">
                {docColors.slice(0, 8).map((c) => (
                  <button
                    key={`docp-${c}`}
                    className={`swatch sm ${value.toLowerCase() === c.toLowerCase() ? 'selected' : ''}`}
                    style={{ background: c }}
                    title={`Board: ${c}`}
                    onClick={() => {
                      setHexInput(c);
                      onSelect(c);
                      setOpen(false);
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const Toolbar: React.FC = () => {
  const [shapesOpen, setShapesOpen] = useState(false);
  const [swapShapeOpen, setSwapShapeOpen] = useState(false);
  const [spacingOpen, setSpacingOpen] = useState(false);
  const toolGroupRef = useRef<HTMLDivElement | null>(null);
  const toolBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const boardPillRef = useRef<HTMLButtonElement | null>(null);
  const topCenterRef = useRef<HTMLDivElement | null>(null);
  const [pillGeom, setPillGeom] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [toolbarNudgeX, setToolbarNudgeX] = useState(0);
  const [toolbarMaxW, setToolbarMaxW] = useState<number | null>(null);
  const toolbarNudgeRef = useRef(0);
  const shapesAnchorRef = useRef<HTMLDivElement | null>(null);
  const swapShapeAnchorRef = useRef<HTMLDivElement | null>(null);
  const spacingAnchorRef = useRef<HTMLDivElement | null>(null);
  useDismiss(shapesOpen, shapesAnchorRef, () => setShapesOpen(false));
  useDismiss(swapShapeOpen, swapShapeAnchorRef, () => setSwapShapeOpen(false));
  useDismiss(spacingOpen, spacingAnchorRef, () => setSpacingOpen(false));

  const tool = useSlateStore((s) => s.tool);
  const toolLocked = useSlateStore((s) => s.toolLocked);
  const activeShapeKind = useSlateStore((s) => s.activeShapeKind);
  const strokeColor = useSlateStore((s) => s.strokeColor);
  const strokeWidth = useSlateStore((s) => s.strokeWidth);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const editingNodeId = useSlateStore((s) => s.editingNodeId);
  const selData = useSlateStore(selectToolbarSelection);
  const pastLen = useSlateStore((s) => s.past.length);
  const futureLen = useSlateStore((s) => s.future.length);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const saveStatus = useSlateStore((s) => s.saveStatus);
  const sidebarOpen = useSlateStore((s) => s.sidebarOpen);
  const settings = useSlateStore((s) => s.settings);

  const setTool = useSlateStore((s) => s.setTool);
  const setActiveShapeKind = useSlateStore((s) => s.setActiveShapeKind);
  const setStrokeColor = useSlateStore((s) => s.setStrokeColor);
  const setStrokeWidth = useSlateStore((s) => s.setStrokeWidth);
  const toggleGrid = useSlateStore((s) => s.toggleGrid);
  const alignSelected = useSlateStore((s) => s.alignSelected);
  const distributeSelected = useSlateStore((s) => s.distributeSelected);
  const tidyUpSelected = useSlateStore((s) => s.tidyUpSelected);
  const matchSelectedSize = useSlateStore((s) => s.matchSelectedSize);
  const recordRecentColor = useSlateStore((s) => s.recordRecentColor);
  const recentColors = useSlateStore((s) => s.settings.recentColors ?? EMPTY_RECENT_COLORS);
  const toggleLockSelected = useSlateStore((s) => s.toggleLockSelected);
  const setCroppingNodeId = useSlateStore((s) => s.setCroppingNodeId);
  const setSidebarOpen = useSlateStore((s) => s.setSidebarOpen);
  const setLinkModalOpen = useSlateStore((s) => s.setLinkModalOpen);
  const setAppPickerOpen = useSlateStore((s) => s.setAppPickerOpen);
  const pulseNode = useSlateStore((s) => s.pulseNode);
  const brokenPaths = useSlateStore((s) => s.brokenPaths);
  const checkBoardPaths = useSlateStore((s) => s.checkBoardPaths);
  const swapEdgeDirection = useSlateStore((s) => s.swapEdgeDirection);
  const undo = useSlateStore((s) => s.undo);
  const redo = useSlateStore((s) => s.redo);
  const deleteSelected = useSlateStore((s) => s.deleteSelected);
  const duplicateSelected = useSlateStore((s) => s.duplicateSelected);
  const updateNode = useSlateStore((s) => s.updateNode);
  const updateNodes = useSlateStore((s) => s.updateNodes);
  const updateEdge = useSlateStore((s) => s.updateEdge);
  const updateSelectedStrokes = useSlateStore((s) => s.updateSelectedStrokes);
  const convertSelectedShapes = useSlateStore((s) => s.convertSelectedShapes);
  const pushHistory = useSlateStore((s) => s.pushHistory);
  // Sliders record one undo step per gesture, and only once the value actually changes.
  const sliderArmedRef = useRef(false);
  const armSlider = () => {
    sliderArmedRef.current = true;
  };
  const sliderHistory = () => {
    if (!sliderArmedRef.current) return;
    sliderArmedRef.current = false;
    pushHistory();
  };
  const showToast = useSlateStore((s) => s.showToast);

  const kb = settings.keybindings;
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  // Leave room for the board pill or sidebar. Full bindings remain in tooltips.
  const room = windowWidth / (settings.uiScale || 1) - (sidebarOpen ? 288 : 214) - 28;
  const compact = room < 950;
  const showKbd = settings.showToolbarKeybinds !== false && !compact;
  const hasEyeDropper =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper === 'function';

  const pickEyedropperColor = async (onPick: (hex: string) => void) => {
    const Ctor = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (!Ctor) return;
    try {
      const res = await new Ctor().open();
      if (res?.sRGBHex) onPick(res.sRGBHex);
    } catch {
      // User cancelled eyedropper
    }
  };

  const relinkBrokenNode = async (node: CanvasNode) => {
    const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
    try {
      if (node.type === 'app') {
        const info = await ipc.pickAppFile();
        if (!info) return;
        const cleanName = info.name.replace(/\.(exe|lnk|bat|cmd|url|app)$/i, '');
        const icon = await ipc.extractAppIcon(info.path).catch(() => null);
        if (!isCurrentBoard()) return;
        updateNode(
          node.id,
          { appPath: info.path, label: cleanName || node.label, iconFile: icon?.relativePath || node.iconFile },
          true,
        );
      } else if (node.isDir) {
        const info = await ipc.pickLocalFolder();
        if (!info || !isCurrentBoard()) return;
        updateNode(node.id, { file: info.path, label: info.name }, true);
      } else {
        const infos = await ipc.pickLocalFiles();
        if (infos.length === 0 || !isCurrentBoard()) return;
        updateNode(
          node.id,
          { file: infos[0].path, label: infos[0].name, extension: infos[0].extension },
          true,
        );
      }
      await checkBoardPaths();
      showToast('Relinked path');
    } catch (err) {
      showToast(`Relink failed: ${String(err)}`);
    }
  };

  useLayoutEffect(() => {
    const groupEl = toolGroupRef.current;
    const btnEl = toolBtnRefs.current[tool];
    if (!groupEl || !btnEl) return;
    const measure = () => {
      // Walk offsetParent up to toolGroupRef so wrapped buttons (like Shapes inside .popover-anchor)
      // resolve their true offset inside .tool-group instead of (0, 0) inside the wrapper.
      let left = 0;
      let top = 0;
      let cur: HTMLElement | null = btnEl;
      while (cur && cur !== groupEl) {
        left += cur.offsetLeft;
        top += cur.offsetTop;
        cur = cur.offsetParent as HTMLElement | null;
      }
      setPillGeom({
        left,
        top,
        width: btnEl.offsetWidth,
        height: btnEl.offsetHeight,
      });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [tool, showKbd, compact, settings.uiScale, kb, toolbarMaxW]);

  // Prevent Top-Left Board Pill from colliding with Top-Center Toolbar at high UI Scale or narrow widths
  useLayoutEffect(() => {
    const computeNudge = () => {
      setWindowWidth(window.innerWidth);
      const scale = settings.uiScale || 1;
      if (sidebarOpen || window.innerWidth <= 640) {
        if (toolbarNudgeRef.current !== 0) {
          toolbarNudgeRef.current = 0;
          setToolbarNudgeX(0);
        }
        setToolbarMaxW(null);
        return;
      }
      const leftEl = boardPillRef.current;
      const centerEl = topCenterRef.current;
      if (!leftEl || !centerEl) return;
      const curNudge = toolbarNudgeRef.current;
      const lRect = leftEl.getBoundingClientRect();
      const cRect = centerEl.getBoundingClientRect();
      const naturalLeft = cRect.left - curNudge * scale;
      const naturalRight = cRect.right - curNudge * scale;
      const minClearLeft = lRect.right + 12;
      const availViewportPx = Math.max(220, window.innerWidth - minClearLeft - 14);
      const availUnscaled = Math.floor(availViewportPx / scale);

      let nextNudge = 0;
      let nextMaxW: number | null = null;
      if (naturalLeft < minClearLeft) {
        const needed = (minClearLeft - naturalLeft) / scale;
        const maxRightRoom = Math.max(0, (window.innerWidth - 14 - naturalRight) / scale);
        nextNudge = Math.round(Math.min(needed, maxRightRoom));
        if (needed > maxRightRoom + 1) {
          // Toolbar is wider than remaining space right of board pill: clamp width so it wraps cleanly
          nextMaxW = availUnscaled;
          // Re-center inside the space to the right of the board pill
          const targetCenterScreen = minClearLeft + availViewportPx / 2;
          nextNudge = Math.round((targetCenterScreen - window.innerWidth / 2) / scale);
        }
      }
      if (Math.abs(nextNudge - curNudge) >= 1) {
        toolbarNudgeRef.current = nextNudge;
        setToolbarNudgeX(nextNudge);
      }
      setToolbarMaxW((prev) => (prev === nextMaxW ? prev : nextMaxW));
    };
    computeNudge();
    window.addEventListener('resize', computeNudge);
    return () => window.removeEventListener('resize', computeNudge);
  }, [settings.uiScale, sidebarOpen, showKbd, selectedIds.length, activeBoardId, kb]);

  const handleInsertImages = () => insertImagesAt();
  const handleInsertFiles = () => insertFilesAt();
  const handleInsertFolder = () => insertFolderAt();

  const { selectedNodes, selectedStrokes, editingNode, primaryEdge, anySelectedLocked } = selData;
  const unlockedSelectedNodes = selectedNodes.filter((n) => !n.locked);
  const selectedTextTargets = editingNodeId
    ? (editingNode ? [editingNode] : [])
    : unlockedSelectedNodes.filter(
        (n) => n.type === 'text' || (isShapeType(n.type) && Boolean(n.text)),
      );
  const selectedShapeTargets = unlockedSelectedNodes.filter((n) => isShapeType(n.type));
  const primaryShape = selectedShapeTargets[0];
  const allSelectedStickies =
    selectedShapeTargets.length > 0 && selectedShapeTargets.every((n) => n.type === 'sticky');

  const primaryNode =
    editingNodeId
      ? selectedTextTargets[0]
      : selectedTextTargets[0] ||
        selectedShapeTargets[0] ||
        (selectedIds.length === 1 ? selectedNodes[0] : undefined);

  const showDrawBar = tool === 'pen' || tool === 'highlighter';
  const showTextBar = selectedTextTargets.length > 0;
  const showShapeBar = selectedShapeTargets.length > 0 && !editingNodeId;
  const showArrowBar = Boolean(primaryEdge) || tool === 'arrow';
  const showAlignBar = unlockedSelectedNodes.length >= 2 && !editingNodeId;
  const showUnlockBar = anySelectedLocked && !editingNodeId;
  const showImageBar = Boolean(
    selectedIds.length === 1 && primaryNode && primaryNode.type === 'image' && !editingNodeId,
  );
  const showAppBar = Boolean(
    selectedIds.length === 1 && primaryNode && primaryNode.type === 'app' && !editingNodeId,
  );
  const showStrokeBar = selectedStrokes.length > 0 && !showDrawBar && !editingNodeId;
  const needDocColors = showDrawBar || showShapeBar || showTextBar || showArrowBar || showStrokeBar;
  // Recompute board palette only on discrete board edits (never on 60fps drag/resize frames).
  const docColors = useMemo(() => {
    if (!needDocColors) return [];
    const st = useSlateStore.getState();
    return extractDocumentColors(st.nodes, st.edges, st.strokes);
  }, [needDocColors, activeBoardId, pastLen, futureLen, recentColors, selectedIds.length]);

  const updateTextNode = (
    change: Partial<CanvasNode> | ((node: CanvasNode) => Partial<CanvasNode>),
    recordHistory = true,
  ) => {
    const targets = selectedTextTargets.length > 0 ? selectedTextTargets : primaryNode ? [primaryNode] : [];
    if (targets.length === 0) return;
    const patches = new Map(targets.map((node) => {
      const patch = typeof change === 'function' ? change(node) : change;
      const nextNode = { ...node, ...patch };
      if (nextNode.type === 'text') {
        const nodeFont = fontCss(nextNode.fontFamily);
        const nextH = measureTightTextHeight(
          applyTextCase(nextNode.text || '', nextNode.textCase),
          nextNode.width,
          nextNode.fontSize || 16,
          nodeFont,
          nextNode.lineHeight || 1.4,
          nextNode.letterSpacing || 0,
          Boolean(nextNode.hasBackground),
          nextNode.fontWeight,
          nextNode.fontStyle,
        );
        return [node.id, { ...patch, height: nextH }] as const;
      }
      return [node.id, patch] as const;
    }));
    updateNodes(patches, recordHistory);
  };

  const updateShapeTargets = (patch: Partial<CanvasNode>, recordHistory = true) => {
    updateNodes(new Map(selectedShapeTargets.map((node) => [node.id, patch])), recordHistory);
  };

  const applyTextPreset = (preset: 'heading' | 'subheading' | 'body') => {
    if (!primaryNode) return;
    if (preset === 'heading') {
      updateTextNode({ fontSize: 32, fontWeight: 'bold', lineHeight: 1.2 }, true);
    } else if (preset === 'subheading') {
      updateTextNode({ fontSize: 22, fontWeight: 'bold', lineHeight: 1.25 }, true);
    } else {
      updateTextNode({ fontSize: 16, fontWeight: 'normal', lineHeight: 1.38 }, true);
    }
  };

  const cycleTextCase = () => {
    if (!primaryNode) return;
    const cur = primaryNode.textCase || 'normal';
    const next = cur === 'normal' ? 'upper' : cur === 'upper' ? 'title' : 'normal';
    updateTextNode({ textCase: next }, true);
  };

  const toggleDecoration = (part: 'underline' | 'line-through') => {
    if (!primaryNode) return;
    const cur = primaryNode.textDecoration || '';
    const has = cur.includes(part);
    const parts = cur.split(' ').filter(Boolean);
    const next = has ? parts.filter((p) => p !== part) : [...parts, part];
    updateTextNode(
      { textDecoration: next.join(' ') as typeof primaryNode.textDecoration },
      true,
    );
  };

  return (
    <>
      {/* Top-Left Full-Pill Board Menu Trigger */}
      <button
        ref={boardPillRef}
        type="button"
        className={`floating-bar top-left board-pill-btn ${sidebarOpen ? 'active' : ''}`}
        title={`Boards (${formatKeybinding(kb.toggleSidebar)})`}
        onClick={() => setSidebarOpen(!sidebarOpen)}
      >
        <Menu size={16} />
        <span className="board-title">{activeBoardId || 'Slate'}</span>
        <span className={`save-dot ${saveStatus}`} title={`Status: ${saveStatus}`} />
      </button>

      {/* Top-Center Tool Palette */}
      <div
        ref={topCenterRef}
        className="floating-stack top-center"
        style={{
          ...(toolbarNudgeX !== 0
            ? { transform: `translateX(calc(-50% + ${Math.round(toolbarNudgeX)}px))` }
            : {}),
          ...(toolbarMaxW !== null ? { maxWidth: toolbarMaxW } : {}),
        }}
      >
        <div
          role="group" aria-label="Drawing tools and actions"
          className={`floating-bar main-toolbar ${showKbd ? 'with-kbds' : ''} ${compact ? 'compact' : ''}`}
          style={toolbarMaxW !== null ? { maxWidth: toolbarMaxW } : undefined}
        >
          <div className="tool-group" ref={toolGroupRef}>
            {pillGeom && (
              <span
                className="tool-active-pill"
                style={{
                  transform: `translate(${pillGeom.left}px, ${pillGeom.top}px)`,
                  width: pillGeom.width,
                  height: pillGeom.height,
                }}
              />
            )}

            <button
              ref={(el) => {
                toolBtnRefs.current.select = el;
              }}
              aria-pressed={tool === 'select'}
              className={`icon-btn tool-btn ${tool === 'select' ? 'active' : ''}`}
              title={`Select / Pan (${formatKeybinding(kb.toolSelect)})`}
              onClick={() => {
                setTool('select');
                setShapesOpen(false);
              }}
            >
              <MousePointer2 size={16} />
              {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.toolSelect)}</span>}
            </button>

            <div className="popover-anchor" ref={shapesAnchorRef}>
              <button
                ref={(el) => {
                  toolBtnRefs.current.shapes = el;
                }}
                aria-pressed={tool === 'shapes'}
                className={`icon-btn tool-btn ${tool === 'shapes' ? 'active' : ''} ${tool === 'shapes' && toolLocked ? 'tool-locked' : ''}`}
                title={`Shapes (${formatKeybinding(kb.toolShapes)}) — double-click to keep active`}
                onClick={() => {
                  if (tool === 'shapes') {
                    setShapesOpen((v) => !v);
                  } else {
                    setTool('shapes', false);
                    setShapesOpen(true);
                  }
                }}
                onDoubleClick={() => {
                  setTool('shapes', !toolLocked);
                  setShapesOpen(false);
                }}
              >
                <Shapes size={16} />
                {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.toolShapes)}</span>}
              </button>
              {shapesOpen && (
                <div className="shape-popover">
                  {SHAPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.kind}
                      className={`shape-opt ${activeShapeKind === opt.kind ? 'active' : ''}`}
                      title={opt.label}
                      onClick={() => {
                        setActiveShapeKind(opt.kind);
                        setShapesOpen(false);
                      }}
                    >
                      {opt.icon}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              ref={(el) => {
                toolBtnRefs.current.pen = el;
              }}
              aria-pressed={tool === 'pen'}
              className={`icon-btn tool-btn ${tool === 'pen' ? 'active' : ''}`}
              title={`Pen (${formatKeybinding(kb.toolPen)})`}
              onClick={() => {
                setTool('pen');
                setShapesOpen(false);
              }}
            >
              <Pencil size={16} />
              {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.toolPen)}</span>}
            </button>

            <button
              ref={(el) => {
                toolBtnRefs.current.highlighter = el;
              }}
              aria-pressed={tool === 'highlighter'}
              className={`icon-btn tool-btn ${tool === 'highlighter' ? 'active' : ''}`}
              title={`Highlighter (${formatKeybinding(kb.toolHighlighter)})`}
              onClick={() => {
                setTool('highlighter');
                setStrokeColor(settings.defaultHighlighterColor);
                setShapesOpen(false);
              }}
            >
              <Highlighter size={16} />
              {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.toolHighlighter)}</span>}
            </button>

            <button
              ref={(el) => {
                toolBtnRefs.current.eraser = el;
              }}
              aria-pressed={tool === 'eraser'}
              className={`icon-btn tool-btn ${tool === 'eraser' ? 'active' : ''}`}
              title={`Eraser (${formatKeybinding(kb.toolEraser)})`}
              onClick={() => {
                setTool('eraser');
                setShapesOpen(false);
              }}
            >
              <Eraser size={16} />
              {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.toolEraser)}</span>}
            </button>

            <button
              ref={(el) => {
                toolBtnRefs.current.text = el;
              }}
              aria-pressed={tool === 'text'}
              className={`icon-btn tool-btn ${tool === 'text' ? 'active' : ''} ${tool === 'text' && toolLocked ? 'tool-locked' : ''}`}
              title={`Plain Text (${formatKeybinding(kb.toolText)}) — double-click to keep active`}
              onClick={() => {
                setTool('text', tool === 'text' ? toolLocked : false);
                setShapesOpen(false);
              }}
              onDoubleClick={() => {
                setTool('text', !toolLocked);
                setShapesOpen(false);
              }}
            >
              <Type size={16} />
              {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.toolText)}</span>}
            </button>

            <button
              ref={(el) => {
                toolBtnRefs.current.arrow = el;
              }}
              aria-pressed={tool === 'arrow'}
              className={`icon-btn tool-btn ${tool === 'arrow' ? 'active' : ''} ${tool === 'arrow' && toolLocked ? 'tool-locked' : ''}`}
              title={`Smart Arrow (${formatKeybinding(kb.toolArrow)}) — double-click to keep active`}
              onClick={() => {
                setTool('arrow', tool === 'arrow' ? toolLocked : false);
                setShapesOpen(false);
              }}
              onDoubleClick={() => {
                setTool('arrow', !toolLocked);
                setShapesOpen(false);
              }}
            >
              <ArrowUpRight size={16} />
              {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.toolArrow)}</span>}
            </button>

            <button
              ref={(el) => {
                toolBtnRefs.current.laser = el;
              }}
              aria-pressed={tool === 'laser'}
              className={`icon-btn tool-btn ${tool === 'laser' ? 'active' : ''}`}
              title={`Laser Pointer (${formatKeybinding(kb.toolLaser)}) — temporary spotlight trail`}
              onClick={() => {
                setTool('laser');
                setShapesOpen(false);
              }}
            >
              <Crosshair size={16} />
              {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.toolLaser)}</span>}
            </button>
          </div>

          <div className="divider" />

          <button
            className="icon-btn tool-btn"
            title={`Insert Image (${formatKeybinding(kb.insertImage)})`}
            onClick={() => void handleInsertImages()}
          >
            <ImagePlus size={16} />
            {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.insertImage)}</span>}
          </button>
          <button
            className="icon-btn tool-btn"
            title={`Insert Local File Card (${formatKeybinding(kb.insertFile)})`}
            onClick={() => void handleInsertFiles()}
          >
            <FilePlus size={16} />
            {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.insertFile)}</span>}
          </button>
          <button
            className="icon-btn tool-btn"
            title={`Insert Local Folder Card (${formatKeybinding(kb.insertFolder)})`}
            onClick={() => void handleInsertFolder()}
          >
            <FolderPlus size={16} />
            {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.insertFolder)}</span>}
          </button>
          <button
            className="icon-btn tool-btn"
            title={`Insert App Launcher (${formatKeybinding(kb.insertApp)})`}
            onClick={() => setAppPickerOpen(true)}
          >
            <AppWindow size={16} />
            {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.insertApp)}</span>}
          </button>
          <button
            className="icon-btn tool-btn"
            title="Insert Web or Board Link"
            onClick={() => setLinkModalOpen(true)}
          >
            <Link2 size={16} />
            {showKbd && <span className="tool-kbd">URL</span>}
          </button>

          <div className="divider" />

          <button
            className="icon-btn tool-btn"
            title={`Undo (${formatKeybinding(kb.undo)})`}
            disabled={pastLen === 0}
            onClick={undo}
          >
            <Undo2 size={16} />
            {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.undo)}</span>}
          </button>
          <button
            className="icon-btn tool-btn"
            title={`Redo (${formatKeybinding(kb.redo)})`}
            disabled={futureLen === 0}
            onClick={redo}
          >
            <Redo2 size={16} />
            {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.redo)}</span>}
          </button>

          {selectedIds.length > 0 && (
            <>
              <div className="divider" />
              <button
                className="icon-btn tool-btn"
                title={`Duplicate (${formatKeybinding(kb.duplicate)})`}
                onClick={duplicateSelected}
              >
                <Copy size={16} />
                {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.duplicate)}</span>}
              </button>
              <button
                className="icon-btn tool-btn danger"
                title={`Delete (${formatKeybinding(kb.delete)})`}
                onClick={deleteSelected}
              >
                <Trash2 size={16} />
                {showKbd && <span className="tool-kbd">{formatCompactKeybind(kb.delete)}</span>}
              </button>
            </>
          )}
        </div>

        {/* Contextual Pill: Pen / Highlighter */}
        {showDrawBar && (
          <div className="floating-bar sub-bar">
            {STROKE_COLORS.map((c) => (
              <button
                key={c}
                className={`swatch ${strokeColor === c ? 'selected' : ''}`}
                style={{ background: c }}
                onClick={() => {
                  setStrokeColor(c);
                  recordRecentColor(c);
                }}
              />
            ))}
            <ColorPopoverButton
              value={strokeColor}
              title="Stroke Color"
              docColors={docColors}
              recentColors={recentColors}
              hasEyeDropper={hasEyeDropper}
              onEyedropper={(cb) => void pickEyedropperColor(cb)}
              onSelect={(hex) => {
                setStrokeColor(hex);
                recordRecentColor(hex);
              }}
            />
            {docColors.length > 0 && (
              <>
                <div className="divider" />
                <span className="sub-label">Board</span>
                {docColors.slice(0, 5).map((c) => (
                  <button
                    key={`doc-${c}`}
                    className={`swatch sm ${strokeColor === c ? 'selected' : ''}`}
                    style={{ background: c }}
                    title={`On This Board: ${c}`}
                    onClick={() => {
                      setStrokeColor(c);
                      recordRecentColor(c);
                    }}
                  />
                ))}
              </>
            )}
            <div className="divider" />
            {STROKE_WIDTHS.map((w) => (
              <button
                key={w}
                className={`width-btn ${strokeWidth === w ? 'active' : ''}`}
                title={`${w}px`}
                onClick={() => setStrokeWidth(w)}
              >
                <span style={{ width: Math.min(14, w + 2), height: Math.min(14, w + 2) }} />
              </button>
            ))}
          </div>
        )}

        {/* Contextual Pill: Rich Text Formatting */}
        {showTextBar && primaryNode && (
          <div
            className="floating-bar sub-bar text-sub-bar"
            onMouseDown={(e) => {
              if (
                e.target instanceof HTMLInputElement ||
                e.target instanceof HTMLSelectElement
              ) {
                return;
              }
              e.preventDefault();
            }}
          >
            <select
              className="mini-select"
              title="Quick Style Preset"
              value=""
              onChange={(e) => {
                const v = e.target.value as 'heading' | 'subheading' | 'body' | '';
                if (v) applyTextPreset(v);
              }}
            >
              <option value="" disabled>
                Style
              </option>
              <option value="heading">Heading (32)</option>
              <option value="subheading">Subheading (22)</option>
              <option value="body">Body (16)</option>
            </select>

            <select
              className="mini-select"
              title="Font Family"
              value={primaryNode.fontFamily || 'sans'}
              onChange={(e) =>
                updateTextNode({ fontFamily: e.target.value as FontFamilyKey }, true)
              }
            >
              {Object.entries(FONT_FAMILIES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>

            <div className="font-size-stepper">
              <button
                className="mini-pill-btn"
                title="Smaller"
                onClick={() =>
                  updateTextNode(
                    { fontSize: Math.max(8, (primaryNode.fontSize || 16) - 2) },
                    true,
                  )
                }
              >
                -
              </button>
              <FontSizeInput
                value={Math.round(primaryNode.fontSize || 16)}
                onCommit={(size) => updateTextNode({ fontSize: size }, true)}
              />
              <datalist id="slate-font-sizes">
                {FONT_SIZES.map((sz) => (
                  <option key={sz} value={sz} />
                ))}
              </datalist>
              <button
                className="mini-pill-btn"
                title="Larger"
                onClick={() =>
                  updateTextNode(
                    { fontSize: (primaryNode.fontSize || 16) + 2 },
                    true,
                  )
                }
              >
                +
              </button>
            </div>

            <div className="divider" />

            <button
              className={`mini-icon-btn ${primaryNode.fontWeight === 'bold' ? 'active' : ''}`}
              title="Bold"
              onClick={() =>
                updateTextNode(
                  { fontWeight: primaryNode.fontWeight === 'bold' ? 'normal' : 'bold' },
                  true,
                )
              }
            >
              <Bold size={13} />
            </button>
            <button
              className={`mini-icon-btn ${primaryNode.fontStyle === 'italic' ? 'active' : ''}`}
              title="Italic"
              onClick={() =>
                updateTextNode(
                  { fontStyle: primaryNode.fontStyle === 'italic' ? 'normal' : 'italic' },
                  true,
                )
              }
            >
              <Italic size={13} />
            </button>
            <button
              className={`mini-icon-btn ${(primaryNode.textDecoration || '').includes('underline') ? 'active' : ''}`}
              title="Underline"
              onClick={() => toggleDecoration('underline')}
            >
              <Underline size={13} />
            </button>
            <button
              className={`mini-icon-btn ${(primaryNode.textDecoration || '').includes('line-through') ? 'active' : ''}`}
              title="Strikethrough"
              onClick={() => toggleDecoration('line-through')}
            >
              <Strikethrough size={13} />
            </button>
            <button
              className={`mini-pill-btn ${(primaryNode.textCase || 'normal') !== 'normal' ? 'active' : ''}`}
              title={`Text Case: ${primaryNode.textCase || 'normal'} (click to cycle)`}
              onClick={cycleTextCase}
            >
              {primaryNode.textCase === 'upper'
                ? 'AA'
                : primaryNode.textCase === 'title'
                  ? 'Aa'
                  : 'aA'}
            </button>
            <button
              className="mini-icon-btn"
              title="Cycle List (Bullet / Numbered / Checklist / Plain)"
              onClick={() =>
                updateTextNode((node) => ({ text: cycleListFormat(node.text || '') }))
              }
            >
              <List size={13} />
            </button>

            <div className="divider" />

            <button
              className={`mini-icon-btn ${(primaryNode.textAlign || 'left') === 'left' ? 'active' : ''}`}
              title="Align Left"
              onClick={() => updateTextNode({ textAlign: 'left' }, true)}
            >
              <AlignLeft size={13} />
            </button>
            <button
              className={`mini-icon-btn ${primaryNode.textAlign === 'center' ? 'active' : ''}`}
              title="Align Center"
              onClick={() => updateTextNode({ textAlign: 'center' }, true)}
            >
              <AlignCenter size={13} />
            </button>
            <button
              className={`mini-icon-btn ${primaryNode.textAlign === 'right' ? 'active' : ''}`}
              title="Align Right"
              onClick={() => updateTextNode({ textAlign: 'right' }, true)}
            >
              <AlignRight size={13} />
            </button>

            {isShapeType(primaryNode.type) && (
              <>
                <div className="divider" />
                <button
                  className={`mini-icon-btn ${primaryNode.verticalAlign === 'top' ? 'active' : ''}`}
                  title="Vertical Align Top"
                  onClick={() => updateTextNode({ verticalAlign: 'top' }, true)}
                >
                  <AlignStartHorizontal size={13} />
                </button>
                <button
                  className={`mini-icon-btn ${(primaryNode.verticalAlign || 'middle') === 'middle' ? 'active' : ''}`}
                  title="Vertical Align Middle"
                  onClick={() => updateTextNode({ verticalAlign: 'middle' }, true)}
                >
                  <AlignCenterHorizontal size={13} />
                </button>
                <button
                  className={`mini-icon-btn ${primaryNode.verticalAlign === 'bottom' ? 'active' : ''}`}
                  title="Vertical Align Bottom"
                  onClick={() => updateTextNode({ verticalAlign: 'bottom' }, true)}
                >
                  <AlignEndHorizontal size={13} />
                </button>
              </>
            )}

            <div className="divider" />

            <div className="popover-anchor" ref={spacingAnchorRef}>
              <button
                className={`mini-pill-btn ${spacingOpen ? 'active' : ''}`}
                title="Line Height & Letter Spacing"
                onClick={() => setSpacingOpen((v) => !v)}
              >
                <SlidersHorizontal size={12} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                Spacing
              </button>
              {spacingOpen && (
                <div
                  className="spacing-popover"
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <div className="spacing-row">
                    <span>Line height</span>
                    <span className="spacing-val">
                      {(primaryNode.lineHeight ?? 1.38).toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    onPointerDown={armSlider}
                    onKeyDown={armSlider}
                    min={0.8}
                    max={2.5}
                    step={0.05}
                    className="spacing-slider"
                    value={primaryNode.lineHeight ?? 1.38}
                    onChange={(e) => {
                      sliderHistory();
                      updateTextNode({ lineHeight: Number(e.target.value) }, false);
                    }}
                  />
                  <div className="spacing-row">
                    <span>Letter spacing</span>
                    <span className="spacing-val">
                      {(primaryNode.letterSpacing ?? 0).toFixed(1)}px
                    </span>
                  </div>
                  <input
                    type="range"
                    onPointerDown={armSlider}
                    onKeyDown={armSlider}
                    min={-5}
                    max={20}
                    step={0.5}
                    className="spacing-slider"
                    value={primaryNode.letterSpacing ?? 0}
                    onChange={(e) => {
                      sliderHistory();
                      updateTextNode({ letterSpacing: Number(e.target.value) }, false);
                    }}
                  />
                </div>
              )}
            </div>

            <div className="divider" />

            {STROKE_COLORS.slice(0, 6).map((c) => (
              <button
                key={c}
                className={`swatch sm ${(primaryNode.textColor || '#f1f5f9') === c ? 'selected' : ''}`}
                style={{ background: c }}
                title={`Text color ${c}`}
                onClick={() => updateTextNode({ textColor: c }, true)}
              />
            ))}
            {hasEyeDropper && (
              <button
                className="mini-icon-btn"
                title="Sample Text Color (Eyedropper)"
                onClick={() => void pickEyedropperColor((hex) => updateTextNode({ textColor: hex }, true))}
              >
                <Pipette size={13} />
              </button>
            )}

            {primaryNode.type === 'text' && (
              <>
                <div className="divider" />
                <button
                  className={`mini-pill-btn ${primaryNode.hasBackground ? 'active' : ''}`}
                  title="Toggle Background Pill"
                  onClick={() =>
                    updateTextNode(
                      {
                        hasBackground: !primaryNode.hasBackground,
                        color: primaryNode.color || '#1b1f27',
                      },
                      true,
                    )
                  }
                >
                  Bg
                </button>
                {primaryNode.hasBackground && (
                  <>
                    {FILL_COLORS.slice(0, 5).map((c) => (
                      <button
                        key={`tbg-${c}`}
                        className={`swatch sm ${(primaryNode.color || '#1b1f27') === c ? 'selected' : ''}`}
                        style={{ background: c }}
                        title={`Background ${c}`}
                        onClick={() => updateTextNode({ color: c }, true)}
                      />
                    ))}
                    <input
                      type="range"
                      onPointerDown={armSlider}
                      onKeyDown={armSlider}
                      min={0.15}
                      max={1}
                      step={0.05}
                      className="mini-slider"
                      title="Background Opacity"
                      value={primaryNode.bgOpacity ?? 1}
                      onChange={(e) => {
                        sliderHistory();
                        updateTextNode({ bgOpacity: Number(e.target.value) }, false);
                      }}
                    />
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* Contextual Pill: Shape Styling */}
        {showShapeBar && primaryShape && (
          <div className="floating-bar sub-bar">
            {!primaryShape.locked && SWAPPABLE_SHAPE_KINDS.includes(primaryShape.type as ShapeKind) && (
              <>
                <div className="popover-anchor" ref={swapShapeAnchorRef}>
                  <button
                    className={`mini-icon-btn ${swapShapeOpen ? 'active' : ''}`}
                    title="Swap Shape Type"
                    onClick={() => setSwapShapeOpen((v) => !v)}
                  >
                    {SWAPPABLE_SHAPE_OPTIONS.find((o) => o.kind === primaryShape.type)?.icon ?? (
                      <Shapes size={14} />
                    )}
                  </button>
                  {swapShapeOpen && (
                    <div className="shape-popover">
                      {SWAPPABLE_SHAPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.kind}
                          className={`shape-opt ${primaryShape.type === opt.kind ? 'active' : ''}`}
                          title={`Convert to ${opt.label}`}
                          onClick={() => {
                            convertSelectedShapes(opt.kind);
                            setSwapShapeOpen(false);
                          }}
                        >
                          {opt.icon}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="divider" />
              </>
            )}
            {allSelectedStickies && (
              <>
                <span className="sub-label">Theme</span>
                {STICKY_THEMES.map((preset) => {
                  const active =
                    (primaryShape.color || '').toLowerCase() === preset.color &&
                    (primaryShape.strokeColor || '').toLowerCase() === preset.strokeColor;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`swatch sm sticky-theme-swatch ${active ? 'selected' : ''}`}
                      style={{
                        background: preset.color,
                        borderColor: preset.strokeColor,
                      }}
                      title={`${preset.label} Sticky Theme`}
                      aria-label={`${preset.label} Sticky Theme`}
                      onClick={() =>
                        updateShapeTargets(
                          {
                            color: preset.color,
                            strokeColor: preset.strokeColor,
                            textColor: preset.textColor,
                          },
                          true,
                        )
                      }
                    />
                  );
                })}
                <div className="divider" />
              </>
            )}
            <span className="sub-label">Fill</span>
            {FILL_COLORS.slice(0, 6).map((c) => (
              <button
                key={c}
                className={`swatch sm ${c === 'transparent' ? 'transparent-swatch' : ''} ${(primaryShape.color || '#1b1f27') === c ? 'selected' : ''}`}
                style={c === 'transparent' ? undefined : { background: c }}
                title={c === 'transparent' ? 'No Fill' : c}
                onClick={() => {
                  updateShapeTargets({ color: c }, true);
                  if (c !== 'transparent') recordRecentColor(c);
                }}
              />
            ))}
            <ColorPopoverButton
              value={primaryShape.color || '#1b1f27'}
              title="Fill Color"
              docColors={docColors}
              recentColors={recentColors}
              hasEyeDropper={hasEyeDropper}
              onEyedropper={(cb) => void pickEyedropperColor(cb)}
              onSelect={(hex) => {
                updateShapeTargets({ color: hex }, true);
                recordRecentColor(hex);
              }}
            />
            <div className="divider" />
            <span className="sub-label">Border</span>
            {STROKE_COLORS.slice(0, 6).map((c) => (
              <button
                key={c}
                className={`swatch sm ${(primaryShape.strokeColor || '#60a5fa') === c ? 'selected' : ''}`}
                style={{ background: c }}
                onClick={() => updateShapeTargets({ strokeColor: c }, true)}
              />
            ))}
            {docColors.length > 0 && (
              <>
                <div className="divider" />
                <span className="sub-label">Board</span>
                {docColors.slice(0, 4).map((c) => (
                  <button
                    key={`sdoc-${c}`}
                    className={`swatch sm ${primaryShape.color === c ? 'selected' : ''}`}
                    style={{ background: c }}
                    title={`On This Board (Fill): ${c}`}
                    onClick={() => updateShapeTargets({ color: c }, true)}
                  />
                ))}
              </>
            )}
            <div className="divider" />
            {[1, 2, 4].map((w) => (
              <button
                key={w}
                className={`mini-pill-btn ${(primaryShape.strokeWidth ?? 2) === w ? 'active' : ''}`}
                onClick={() => updateShapeTargets({ strokeWidth: w }, true)}
              >
                {w}px
              </button>
            ))}
            <button
              className={`mini-pill-btn ${primaryShape.strokeStyle === 'dashed' ? 'active' : ''}`}
              onClick={() =>
                updateShapeTargets(
                  { strokeStyle: primaryShape.strokeStyle === 'dashed' ? 'solid' : 'dashed' },
                  true,
                )
              }
            >
              Dash
            </button>
            <div className="divider" />
            <input
              type="range"
              onPointerDown={armSlider}
              onKeyDown={armSlider}
              min={0.15}
              max={1}
              step={0.05}
              className="mini-slider"
              title="Opacity"
              value={primaryShape.opacity ?? 1}
              onChange={(e) => {
                sliderHistory();
                updateShapeTargets({ opacity: Number(e.target.value) }, false);
              }}
            />
          </div>
        )}

        {/* Contextual Pill: Arrow / Connector */}
        {showArrowBar && (
          <div className="floating-bar sub-bar">
            {(['straight', 'curved', 'elbow'] as EdgeLineStyle[]).map((ls) => {
              const active = primaryEdge
                ? (primaryEdge.lineStyle || 'straight') === ls
                : settings.defaultConnectorStyle === ls;
              return (
                <button
                  key={ls}
                  className={`mini-pill-btn ${active ? 'active' : ''}`}
                  onClick={() => {
                    if (primaryEdge) updateEdge(primaryEdge.id, { lineStyle: ls }, true);
                    else useSlateStore.getState().updateSettings({ defaultConnectorStyle: ls });
                  }}
                >
                  {ls[0].toUpperCase() + ls.slice(1)}
                </button>
              );
            })}

            {primaryEdge && (
              <>
                <div className="divider" />
                {(['none', 'end', 'both'] as ArrowHeadMode[]).map((hm) => (
                  <button
                    key={hm}
                    className={`mini-pill-btn ${(primaryEdge.arrowHead || 'end') === hm ? 'active' : ''}`}
                    onClick={() => updateEdge(primaryEdge.id, { arrowHead: hm }, true)}
                  >
                    {hm === 'none' ? '—' : hm === 'end' ? '→' : '↔'}
                  </button>
                ))}
                <button
                  className="mini-icon-btn"
                  title="Swap Arrow Direction"
                  onClick={() => swapEdgeDirection(primaryEdge.id)}
                >
                  <ArrowLeftRight size={13} />
                </button>
                <button
                  className={`mini-pill-btn ${primaryEdge.strokeStyle === 'dashed' ? 'active' : ''}`}
                  onClick={() =>
                    updateEdge(
                      primaryEdge.id,
                      { strokeStyle: primaryEdge.strokeStyle === 'dashed' ? 'solid' : 'dashed' },
                      true,
                    )
                  }
                >
                  Dash
                </button>
                <div className="divider" />
                {STROKE_COLORS.slice(0, 6).map((c) => (
                  <button
                    key={c}
                    className={`swatch sm ${(primaryEdge.color || '#94a3b8') === c ? 'selected' : ''}`}
                    style={{ background: c }}
                    onClick={() => updateEdge(primaryEdge.id, { color: c }, true)}
                  />
                ))}
                <div className="divider" />
                {[2, 3.5, 6].map((w) => (
                  <button
                    key={w}
                    className={`mini-pill-btn ${(primaryEdge.strokeWidth ?? 2.5) === w ? 'active' : ''}`}
                    onClick={() => updateEdge(primaryEdge.id, { strokeWidth: w }, true)}
                  >
                    {w}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
        {/* Contextual Pill: Align & Distribute (2+ items) */}
        {showAlignBar && (
          <div className="floating-bar sub-bar">
            <span className="sel-count-badge">{selectedIds.length} selected</span>
            <div className="divider" />
            <span className="sub-label">Align</span>
            <button className="mini-icon-btn" title="Align Left" onClick={() => alignSelected('left')}>
              <AlignStartVertical size={14} />
            </button>
            <button className="mini-icon-btn" title="Align Center Horizontally" onClick={() => alignSelected('center-h')}>
              <AlignCenterVertical size={14} />
            </button>
            <button className="mini-icon-btn" title="Align Right" onClick={() => alignSelected('right')}>
              <AlignEndVertical size={14} />
            </button>
            <button className="mini-icon-btn" title="Align Top" onClick={() => alignSelected('top')}>
              <AlignStartHorizontal size={14} />
            </button>
            <button className="mini-icon-btn" title="Align Center Vertically" onClick={() => alignSelected('center-v')}>
              <AlignCenterHorizontal size={14} />
            </button>
            <button className="mini-icon-btn" title="Align Bottom" onClick={() => alignSelected('bottom')}>
              <AlignEndHorizontal size={14} />
            </button>
            <div className="divider" />
            <button
              className="mini-pill-btn"
              title="Match Width to primary selected item"
              onClick={() => matchSelectedSize('width')}
            >
              Match W
            </button>
            <button
              className="mini-pill-btn"
              title="Match Height to primary selected item"
              onClick={() => matchSelectedSize('height')}
            >
              Match H
            </button>
            <button
              className="mini-pill-btn"
              title="Match Width & Height to primary selected item"
              onClick={() => matchSelectedSize('both')}
            >
              Match Size
            </button>
            {unlockedSelectedNodes.length >= 3 && (
              <>
                <div className="divider" />
                <button
                  className="mini-icon-btn"
                  title="Distribute Horizontally"
                  onClick={() => distributeSelected('h')}
                >
                  <AlignHorizontalDistributeCenter size={14} />
                </button>
                <button
                  className="mini-icon-btn"
                  title="Distribute Vertically"
                  onClick={() => distributeSelected('v')}
                >
                  <AlignVerticalDistributeCenter size={14} />
                </button>
                <div className="divider" />
                <button
                  className="mini-pill-btn active"
                  title="Tidy Up (uniform spacing & alignment)"
                  onClick={tidyUpSelected}
                >
                  <Sparkles size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Tidy Up
                </button>
              </>
            )}
          </div>
        )}

        {/* Contextual Pill: App Launcher */}
        {showAppBar && primaryNode && (
          <div className="floating-bar sub-bar">
            <button
              className="mini-pill-btn active"
              title="Launch Application"
              onClick={() => {
                if (!primaryNode.appPath) return;
                pulseNode(primaryNode.id);
                ipc
                  .launchApp(primaryNode.appPath)
                  .then(() => showToast(`Launched ${primaryNode.label || 'App'}`))
                  .catch((err) => showToast(String(err)));
              }}
            >
              <ExternalLink size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Launch
            </button>
            <div className="divider" />
            <button
              className={`mini-pill-btn ${(primaryNode.appStyle || 'tile') === 'tile' ? 'active' : ''}`}
              onClick={() => {
                const sc = primaryNode.cardScale || 1;
                updateNode(
                  primaryNode.id,
                  { appStyle: 'tile', width: Math.round(108 * sc), height: Math.round(124 * sc) },
                  true,
                );
              }}
            >
              Tile
            </button>
            <button
              className={`mini-pill-btn ${primaryNode.appStyle === 'card' ? 'active' : ''}`}
              onClick={() => {
                const sc = primaryNode.cardScale || 1;
                updateNode(
                  primaryNode.id,
                  { appStyle: 'card', width: Math.round(280 * sc), height: Math.round(114 * sc) },
                  true,
                );
              }}
            >
              Card
            </button>
            <div className="divider" />
            <button
              className="mini-pill-btn"
              title={revealFileLabel()}
              onClick={() => {
                if (primaryNode.appPath) {
                  ipc.revealInExplorer(primaryNode.appPath).catch((err) => showToast(String(err)));
                }
              }}
            >
              <FolderOpen size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Reveal
            </button>
            <button
              className="mini-pill-btn"
              title="Change Icon Image"
              onClick={async () => {
                const isCurrentBoard = useSlateStore.getState().captureBoardTarget();
                try {
                  const imgs = await ipc.pickImageFiles();
                  if (imgs.length > 0 && isCurrentBoard()) {
                    updateNode(primaryNode.id, { iconFile: imgs[0].relativePath }, true);
                  }
                } catch (err) {
                  showToast(String(err));
                }
              }}
            >
              Icon
            </button>
          </div>
        )}

        {/* Contextual Pill: Image Corner Radius & Crop */}
        {showImageBar && primaryNode && (
          <div className="floating-bar sub-bar">
            <button
              className="mini-pill-btn"
              title="Crop Image (or double-click image)"
              onClick={() => setCroppingNodeId(primaryNode.id)}
            >
              <Crop size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Crop
            </button>
            <div className="divider" />
            <span className="sub-label">Radius</span>
            <input
              type="range"
              onPointerDown={armSlider}
              onKeyDown={armSlider}
              min={0}
              max={48}
              step={2}
              className="mini-slider"
              value={primaryNode.cornerRadius ?? 8}
              onChange={(e) => {
                sliderHistory();
                updateNode(primaryNode.id, { cornerRadius: Number(e.target.value) }, false);
              }}
            />
          </div>
        )}

        {/* Contextual Pill: Selected Drawing Strokes */}
        {showStrokeBar && (
          <div className="floating-bar sub-bar">
            <span className="sub-label">Stroke</span>
            {STROKE_COLORS.map((c) => (
              <button
                key={`selst-${c}`}
                className={`swatch sm ${selectedStrokes[0]?.color === c ? 'selected' : ''}`}
                style={{ background: c }}
                title={`Stroke color ${c}`}
                onClick={() => updateSelectedStrokes({ color: c }, true)}
              />
            ))}
            <div className="divider" />
            {STROKE_WIDTHS.map((w) => (
              <button
                key={`selw-${w}`}
                className={`width-btn ${Math.round(selectedStrokes[0]?.strokeWidth ?? 3) === w ? 'active' : ''}`}
                title={`${w}px`}
                onClick={() => updateSelectedStrokes({ strokeWidth: w }, true)}
              >
                <span style={{ width: Math.min(14, w + 2), height: Math.min(14, w + 2) }} />
              </button>
            ))}
            <div className="divider" />
            <span className="sub-label">Opacity</span>
            <input
              type="range"
              onPointerDown={armSlider}
              onKeyDown={armSlider}
              min={0.1}
              max={1}
              step={0.05}
              className="mini-slider"
              title="Stroke Opacity"
              value={selectedStrokes[0]?.opacity ?? 1}
              onChange={(e) => {
                sliderHistory();
                updateSelectedStrokes({ opacity: Number(e.target.value) }, false);
              }}
            />
          </div>
        )}

        {/* Contextual Pill: Broken File / App Relink */}
        {primaryNode &&
          selectedIds.length === 1 &&
          !editingNodeId &&
          ((primaryNode.type === 'file' && primaryNode.file && brokenPaths.has(primaryNode.file)) ||
            (primaryNode.type === 'app' && primaryNode.appPath && brokenPaths.has(primaryNode.appPath))) && (
            <div className="floating-bar sub-bar">
              <span className="sub-label" style={{ color: 'var(--warning)' }}>
                Target missing on disk
              </span>
              <button
                className="mini-pill-btn active"
                onClick={() => void relinkBrokenNode(primaryNode)}
              >
                Relink...
              </button>
            </div>
          )}

        {/* Contextual Pill: Unlock Locked Item */}
        {showUnlockBar && (
          <div className="floating-bar sub-bar">
            <button
              className="mini-pill-btn active"
              title={`Unlock (${formatKeybinding(kb.toggleLock)})`}
              onClick={toggleLockSelected}
            >
              <Unlock size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Unlock
            </button>
          </div>
        )}
      </div>

      {/* Bottom-Left Compact Grid Toggle + Multi-Select Quick-Fit Pill */}
      <div className="floating-bar bottom-left">
        <button
          className={`icon-btn ${settings.gridStyle !== 'off' ? 'active' : ''}`}
          title={`Grid: ${settings.gridStyle} (${formatKeybinding(kb.toggleGrid)})`}
          onClick={toggleGrid}
        >
          <Grid3X3 size={15} />
        </button>
        <SelectionBoundsPill />
      </div>

      {/* Bottom-Right Subtle Zoom Pill (isolated so zooming never re-renders the main Toolbar) */}
      <ZoomPill />
    </>
  );
};

const SelectionBoundsPill: React.FC = React.memo(() => {
  const hasMulti = useSlateStore((s) => s.selectedIds.length >= 2);
  if (!hasMulti) return null;
  return <SelectionBoundsPillInner />;
});

const SelectionBoundsPillInner: React.FC = React.memo(() => {
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const nodes = useSlateStore((s) => s.nodes);
  const edges = useSlateStore((s) => s.edges);
  const strokes = useSlateStore((s) => s.strokes);
  const kb = useSlateStore((s) => s.settings.keybindings);
  const zoomToFit = useSlateStore((s) => s.zoomToFit);

  const info = useMemo(() => {
    if (selectedIds.length < 2) return null;
    const selSet = new Set(selectedIds);
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const bounds = computeBoundsForItems(
      nodes.filter((n) => selSet.has(n.id)),
      edges.filter((e) => selSet.has(e.id)),
      strokes.filter((st) => selSet.has(st.id)),
      nodeMap,
    );
    if (!bounds) return null;
    return {
      count: selectedIds.length,
      w: Math.round(bounds.width),
      h: Math.round(bounds.height),
    };
  }, [selectedIds, nodes, edges, strokes]);

  if (!info) return null;
  return (
    <>
      <div className="divider" />
      <button
        type="button"
        className="bottom-left-sel-pill"
        title={`Zoom to fit selection (${formatKeybinding(kb.zoomFitSelection)})`}
        onClick={() => zoomToFit(true)}
      >
        {info.count} · {info.w} × {info.h}
      </button>
    </>
  );
});

const ZoomPill: React.FC = React.memo(() => {
  const zoomPct = useSlateStore((s) => Math.round(s.viewport.scale * 100));
  const minimapOpen = useSlateStore((s) => s.minimapOpen);
  const kb = useSlateStore((s) => s.settings.keybindings);
  const zoomBy = useSlateStore((s) => s.zoomBy);
  const zoomToFit = useSlateStore((s) => s.zoomToFit);
  const resetViewport = useSlateStore((s) => s.resetViewport);
  const setMinimapOpen = useSlateStore((s) => s.setMinimapOpen);
  const startPresentation = useSlateStore((s) => s.startPresentation);

  return (
    <div className="floating-bar bottom-right zoom-pill">
      <button
        className="icon-btn sm"
        title={`Zoom Out (${formatKeybinding(kb.zoomOut)})`}
        onClick={() => zoomBy(0.85)}
      >
        <Minus size={14} />
      </button>
      <button
        className="zoom-readout"
        title={`Zoom to 100%, again to recenter (${formatKeybinding(kb.resetView)})`}
        onClick={resetViewport}
      >
        {zoomPct}%
      </button>
      <button
        className="icon-btn sm"
        title={`Zoom In (${formatKeybinding(kb.zoomIn)})`}
        onClick={() => zoomBy(1.18)}
      >
        <Plus size={14} />
      </button>
      <div className="divider" />
      <button
        className="mini-pill-btn"
        title={`Zoom to Fit (${formatKeybinding(kb.zoomFitAll)})`}
        onClick={() => zoomToFit(false)}
      >
        <Maximize2 size={12} style={{ verticalAlign: 'middle', marginRight: 3 }} />
        Fit
      </button>
      <div className="divider" />
      <button
        className={`icon-btn sm ${minimapOpen ? 'active' : ''}`}
        title="Toggle Mini-Map"
        onClick={() => setMinimapOpen(!minimapOpen)}
      >
        <MapIcon size={14} />
      </button>
      <button
        className="icon-btn sm"
        title={`Present Slides (${formatKeybinding(kb.startPresentation)})`}
        onClick={() => startPresentation()}
      >
        <Play size={13} />
      </button>
    </div>
  );
});
