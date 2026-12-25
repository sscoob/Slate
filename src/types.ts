export type Tool =
  | 'select'
  | 'shapes'
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'text'
  | 'arrow'
  | 'laser';

export type ShapeKind =
  | 'rect'
  | 'rounded-rect'
  | 'circle'
  | 'triangle'
  | 'diamond'
  | 'sticky'
  | 'pill'
  | 'star'
  | 'callout'
  | 'line'
  | 'section';

export const SHAPE_KINDS: ShapeKind[] = [
  'rect',
  'rounded-rect',
  'circle',
  'triangle',
  'diamond',
  'sticky',
  'pill',
  'star',
  'callout',
  'line',
  'section',
];

export type NodeType = ShapeKind | 'text' | 'file' | 'link' | 'image' | 'board' | 'app';

export function isShapeType(t: NodeType): t is ShapeKind {
  return (SHAPE_KINDS as string[]).includes(t);
}

export type FontFamilyKey = 'sans' | 'serif' | 'mono' | 'hand';

export const FONT_FAMILIES: Record<FontFamilyKey, { label: string; css: string }> = {
  sans: { label: 'Sans', css: 'Segoe UI, Inter, system-ui, sans-serif' },
  serif: { label: 'Serif', css: 'Georgia, Cambria, "Times New Roman", serif' },
  mono: { label: 'Mono', css: '"Cascadia Code", Consolas, monospace' },
  hand: { label: 'Casual', css: '"Segoe Print", "Comic Sans MS", cursive' },
};

export function isFontFamilyKey(v: unknown): v is FontFamilyKey {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(FONT_FAMILIES, v);
}

/** CSS font stack for a node's font; unknown keys (hand-edited files) fall back to Sans. */
export function fontCss(family?: string): string {
  return FONT_FAMILIES[isFontFamilyKey(family) ? family : 'sans'].css;
}

export interface CanvasNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  locked?: boolean;
  groupId?: string;

  // Fill & border styling
  color?: string;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: 'solid' | 'dashed';
  opacity?: number;

  // Text & rich formatting
  text?: string;
  fontSize?: number;
  fontFamily?: FontFamilyKey;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  textDecoration?: '' | 'underline' | 'line-through' | 'underline line-through';
  textColor?: string;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  lineHeight?: number;
  letterSpacing?: number;
  textCase?: 'normal' | 'upper' | 'title';
  hasBackground?: boolean;
  bgOpacity?: number;
  cardScale?: number;

  // Image corner radius & non-destructive crop (0..1 fractions)
  cornerRadius?: number;
  cropX?: number;
  cropY?: number;
  cropWidth?: number;
  cropHeight?: number;

  // JSON Canvas / file / link / board / app fields
  file?: string;
  sourcePath?: string;
  url?: string;
  label?: string;
  isDir?: boolean;
  extension?: string;
  boardTarget?: string;
  appPath?: string;
  iconFile?: string;
  appStyle?: 'tile' | 'card';
}

export type AnchorSide = 'top' | 'right' | 'bottom' | 'left' | 'auto';
export type EdgeLineStyle = 'straight' | 'curved' | 'elbow';
export type ArrowHeadMode = 'none' | 'end' | 'both';

export interface CanvasEdge {
  id: string;
  fromNode?: string;
  fromSide?: AnchorSide;
  toNode?: string;
  toSide?: AnchorSide;
  fromPoint?: [number, number];
  toPoint?: [number, number];
  color?: string;
  strokeWidth?: number;
  strokeStyle?: 'solid' | 'dashed';
  lineStyle?: EdgeLineStyle;
  arrowHead?: ArrowHeadMode;
  bendOffset?: [number, number];
  label?: string;
  locked?: boolean;
  groupId?: string;
}

export interface Stroke {
  id: string;
  tool: 'pen' | 'highlighter';
  // When x & y are defined, points are local relative to (x, y)
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  points: number[];
  color: string;
  strokeWidth: number;
  opacity: number;
  locked?: boolean;
  groupId?: string;
}

