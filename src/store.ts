import { create } from 'zustand';
import {
  alignNodes,
  clampUiScale,
  cloneClipboardItems,
  collectSectionSubtree,
  computeBoundsForItems,
  computeQuickFlowTarget,
  computeSectionFitBounds,
  distributeNodes,
  findInBoardItems,
  getNodeCenter,
  getRotatedAABB,
  type InBoardMatch,
  flipSelectionItems,
  getNextCycleSelectionId,
  matchNodesSize,
  normalizeHexColor,
  normalizeNode,
  normalizeStroke,
  orderPresentationSections,
  selectionPlainText,
  SWAPPABLE_SHAPE_KINDS,
  STICKY_STYLE,
  findSimilarItemIds,
  swapEdgeEndpoints,
  tidyUpNodes,
  type PresentationSlide,
} from './geometry';
import { buildBoardTemplate, type BoardTemplateId } from './templates';
import { ipc } from './ipc';
import {
  DEFAULT_KEYBINDINGS,
  DEFAULT_SETTINGS,
  type AlignMode,
  type AnchorSide,
  type BoardDocument,
  type BoardMeta,
  type CanvasEdge,
  type CanvasNode,
  type ClipboardPayload,
  type CleanupResult,
  type CopiedStyle,
  type MatchSizeMode,
  type ShapeKind,
  type SlateSettings,
  type Stroke,
  type Tool,
  type Viewport,
} from './types';

interface Snapshot {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  strokes: Stroke[];
}

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  worldX: number;
  worldY: number;
  targetId: string | null;
}

export type StagePngExporter = (opts: {
  selectionOnly: boolean;
  transparentBg: boolean;
  pixelRatio?: number;
}) => Promise<string | null>;

let registeredStageExporter: StagePngExporter | null = null;
export function registerStageExporter(fn: StagePngExporter | null) {
  registeredStageExporter = fn;
}
export async function exportStageToPngDataUrl(opts: {
  selectionOnly: boolean;
  transparentBg: boolean;
  pixelRatio?: number;
}): Promise<string | null> {
  return registeredStageExporter ? registeredStageExporter(opts) : null;
}

interface SlateState {
  boards: BoardMeta[];
  activeBoardId: string | null;
  storageDir: string;
  saveStatus: 'saved' | 'saving' | 'error';
  settings: SlateSettings;

  nodes: CanvasNode[];
  edges: CanvasEdge[];
  strokes: Stroke[];
  viewport: Viewport;
  boardDocument: Partial<BoardDocument>;

  past: Snapshot[];
  future: Snapshot[];

  tool: Tool;
  toolLocked: boolean;
  activeShapeKind: ShapeKind;
  strokeColor: string;
  strokeWidth: number;
  cardColor: string;

  selectedIds: string[];
  editingNodeId: string | null;
  editingEdgeId: string | null;
  croppingNodeId: string | null;
  drilledGroupNodeId: string | null;
  pulseNodeId: string | null;
  sidebarOpen: boolean;
  zenMode: boolean;
  presenting: boolean;
  presentSlideIndex: number;
  presentSlides: PresentationSlide[];
  presentOverview: boolean;
  presentRestore: { viewport: Viewport; tool: Tool; zenMode: boolean } | null;
  linkModalOpen: boolean;
  appPickerOpen: boolean;
  settingsOpen: boolean;
  shortcutsOpen: boolean;
  exportModalOpen: boolean;
  commandPaletteOpen: boolean;
  findOpen: boolean;
  findQuery: string;
  findMatchIndex: number;
  minimapOpen: boolean;
  contextMenu: ContextMenuState | null;
  toast: string | null;
  toastAction: ToastAction | null;
  undoDeleteBoard: { id: string; name: string } | null;
  brokenPaths: Set<string>;
  pendingExternalReload: boolean;

  copiedStyle: CopiedStyle | null;
  formatPainterActive: boolean;
  powerDupOrigin: { ids: string[]; baseX: number; baseY: number; dx: number; dy: number } | null;

  clipboard: ClipboardPayload | null;
  clipboardText: string | null;
  lastCursorWorld: { x: number; y: number } | null;
  lastPasteCursor: { x: number; y: number } | null;
  pasteCountAtCursor: number;

  init: () => Promise<void>;
  refreshBoardsFromDisk: () => Promise<void>;
  reloadActiveBoardFromDisk: () => Promise<void>;
  reloadSettingsFromDisk: () => Promise<void>;
  selectBoard: (boardId: string, searchQuery?: string) => Promise<void>;
  jumpToMatch: (hit: InBoardMatch) => void;
  captureBoardTarget: () => () => boolean;
  createNewBoard: (name?: string) => Promise<void>;
  /** Jump back to the board that was open before this one (toggle between two boards). */
  selectPreviousBoard: () => Promise<void>;
  renameActiveBoard: (boardId: string, newName: string) => Promise<void>;
  deleteBoardById: (boardId: string) => Promise<void>;
  restoreDeletedBoard: () => Promise<void>;
  restoreTrashedBoardById: (boardId: string) => Promise<boolean>;
  restoreBoardBackup: (fileName: string) => Promise<boolean>;
  duplicateBoardById: (boardId: string) => Promise<void>;
  togglePinBoard: (boardId: string) => void;
  checkBoardPaths: () => Promise<void>;
  cleanUnusedAssets: () => Promise<CleanupResult>;
  swapEdgeDirection: (edgeId: string) => void;
  fitSectionToContents: (sectionId: string) => void;

  updateSettings: (patch: Partial<SlateSettings>) => void;
  recordRecentColor: (color: string) => void;
  resetKeybindings: () => void;

  setTool: (tool: Tool, locked?: boolean) => void;
  setActiveShapeKind: (kind: ShapeKind, locked?: boolean) => void;
  setStrokeColor: (color: string) => void;
  setStrokeWidth: (width: number) => void;
  setCardColor: (color: string) => void;
  toggleGrid: () => void;
  setSidebarOpen: (open: boolean) => void;
  setZenMode: (open: boolean) => void;
  toggleZenMode: () => void;
  startPresentation: (startSectionId?: string) => void;
  stopPresentation: () => void;
  goToPresentationSlide: (index: number) => void;
  stepPresentation: (delta: -1 | 1) => void;
  togglePresentationOverview: () => void;
  insertTemplate: (templateId: BoardTemplateId) => void;
  replaceMagicInkNodeWithStroke: (nodeId: string, rawStroke: Stroke) => void;
  replaceMagicInkEdgeWithStroke: (edgeId: string, rawStroke: Stroke) => void;
  replaceMagicInkStroke: (strokeId: string, rawStroke: Stroke) => void;
  setLinkModalOpen: (open: boolean) => void;
  setAppPickerOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setFindOpen: (open: boolean) => void;
  setFindQuery: (q: string) => void;
  setFindMatchIndex: (idx: number) => void;
  setMinimapOpen: (open: boolean) => void;
  setCroppingNodeId: (id: string | null) => void;
  setDrilledGroupNodeId: (id: string | null) => void;
  pulseNode: (id: string) => void;
  setContextMenu: (menu: ContextMenuState | null) => void;
  setLastCursorWorld: (pt: { x: number; y: number } | null) => void;
  setViewport: (vp: Viewport) => void;
  animateViewportTo: (vp: Viewport) => void;
  resetViewport: () => void;
  zoomBy: (factor: number, center?: { x: number; y: number }) => void;
  zoomToFit: (selectionOnly: boolean) => void;
  startViewportInertia: (vx: number, vy: number) => void;
  stopViewportMotion: () => void;
  jumpToNode: (nodeId: string) => void;
  zoomToNode: (nodeId: string) => void;
  setSelectedIds: (ids: string[]) => void;
  expandGroupSelection: (ids: string[]) => string[];
  selectAllUnlocked: () => void;
  selectSimilar: (mode: 'type' | 'color') => void;
  insertSticky: (point?: { x: number; y: number }) => void;
  cycleSelection: (reverse?: boolean) => void;
  matchSelectedSize: (mode: MatchSizeMode) => void;
  setEditingNodeId: (id: string | null) => void;
  setEditingEdgeId: (id: string | null) => void;
  showToast: (msg: string, action?: ToastAction) => void;

  pushHistory: () => void;
  /** Drop the undo step from the last pushHistory() if nothing changed since (and restore redo). */
  discardHistoryIfUnchanged: () => void;
  /** Undo everything since the last pushHistory() without leaving a redo step (Esc mid-gesture). */
  cancelHistoryGesture: () => void;
  undo: () => void;
  redo: () => void;

  addNode: (node: CanvasNode) => void;
  /** Add several nodes as a single undo step. */
  addNodes: (nodes: CanvasNode[]) => void;
  updateNode: (id: string, patch: Partial<CanvasNode>, recordHistory?: boolean) => void;
  updateNodes: (patches: ReadonlyMap<string, Partial<CanvasNode>>, recordHistory?: boolean) => void;
  addEdge: (edge: CanvasEdge) => void;
  updateEdge: (id: string, patch: Partial<CanvasEdge>, recordHistory?: boolean) => void;
  addStroke: (stroke: Stroke) => void;
  updateStroke: (id: string, patch: Partial<Stroke>, recordHistory?: boolean) => void;
  updateSelectedStrokes: (patch: Partial<Stroke>, recordHistory?: boolean) => void;
  removeStroke: (id: string, recordHistory?: boolean) => void;
  applyLiveTransform: (
    nodesPatch: Map<string, Partial<CanvasNode>>,
    strokesPatch: Map<string, Partial<Stroke>>,
  ) => void;
  commitTransform: () => void;

  moveSelectionBy: (dx: number, dy: number, recordHistory?: boolean) => void;
  nudgeSelected: (dx: number, dy: number) => void;
  cloneSelectionForAltDrag: () => string[];

  copySelection: () => boolean;
  cutSelection: () => boolean;
  pasteFromInternalClipboard: (targetWorld?: { x: number; y: number } | null) => boolean;

  groupSelected: () => void;
  ungroupSelected: () => void;
  alignSelected: (mode: AlignMode) => void;
  distributeSelected: (axis: 'h' | 'v') => void;
  tidyUpSelected: () => void;
  quickFlowSpawn: (sourceId: string, side: Exclude<AnchorSide, 'auto'>) => void;
  copyStyleFromSelection: (activatePainter?: boolean) => boolean;
  applyCopiedStyleTo: (ids: string[]) => boolean;
  setFormatPainterActive: (active: boolean) => void;
  recordAltDragOrigin: (ids: string[], dx: number, dy: number) => void;

  bringSelectedForward: () => void;
  sendSelectedBackward: () => void;
  bringSelectedToFront: () => void;
  sendSelectedToBack: () => void;
  flipSelected: (axis: 'horizontal' | 'vertical') => void;
  convertSelectedShapes: (kind: ShapeKind) => void;
  toggleLockSelected: () => void;
  deleteSelected: () => void;
  duplicateSelected: () => void;

  flushSaveNow: () => Promise<boolean>;
  flushSettingsNow: () => Promise<void>;
}