export interface ClipboardPayload {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  strokes: Stroke[];
}

export type AlignMode = 'left' | 'center-h' | 'right' | 'top' | 'center-v' | 'bottom';

export interface CopiedStyle {
  sourceKind: 'node' | 'edge';
  color?: string;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: 'solid' | 'dashed';
  opacity?: number;
  fontSize?: number;
  fontFamily?: FontFamilyKey;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  textDecoration?: '' | 'underline' | 'line-through' | 'underline line-through';
  textColor?: string;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  lineHeight?: number;
  letterSpacing?: number;
  textCase?: 'normal' | 'upper' | 'title';
  hasBackground?: boolean;
  bgOpacity?: number;
  cornerRadius?: number;
  lineStyle?: EdgeLineStyle;
  arrowHead?: ArrowHeadMode;
}

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export interface BoardDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  slate?: {
    strokes?: Stroke[];
    viewport?: Viewport;
  };
}

export interface BoardMeta {
  id: string;
  name: string;
  path: string;
  updatedAt: number;
}

export interface SearchHit {
  boardId: string;
  boardName: string;
  snippet: string;
}

export interface SavedAsset {
  relativePath: string;
  absolutePath: string;
  name: string;
  sourcePath?: string;
}

export interface LocalPathInfo {
  path: string;
  name: string;
  isDir: boolean;
  extension: string;
  isImage: boolean;
}

export interface InstalledAppInfo {
  name: string;
  path: string;
}

export interface StorageStats {
  boardCount: number;
  assetCount: number;
  assetBytes: number;
}

export interface CleanupResult {
  removedCount: number;
  freedBytes: number;
}

export interface BoardBackupMeta {
  fileName: string;
  timestampMs: number;
  sizeBytes: number;
}

export interface WindowSessionState {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

export type ActionId =
  | 'toolSelect'
  | 'toolShapes'
  | 'toolPen'
  | 'toolHighlighter'
  | 'toolEraser'
  | 'toolText'
  | 'toolArrow'
  | 'toolLaser'
  | 'insertImage'
  | 'insertFile'
  | 'insertFolder'
  | 'insertApp'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'copyStyle'
  | 'pasteStyle'
  | 'copyAsPng'
  | 'selectAll'
  | 'undo'
  | 'redo'
  | 'duplicate'
  | 'delete'
  | 'group'
  | 'ungroup'
  | 'bringForward'
  | 'sendBackward'
  | 'bringToFront'
  | 'sendToBack'
  | 'flipHorizontal'
  | 'flipVertical'
  | 'toggleLock'
  | 'toggleGrid'
  | 'resetView'
  | 'zoomFitAll'
  | 'zoomFitSelection'
  | 'zoomIn'
  | 'zoomOut'
  | 'toggleSidebar'
  | 'toggleZenMode'
  | 'startPresentation'
  | 'openSettings'
  | 'commandPalette'
  | 'findInBoard'
  | 'showShortcuts'
  | 'newBoard'
  | 'previousBoard';

export type MatchSizeMode = 'width' | 'height' | 'both';

export type NavigationMode = 'auto' | 'trackpad' | 'mouse';

export interface SlateSettings {
  keybindings: Record<ActionId, string>;
  navigationMode: NavigationMode;
  emptyDragMode: 'pan' | 'marquee';
  zoomSpeed: number;
  invertZoom: boolean;
  snapToObjects: boolean;
  snapToGrid: boolean;
  magicInkSnap?: boolean;
  showTextHoverOutline: boolean;
  gridStyle: 'dots' | 'lines' | 'off';
  gridSpacing: number;
  defaultConnectorStyle: EdgeLineStyle;
  accentColor: string;
  canvasBg: string;
  uiTheme?: 'dark' | 'light';
  uiScale: number;
  reducedMotion: boolean;
  showToolbarKeybinds: boolean;
  defaultPenColor: string;
  defaultPenWidth: number;
  defaultHighlighterColor: string;
  defaultShapeFill: string;
  defaultShapeStroke: string;
  defaultTextColor: string;
  autosaveDebounceMs: number;
  pinnedBoards?: string[];
  recentColors?: string[];
  lastBoardId?: string;
  windowState?: WindowSessionState;
}

export const DEFAULT_KEYBINDINGS: Record<ActionId, string> = {
  toolSelect: 'v',
  toolShapes: 's',
  toolPen: 'p',
  toolHighlighter: 'm',
  toolEraser: 'e',
  toolText: 't',
  toolArrow: 'a',
  toolLaser: 'l',
  insertImage: 'ctrl+shift+i',
  insertFile: 'ctrl+shift+f',
  insertFolder: 'ctrl+shift+o',
  insertApp: 'ctrl+shift+a',
  copy: 'ctrl+c',
  cut: 'ctrl+x',
  paste: 'ctrl+v',
  copyStyle: 'ctrl+alt+c',
  pasteStyle: 'ctrl+alt+v',
  copyAsPng: 'ctrl+shift+c',
  selectAll: 'ctrl+a',
  undo: 'ctrl+z',
  redo: 'ctrl+y',
  duplicate: 'ctrl+d',
  delete: 'delete',
  group: 'ctrl+g',
  ungroup: 'ctrl+shift+g',
  bringForward: 'ctrl+]',
  sendBackward: 'ctrl+[',
  bringToFront: 'ctrl+shift+]',
  sendToBack: 'ctrl+shift+[',
  flipHorizontal: 'shift+h',
  flipVertical: 'shift+v',
  toggleLock: 'ctrl+l',
  toggleGrid: 'g',
  resetView: 'ctrl+0',
  zoomFitAll: 'shift+1',
  zoomFitSelection: 'shift+2',
  zoomIn: 'ctrl+=',
  zoomOut: 'ctrl+-',
  toggleSidebar: 'ctrl+b',
  toggleZenMode: 'ctrl+\\',
  startPresentation: 'f5',
  openSettings: 'ctrl+,',
  commandPalette: 'ctrl+k',
  findInBoard: 'ctrl+f',
  showShortcuts: 'shift+/',
  newBoard: 'ctrl+n',
  previousBoard: 'ctrl+e',
};

export const DEFAULT_SETTINGS: SlateSettings = {
  keybindings: { ...DEFAULT_KEYBINDINGS },
  navigationMode: 'auto',
  emptyDragMode: 'pan',
  zoomSpeed: 1.0,
  invertZoom: false,
  snapToObjects: true,
  snapToGrid: false,
  magicInkSnap: true,
  showTextHoverOutline: true,
  gridStyle: 'dots',
  gridSpacing: 28,
  defaultConnectorStyle: 'straight',
  accentColor: '#38bdf8',
  canvasBg: '#0f1115',
  uiScale: 1.0,
  reducedMotion: false,
  showToolbarKeybinds: true,
  defaultPenColor: '#f4f4f5',
  defaultPenWidth: 4,
  defaultHighlighterColor: '#fbbf24',
  defaultShapeFill: '#1b1f27',
  defaultShapeStroke: '#60a5fa',
  defaultTextColor: '#f1f5f9',
  autosaveDebounceMs: 600,
  pinnedBoards: [],
  recentColors: [],
};

export const STROKE_COLORS = [
  '#f4f4f5',
  '#60a5fa',
  '#34d399',
  '#fbbf24',
  '#f87171',
  '#c084fc',
  '#fb923c',
  '#94a3b8',
];

export const FILL_COLORS = [
  'transparent',
  '#1b1f27',
  '#1e293b',
  '#1b2e26',
  '#312718',
  '#311d24',
  '#271e35',
  '#f1f5f9',
];

export const STROKE_WIDTHS = [2, 4, 8, 14];
export const FONT_SIZES = [12, 15, 18, 24, 32, 48];