const MAX_HISTORY = 50;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let settingsTimer: ReturnType<typeof setTimeout> | null = null;
let settingsDirty = false;
let settingsWrite: Promise<void> | null = null;
let settingsReload = 0;
let penColorMemory: string | null = null;
let lastPush: { snap: Snapshot; future: Snapshot[] } | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let pulseTimer: ReturnType<typeof setTimeout> | null = null;
let viewportAnimFrame: number | null = null;
// Where the running glide will land, so repeated zoom presses build on each other.
let viewportAnimTarget: Viewport | null = null;
let lastNudgeTime = 0;

function isSaveConflict(err: unknown): boolean {
  return /\bCONFLICT\b/.test(String(err));
}

/** "Copied 3 items" style toast text from what is on Slate's clipboard. */
export function clipboardToast(verb: 'Copied' | 'Cut'): string {
  const c = useSlateStore.getState().clipboard;
  const n = c ? c.nodes.length + c.edges.length + c.strokes.length : 0;
  return n > 0 ? `${verb} ${n} item${n === 1 ? '' : 's'}` : verb;
}

export function makeId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function cloneSnapshot(state: Pick<SlateState, 'nodes' | 'edges' | 'strokes'>): Snapshot {
  // Structural sharing: Zustand updates are immutable, so shallow array copies avoid redundant object cloning
  return {
    nodes: [...state.nodes],
    edges: [...state.edges],
    strokes: [...state.strokes],
  };
}

function serializeBoard(
  state: Pick<SlateState, 'nodes' | 'edges' | 'strokes' | 'viewport' | 'boardDocument'>,
): string {
  const doc: BoardDocument = {
    ...state.boardDocument,
    nodes: state.nodes,
    edges: state.edges,
    slate: {
      ...state.boardDocument.slate,
      strokes: state.strokes,
      viewport: { ...state.boardDocument.slate?.viewport, ...state.viewport },
    },
  };
  return JSON.stringify(doc, null, 2);
}

function parseBoard(raw: string): {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  strokes: Stroke[];
  viewport: Viewport;
  boardDocument: Partial<BoardDocument>;
} {
  const parsed = JSON.parse(raw) as Partial<BoardDocument>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid board document');
  }
  if (parsed.slate !== undefined && (!parsed.slate || typeof parsed.slate !== 'object' || Array.isArray(parsed.slate))) {
    throw new Error('Invalid Slate board metadata');
  }
  for (const items of [parsed.nodes, parsed.edges, parsed.slate?.strokes]) {
    if (items !== undefined && (!Array.isArray(items) || items.some((item) =>
      !item || typeof item.id !== 'string' || !item.id,
    ))) {
      throw new Error('Invalid board item list');
    }
  }
  const { nodes = [], edges = [], slate, ...documentFields } = parsed;
  const { strokes = [], viewport, ...slateFields } = slate ?? {};
  return {
    boardDocument: { ...documentFields, slate: {
      ...slateFields,
      ...(viewport && typeof viewport === 'object' && !Array.isArray(viewport) ? { viewport } : {}),
    } },
    nodes: nodes.map(normalizeNode),
    edges,
    strokes: strokes.map(normalizeStroke),
    viewport: {
      x: Number.isFinite(viewport?.x) ? viewport!.x : 0,
      y: Number.isFinite(viewport?.y) ? viewport!.y : 0,
      scale: viewport && Number.isFinite(viewport.scale) && viewport.scale > 0 ? viewport.scale : 1,
    },
  };
}

function mergeSettings(raw: string): SlateSettings {
  try {
    const parsed = JSON.parse(raw) as Partial<SlateSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      navigationMode:
        parsed.navigationMode === 'auto' ||
        parsed.navigationMode === 'trackpad' ||
        parsed.navigationMode === 'mouse'
          ? parsed.navigationMode
          : DEFAULT_SETTINGS.navigationMode,
      // In-app motion setting wins over the OS. First run (no saved value) starts from the OS preference.
      reducedMotion:
        typeof parsed.reducedMotion === 'boolean'
          ? parsed.reducedMotion
          : (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false),
      uiScale: clampUiScale(parsed.uiScale ?? DEFAULT_SETTINGS.uiScale),
      pinnedBoards: Array.isArray(parsed.pinnedBoards) ? parsed.pinnedBoards : [],
      recentColors: Array.isArray(parsed.recentColors) ? parsed.recentColors.slice(0, 8) : [],
      keybindings: {
        ...DEFAULT_KEYBINDINGS,
        ...Object.fromEntries(Object.entries(parsed.keybindings ?? {}).filter(([, binding]) =>
          typeof binding === 'string',
        )),
      },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, keybindings: { ...DEFAULT_KEYBINDINGS } };
  }
}

function applyThemeVars(settings: SlateSettings) {
  const root = document.documentElement;
  root.style.setProperty('--accent', settings.accentColor);
  root.style.setProperty('--bg', settings.canvasBg);
  root.style.setProperty('--ui-scale', String(clampUiScale(settings.uiScale)));
  root.setAttribute('data-ui-theme', settings.uiTheme === 'light' ? 'light' : 'dark');
  root.setAttribute('data-reduced-motion', settings.reducedMotion ? 'true' : 'false');
}

// Find and canvas highlights share the same scan. Never retain a closed board.
const noMatches: InBoardMatch[] = [];
let searchCache: { nodes: CanvasNode[]; edges: CanvasEdge[]; query: string; hits: InBoardMatch[] } | null = null;
export function selectFindMatches({ nodes, edges, findOpen, findQuery }: SlateState) {
  if (!findOpen || !findQuery.trim()) {
    searchCache = null;
    return noMatches;
  }
  if (searchCache?.nodes !== nodes || searchCache.edges !== edges || searchCache.query !== findQuery) {
    const hits = findInBoardItems(nodes, edges, new Map(nodes.map(n => [n.id, n])), findQuery);
    searchCache = { nodes, edges, query: findQuery, hits };
  }
  return searchCache.hits;
}

export const useSlateStore = create<SlateState>((set, get) => {
  let saveRevision = 0;
  let saving: Promise<boolean> | null = null;
  let boardSelection = 0;
  let externalReload = 0;
  let boardSession = 0;
  let editingHasHistory = false;
  let previousBoardId: string | null = null;

  const clearSaveTimer = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
  };

  const scheduleSave = (minDebounceMs = 150) => {
    const { activeBoardId, settings, saveStatus } = get();
    if (!activeBoardId) return;
    saveRevision++;
    if (saveStatus !== 'saving') set({ saveStatus: 'saving' });
    clearSaveTimer();
    const delay = Math.max(minDebounceMs, settings.autosaveDebounceMs || 600);
    saveTimer = setTimeout(() => {
      void get().flushSaveNow();
    }, delay);
  };

  // A plain text box left empty when editing ends is a stray click, not content: drop it
  // and the undo steps that only created it, so the board and history stay clean.
  const pruneEmptyTextNode = (id: string | null) => {
    if (!id) return;
    const s = get();
    const node = s.nodes.find((n) => n.id === id);
    if (!node || node.type !== 'text' || node.locked || node.hasBackground || (node.text ?? '').trim()) return;
    const past = [...s.past];
    const top = past[past.length - 1];
    const topNode = top?.nodes.find((n) => n.id === id);
    if (topNode && !(topNode.text ?? '').trim()) past.pop();
    if (past.length > 0 && !past[past.length - 1].nodes.some((n) => n.id === id)) past.pop();
    set({
      nodes: s.nodes.filter((n) => n.id !== id),
      edges: s.edges.filter((e) => e.fromNode !== id && e.toNode !== id),
      selectedIds: s.selectedIds.filter((sid) => sid !== id),
      past,
    });
    scheduleSave();
  };

  const showBoard = (activeBoardId: string | null, data: ReturnType<typeof parseBoard>) => {
    boardSession++;
    if (viewportAnimFrame !== null) {
      cancelAnimationFrame(viewportAnimFrame);
      viewportAnimFrame = null;
      viewportAnimTarget = null;
    }
    clearSaveTimer();
    externalReload++;
    set({
      ...data,
      activeBoardId,
      past: [],
      future: [],
      selectedIds: [],
      editingNodeId: null,
      editingEdgeId: null,
      croppingNodeId: null,
      drilledGroupNodeId: null,
      formatPainterActive: false,
      powerDupOrigin: null,
      contextMenu: null,
      findOpen: false,
      findQuery: '',
      findMatchIndex: -1,
      pulseNodeId: null,
      presenting: false,
      presentSlideIndex: 0,
      presentSlides: [],
      presentOverview: false,
      presentRestore: null,
      brokenPaths: new Set<string>(),
      pendingExternalReload: false,
      saveStatus: 'saved',
    });
  };

  return {
    boards: [],
    activeBoardId: null,
    storageDir: '',
    saveStatus: 'saved',
    settings: { ...DEFAULT_SETTINGS, keybindings: { ...DEFAULT_KEYBINDINGS } },

    nodes: [],
    edges: [],
    strokes: [],
    viewport: { x: 0, y: 0, scale: 1 },
    boardDocument: {},

    past: [],
    future: [],

    tool: 'select',
    toolLocked: false,
    activeShapeKind: 'rect',
    strokeColor: DEFAULT_SETTINGS.defaultPenColor,
    strokeWidth: DEFAULT_SETTINGS.defaultPenWidth,
    cardColor: DEFAULT_SETTINGS.defaultShapeFill,

    selectedIds: [],
    editingNodeId: null,
    editingEdgeId: null,
    croppingNodeId: null,
    drilledGroupNodeId: null,
    pulseNodeId: null,
    sidebarOpen: false,
    zenMode: false,
    presenting: false,
    presentSlideIndex: 0,
    presentSlides: [],
    presentOverview: false,
    presentRestore: null,
    linkModalOpen: false,
    appPickerOpen: false,
    settingsOpen: false,
    shortcutsOpen: false,
    exportModalOpen: false,
    commandPaletteOpen: false,
    findOpen: false,
    findQuery: '',
    findMatchIndex: -1,
    minimapOpen: false,
    contextMenu: null,
    toast: null,
    toastAction: null,
    undoDeleteBoard: null,
    brokenPaths: new Set<string>(),
    pendingExternalReload: false,

    copiedStyle: null,
    formatPainterActive: false,
    powerDupOrigin: null,

    clipboard: null,
    clipboardText: null,
    lastCursorWorld: null,
    lastPasteCursor: null,
    pasteCountAtCursor: 0,

    async init() {
      try {
        const [storageDir, boards, rawSettings] = await Promise.all([
          ipc.getStorageDir(),
          ipc.listBoards(),
          ipc.loadSettings().catch(() => '{}'),
        ]);
        const settings = mergeSettings(rawSettings);
        applyThemeVars(settings);
        set({
          storageDir,
          boards,
          settings,
          strokeColor: settings.defaultPenColor,
          strokeWidth: settings.defaultPenWidth,
          cardColor: settings.defaultShapeFill,
        });
        if (boards.length > 0) {
          const preferred =
            settings.lastBoardId && boards.some((b) => b.id === settings.lastBoardId)
              ? settings.lastBoardId
              : boards[0].id;
          await get().selectBoard(preferred);
        }
      } catch (err) {
        get().showToast(`Init failed: ${String(err)}`);
      }
    },

    async refreshBoardsFromDisk() {
      try {
        const boards = await ipc.listBoards();
        const active = get().activeBoardId;
        set({ boards });
        if (active && !boards.some((b) => b.id === active) && boards.length > 0) {
          await get().selectBoard(boards[0].id);
        } else if (active && boards.length === 0 && get().saveStatus === 'saved') {
          showBoard(null, parseBoard('{}'));
        }
      } catch {
        // Ignore transient read errors during external atomic rename
      }
    },

    async reloadActiveBoardFromDisk() {
      const s = get();
      if (!s.activeBoardId) return;
      if (s.saveStatus !== 'saved') {
        set({ pendingExternalReload: false });
        return;
      }
      if (s.editingNodeId || s.editingEdgeId) {
        set({ pendingExternalReload: true });
        return;
      }
      const request = ++externalReload;
      const revision = saveRevision;
      try {
        const raw = await ipc.loadBoard(s.activeBoardId);
        const data = parseBoard(raw);
        const current = get();
        if (request !== externalReload || current.activeBoardId !== s.activeBoardId) return;
        if (revision !== saveRevision) {
          set({ pendingExternalReload: false });
          return;
        }
        if (current.editingNodeId || current.editingEdgeId) {
          set({ pendingExternalReload: true });
          return;
        }
        const ids = new Set([...data.nodes, ...data.edges, ...data.strokes].map((item) => item.id));
        set({
          nodes: data.nodes,
          edges: data.edges,
          strokes: data.strokes,
          boardDocument: data.boardDocument,
          selectedIds: current.selectedIds.filter((id) => ids.has(id)),
          croppingNodeId: data.nodes.some((node) => node.id === current.croppingNodeId && node.type === 'image')
            ? current.croppingNodeId : null,
          drilledGroupNodeId: null,
          contextMenu: null,
          powerDupOrigin: null,
          pendingExternalReload: false,
          past: [],
          future: [],
        });
        void get().checkBoardPaths();
      } catch {
        // Ignore transient errors
      }
    },

    async reloadSettingsFromDisk() {
      // A local change is still waiting to be written: it is newer than the file.
      if (settingsDirty || settingsWrite) return;
      const request = ++settingsReload;
      try {
        const raw = await ipc.loadSettings();
        if (request !== settingsReload || settingsDirty || settingsWrite) return;
        const settings = mergeSettings(raw);
        applyThemeVars(settings);
        set({ settings });
      } catch {
        // Ignore transient errors
      }
    },

    async selectBoard(boardId: string, searchQuery?: string) {
      const request = ++boardSelection;
      const revealHit = () => {
        if (!searchQuery || boardId.toLowerCase().includes(searchQuery.toLowerCase())) return;
        const { nodes, edges } = get();
        const [hit] = findInBoardItems(nodes, edges, new Map(nodes.map(n => [n.id, n])), searchQuery);
        if (hit) get().jumpToMatch(hit);
        else get().showToast('Match no longer on this board');
      };
      if (get().activeBoardId === boardId) return revealHit();
      try {
        const raw = await ipc.loadBoard(boardId);
        const data = parseBoard(raw);
        if (request !== boardSelection || !await get().flushSaveNow()) return;
        if (request !== boardSelection) return;
        const leaving = get().activeBoardId;
        showBoard(boardId, data);
        if (leaving && leaving !== boardId) previousBoardId = leaving;
        if (get().settings.lastBoardId !== boardId) {
          get().updateSettings({ lastBoardId: boardId });
        }
        revealHit();
        void get().checkBoardPaths();
      } catch (err) {
        if (request === boardSelection) get().showToast(`Could not open board: ${String(err)}`);
      }
    },

    async selectPreviousBoard() {
      const target = previousBoardId;
      if (!target || target === get().activeBoardId || !get().boards.some((b) => b.id === target)) {
        get().showToast('No previous board yet');
        return;
      }
      await get().selectBoard(target);
    },

    captureBoardTarget() {
      const session = boardSession;
      const hasBoard = get().activeBoardId !== null;
      return () => hasBoard && boardSession === session;
    },

    async createNewBoard(name = 'Untitled Board') {
      if (!await get().flushSaveNow()) return;
      try {
        const created = await ipc.createBoard(name);
        const boards = await ipc.listBoards();
        set({ boards });
        await get().selectBoard(created.id);
      } catch (err) {
        get().showToast(`Create failed: ${String(err)}`);
      }
    },

    async renameActiveBoard(boardId: string, newName: string) {
      if (!newName.trim()) return;
      if (get().activeBoardId === boardId && !await get().flushSaveNow()) return;
      try {
        const renamed = await ipc.renameBoard(boardId, newName.trim());
        const idChanged = renamed.id !== boardId;
        if (idChanged && previousBoardId === boardId) previousBoardId = renamed.id;
        let activeLinksPatched = false;
        let otherLinksPatched = false;

        if (idChanged) {
          const patchLinks = (nodes: CanvasNode[]) => nodes.map((node) =>
            node.boardTarget === boardId ? { ...node, boardTarget: renamed.id } : node,
          );
          const patchActiveLinks = () => {
            const current = get();
            if (!current.nodes.some((node) => node.boardTarget === boardId)) return;
            set({
              nodes: patchLinks(current.nodes),
              past: current.past.map((snapshot) => ({ ...snapshot, nodes: patchLinks(snapshot.nodes) })),
              future: current.future.map((snapshot) => ({ ...snapshot, nodes: patchLinks(snapshot.nodes) })),
            });
            activeLinksPatched = true;
            scheduleSave();
          };
          if (get().activeBoardId === boardId) {
            set({ activeBoardId: renamed.id, pendingExternalReload: false });
          }
          if (get().activeBoardId) patchActiveLinks();

          // Board links live inside every board file, not just the active one.
          for (const b of get().boards) {
            if (b.id === boardId || b.id === renamed.id || b.id === get().activeBoardId) continue;
            try {
              const raw = await ipc.loadBoard(b.id);
              if (b.id === get().activeBoardId) {
                patchActiveLinks();
                continue;
              }
              const parsed = JSON.parse(raw) as { nodes?: Array<{ boardTarget?: string }> };
              if (!Array.isArray(parsed.nodes)) continue;
              let changed = false;
              for (const n of parsed.nodes) {
                if (n && n.boardTarget === boardId) {
                  n.boardTarget = renamed.id;
                  changed = true;
                }
              }
              if (changed) {
                await ipc.saveBoard(b.id, JSON.stringify(parsed));
                otherLinksPatched = true;
              }
            } catch {
              // A broken/foreign board file must not block the rename.
            }
          }
        }

        const { pinnedBoards, lastBoardId } = get().settings;
        if (renamed.id !== boardId && (pinnedBoards?.includes(boardId) || lastBoardId === boardId)) {
          get().updateSettings({
            pinnedBoards: pinnedBoards?.map((id) => id === boardId ? renamed.id : id),
            lastBoardId: lastBoardId === boardId ? renamed.id : lastBoardId,
          });
        }
        const boards = await ipc.listBoards();
        set({ boards });
        if (activeLinksPatched || otherLinksPatched) {
          get().showToast(`Board links updated to "${renamed.name}"`);
        }
      } catch (err) {
        get().showToast(`Rename failed: ${String(err)}`);
      }
    },

    async deleteBoardById(boardId: string) {
      try {
        const targetMeta = get().boards.find((b) => b.id === boardId);
        if (get().activeBoardId === boardId && !await get().flushSaveNow()) return;
        await ipc.deleteBoard(boardId);
        if (previousBoardId === boardId) previousBoardId = null;
        const deletedActiveBoard = get().activeBoardId === boardId;
        if (deletedActiveBoard) showBoard(null, parseBoard('{}'));
        const selection = boardSelection;
        const boards = await ipc.listBoards();
        const pinned = (get().settings.pinnedBoards || []).filter((id) => id !== boardId);
        if (pinned.length !== (get().settings.pinnedBoards || []).length) {
          get().updateSettings({ pinnedBoards: pinned });
        }
        set({ boards });
        get().showToast(`Deleted "${targetMeta?.name || boardId}"`, {
          label: 'Undo',
          run: () => void get().restoreDeletedBoard(),
        });
        set({ undoDeleteBoard: { id: boardId, name: targetMeta?.name || boardId } });
        if (deletedActiveBoard && selection === boardSelection && boards.length > 0) {
          await get().selectBoard(boards[0].id);
        }
      } catch (err) {
        get().showToast(`Delete failed: ${String(err)}`);
      }
    },

    async restoreDeletedBoard() {
      const pending = get().undoDeleteBoard;
      if (!pending) return;
      const ok = await get().restoreTrashedBoardById(pending.id);
      if (ok) set({ undoDeleteBoard: null });
    },

    async restoreTrashedBoardById(boardId: string) {
      try {
        const restored = await ipc.restoreTrashedBoard(boardId);
        const boards = await ipc.listBoards();
        set((s) => ({
          boards,
          undoDeleteBoard: s.undoDeleteBoard?.id === boardId ? null : s.undoDeleteBoard,
        }));
        await get().selectBoard(restored.id);
        get().showToast(`Restored "${restored.name}"`);
        return true;
      } catch (err) {
        get().showToast(`Restore failed: ${String(err)}`);
        return false;
      }
    },

    async restoreBoardBackup(fileName: string) {
      const boardId = get().activeBoardId;
      if (!boardId) return false;
      try {
        if (!await get().flushSaveNow()) return false;
        const raw = await ipc.restoreBoardBackup(boardId, fileName);
        const data = parseBoard(raw);
        get().pushHistory();
        set({
          nodes: data.nodes,
          edges: data.edges,
          strokes: data.strokes,
          boardDocument: data.boardDocument,
          selectedIds: [],
          editingNodeId: null,
          editingEdgeId: null,
          croppingNodeId: null,
          drilledGroupNodeId: null,
          contextMenu: null,
          powerDupOrigin: null,
          pendingExternalReload: false,
          saveStatus: 'saved',
        });
        void get().checkBoardPaths();
        get().showToast('Restored board snapshot (Ctrl+Z to undo)');
        return true;
      } catch (err) {
        get().showToast(`Backup restore failed: ${String(err)}`);
        return false;
      }
    },

    async duplicateBoardById(boardId: string) {
      if (!await get().flushSaveNow()) return;
      try {
        const dup = await ipc.duplicateBoard(boardId);
        const boards = await ipc.listBoards();
        set({ boards });
        await get().selectBoard(dup.id);
        get().showToast(`Duplicated "${dup.name}"`);
      } catch (err) {
        get().showToast(`Duplicate failed: ${String(err)}`);
      }
    },

    togglePinBoard(boardId: string) {
      const cur = get().settings.pinnedBoards || [];
      const next = cur.includes(boardId)
        ? cur.filter((id) => id !== boardId)
        : [boardId, ...cur];
      get().updateSettings({ pinnedBoards: next });
    },

    cleanUnusedAssets() {
      const state = get();
      const paths = new Set<string>();
      for (const snapshot of [state, ...state.past, ...state.future, state.clipboard]) {
        for (const node of snapshot?.nodes ?? []) {
          for (const path of [node.file, node.iconFile, node.sourcePath, node.appPath]) {
            if (path) paths.add(path);
          }
        }
      }
      return ipc.cleanUnusedAssets([...paths]);
    },

    async checkBoardPaths() {
      const nodes = get().nodes;
      const paths = new Set<string>();
      for (const n of nodes) {
        if (n.type === 'file' && n.file) paths.add(n.file);
        if (n.type === 'app' && n.appPath) paths.add(n.appPath);
      }
      if (paths.size === 0) {
        set({ brokenPaths: new Set<string>() });
        return;
      }
      try {
        const missing = await ipc.checkPathsExist(Array.from(paths));
        if (get().nodes === nodes) set({ brokenPaths: new Set(missing) });
      } catch {
        // Ignore transient checks
      }
    },

    swapEdgeDirection(edgeId: string) {
      const edge = get().edges.find((e) => e.id === edgeId);
      if (!edge || edge.locked) return;
      get().updateEdge(edgeId, swapEdgeEndpoints(edge), true);
    },

    fitSectionToContents(sectionId: string) {
      const s = get();
      const sec = s.nodes.find((n) => n.id === sectionId && n.type === 'section');
      if (!sec || sec.locked) return;
      const fit = computeSectionFitBounds(sec, s.nodes, 28);
      if (!fit) {
        get().showToast('Section has no items inside');
        return;
      }
      get().updateNode(sectionId, fit, true);
      get().pulseNode(sectionId);
    },

    updateSettings(patch) {
      const next: SlateSettings = {
        ...get().settings,
        ...patch,
        uiScale: clampUiScale(patch.uiScale ?? get().settings.uiScale),
        keybindings: patch.keybindings
          ? { ...get().settings.keybindings, ...patch.keybindings }
          : get().settings.keybindings,
      };
      applyThemeVars(next);
      set({ settings: next });
      // Sliders fire many changes per second; write the file once they settle.
      settingsReload++;
      settingsDirty = true;
      if (settingsTimer) clearTimeout(settingsTimer);
      settingsTimer = setTimeout(() => void get().flushSettingsNow(), 250);
    },

    async flushSettingsNow() {
      if (settingsTimer) clearTimeout(settingsTimer);
      settingsTimer = null;
      // A close-time flush must wait for the in-flight write and any newer edits.
      while (settingsWrite) await settingsWrite;
      if (!settingsDirty) return;
      settingsDirty = false;
      settingsWrite = ipc.saveSettings(JSON.stringify(get().settings, null, 2))
        .catch((err) => {
          settingsDirty = true;
          get().showToast(`Settings save failed: ${String(err)}`);
        })
        .finally(() => { settingsWrite = null; });
      await settingsWrite;
    },

    recordRecentColor(color: string) {
      const hex = normalizeHexColor(color);
      if (!hex) return;
      const prev = get().settings.recentColors || [];
      if (prev[0] === hex) return;
      const next = [hex, ...prev.filter((c) => c.toLowerCase() !== hex)].slice(0, 8);
      get().updateSettings({ recentColors: next });
    },

    resetKeybindings() {
      get().updateSettings({ keybindings: { ...DEFAULT_KEYBINDINGS } });
    },

    setTool: (tool, locked = false) => {
      const prev = get();
      // The highlighter borrows the shared stroke color; give the pen (and new arrows) theirs back after.
      const colorPatch: Partial<SlateState> = {};
      if (tool === 'highlighter' && prev.tool !== 'highlighter') {
        penColorMemory = prev.strokeColor;
      } else if (tool !== 'highlighter' && prev.tool === 'highlighter' && penColorMemory) {
        colorPatch.strokeColor = penColorMemory;
        penColorMemory = null;
      }
      const editing = prev.editingNodeId;
      set({
        ...colorPatch,
        tool,
        toolLocked: locked,
        editingNodeId: null,
        editingEdgeId: null,
        contextMenu: null,
      });
      pruneEmptyTextNode(editing);
    },

    setActiveShapeKind: (activeShapeKind, locked = false) => {
      set({ activeShapeKind });
      get().setTool('shapes', locked);
    },

    setStrokeColor: (strokeColor) => set({ strokeColor }),
    setStrokeWidth: (strokeWidth) => set({ strokeWidth }),
    setCardColor: (cardColor) => set({ cardColor }),

    toggleGrid: () => {
      const cur = get().settings.gridStyle;
      const next = cur === 'off' ? 'dots' : cur === 'dots' ? 'lines' : 'off';
      get().updateSettings({ gridStyle: next });
    },

    setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
    setZenMode: (zenMode) => set({ zenMode, ...(zenMode ? { sidebarOpen: false, findOpen: false } : {}) }),
    toggleZenMode: () => {
      const next = !get().zenMode;
      set({ zenMode: next, ...(next ? { sidebarOpen: false, findOpen: false } : {}) });
    },

    startPresentation: (startSectionId) => {
      const s = get();
      const slides = orderPresentationSections(s.nodes);
      const boardSlides: PresentationSlide[] =
        slides.length > 0
          ? slides
          : (() => {
              const nodeMap = new Map(s.nodes.map((n) => [n.id, n]));
              const b = computeBoundsForItems(s.nodes, s.edges, s.strokes, nodeMap);
              if (!b) return [];
              return [{ id: null, title: s.activeBoardId || 'Board', box: b }];
            })();
      if (boardSlides.length === 0) {
        get().showToast('Nothing to present on this board');
        return;
      }
      const startIdx = startSectionId
        ? Math.max(0, boardSlides.findIndex((sl) => sl.id === startSectionId))
        : 0;
      const restore = s.presenting
        ? s.presentRestore
        : { viewport: { ...s.viewport }, tool: s.tool, zenMode: s.zenMode };
      set({
        presenting: true,
        presentSlides: boardSlides,
        presentSlideIndex: startIdx,
        presentOverview: false,
        presentRestore: restore,
        selectedIds: [],
        editingNodeId: null,
        editingEdgeId: null,
        croppingNodeId: null,
        contextMenu: null,
        sidebarOpen: false,
        minimapOpen: false,
        findOpen: false,
        commandPaletteOpen: false,
        toast: null,
        toastAction: null,
        tool: 'laser',
      });
      get().goToPresentationSlide(startIdx);
    },

    goToPresentationSlide: (index) => {
      const s = get();
      if (!s.presenting || s.presentSlides.length === 0) return;
      const clamped = Math.max(0, Math.min(s.presentSlides.length - 1, index));
      const slide = s.presentSlides[clamped];
      set({ presentSlideIndex: clamped, presentOverview: false });
      const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const padX = 72;
      const padTop = 54;
      const padBottom = 92;
      const availW = Math.max(200, winW - padX * 2);
      const availH = Math.max(180, winH - padTop - padBottom);
      const scale = Math.min(
        2.2,
        Math.max(0.15, Math.min(availW / Math.max(40, slide.box.width), availH / Math.max(40, slide.box.height))),
      );
      const cx = slide.box.x + slide.box.width / 2;
      const cy = slide.box.y + slide.box.height / 2;
      const centerY = padTop + availH / 2;
      get().animateViewportTo({
        scale,
        x: winW / 2 - cx * scale,
        y: centerY - cy * scale,
      });
    },

    stepPresentation: (delta) => {
      const s = get();
      if (!s.presenting) return;
      get().goToPresentationSlide(s.presentSlideIndex + delta);
    },

    togglePresentationOverview: () => {
      const s = get();
      if (!s.presenting) return;
      if (s.presentOverview) {
        get().goToPresentationSlide(s.presentSlideIndex);
        return;
      }
      set({ presentOverview: true });
      get().zoomToFit(false);
    },

    stopPresentation: () => {
      const s = get();
      if (!s.presenting) return;
      const restore = s.presentRestore;
      set({
        presenting: false,
        presentSlideIndex: 0,
        presentSlides: [],
        presentOverview: false,
        presentRestore: null,
        editingNodeId: null,
        editingEdgeId: null,
        croppingNodeId: null,
        contextMenu: null,
        tool: restore?.tool ?? 'select',
        zenMode: restore?.zenMode ?? false,
      });
      if (restore?.viewport) {
        get().animateViewportTo(restore.viewport);
      }
    },

    insertTemplate: (templateId) => {
      const s = get();
      const wasEmpty = s.nodes.length === 0 && s.edges.length === 0 && s.strokes.length === 0;
      const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const center = {
        x: (winW / 2 - s.viewport.x) / s.viewport.scale,
        y: (winH / 2 - s.viewport.y) / s.viewport.scale,
      };
      const generated = buildBoardTemplate(templateId, center, s.settings.accentColor, makeId);
      const sections = generated.nodes.filter((n) => n.type === 'section');
      const others = generated.nodes.filter((n) => n.type !== 'section');
      get().pushHistory();
      set((st) => ({
        nodes: [...sections, ...st.nodes, ...others],
        edges: [...st.edges, ...generated.edges],
        selectedIds: wasEmpty ? [] : generated.nodes.map((n) => n.id),
        tool: 'select',
        toolLocked: false,
      }));
      scheduleSave();
      if (wasEmpty) {
        get().zoomToFit(false);
      }
      get().showToast(`Inserted ${generated.label}`);
    },

    replaceMagicInkNodeWithStroke: (nodeId, rawStroke) => {
      const s = get();
      if (!s.nodes.some((n) => n.id === nodeId)) return;
      const norm = normalizeStroke(rawStroke);
      get().pushHistory();
      set((st) => ({
        nodes: st.nodes.filter((n) => n.id !== nodeId),
        strokes: [...st.strokes, norm],
        selectedIds: st.selectedIds.filter((id) => id !== nodeId),
      }));
      scheduleSave();
      get().showToast('Kept original sketch');
    },
    replaceMagicInkEdgeWithStroke: (edgeId, rawStroke) => {
      const s = get();
      if (!s.edges.some((e) => e.id === edgeId)) return;
      const norm = normalizeStroke(rawStroke);
      get().pushHistory();
      set((st) => ({
        edges: st.edges.filter((e) => e.id !== edgeId),
        strokes: [...st.strokes, norm],
        selectedIds: st.selectedIds.filter((id) => id !== edgeId),
      }));
      scheduleSave();
      get().showToast('Kept original sketch');
    },
    replaceMagicInkStroke: (strokeId, rawStroke) => {
      const s = get();
      if (!s.strokes.some((st) => st.id === strokeId)) return;
      const norm = normalizeStroke(rawStroke);
      get().pushHistory();
      set((st) => ({
        strokes: st.strokes.map((item) => (item.id === strokeId ? norm : item)),
        selectedIds: st.selectedIds.filter((id) => id !== strokeId),
      }));
      scheduleSave();
      get().showToast('Kept original sketch');
    },
    setLinkModalOpen: (linkModalOpen) => set({ linkModalOpen }),
    setAppPickerOpen: (appPickerOpen) => set({ appPickerOpen }),
    setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
    setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
    setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
    setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
    setFindOpen: (findOpen) =>
      set(findOpen ? { findOpen } : { findOpen, findQuery: '', findMatchIndex: -1 }),
    setFindQuery: (findQuery) => set({ findQuery, findMatchIndex: -1 }),
    setFindMatchIndex: (findMatchIndex) => set({ findMatchIndex }),
    setMinimapOpen: (minimapOpen) => set({ minimapOpen }),
    setCroppingNodeId: (croppingNodeId) => set({ croppingNodeId }),
    setDrilledGroupNodeId: (drilledGroupNodeId) => set({ drilledGroupNodeId }),
    pulseNode: (id) => {
      set({ pulseNodeId: id });
      if (pulseTimer) clearTimeout(pulseTimer);
      pulseTimer = setTimeout(() => set({ pulseNodeId: null }), 700);
    },
    setContextMenu: (contextMenu) => set({ contextMenu }),
    setLastCursorWorld: (lastCursorWorld) => set({ lastCursorWorld }),

    setViewport: (viewport) => {
      if (viewportAnimFrame !== null) {
        cancelAnimationFrame(viewportAnimFrame);
        viewportAnimFrame = null;
        viewportAnimTarget = null;
      }
      const { activeBoardId, saveStatus } = get();
      if (activeBoardId && saveStatus !== 'saving') {
        set({ viewport, saveStatus: 'saving' });
      } else {
        set({ viewport });
      }
      scheduleSave(1500);
    },

    animateViewportTo: (target) => {
      if (viewportAnimFrame !== null) {
        cancelAnimationFrame(viewportAnimFrame);
        viewportAnimFrame = null;
        viewportAnimTarget = null;
      }
      if (get().settings.reducedMotion) {
        set({ viewport: target });
        scheduleSave();
        return;
      }
      viewportAnimTarget = target;
      const start = { ...get().viewport };
      const t0 = performance.now();
      // Longer glide for longer trips, eased out (quint) for a soft landing.
      const travel = Math.hypot(target.x - start.x, target.y - start.y);
      const zoomTravel = Math.abs(Math.log(target.scale / start.scale));
      const duration = Math.min(420, 200 + travel * 0.12 + zoomTravel * 140);
      const step = (now: number) => {
        const raw = Math.min(1, (now - t0) / duration);
        const ease = 1 - (1 - raw) ** 5;
        const next: Viewport = {
          x: start.x + (target.x - start.x) * ease,
          y: start.y + (target.y - start.y) * ease,
          scale: start.scale + (target.scale - start.scale) * ease,
        };
        set({ viewport: next });
        if (raw < 1) {
          viewportAnimFrame = requestAnimationFrame(step);
        } else {
          viewportAnimFrame = null;
          viewportAnimTarget = null;
          scheduleSave();
        }
      };
      viewportAnimFrame = requestAnimationFrame(step);
    },

    startViewportInertia: (vx, vy) => {
      if (viewportAnimFrame !== null) {
        cancelAnimationFrame(viewportAnimFrame);
        viewportAnimFrame = null;
        viewportAnimTarget = null;
      }
      let velX = vx;
      let velY = vy;
      let last = performance.now();
      const step = (now: number) => {
        const dt = Math.min(32, now - last);
        last = now;
        const decay = Math.pow(0.991, dt); // px/ms friction, frame-rate independent
        velX *= decay;
        velY *= decay;
        const vp = get().viewport;
        set({ viewport: { ...vp, x: vp.x + velX * dt, y: vp.y + velY * dt } });
        if (Math.hypot(velX, velY) > 0.02) {
          viewportAnimFrame = requestAnimationFrame(step);
        } else {
          viewportAnimFrame = null;
          scheduleSave();
        }
      };
      viewportAnimFrame = requestAnimationFrame(step);
    },

    stopViewportMotion: () => {
      if (viewportAnimFrame !== null) {
        cancelAnimationFrame(viewportAnimFrame);
        viewportAnimFrame = null;
        viewportAnimTarget = null;
        scheduleSave();
      }
    },

    resetViewport: () => {
      // First press: 100% zoom without losing your place. Already at 100%: go home.
      const vp = viewportAnimTarget ?? get().viewport;
      if (Math.abs(vp.scale - 1) > 0.001) get().zoomBy(1 / vp.scale);
      else get().animateViewportTo({ x: 0, y: 0, scale: 1 });
    },

    zoomBy: (factor, center) => {
      const vp = viewportAnimTarget ?? get().viewport;
      const newScale = Math.min(5, Math.max(0.1, vp.scale * factor));
      const cx = center ? center.x : window.innerWidth / 2;
      const cy = center ? center.y : window.innerHeight / 2;
      const worldX = (cx - vp.x) / vp.scale;
      const worldY = (cy - vp.y) / vp.scale;
      get().animateViewportTo({
        scale: newScale,
        x: cx - worldX * newScale,
        y: cy - worldY * newScale,
      });
    },

    zoomToFit: (selectionOnly) => {
      const s = get();
      const selSet = new Set(s.selectedIds);
      const nodeMap = new Map(s.nodes.map((n) => [n.id, n]));
      const targetNodes = selectionOnly
        ? s.nodes.filter((n) => selSet.has(n.id))
        : s.nodes;
      const targetEdges = selectionOnly
        ? s.edges.filter((e) => selSet.has(e.id))
        : s.edges;
      const targetStrokes = selectionOnly
        ? s.strokes.filter((st) => selSet.has(st.id))
        : s.strokes;

      const bounds = computeBoundsForItems(
        targetNodes,
        targetEdges,
        targetStrokes,
        nodeMap,
      );
      if (!bounds) {
        get().resetViewport();
        return;
      }

      const pad = 96;
      const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
      const availW = Math.max(200, winW - pad * 2);
      const availH = Math.max(200, winH - pad * 2);
      const scale = Math.min(
        2,
        Math.max(0.1, Math.min(availW / bounds.width, availH / bounds.height)),
      );
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      get().animateViewportTo({
        scale,
        x: Math.round(winW / 2 - cx * scale),
        y: Math.round(winH / 2 - cy * scale),
      });
    },

    jumpToNode: (nodeId) => {
      const node = get().nodes.find((n) => n.id === nodeId);
      if (!node) return;
      get().jumpToMatch({ id: nodeId, kind: 'node', center: getNodeCenter(node), label: '' });
    },

    zoomToNode: (nodeId) => {
      const node = get().nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const box = getRotatedAABB(node);
      const pad = 96;
      const availW = Math.max(200, window.innerWidth - pad * 2);
      const availH = Math.max(200, window.innerHeight - pad * 2);
      const scale = Math.min(
        1.5,
        Math.max(0.15, Math.min(availW / Math.max(1, box.width), availH / Math.max(1, box.height))),
      );
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      get().setSelectedIds([nodeId]);
      get().pulseNode(nodeId);
      get().animateViewportTo({
        scale,
        x: Math.round(window.innerWidth / 2 - cx * scale),
        y: Math.round(window.innerHeight / 2 - cy * scale),
      });
    },

    jumpToMatch: ({ id, kind, center }) => {
      const scale = Math.max(0.75, Math.min(1.5, get().viewport.scale));
      get().setSelectedIds([id]);
      if (kind === 'node') get().pulseNode(id);
      get().animateViewportTo({
        scale,
        x: Math.round(window.innerWidth / 2 - center.x * scale),
        y: Math.round(window.innerHeight / 2 - center.y * scale),
      });
    },

    setSelectedIds: (selectedIds) => {
      const cur = get().powerDupOrigin;
      const keepChain =
        cur &&
        selectedIds.length === cur.ids.length &&
        selectedIds.every((id) => cur.ids.includes(id));
      set({ selectedIds, powerDupOrigin: keepChain ? cur : null });
    },

    expandGroupSelection: (ids) => {
      const s = get();
      const idSet = new Set(ids);
      const groupIds = new Set<string>();
      for (const n of s.nodes) if (idSet.has(n.id) && n.groupId) groupIds.add(n.groupId);
      for (const st of s.strokes) if (idSet.has(st.id) && st.groupId) groupIds.add(st.groupId);
      for (const e of s.edges) if (idSet.has(e.id) && e.groupId) groupIds.add(e.groupId);
      if (groupIds.size === 0) return ids;
      const expanded = new Set(ids);
      for (const n of s.nodes) if (n.groupId && groupIds.has(n.groupId)) expanded.add(n.id);
      for (const st of s.strokes) if (st.groupId && groupIds.has(st.groupId)) expanded.add(st.id);
      for (const e of s.edges) if (e.groupId && groupIds.has(e.groupId)) expanded.add(e.id);
      return Array.from(expanded);
    },

    selectSimilar: (mode) => {
      const s = get();
      if (!s.selectedIds.length) return;
      const ids = findSimilarItemIds(s.nodes, s.strokes, s.edges, s.selectedIds, mode);
      s.setSelectedIds(ids);
      s.showToast(`Selected ${ids.length} matching item${ids.length === 1 ? '' : 's'}`);
    },

    selectAllUnlocked: () => {
      const s = get();
      const ids = [
        ...s.nodes.filter((n) => !n.locked).map((n) => n.id),
        ...s.strokes.filter((st) => !st.locked).map((st) => st.id),
        ...s.edges.filter((e) => !e.locked).map((e) => e.id),
      ];
      set({ selectedIds: ids });
    },

    setEditingNodeId: (editingNodeId) => {
      const prevEditing = get().editingNodeId;
      if (editingNodeId !== prevEditing) editingHasHistory = false;
      set({ editingNodeId, editingEdgeId: null });
      if (prevEditing !== editingNodeId) pruneEmptyTextNode(prevEditing);
      if (editingNodeId === null && get().pendingExternalReload) {
        void get().reloadActiveBoardFromDisk();
      }
    },
    setEditingEdgeId: (editingEdgeId) => {
      const prevEditingNode = get().editingNodeId;
      if (editingEdgeId !== get().editingEdgeId) editingHasHistory = false;
      set({ editingEdgeId, editingNodeId: null });
      pruneEmptyTextNode(prevEditingNode);
      if (editingEdgeId === null && get().pendingExternalReload) {
        void get().reloadActiveBoardFromDisk();
      }
    },

    showToast: (msg: string, action?: ToastAction) => {
      // A new message replaces any earlier action, so an old Undo never rides along.
      set({ toast: msg, toastAction: action ?? null, undoDeleteBoard: null });
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(
        () => set({ toast: null, toastAction: null, undoDeleteBoard: null }),
        action ? 6000 : 3000,
      );
    },

    pushHistory: () => {
      const s = get();
      const snap = cloneSnapshot(s);
      lastPush = { snap, future: s.future };
      const past = [...s.past.slice(-(MAX_HISTORY - 1)), snap];
      set({ past, future: [] });
    },

    cancelHistoryGesture: () => {
      const s = get();
      const top = s.past[s.past.length - 1];
      const pushed = lastPush;
      lastPush = null;
      if (!pushed || !top || top !== pushed.snap) return;
      set({
        nodes: top.nodes,
        edges: top.edges,
        strokes: top.strokes,
        past: s.past.slice(0, -1),
        future: pushed.future,
      });
      scheduleSave();
    },

    discardHistoryIfUnchanged: () => {
      const s = get();
      const top = s.past[s.past.length - 1];
      const pushed = lastPush;
      lastPush = null;
      if (!pushed || !top || top !== pushed.snap) return;
      const same = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
      if (!same(top.nodes, s.nodes) || !same(top.edges, s.edges) || !same(top.strokes, s.strokes)) return;
      set({ past: s.past.slice(0, -1), future: pushed.future });
    },

    undo: () => {
      const s = get();
      if (s.past.length === 0) return;
      const previous = s.past[s.past.length - 1];
      const current = cloneSnapshot(s);
      set({
        nodes: previous.nodes,
        edges: previous.edges,
        strokes: previous.strokes,
        past: s.past.slice(0, -1),
        future: [current, ...s.future.slice(0, MAX_HISTORY - 1)],
        selectedIds: [],
        editingNodeId: null,
        editingEdgeId: null,
        croppingNodeId: null,
        drilledGroupNodeId: null,
      });
      scheduleSave();
    },

    redo: () => {
      const s = get();
      if (s.future.length === 0) return;
      const next = s.future[0];
      const current = cloneSnapshot(s);
      set({
        nodes: next.nodes,
        edges: next.edges,
        strokes: next.strokes,
        past: [...s.past, current],
        future: s.future.slice(1),
        selectedIds: [],
        editingNodeId: null,
        editingEdgeId: null,
        croppingNodeId: null,
        drilledGroupNodeId: null,
      });
      scheduleSave();
    },

    insertSticky: (point) => {
      const s = get();
      const { x, y, scale } = s.viewport;
      const width = 210;
      const height = 180;
      const id = makeId('sticky');
      s.setTool('select');
      s.addNode({
        id, type: 'sticky', width, height,
        x: Math.round(point?.x ?? (window.innerWidth / 2 - x) / scale - width / 2),
        y: Math.round(point?.y ?? (window.innerHeight / 2 - y) / scale - height / 2),
        ...STICKY_STYLE,
        text: '',
        fontSize: 15,
        fontFamily: 'sans',
        textAlign: 'center',
      });
      s.setSelectedIds([id]);
      s.setEditingNodeId(id);
    },

    addNode: (node) => get().addNodes([node]),

    addNodes: (added) => {
      if (added.length === 0) return;
      get().pushHistory();
      // Sections sit underneath everything else so they never cover their contents.
      const sections = added.filter((n) => n.type === 'section');
      const rest = added.filter((n) => n.type !== 'section');
      set((s) => ({ nodes: [...sections, ...s.nodes, ...rest] }));
      scheduleSave();
    },

    updateNode: (id, patch, recordHistory = false) => {
      if (get().editingNodeId === id) {
        const node = get().nodes.find((n) => n.id === id);
        if (!node || Object.entries(patch).every(([key, value]) =>
          node[key as keyof CanvasNode] === value
          || (value === '' && node[key as keyof CanvasNode] === undefined),
        )) return;
        recordHistory = !editingHasHistory;
        editingHasHistory = true;
      }
      if (recordHistory) get().pushHistory();
      set((s) => ({
        nodes: s.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
      }));
      scheduleSave();
    },

    updateNodes: (patches, recordHistory = true) => {
      const { nodes, editingNodeId } = get();
      if (editingNodeId && patches.size === 1 && patches.has(editingNodeId)) {
        get().updateNode(editingNodeId, patches.get(editingNodeId)!, recordHistory);
        return;
      }
      let changed = false;
      const next = nodes.map((node) => {
        const patch = patches.get(node.id);
        if (!patch || node.locked || Object.entries(patch).every(([key, value]) =>
          node[key as keyof CanvasNode] === value,
        )) return node;
        changed = true;
        return { ...node, ...patch };
      });
      if (!changed) return;
      if (recordHistory) get().pushHistory();
      set({ nodes: next });
      scheduleSave();
    },

    addEdge: (edge) => {
      get().pushHistory();
      set((s) => ({ edges: [...s.edges, edge] }));
      scheduleSave();
    },

    updateEdge: (id, patch, recordHistory = false) => {
      if (get().editingEdgeId === id) {
        const edge = get().edges.find((e) => e.id === id);
        if (!edge || Object.entries(patch).every(([key, value]) =>
          edge[key as keyof CanvasEdge] === value
          || (key === 'label' && value === '' && edge.label === undefined),
        )) return;
        recordHistory = !editingHasHistory;
        editingHasHistory = true;
      }
      if (recordHistory) get().pushHistory();
      set((s) => ({
        edges: s.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      }));
      scheduleSave();
    },

    addStroke: (stroke) => {
      get().pushHistory();
      set((s) => ({ strokes: [...s.strokes, normalizeStroke(stroke)] }));
      scheduleSave();
    },

    updateStroke: (id, patch, recordHistory = false) => {
      if (recordHistory) get().pushHistory();
      set((s) => ({
        strokes: s.strokes.map((st) => (st.id === id ? { ...st, ...patch } : st)),
      }));
      scheduleSave();
    },

    updateSelectedStrokes: (patch, recordHistory = true) => {
      const idSet = new Set(get().selectedIds);
      if (idSet.size === 0) return;
      if (recordHistory) get().pushHistory();
      set((s) => ({
        strokes: s.strokes.map((st) =>
          idSet.has(st.id) && !st.locked ? { ...st, ...patch } : st,
        ),
      }));
      scheduleSave();
    },

    removeStroke: (id, recordHistory = true) => {
      if (recordHistory) get().pushHistory();
      set((s) => ({ strokes: s.strokes.filter((st) => st.id !== id) }));
      scheduleSave();
    },

    applyLiveTransform: (nodesPatch, strokesPatch) => {
      set((s) => ({
        nodes:
          nodesPatch.size > 0
            ? s.nodes.map((n) => {
                const p = nodesPatch.get(n.id);
                return p ? { ...n, ...p } : n;
              })
            : s.nodes,
        strokes:
          strokesPatch.size > 0
            ? s.strokes.map((st) => {
                const p = strokesPatch.get(st.id);
                return p ? { ...st, ...p } : st;
              })
            : s.strokes,
      }));
    },

    commitTransform: () => {
      scheduleSave();
    },

    moveSelectionBy: (dx, dy, recordHistory = false) => {
      if (dx === 0 && dy === 0) return;
      const s0 = get();
      const idSet = new Set(s0.selectedIds);
      if (idSet.size === 0) return;
      const moveNodes = s0.nodes.some((n) => idSet.has(n.id) && !n.locked);
      const moveStrokes = s0.strokes.some((st) => idSet.has(st.id) && !st.locked);
      const moveEdges = s0.edges.some(
        (e) => idSet.has(e.id) && !e.locked && ((!e.fromNode && e.fromPoint) || (!e.toNode && e.toPoint)),
      );
      if (!moveNodes && !moveStrokes && !moveEdges) return;
      if (recordHistory) get().pushHistory();
      set((s) => ({
        nodes: moveNodes
          ? s.nodes.map((n) =>
              idSet.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n,
            )
          : s.nodes,
        strokes: moveStrokes
          ? s.strokes.map((st) =>
              idSet.has(st.id) && !st.locked
                ? {
                    ...st,
                    x: (st.x ?? 0) + dx,
                    y: (st.y ?? 0) + dy,
                  }
                : st,
            )
          : s.strokes,
        edges: moveEdges
          ? s.edges.map((e) => {
              if (!idSet.has(e.id) || e.locked) return e;
              return {
                ...e,
                fromPoint:
                  !e.fromNode && e.fromPoint
                    ? ([e.fromPoint[0] + dx, e.fromPoint[1] + dy] as [number, number])
                    : e.fromPoint,
                toPoint:
                  !e.toNode && e.toPoint
                    ? ([e.toPoint[0] + dx, e.toPoint[1] + dy] as [number, number])
                    : e.toPoint,
              };
            })
          : s.edges,
      }));
      scheduleSave();
    },

    nudgeSelected: (dx, dy) => {
      const now = Date.now();
      const record = now - lastNudgeTime > 450;
      lastNudgeTime = now;
      get().moveSelectionBy(dx, dy, record);
    },

    cloneSelectionForAltDrag: () => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      const subtree = collectSectionSubtree(s.selectedIds, s.nodes, s.edges);
      const payload: ClipboardPayload = {
        nodes: s.nodes.filter((n) => subtree.nodeIds.has(n.id) && !n.locked).map((n) => ({ ...n })),
        strokes: s.strokes
          .filter((st) => idSet.has(st.id) && !st.locked)
          .map((st) => ({ ...st, points: [...st.points] })),
        edges: s.edges
          .filter((e) => !e.locked && subtree.edgeIds.has(e.id))
          .map((e) => ({ ...e })),
      };
      if (payload.nodes.length === 0 && payload.strokes.length === 0) return s.selectedIds;

      const cloned = cloneClipboardItems(payload, null, { x: 0, y: 0 }, makeId);
      get().pushHistory();
      set((st) => ({
        nodes: [...st.nodes, ...cloned.nodes],
        edges: [...st.edges, ...cloned.edges],
        strokes: [...st.strokes, ...cloned.strokes],
        selectedIds: cloned.newIds,
      }));
      scheduleSave();
      return cloned.newIds;
    },

    copySelection: () => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      if (idSet.size === 0) return false;

      const subtree = collectSectionSubtree(s.selectedIds, s.nodes, s.edges);
      const nodes = s.nodes.filter((n) => subtree.nodeIds.has(n.id)).map((n) => ({ ...n }));
      const strokes = s.strokes
        .filter((st) => idSet.has(st.id))
        .map((st) => ({ ...st, points: [...st.points] }));
      const edges = s.edges
        .filter((e) => subtree.edgeIds.has(e.id))
        .map((e) => ({
          ...e,
          fromPoint: e.fromPoint ? ([...e.fromPoint] as [number, number]) : undefined,
          toPoint: e.toPoint ? ([...e.toPoint] as [number, number]) : undefined,
        }));

      if (nodes.length === 0 && strokes.length === 0 && edges.length === 0) return false;
      set({
        clipboard: { nodes, edges, strokes },
        clipboardText: selectionPlainText(nodes, edges) || null,
        lastPasteCursor: null,
        pasteCountAtCursor: 0,
      });
      return true;
    },

    cutSelection: () => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      if (idSet.size === 0) return false;
      const anyUnlocked =
        s.nodes.some((n) => idSet.has(n.id) && !n.locked) ||
        s.strokes.some((st) => idSet.has(st.id) && !st.locked) ||
        s.edges.some((e) => idSet.has(e.id) && !e.locked);
      if (!anyUnlocked) {
        s.showToast('Locked items cannot be cut');
        return false;
      }
      const copied = get().copySelection();
      if (!copied) return false;
      get().deleteSelected();
      return true;
    },

    pasteFromInternalClipboard: (targetWorld) => {
      const s = get();
      if (!s.clipboard) return false;
      const cursor = targetWorld ?? s.lastCursorWorld;
      const sameCursor =
        cursor &&
        s.lastPasteCursor &&
        Math.hypot(cursor.x - s.lastPasteCursor.x, cursor.y - s.lastPasteCursor.y) < 4;
      const count = sameCursor ? s.pasteCountAtCursor + 1 : 0;
      const targetCenter = cursor
        ? { x: cursor.x + count * 24, y: cursor.y + count * 24 }
        : null;
      const cloned = cloneClipboardItems(
        s.clipboard,
        targetCenter,
        { x: (count + 1) * 28, y: (count + 1) * 28 },
        makeId,
      );
      if (cloned.newIds.length === 0) return false;

      get().pushHistory();
      set((st) => ({
        nodes: [...st.nodes, ...cloned.nodes],
        edges: [...st.edges, ...cloned.edges],
        strokes: [...st.strokes, ...cloned.strokes],
        selectedIds: cloned.newIds,
        lastPasteCursor: cursor ? { ...cursor } : null,
        pasteCountAtCursor: count,
      }));
      scheduleSave();
      return true;
    },

    groupSelected: () => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      if (idSet.size < 2) return;
      const gid = makeId('grp');
      get().pushHistory();
      set((st) => ({
        nodes: st.nodes.map((n) => (idSet.has(n.id) ? { ...n, groupId: gid } : n)),
        strokes: st.strokes.map((k) => (idSet.has(k.id) ? { ...k, groupId: gid } : k)),
        edges: st.edges.map((e) => (idSet.has(e.id) ? { ...e, groupId: gid } : e)),
      }));
      scheduleSave();
      get().showToast('Grouped selection');
    },

    ungroupSelected: () => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      if (idSet.size === 0) return;
      const hasGrouped =
        s.nodes.some((n) => idSet.has(n.id) && Boolean(n.groupId)) ||
        s.strokes.some((k) => idSet.has(k.id) && Boolean(k.groupId)) ||
        s.edges.some((e) => idSet.has(e.id) && Boolean(e.groupId));
      if (!hasGrouped) return;
      get().pushHistory();
      set((st) => ({
        nodes: st.nodes.map((n) => (idSet.has(n.id) ? { ...n, groupId: undefined } : n)),
        strokes: st.strokes.map((k) => (idSet.has(k.id) ? { ...k, groupId: undefined } : k)),
        edges: st.edges.map((e) => (idSet.has(e.id) ? { ...e, groupId: undefined } : e)),
      }));
      scheduleSave();
      get().showToast('Ungrouped selection');
    },

    alignSelected: (mode) => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      const targets = s.nodes.filter((n) => idSet.has(n.id) && !n.locked);
      if (targets.length < 2) return;
      const updates = alignNodes(targets, mode);
      get().pushHistory();
      set((st) => ({
        nodes: st.nodes.map((n) => {
          const u = updates.get(n.id);
          return u ? { ...n, x: u.x, y: u.y } : n;
        }),
      }));
      scheduleSave();
    },

    distributeSelected: (axis) => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      const targets = s.nodes.filter((n) => idSet.has(n.id) && !n.locked);
      if (targets.length < 3) return;
      const updates = distributeNodes(targets, axis);
      get().pushHistory();
      set((st) => ({
        nodes: st.nodes.map((n) => {
          const u = updates.get(n.id);
          return u ? { ...n, x: u.x, y: u.y } : n;
        }),
      }));
      scheduleSave();
    },

    tidyUpSelected: () => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      const targets = s.nodes.filter((n) => idSet.has(n.id) && !n.locked && n.type !== 'section');
      if (targets.length < 2) return;
      const updates = tidyUpNodes(targets, 28);
      get().pushHistory();
      set((st) => ({
        nodes: st.nodes.map((n) => {
          const u = updates.get(n.id);
          return u ? { ...n, x: u.x, y: u.y } : n;
        }),
      }));
      scheduleSave();
      get().showToast('Tidied up selection');
    },

    matchSelectedSize: (mode) => {
      const s = get();
      const nodeMap = new Map(s.nodes.map((n) => [n.id, n]));
      // Preserve selection order so the primary (first) selected item is the reference size
      const targets = s.selectedIds
        .map((id) => nodeMap.get(id))
        .filter((n): n is CanvasNode => Boolean(n && !n.locked));
      if (targets.length < 2) return;
      const patches = matchNodesSize(targets, mode);
      if (patches.size === 0) return;
      get().pushHistory();
      set((st) => ({
        nodes: st.nodes.map((n) => {
          const p = patches.get(n.id);
          return p ? { ...n, ...p } : n;
        }),
      }));
      scheduleSave();
      const label = mode === 'width' ? 'Matched width' : mode === 'height' ? 'Matched height' : 'Matched size';
      get().showToast(label);
    },

    cycleSelection: (reverse = false) => {
      const s = get();
      const nextId = getNextCycleSelectionId(s.nodes, s.selectedIds, reverse);
      if (!nextId) return;
      set({
        selectedIds: [nextId],
        editingNodeId: null,
        editingEdgeId: null,
        contextMenu: null,
      });
    },

    quickFlowSpawn: (sourceId, side) => {
      const s = get();
      const src = s.nodes.find((n) => n.id === sourceId);
      if (!src) return;
      const target = computeQuickFlowTarget(src, side, 88);
      const newNode: CanvasNode = {
        ...src,
        id: makeId(src.type),
        x: target.x,
        y: target.y,
        text: '',
        locked: false,
        groupId: undefined,
      };
      const newEdge: CanvasEdge = {
        id: makeId('edge'),
        fromNode: src.id,
        fromSide: side,
        toNode: newNode.id,
        toSide: target.oppositeSide,
        color: s.strokeColor,
        strokeWidth: 2.5,
        strokeStyle: 'solid',
        lineStyle: s.settings.defaultConnectorStyle,
        arrowHead: 'end',
      };
      get().pushHistory();
      set((st) => ({
        nodes: [...st.nodes, newNode],
        edges: [...st.edges, newEdge],
        selectedIds: [newNode.id],
        editingNodeId: newNode.id,
        editingEdgeId: null,
      }));
      scheduleSave();
    },

    copyStyleFromSelection: (activatePainter = false) => {
      const s = get();
      if (s.selectedIds.length === 0) return false;
      const id = s.selectedIds[0];
      const node = s.nodes.find((n) => n.id === id);
      if (node) {
        const style: CopiedStyle = {
          sourceKind: 'node',
          color: node.color,
          strokeColor: node.strokeColor,
          strokeWidth: node.strokeWidth,
          strokeStyle: node.strokeStyle,
          opacity: node.opacity,
          fontSize: node.fontSize,
          fontFamily: node.fontFamily,
          fontWeight: node.fontWeight,
          fontStyle: node.fontStyle,
          textDecoration: node.textDecoration,
          textColor: node.textColor,
          textAlign: node.textAlign,
          verticalAlign: node.verticalAlign,
          lineHeight: node.lineHeight,
          letterSpacing: node.letterSpacing,
          textCase: node.textCase,
          hasBackground: node.hasBackground,
          bgOpacity: node.bgOpacity,
          cornerRadius: node.cornerRadius,
        };
        set({ copiedStyle: style, formatPainterActive: activatePainter });
        get().showToast(activatePainter ? 'Click an item to apply style' : 'Style copied');
        return true;
      }
      const edge = s.edges.find((e) => e.id === id);
      if (edge) {
        const style: CopiedStyle = {
          sourceKind: 'edge',
          color: edge.color,
          strokeWidth: edge.strokeWidth,
          strokeStyle: edge.strokeStyle,
          lineStyle: edge.lineStyle,
          arrowHead: edge.arrowHead,
        };
        set({ copiedStyle: style, formatPainterActive: activatePainter });
        get().showToast(activatePainter ? 'Click a connector to apply style' : 'Connector style copied');
        return true;
      }
      return false;
    },

    applyCopiedStyleTo: (ids) => {
      const s = get();
      const style = s.copiedStyle;
      if (!style || ids.length === 0) return false;
      const idSet = new Set(ids);
      get().pushHistory();
      if (style.sourceKind === 'node') {
        set((st) => ({
          nodes: st.nodes.map((n) =>
            idSet.has(n.id) && !n.locked
              ? {
                  ...n,
                  color: style.color ?? n.color,
                  strokeColor: style.strokeColor ?? n.strokeColor,
                  strokeWidth: style.strokeWidth ?? n.strokeWidth,
                  strokeStyle: style.strokeStyle ?? n.strokeStyle,
                  opacity: style.opacity ?? n.opacity,
                  fontSize: style.fontSize ?? n.fontSize,
                  fontFamily: style.fontFamily ?? n.fontFamily,
                  fontWeight: style.fontWeight ?? n.fontWeight,
                  fontStyle: style.fontStyle ?? n.fontStyle,
                  textDecoration: style.textDecoration ?? n.textDecoration,
                  textColor: style.textColor ?? n.textColor,
                  textAlign: style.textAlign ?? n.textAlign,
                  verticalAlign: style.verticalAlign ?? n.verticalAlign,
                  lineHeight: style.lineHeight ?? n.lineHeight,
                  letterSpacing: style.letterSpacing ?? n.letterSpacing,
                  textCase: style.textCase ?? n.textCase,
                  hasBackground: style.hasBackground ?? n.hasBackground,
                  bgOpacity: style.bgOpacity ?? n.bgOpacity,
                  cornerRadius: style.cornerRadius ?? n.cornerRadius,
                }
              : n,
          ),
          formatPainterActive: false,
        }));
      } else {
        set((st) => ({
          edges: st.edges.map((e) =>
            idSet.has(e.id) && !e.locked
              ? {
                  ...e,
                  color: style.color ?? e.color,
                  strokeWidth: style.strokeWidth ?? e.strokeWidth,
                  strokeStyle: style.strokeStyle ?? e.strokeStyle,
                  lineStyle: style.lineStyle ?? e.lineStyle,
                  arrowHead: style.arrowHead ?? e.arrowHead,
                }
              : e,
          ),
          formatPainterActive: false,
        }));
      }
      scheduleSave();
      if (ids.length > 0) get().pulseNode(ids[0]);
      get().showToast('Style applied');
      return true;
    },

    setFormatPainterActive: (formatPainterActive) => set({ formatPainterActive }),

    recordAltDragOrigin: (ids, dx, dy) => {
      const first = get().nodes.find((n) => ids.includes(n.id));
      if (!first) return;
      set({
        powerDupOrigin: {
          ids,
          baseX: first.x,
          baseY: first.y,
          dx,
          dy,
        },
      });
    },

    bringSelectedForward: () => {
      const idSet = new Set(get().selectedIds);
      if (idSet.size === 0) return;
      const { nodes, strokes } = get();
      const nextNodes = [...nodes];
      const nextStrokes = [...strokes];
      let moved = false;
      for (let i = nextNodes.length - 2; i >= 0; i--) {
        if (idSet.has(nextNodes[i].id) && !idSet.has(nextNodes[i + 1].id)) {
          [nextNodes[i], nextNodes[i + 1]] = [nextNodes[i + 1], nextNodes[i]];
          moved = true;
        }
      }
      for (let i = nextStrokes.length - 2; i >= 0; i--) {
        if (idSet.has(nextStrokes[i].id) && !idSet.has(nextStrokes[i + 1].id)) {
          [nextStrokes[i], nextStrokes[i + 1]] = [nextStrokes[i + 1], nextStrokes[i]];
          moved = true;
        }
      }
      if (!moved) return;
      get().pushHistory();
      set({ nodes: nextNodes, strokes: nextStrokes });
      scheduleSave();
    },

    sendSelectedBackward: () => {
      const idSet = new Set(get().selectedIds);
      if (idSet.size === 0) return;
      const { nodes, strokes } = get();
      const nextNodes = [...nodes];
      const nextStrokes = [...strokes];
      let moved = false;
      for (let i = 1; i < nextNodes.length; i++) {
        if (idSet.has(nextNodes[i].id) && !idSet.has(nextNodes[i - 1].id)) {
          [nextNodes[i], nextNodes[i - 1]] = [nextNodes[i - 1], nextNodes[i]];
          moved = true;
        }
      }
      for (let i = 1; i < nextStrokes.length; i++) {
        if (idSet.has(nextStrokes[i].id) && !idSet.has(nextStrokes[i - 1].id)) {
          [nextStrokes[i], nextStrokes[i - 1]] = [nextStrokes[i - 1], nextStrokes[i]];
          moved = true;
        }
      }
      if (!moved) return;
      get().pushHistory();
      set({ nodes: nextNodes, strokes: nextStrokes });
      scheduleSave();
    },

    bringSelectedToFront: () => {
      const idSet = new Set(get().selectedIds);
      if (idSet.size === 0) return;
      const { nodes, strokes } = get();
      const nextNodes = [
        ...nodes.filter((n) => !idSet.has(n.id)),
        ...nodes.filter((n) => idSet.has(n.id)),
      ];
      const nextStrokes = [
        ...strokes.filter((st) => !idSet.has(st.id)),
        ...strokes.filter((st) => idSet.has(st.id)),
      ];
      const changed =
        nextNodes.some((n, i) => n.id !== nodes[i].id) ||
        nextStrokes.some((st, i) => st.id !== strokes[i].id);
      if (!changed) return;
      get().pushHistory();
      set({ nodes: nextNodes, strokes: nextStrokes });
      scheduleSave();
    },

    sendSelectedToBack: () => {
      const idSet = new Set(get().selectedIds);
      if (idSet.size === 0) return;
      const { nodes, strokes } = get();
      const nextNodes = [
        ...nodes.filter((n) => idSet.has(n.id)),
        ...nodes.filter((n) => !idSet.has(n.id)),
      ];
      const nextStrokes = [
        ...strokes.filter((st) => idSet.has(st.id)),
        ...strokes.filter((st) => !idSet.has(st.id)),
      ];
      const changed =
        nextNodes.some((n, i) => n.id !== nodes[i].id) ||
        nextStrokes.some((st, i) => st.id !== strokes[i].id);
      if (!changed) return;
      get().pushHistory();
      set({ nodes: nextNodes, strokes: nextStrokes });
      scheduleSave();
    },

    flipSelected: (axis) => {
      const s = get();
      if (s.selectedIds.length === 0) return;
      const res = flipSelectionItems(s.nodes, s.strokes, s.edges, s.selectedIds, axis);
      if (!res.changed) {
        get().showToast('Locked items cannot be flipped');
        return;
      }
      get().pushHistory();
      set({ nodes: res.nodes, strokes: res.strokes, edges: res.edges });
      scheduleSave();
      get().showToast(axis === 'horizontal' ? 'Flipped horizontally' : 'Flipped vertically');
    },

    convertSelectedShapes: (kind) => {
      if (!SWAPPABLE_SHAPE_KINDS.includes(kind)) return;
      const s = get();
      if (s.selectedIds.length === 0) return;
      const idSet = new Set(s.selectedIds);
      const swappableSet = new Set<string>(SWAPPABLE_SHAPE_KINDS);
      let changed = 0;
      const nextNodes = s.nodes.map((n) => {
        if (!idSet.has(n.id) || n.locked || !swappableSet.has(n.type) || n.type === kind) {
          return n;
        }
        changed++;
        return { ...n, type: kind };
      });
      if (changed === 0) return;
      get().pushHistory();
      set({ nodes: nextNodes });
      scheduleSave();
    },

    toggleLockSelected: () => {
      const idSet = new Set(get().selectedIds);
      if (idSet.size === 0) return;
      const s = get();
      const anyUnlocked =
        s.nodes.some((n) => idSet.has(n.id) && !n.locked) ||
        s.strokes.some((st) => idSet.has(st.id) && !st.locked) ||
        s.edges.some((e) => idSet.has(e.id) && !e.locked);
      const nextLock = anyUnlocked;
      get().pushHistory();
      set((st) => ({
        nodes: st.nodes.map((n) => (idSet.has(n.id) ? { ...n, locked: nextLock } : n)),
        strokes: st.strokes.map((k) => (idSet.has(k.id) ? { ...k, locked: nextLock } : k)),
        edges: st.edges.map((e) => (idSet.has(e.id) ? { ...e, locked: nextLock } : e)),
      }));
      scheduleSave();
    },

    deleteSelected: () => {
      const { selectedIds, nodes } = get();
      if (selectedIds.length === 0) return;
      const idSet = new Set(selectedIds);
      const deletedNodeIds = new Set(
        nodes.filter((n) => idSet.has(n.id) && !n.locked).map((n) => n.id),
      );
      const s0 = get();
      const removedCount =
        deletedNodeIds.size +
        s0.edges.filter((e) => idSet.has(e.id) && !e.locked).length +
        s0.strokes.filter((st) => idSet.has(st.id) && !st.locked).length;
      if (removedCount === 0) {
        get().showToast('Locked items cannot be deleted');
        return;
      }
      get().pushHistory();
      const undoMarker = get().past[get().past.length - 1];
      set((s) => ({
        nodes: s.nodes.filter((n) => !deletedNodeIds.has(n.id)),
        edges: s.edges.filter(
          (e) =>
            (!idSet.has(e.id) || e.locked) &&
            (!e.fromNode || !deletedNodeIds.has(e.fromNode)) &&
            (!e.toNode || !deletedNodeIds.has(e.toNode)),
        ),
        strokes: s.strokes.filter((st) => !idSet.has(st.id) || st.locked),
        selectedIds: [],
        editingNodeId: null,
        editingEdgeId: null,
        croppingNodeId: null,
        powerDupOrigin: null,
      }));
      scheduleSave();
      get().showToast(`Deleted ${removedCount} item${removedCount === 1 ? '' : 's'}`, {
        label: 'Undo',
        run: () => {
          const st = get();
          if (st.past[st.past.length - 1] === undoMarker) st.undo();
        },
      });
    },

    duplicateSelected: () => {
      const s = get();
      const idSet = new Set(s.selectedIds);
      const subtree = collectSectionSubtree(s.selectedIds, s.nodes, s.edges);
      const selNodes = s.nodes.filter((n) => subtree.nodeIds.has(n.id));
      const selStrokes = s.strokes.filter((st) => idSet.has(st.id));
      const selEdges = s.edges.filter((e) => subtree.edgeIds.has(e.id));
      if (selNodes.length === 0 && selStrokes.length === 0 && selEdges.length === 0) return;

      // Power Duplicate: reuse user's exact (dx, dy) if they moved/nudged since last duplicate
      let dx = 28;
      let dy = 28;
      const chain = s.powerDupOrigin;
      if (
        chain &&
        selNodes.length > 0 &&
        s.selectedIds.length === chain.ids.length &&
        s.selectedIds.every((id) => chain.ids.includes(id))
      ) {
        const movedDx = selNodes[0].x - chain.baseX;
        const movedDy = selNodes[0].y - chain.baseY;
        if (Math.abs(movedDx) > 1 || Math.abs(movedDy) > 1) {
          dx = movedDx;
          dy = movedDy;
        } else {
          dx = chain.dx;
          dy = chain.dy;
        }
      }

      const cloned = cloneClipboardItems(
        {
          nodes: selNodes.map((n) => ({ ...n })),
          edges: selEdges.map((e) => ({ ...e })),
          strokes: selStrokes.map((st) => ({ ...st, points: [...st.points] })),
        },
        null,
        { x: dx, y: dy },
        makeId,
      );
      if (cloned.newIds.length === 0) return;

      get().pushHistory();
      const firstClone = cloned.nodes[0];
      set((st) => ({
        nodes: [...st.nodes, ...cloned.nodes],
        edges: [...st.edges, ...cloned.edges],
        strokes: [...st.strokes, ...cloned.strokes],
        selectedIds: cloned.newIds,
        powerDupOrigin: firstClone
          ? { ids: cloned.newIds, baseX: firstClone.x, baseY: firstClone.y, dx, dy }
          : null,
      }));
      scheduleSave();
    },

    flushSaveNow() {
      clearSaveTimer();
      if (saving) return saving;
      if (!get().activeBoardId || get().saveStatus === 'saved') return Promise.resolve(true);

      saving = (async () => {
        while (true) {
          const s = get();
          if (!s.activeBoardId || s.saveStatus === 'saved') return true;
          const revision = saveRevision;
          clearSaveTimer();
          try {
            await ipc.saveBoard(s.activeBoardId, serializeBoard(s));
          } catch (err) {
            if (get().activeBoardId !== s.activeBoardId) continue;
            if (isSaveConflict(err)) {
              try {
                // Another writer won: load its version and keep the local edits in undo history.
                const raw = await ipc.loadBoard(s.activeBoardId);
                const data = parseBoard(raw);
                if (get().activeBoardId !== s.activeBoardId) continue;
                const local = cloneSnapshot(get());
                set({
                  ...data,
                  saveStatus: 'saved',
                  past: [...get().past.slice(-(MAX_HISTORY - 1)), local],
                  future: [],
                  pendingExternalReload: false,
                  editingNodeId: null,
                  editingEdgeId: null,
                  croppingNodeId: null,
                  selectedIds: [],
                });
                void get().checkBoardPaths();
                get().showToast(
                  'Board changed on disk. Loaded the newer file — undo restores your edits.',
                );
                return false;
              } catch {
                // Reload failed too; surface the save error below.
              }
            }
            set({ saveStatus: 'error' });
            get().showToast(`Save failed: ${String(err)}`);
            return false;
          }
          if (get().activeBoardId === s.activeBoardId && revision === saveRevision) {
            set({ saveStatus: 'saved' });
          }
        }
      })().finally(() => { saving = null; });
      return saving;
    },
  };
});
