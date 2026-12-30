import { flushSync } from 'react-dom';
import { dataUrlToBlob } from '../imageData';
import { revealFileLabel, isMacOS, effectiveMouseButton } from '../platform.ts';
import {
  classifyWheelEvent,
  computeTwoFingerTouchTransform,
  createWheelClassifierState,
  type TouchPoint,
} from '../trackpad.ts';
import {
  appendSmoothedPoint,
  finalizeStrokePoints,
  traceSmoothStrokePath,
} from '../strokeSmoothing.ts';
import { recognizeDrawnShape, type RecognizedShape } from '../shapeRecognizer.ts';
import { BOARD_TEMPLATES, type BoardTemplateId } from '../templates';
import { GitBranch, Kanban, Network, Presentation, Scale } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Konva from 'konva';
import { useCanvasMotion, skipSpawnFx, suppressSpawnFx } from '../canvasMotion';
import { motionReduced } from '../motion';
import {
  Arrow,
  Circle as KonvaCircle,
  Group,
  Image as KonvaImage,
  Layer,
  Line,
  Rect,
  Shape,
  Stage,
  Text,
} from 'react-konva';
import {
  applyTextCase,
  formatAutoListPrefix,
  formatKeybinding,
  collectSectionSubtree,
  collectSectionSubtreeWithStrokes,
  computeAdaptiveGrid,
  computeAlignmentGuides,
  computeAppCardLayout,
  computeAppTileLayout,
  computeBoundsForItems,
  computeDistanceMeasurements,
  spacingMeasurement,
  STICKY_STYLE,
  computeEdgeGeometry,
  computeSpacingGuides,
  computeViewportWorldBox,
  constrainStraightLinePoint,
  extractFirstUrl,
  filterVisibleBoardItems,
  findMagneticAnchor,
  getNodeAnchors,
  getRotatedAABB,
  getSectionChildren,
  getStrokeBounds,
  localToWorld,
  measureTightTextHeight,
  pointNearStroke,
  rectsIntersect,
  shouldAllowEmptyCanvasDblClick,
  toggleChecklistLine,
  worldToLocal,
  type AlignmentGuide,
  type ComputedEdge,
  type RectBox,
  type SpacingGuide,
} from '../geometry';
import { ipc } from '../ipc';
import { makeId, registerStageExporter, selectFindMatches, useSlateStore } from '../store';
import {
  fontCss,
  isShapeType,
  type AnchorSide,
  type CanvasEdge,
  type CanvasNode,
  type ShapeKind,
  type Stroke,
} from '../types';
import { SelectionOverlay } from './SelectionOverlay';
import { ShapeRenderer } from './ShapeRenderer';
import { TransformOverlay } from './TransformOverlay';

function computeKonvaPixelRatio(): number {
  if (typeof window === 'undefined') return 1;
  return Math.min(2, Math.max(1, window.devicePixelRatio || 1));
}

// Match native display DPR (capped at 2x) instead of forcing 2x on 100%/125% displays (cuts fill-rate & VRAM 2.5x–4x)
Konva.hitOnDragEnabled = false;
if (typeof window !== 'undefined') {
  Konva.pixelRatio = computeKonvaPixelRatio();
}

export interface CachedImage {
  source: HTMLImageElement | ImageBitmap;
  width: number;
  height: number;
}

const MAX_IMAGE_CACHE = 160;
const MAX_DISPLAY_IMAGE_DIM = 1280;
const MAX_CONCURRENT_IMAGE_LOADS = 6;
const loadedImageCache = new Map<string, CachedImage>();
const inflightImageLoads = new Map<string, Promise<CachedImage>>();
let activeImageLoads = 0;
const imageLoadQueue: Array<() => void> = [];

function runImageTask<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeImageLoads++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeImageLoads--;
          const next = imageLoadQueue.shift();
          if (next) next();
        });
    };
    if (activeImageLoads < MAX_CONCURRENT_IMAGE_LOADS) start();
    else imageLoadQueue.push(start);
  });
}

function mimeFromAssetPath(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'svg') return 'image/svg+xml';
  return 'image/png';
}

function touchImageCache(key: string, img: CachedImage) {
  loadedImageCache.delete(key);
  loadedImageCache.set(key, img);
  while (loadedImageCache.size > MAX_IMAGE_CACHE) {
    const oldestKey = loadedImageCache.keys().next().value;
    if (!oldestKey) break;
    loadedImageCache.delete(oldestKey);
  }
}

export function evictUnusedBoardImages(activePaths: Set<string>) {
  for (const [key, entry] of loadedImageCache.entries()) {
    if (!activePaths.has(key)) {
      loadedImageCache.delete(key);
      if ('close' in entry.source && typeof entry.source.close === 'function') {
        try { entry.source.close(); } catch { /* ignore already-closed */ }
      }
    }
  }
}

let fastCursorWorld: { x: number; y: number } | null = null;
export function getLastCursorWorld(): { x: number; y: number } | null {
  return fastCursorWorld;
}

async function fetchImageBlob(path: string): Promise<Blob> {
  // Prefer zero-Base64 binary IPC (avoids 33% bloat, JSON escaping, and main-thread atob/charCodeAt loops).
  try {
    const raw: unknown = await ipc.readImageBytes(path);
    if (raw instanceof ArrayBuffer && raw.byteLength > 0) {
      return new Blob([raw], { type: mimeFromAssetPath(path) });
    }
    if (raw instanceof Uint8Array && raw.byteLength > 0) {
      return new Blob([raw.slice().buffer], { type: mimeFromAssetPath(path) });
    }
  } catch {
    // Fall back to base64 data URL (e.g. legacy mock harnesses)
  }
  return dataUrlToBlob(await ipc.readImageDataUrl(path));
}

async function decodeImageElement(blob: Blob): Promise<CachedImage> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadBoardImage(path: string, fullRes = false): Promise<CachedImage> {
  if (!fullRes) {
    const cached = loadedImageCache.get(path);
    if (cached) return cached;
    const inflight = inflightImageLoads.get(path);
    if (inflight) return inflight;
  }

  const task = runImageTask(async () => {
    const blob = await fetchImageBlob(path);
    const isSvg = path.toLowerCase().endsWith('.svg');
    if (!fullRes && !isSvg && typeof createImageBitmap === 'function') {
      try {
        const rawBmp = await createImageBitmap(blob);
        const maxSide = Math.max(rawBmp.width, rawBmp.height);
        if (maxSide > MAX_DISPLAY_IMAGE_DIM) {
          const ratio = MAX_DISPLAY_IMAGE_DIM / maxSide;
          const rw = Math.max(1, Math.round(rawBmp.width * ratio));
          const rh = Math.max(1, Math.round(rawBmp.height * ratio));
          try {
            const scaled = await createImageBitmap(rawBmp, {
              resizeWidth: rw,
              resizeHeight: rh,
              resizeQuality: 'medium',
            });
            rawBmp.close();
            const entry: CachedImage = { source: scaled, width: scaled.width, height: scaled.height };
            touchImageCache(path, entry);
            return entry;
          } catch {
            // Fall through and use rawBmp if resize option isn't supported
          }
        }
        const entry: CachedImage = { source: rawBmp, width: rawBmp.width, height: rawBmp.height };
        touchImageCache(path, entry);
        return entry;
      } catch {
        // Fallback to HTMLImageElement decode
      }
    }
    const entry = await decodeImageElement(blob);
    if (!fullRes) touchImageCache(path, entry);
    return entry;
  });

  if (!fullRes) {
    inflightImageLoads.set(path, task);
    task.finally(() => {
      if (inflightImageLoads.get(path) === task) inflightImageLoads.delete(path);
    }).catch(() => {});
  }
  return task;
}

type ExportImages = Map<string, CachedImage | null>;

function useBoardImage(path?: string, exportImages?: ExportImages | null) {
  const [loaded, setLoaded] = useState<{ path: string; img: CachedImage | null } | null>(null);
  useEffect(() => {
    if (!path || exportImages?.has(path)) return;
    if (loadedImageCache.has(path)) return;
    let current = true;
    loadBoardImage(path).then(
      (img) => { if (current) setLoaded({ path, img }); },
      () => { if (current) setLoaded({ path, img: null }); },
    );
    return () => { current = false; };
  }, [path, exportImages]);
  if (path && exportImages?.has(path)) {
    const img = exportImages.get(path);
    return { img, failed: !img };
  }
  const result = loaded && loaded.path === path ? loaded : null;
  return { img: result?.img || (path && loadedImageCache.get(path)) || null, failed: result?.img === null };
}

function fileBadge(node: CanvasNode): { tag: string; accent: string } {
  if (node.isDir) return { tag: 'FOLDER', accent: '#fbbf24' };
  const ext = (node.extension || '').toLowerCase();
  if (['pdf'].includes(ext)) return { tag: 'PDF', accent: '#f87171' };
  if (['doc', 'docx', 'txt', 'md', 'rtf'].includes(ext))
    return { tag: ext.toUpperCase(), accent: '#60a5fa' };
  if (['xls', 'xlsx', 'csv'].includes(ext))
    return { tag: ext.toUpperCase(), accent: '#34d399' };
  if (['ts', 'tsx', 'js', 'jsx', 'rs', 'py', 'json', 'html', 'css'].includes(ext))
    return { tag: ext.toUpperCase(), accent: '#c084fc' };
  if (['zip', '7z', 'rar', 'tar', 'gz'].includes(ext))
    return { tag: ext.toUpperCase(), accent: '#fb923c' };
  return { tag: ext ? ext.toUpperCase().slice(0, 5) : 'FILE', accent: '#94a3b8' };
}

const DASH_PATTERN = [8, 6];

// Fast hit-area rect for invisible plain-text & loaded-image containers: skips scene fill/stroke
// while still unconditionally painting the shape's colorKey onto Konva's hit canvas.
function rectHitFunc(ctx: Konva.Context, shape: Konva.Shape) {
  ctx.beginPath();
  ctx.rect(0, 0, shape.width(), shape.height());
  ctx.fillStyle = shape.colorKey;
  ctx.fill();
}

// Fast polyline path for hit-canvas testing (indistinguishable inside the 18px hit stroke, ~3x faster than Bezier).
function traceStrokeHitPolyline(ctx: Konva.Context, points: number[]) {
  const len = points.length;
  if (len < 2) return;
  ctx.moveTo(points[0], points[1]);
  if (len === 2) {
    ctx.lineTo(points[0] + 0.01, points[1]);
    return;
  }
  for (let i = 2; i < len; i += 2) {
    ctx.lineTo(points[i], points[i + 1]);
  }
}

interface MemoStrokeShapeProps {
  points: number[];
  stroke: string;
  strokeWidth: number;
  opacity: number;
  hitStrokeWidth: number;
}

const MemoStrokeShape: React.FC<MemoStrokeShapeProps> = React.memo(({
  points,
  stroke,
  strokeWidth,
  opacity,
  hitStrokeWidth,
}) => {
  const sceneFunc = useCallback(
    (ctx: Konva.Context, shape: Konva.Shape) => {
      ctx.beginPath();
      traceSmoothStrokePath(ctx, points);
      ctx.strokeShape(shape);
    },
    [points],
  );
  const hitFunc = useCallback(
    (ctx: Konva.Context, shape: Konva.Shape) => {
      ctx.beginPath();
      traceStrokeHitPolyline(ctx, points);
      ctx.strokeShape(shape);
    },
    [points],
  );
  return (
    <Shape
      sceneFunc={sceneFunc}
      hitFunc={hitFunc}
      stroke={stroke}
      strokeWidth={strokeWidth}
      opacity={opacity}
      lineCap="round"
      lineJoin="round"
      hitStrokeWidth={hitStrokeWidth}
      perfectDrawEnabled={false}
      shadowForStrokeEnabled={false}
    />
  );
});

const ImageNodeView: React.FC<{ node: CanvasNode; isSelected: boolean; accentColor: string; exportImages: ExportImages | null }> = React.memo(({
  node,
  isSelected,
  accentColor, exportImages,
}) => {
  const { img, failed } = useBoardImage(node.file, exportImages);
  const rad = node.cornerRadius ?? 8;
  const crop =
    img &&
    (node.cropX !== undefined ||
      node.cropY !== undefined ||
      node.cropWidth !== undefined ||
      node.cropHeight !== undefined)
      ? {
          x: Math.round((node.cropX ?? 0) * img.width),
          y: Math.round((node.cropY ?? 0) * img.height),
          width: Math.max(1, Math.round((node.cropWidth ?? 1) * img.width)),
          height: Math.max(1, Math.round((node.cropHeight ?? 1) * img.height)),
        }
      : undefined;

  return (
    <>
      <Rect
        width={node.width}
        height={node.height}
        fill="#161922"
        fillEnabled={!img}
        stroke={isSelected ? accentColor : '#2d3342'}
        strokeWidth={isSelected ? 2 : 1}
        cornerRadius={rad}
        hitFunc={rectHitFunc}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
      />
      {img ? (
        <KonvaImage
          image={img.source as CanvasImageSource}
          x={node.flipX ? node.width : 0}
          y={node.flipY ? node.height : 0}
          scaleX={node.flipX ? -1 : 1}
          scaleY={node.flipY ? -1 : 1}
          width={node.width}
          height={node.height}
          cornerRadius={rad}
          crop={crop}
          listening={false}
          perfectDrawEnabled={false}
        />
      ) : (
        <Text
          text={failed ? 'Image file missing' : 'Loading...'}
          width={node.width}
          height={node.height}
          align="center"
          verticalAlign="middle"
          fill={failed ? '#f87171' : '#64748b'}
          fontSize={13}
          listening={false}
          perfectDrawEnabled={false}
        />
      )}
    </>
  );
});

interface AppNodeViewProps {
  exportImages: ExportImages | null;
  node: CanvasNode;
  isSelected: boolean;
  isHovered: boolean;
  isEditing: boolean;
  accentColor: string;
  onLaunch: (node: CanvasNode) => void;
  onReveal: (node: CanvasNode) => void;
}

const AppNodeView: React.FC<AppNodeViewProps> = React.memo(({
  node,
  isSelected,
  isHovered,
  isEditing,
  accentColor,
  onLaunch,
  onReveal, exportImages,
}) => {
  const { img } = useBoardImage(node.iconFile, exportImages);
  const isCard = node.appStyle === 'card';
  const label = node.label || 'Application';

  if (isCard) {
    const L = computeAppCardLayout(node.width, node.height);
    return (
      <>
        <Rect
          width={node.width}
          height={node.height}
          fill={node.color && node.color !== 'transparent' ? node.color : '#171c26'}
          stroke={isSelected ? accentColor : isHovered ? '#475569' : '#334155'}
          strokeWidth={Math.max(1, (isSelected ? 2 : 1.2) * L.scale)}
          cornerRadius={L.cornerRadius}
          perfectDrawEnabled={false}
          shadowForStrokeEnabled={false}
        />
        {img ? (
          <KonvaImage
            image={img.source as CanvasImageSource}
            x={L.iconX}
            y={L.iconY}
            width={L.iconSize}
            height={L.iconSize}
            listening={false}
            perfectDrawEnabled={false}
          />
        ) : (
          <Group x={L.iconX} y={L.iconY} listening={false}>
            <Rect width={L.iconSize} height={L.iconSize} fill="#1e293b" cornerRadius={L.iconRadius} perfectDrawEnabled={false} />
            <Text
              width={L.iconSize}
              height={L.iconSize}
              text={label.slice(0, 2).toUpperCase()}
              fill={accentColor}
              fontSize={L.fallbackFontSize}
              fontStyle="bold"
              align="center"
              verticalAlign="middle"
              perfectDrawEnabled={false}
            />
          </Group>
        )}
        {!isEditing && (
          <Text
            x={L.textX}
            y={L.titleY}
            width={L.textW}
            height={L.titleH}
            text={label}
            fill="#f8fafc"
            fontSize={L.titleFontSize}
            fontStyle="bold"
            ellipsis
            wrap="none"
            listening={false}
            perfectDrawEnabled={false}
          />
        )}
        <Text
          x={L.textX}
          y={L.pathY}
          width={L.textW}
          height={L.pathH}
          text={node.appPath || ''}
          fill="#94a3b8"
          fontSize={L.pathFontSize}
          ellipsis
          wrap="none"
          listening={false}
          perfectDrawEnabled={false}
        />
        <Group
          x={L.launchX}
          y={L.btnY}
          onClick={(e) => {
            e.cancelBubble = true;
            onLaunch(node);
          }}
        >
          <Rect width={L.launchW} height={L.btnH} fill="#0284c7" cornerRadius={L.btnRadius} perfectDrawEnabled={false} />
          <Text
            width={L.launchW}
            height={L.btnH}
            text="Launch"
            fill="#ffffff"
            fontSize={L.btnFontSize}
            fontStyle="bold"
            align="center"
            verticalAlign="middle"
            ellipsis
            wrap="none"
            listening={false}
            perfectDrawEnabled={false}
          />
        </Group>
        <Group
          x={L.revX}
          y={L.btnY}
          onClick={(e) => {
            e.cancelBubble = true;
            onReveal(node);
          }}
        >
          <Rect width={L.revW} height={L.btnH} fill="#1e293b" cornerRadius={L.btnRadius} perfectDrawEnabled={false} />
          <Text
            width={L.revW}
            height={L.btnH}
            text="Location"
            fill="#cbd5e1"
            fontSize={L.btnFontSize}
            align="center"
            verticalAlign="middle"
            ellipsis
            wrap="none"
            listening={false}
            perfectDrawEnabled={false}
          />
        </Group>
      </>
    );
  }

  // Default sleek App Tile mode (auto-centered icon + proportional label at every scale)
  const L = computeAppTileLayout(node.width, node.height);

  return (
    <>
      <Rect
        width={node.width}
        height={node.height}
        fill={isHovered || isSelected ? 'rgba(30, 41, 59, 0.72)' : 'rgba(22, 26, 34, 0.52)'}
        stroke={isSelected ? accentColor : isHovered ? 'rgba(148, 163, 184, 0.35)' : 'rgba(148, 163, 184, 0.14)'}
        strokeWidth={Math.max(1, (isSelected ? 1.8 : 1) * L.scale)}
        cornerRadius={L.cornerRadius}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
      />
      {img ? (
        <KonvaImage
          image={img.source as CanvasImageSource}
          x={L.iconX}
          y={L.iconY}
          width={L.iconSize}
          height={L.iconSize}
          listening={false}
          perfectDrawEnabled={false}
        />
      ) : (
        <Group x={L.iconX} y={L.iconY} listening={false}>
          <Rect width={L.iconSize} height={L.iconSize} fill="#1e293b" cornerRadius={L.iconRadius} perfectDrawEnabled={false} />
          <Text
            width={L.iconSize}
            height={L.iconSize}
            text={label.slice(0, 2).toUpperCase()}
            fill={accentColor}
            fontSize={L.fallbackFontSize}
            fontStyle="bold"
            align="center"
            verticalAlign="middle"
            perfectDrawEnabled={false}
          />
        </Group>
      )}
      {!isEditing && (
        <Text
          x={L.labelX}
          y={L.labelY}
          width={L.labelW}
          height={L.labelH}
          text={label}
          fill="#f1f5f9"
          fontSize={L.labelFontSize}
          fontStyle="bold"
          align="center"
          verticalAlign="middle"
          ellipsis
          wrap="none"
          listening={false}
          perfectDrawEnabled={false}
        />
      )}
      {(isSelected || isHovered) && (
        <Group
          x={L.launchX}
          y={L.launchY}
          onClick={(e) => {
            e.cancelBubble = true;
            onLaunch(node);
          }}
        >
          <KonvaCircle
            x={L.launchRadius}
            y={L.launchRadius}
            radius={L.launchRadius}
            fill={accentColor}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
          />
          <Text
            x={0}
            y={0}
            width={L.launchRadius * 2}
            height={L.launchRadius * 2}
            text="▶"
            fill="#0f1115"
            fontSize={L.launchFontSize}
            align="center"
            verticalAlign="middle"
            listening={false}
            perfectDrawEnabled={false}
          />
        </Group>
      )}
    </>
  );
});

function zoomAtPoint(x: number, y: number, factor: number, isPinch = false) {
  const { viewport, settings, setViewport } = useSlateStore.getState();
  // Physical pinch-to-zoom should never be inverted by the mouse-wheel invert toggle.
  const speed = settings.zoomSpeed * (!isPinch && settings.invertZoom ? -1 : 1);
  const scale = Math.min(5, Math.max(0.1, viewport.scale * Math.pow(factor, speed)));
  const ratio = scale / viewport.scale;
  setViewport({ x: x - (x - viewport.x) * ratio, y: y - (y - viewport.y) * ratio, scale });
}

interface CanvasItemHandlers {
  onNodeMouseEnter: (node: CanvasNode) => void;
  onNodeMouseLeave: (nodeId: string) => void;
  onNodeClick: (node: CanvasNode, e: Konva.KonvaEventObject<MouseEvent>) => void;
  onNodeDblClick: (node: CanvasNode, e: Konva.KonvaEventObject<MouseEvent>) => void;
  onNodeDragStart: (node: CanvasNode, e: Konva.KonvaEventObject<DragEvent>) => void;
  onNodeDragMove: (node: CanvasNode, e: Konva.KonvaEventObject<DragEvent>) => void;
  onNodeDragEnd: () => void;
  onItemContextMenu: (e: Konva.KonvaEventObject<MouseEvent>, id: string) => void;
  onOpenLocalPath: (path: string) => void;
  onRevealLocalPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onSelectBoard: (boardId: string) => void;
  onLaunchApp: (node: CanvasNode) => void;
  onRevealApp: (node: CanvasNode) => void;
  onEdgeClick: (edge: CanvasEdge, e: Konva.KonvaEventObject<MouseEvent>) => void;
  onEdgeDblClick: (edge: CanvasEdge, e: Konva.KonvaEventObject<MouseEvent>) => void;
  onStrokeMouseEnter: (strokeId: string) => void;
  onStrokeMouseLeave: (strokeId: string) => void;
  onStrokeClick: (st: Stroke, e: Konva.KonvaEventObject<MouseEvent>) => void;
  onStrokeDragStart: (st: Stroke, e: Konva.KonvaEventObject<DragEvent>) => void;
  onStrokeDragMove: (st: Stroke, e: Konva.KonvaEventObject<DragEvent>) => void;
}

const MemoStrokeItem: React.FC<{
  st: Stroke;
  isHighlighter: boolean;
  isSelected: boolean;
  isHovered: boolean;
  draggable: boolean;
  accentColor: string;
  hitStrokeWidth: number;
  handlersRef: React.RefObject<CanvasItemHandlers>;
}> = React.memo(({
  st,
  isHighlighter,
  isSelected,
  isHovered,
  draggable,
  accentColor,
  hitStrokeWidth,
  handlersRef,
}) => (
  <Group
    id={st.id}
    x={st.x ?? 0}
    y={st.y ?? 0}
    width={st.width ?? 10}
    height={st.height ?? 10}
    rotation={st.rotation || 0}
    draggable={draggable}
    onMouseEnter={() => handlersRef.current.onStrokeMouseEnter(st.id)}
    onMouseLeave={() => handlersRef.current.onStrokeMouseLeave(st.id)}
    onClick={(e) => handlersRef.current.onStrokeClick(st, e)}
    onContextMenu={(e) => handlersRef.current.onItemContextMenu(e, st.id)}
    onDragStart={(e) => handlersRef.current.onStrokeDragStart(st, e)}
    onDragMove={(e) => handlersRef.current.onStrokeDragMove(st, e)}
    onDragEnd={() => handlersRef.current.onNodeDragEnd()}
  >
    <MemoStrokeShape
      points={st.points}
      stroke={!isHighlighter && (isSelected || isHovered) ? accentColor : st.color}
      strokeWidth={!isHighlighter && isHovered && !isSelected ? st.strokeWidth + 1.5 : st.strokeWidth}
      opacity={isHighlighter && isHovered && !isSelected ? Math.min(0.6, st.opacity + 0.16) : st.opacity}
      hitStrokeWidth={hitStrokeWidth}
    />
  </Group>
));

const BoardStrokesLayer: React.FC<{
  strokes: Stroke[];
  isHighlighter: boolean;
  exporting: boolean;
  selectedSet: Set<string>;
  hoveredStrokeId: string | null;
  isSelectTool: boolean;
  spacePressed: boolean;
  accentColor: string;
  quantizedScale: number;
  handlersRef: React.RefObject<CanvasItemHandlers>;
}> = React.memo(({
  strokes,
  isHighlighter,
  exporting,
  selectedSet,
  hoveredStrokeId,
  isSelectTool,
  spacePressed,
  accentColor,
  quantizedScale,
  handlersRef,
}) => (
  <>
    {strokes.map((st) => {
      const isSelected = !exporting && selectedSet.has(st.id);
      const isHovered = isSelectTool && hoveredStrokeId === st.id;
      const hitW = Math.max(st.strokeWidth + 14, 18) / quantizedScale;
      return (
        <MemoStrokeItem
          key={st.id}
          st={st}
          isHighlighter={isHighlighter}
          isSelected={isSelected}
          isHovered={isHovered}
          draggable={isSelectTool && !spacePressed && !st.locked}
          accentColor={accentColor}
          hitStrokeWidth={hitW}
          handlersRef={handlersRef}
        />
      );
    })}
  </>
));

const MemoNodeItem: React.FC<{
  node: CanvasNode;
  isSelected: boolean;
  isHovered: boolean;
  isEditing: boolean;
  isFindMatch: boolean;
  isBroken: boolean;
  isSectionHovered: boolean;
  draggable: boolean;
  accentColor: string;
  showTextHoverOutline: boolean;
  screenScale: number;
  exportImages: ExportImages | null;
  handlersRef: React.RefObject<CanvasItemHandlers>;
}> = React.memo(({
  node,
  isSelected,
  isHovered,
  isEditing,
  isFindMatch,
  isBroken,
  isSectionHovered,
  draggable,
  accentColor,
  showTextHoverOutline,
  screenScale,
  exportImages,
  handlersRef,
}) => {
  const onLaunchApp = useCallback((n: CanvasNode) => handlersRef.current.onLaunchApp(n), [handlersRef]);
  const onRevealApp = useCallback((n: CanvasNode) => handlersRef.current.onRevealApp(n), [handlersRef]);

  return (
    <Group
      id={node.id}
      x={node.x}
      y={node.y}
      width={node.width}
      height={node.height}
      rotation={node.rotation || 0}
      draggable={draggable}
      onMouseEnter={() => handlersRef.current.onNodeMouseEnter(node)}
      onMouseLeave={() => handlersRef.current.onNodeMouseLeave(node.id)}
      onClick={(e) => handlersRef.current.onNodeClick(node, e)}
      onContextMenu={(e) => handlersRef.current.onItemContextMenu(e, node.id)}
      onDblClick={(e) => handlersRef.current.onNodeDblClick(node, e)}
      onDragStart={(e) => handlersRef.current.onNodeDragStart(node, e)}
      onDragMove={(e) => handlersRef.current.onNodeDragMove(node, e)}
      onDragEnd={() => handlersRef.current.onNodeDragEnd()}
    >
      {/* Plain Text (or optional background pill) + Canva Hover Outline */}
      {node.type === 'text' && (() => {
        const fontSpec = fontCss(node.fontFamily);
        const fontStyleStr =
          `${node.fontWeight === 'bold' ? 'bold ' : ''}${node.fontStyle === 'italic' ? 'italic' : ''}`.trim() ||
          'normal';
        const hasBg = Boolean(node.hasBackground);
        const showHoverOutline = showTextHoverOutline && isHovered && !isSelected && !isEditing;
        const padX = hasBg ? 12 : 4;
        const padY = hasBg ? 10 : 4;
        const displayText = node.text
          ? applyTextCase(node.text, node.textCase)
          : exportImages ? '' : 'Type here...';

        return (
          <>
            <Rect
              width={node.width}
              height={node.height}
              fill={hasBg ? node.color || '#1b1f27' : 'transparent'}
              fillEnabled={hasBg}
              opacity={hasBg ? node.bgOpacity ?? 1 : 1}
              stroke={
                isSelected
                  ? accentColor
                  : showHoverOutline
                    ? 'rgba(148, 163, 184, 0.55)'
                    : hasBg
                      ? '#2e3545'
                      : 'transparent'
              }
              strokeEnabled={isSelected || showHoverOutline || hasBg}
              strokeWidth={
                isSelected
                  ? 1.2 / screenScale
                  : showHoverOutline
                    ? 1 / screenScale
                    : hasBg
                      ? 1
                      : 0
              }
              cornerRadius={hasBg ? 10 : 4}
              hitFunc={rectHitFunc}
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
            />
            {!isEditing && (
              <Text
                x={padX}
                y={padY}
                width={Math.max(16, node.width - padX * 2)}
                height={Math.max(16, node.height - padY * 2)}
                text={displayText}
                fill={node.text ? node.textColor || '#f1f5f9' : '#64748b'}
                fontSize={node.fontSize || 16}
                fontFamily={fontSpec}
                fontStyle={fontStyleStr}
                textDecoration={node.textDecoration || ''}
                align={node.textAlign || 'left'}
                lineHeight={node.lineHeight || 1.4}
                letterSpacing={node.letterSpacing || 0}
                listening={false}
                perfectDrawEnabled={false}
              />
            )}
          </>
        );
      })()}

      {/* All Shapes */}
      {isShapeType(node.type) && (
        <ShapeRenderer
          node={node}
          isSelected={isSelected}
          isEditing={isEditing}
          accentColor={accentColor}
        />
      )}

      {/* Image */}
      {node.type === 'image' && (
        <ImageNodeView
          exportImages={exportImages}
          node={node}
          isSelected={isSelected}
          accentColor={accentColor}
        />
      )}

      {/* Local File / Folder Card (Proportionally Scaled, zero shadowBlur) */}
      {node.type === 'file' && (() => {
        const badge = fileBadge(node);
        const sc = node.cardScale || 1;
        const pad = 14 * sc;
        const badgeW = 54 * sc;
        const badgeH = 24 * sc;
        const btnH = 24 * sc;
        const openW = 72 * sc;
        const revW = 108 * sc;
        const btnY = node.height - 34 * sc;
        return (
          <>
            <Rect
              width={node.width}
              height={node.height}
              fill={node.color && node.color !== 'transparent' ? node.color : '#171c26'}
              stroke={isSelected ? accentColor : '#334155'}
              strokeWidth={(isSelected ? 2 : 1.2) * sc}
              cornerRadius={10 * sc}
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
            />
            <Rect
              x={pad}
              y={pad}
              width={badgeW}
              height={badgeH}
              fill={badge.accent}
              opacity={0.18}
              cornerRadius={6 * sc}
              listening={false}
              perfectDrawEnabled={false}
            />
            <Text
              x={pad}
              y={pad}
              width={badgeW}
              height={badgeH}
              text={badge.tag}
              fill={badge.accent}
              fontSize={10 * sc}
              fontStyle="bold"
              align="center"
              verticalAlign="middle"
              listening={false}
              perfectDrawEnabled={false}
            />
            {!isEditing && (
              <Text
                x={pad + badgeW + 10 * sc}
                y={pad + 2 * sc}
                width={Math.max(40, node.width - (pad * 2 + badgeW + 10 * sc))}
                height={22 * sc}
                text={node.label || node.file || 'Local File'}
                fill="#f8fafc"
                fontSize={14 * sc}
                fontStyle="bold"
                ellipsis
                wrap="none"
                listening={false}
                perfectDrawEnabled={false}
              />
            )}
            <Text
              x={pad}
              y={46 * sc}
              width={Math.max(40, node.width - pad * 2)}
              height={22 * sc}
              text={node.file || ''}
              fill="#94a3b8"
              fontSize={11 * sc}
              ellipsis
              wrap="none"
              listening={false}
              perfectDrawEnabled={false}
            />
            <Group
              x={pad}
              y={btnY}
              onClick={(e) => {
                e.cancelBubble = true;
                if (node.file) handlersRef.current.onOpenLocalPath(node.file);
              }}
            >
              <Rect width={openW} height={btnH} fill="#2563eb" cornerRadius={6 * sc} perfectDrawEnabled={false} />
              <Text
                width={openW}
                height={btnH}
                text="Open"
                fill="#ffffff"
                fontSize={11 * sc}
                fontStyle="bold"
                align="center"
                verticalAlign="middle"
                listening={false}
                perfectDrawEnabled={false}
              />
            </Group>
            <Group
              x={pad + openW + 8 * sc}
              y={btnY}
              onClick={(e) => {
                e.cancelBubble = true;
                if (node.file) handlersRef.current.onRevealLocalPath(node.file);
              }}
            >
              <Rect
                width={revW}
                height={btnH}
                fill="#1e293b"
                stroke="#475569"
                strokeWidth={1 * sc}
                cornerRadius={6 * sc}
                perfectDrawEnabled={false}
              />
              <Text
                width={revW}
                height={btnH}
                text={revealFileLabel()}
                fill="#cbd5e1"
                fontSize={11 * sc}
                align="center"
                verticalAlign="middle"
                listening={false}
                perfectDrawEnabled={false}
              />
            </Group>
          </>
        );
      })()}

      {/* Web Link Card (zero shadowBlur + non-listening decorative children) */}
      {node.type === 'link' && (() => {
        const sc = node.cardScale || 1;
        const pad = 14 * sc;
        const badgeW = 46 * sc;
        const badgeH = 22 * sc;
        const btnW = 94 * sc;
        const btnH = 24 * sc;
        return (
          <>
            <Rect
              width={node.width}
              height={node.height}
              fill={node.color && node.color !== 'transparent' ? node.color : '#162032'}
              stroke={isSelected ? accentColor : '#2563eb'}
              strokeWidth={(isSelected ? 2 : 1.2) * sc}
              cornerRadius={10 * sc}
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
            />
            <Rect
              x={pad}
              y={pad}
              width={badgeW}
              height={badgeH}
              fill="#3b82f6"
              opacity={0.22}
              cornerRadius={6 * sc}
              listening={false}
              perfectDrawEnabled={false}
            />
            <Text
              x={pad}
              y={pad}
              width={badgeW}
              height={badgeH}
              text="LINK"
              fill="#60a5fa"
              fontSize={10 * sc}
              fontStyle="bold"
              align="center"
              verticalAlign="middle"
              listening={false}
              perfectDrawEnabled={false}
            />
            {!isEditing && (
              <Text
                x={pad + badgeW + 10 * sc}
                y={pad + 2 * sc}
                width={Math.max(40, node.width - (pad * 2 + badgeW + 10 * sc))}
                height={20 * sc}
                text={node.label || 'Web Link'}
                fill="#f1f5f9"
                fontSize={13.5 * sc}
                fontStyle="bold"
                ellipsis
                wrap="none"
                listening={false}
                perfectDrawEnabled={false}
              />
            )}
            <Text
              x={pad}
              y={44 * sc}
              width={Math.max(40, node.width - pad * 2)}
              height={20 * sc}
              text={node.url || ''}
              fill="#94a3b8"
              fontSize={11 * sc}
              ellipsis
              wrap="none"
              listening={false}
              perfectDrawEnabled={false}
            />
            <Group
              x={pad}
              y={node.height - 34 * sc}
              onClick={(e) => {
                e.cancelBubble = true;
                if (node.url) handlersRef.current.onOpenUrl(node.url);
              }}
            >
              <Rect width={btnW} height={btnH} fill="#1d4ed8" cornerRadius={6 * sc} perfectDrawEnabled={false} />
              <Text
                width={btnW}
                height={btnH}
                text="Open Link ↗"
                fill="#ffffff"
                fontSize={11 * sc}
                fontStyle="bold"
                align="center"
                verticalAlign="middle"
                listening={false}
                perfectDrawEnabled={false}
              />
            </Group>
          </>
        );
      })()}

      {/* Board Link Card (zero shadowBlur + non-listening decorative children) */}
      {node.type === 'board' && (() => {
        const sc = node.cardScale || 1;
        const pad = 14 * sc;
        const badgeW = 54 * sc;
        const badgeH = 22 * sc;
        const btnW = 104 * sc;
        const btnH = 24 * sc;
        return (
          <>
            <Rect
              width={node.width}
              height={node.height}
              fill={node.color && node.color !== 'transparent' ? node.color : '#1f1b2e'}
              stroke={isSelected ? accentColor : '#8b5cf6'}
              strokeWidth={(isSelected ? 2 : 1.2) * sc}
              cornerRadius={10 * sc}
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
            />
            <Rect
              x={pad}
              y={pad}
              width={badgeW}
              height={badgeH}
              fill="#8b5cf6"
              opacity={0.22}
              cornerRadius={6 * sc}
              listening={false}
              perfectDrawEnabled={false}
            />
            <Text
              x={pad}
              y={pad}
              width={badgeW}
              height={badgeH}
              text="BOARD"
              fill="#a78bfa"
              fontSize={10 * sc}
              fontStyle="bold"
              align="center"
              verticalAlign="middle"
              listening={false}
              perfectDrawEnabled={false}
            />
            {!isEditing && (
              <Text
                x={pad + badgeW + 10 * sc}
                y={pad + 2 * sc}
                width={Math.max(40, node.width - (pad * 2 + badgeW + 10 * sc))}
                height={20 * sc}
                text={node.label || node.boardTarget || 'Board'}
                fill="#f5f3ff"
                fontSize={14 * sc}
                fontStyle="bold"
                ellipsis
                wrap="none"
                listening={false}
                perfectDrawEnabled={false}
              />
            )}
            <Text
              x={pad}
              y={44 * sc}
              width={Math.max(40, node.width - pad * 2)}
              height={20 * sc}
              text={`Slate board: ${node.boardTarget || ''}`}
              fill="#94a3b8"
              fontSize={11 * sc}
              ellipsis
              wrap="none"
              listening={false}
              perfectDrawEnabled={false}
            />
            <Group
              x={pad}
              y={node.height - 34 * sc}
              onClick={(e) => {
                e.cancelBubble = true;
                if (node.boardTarget) handlersRef.current.onSelectBoard(node.boardTarget);
              }}
            >
              <Rect width={btnW} height={btnH} fill="#6d28d9" cornerRadius={6 * sc} perfectDrawEnabled={false} />
              <Text
                width={btnW}
                height={btnH}
                text="Jump to Board"
                fill="#ffffff"
                fontSize={11 * sc}
                fontStyle="bold"
                align="center"
                verticalAlign="middle"
                listening={false}
                perfectDrawEnabled={false}
              />
            </Group>
          </>
        );
      })()}

      {/* App Launcher Node */}
      {node.type === 'app' && (
        <AppNodeView
          exportImages={exportImages}
          node={node}
          isSelected={isSelected}
          isHovered={isHovered}
          isEditing={isEditing}
          accentColor={accentColor}
          onLaunch={onLaunchApp}
          onReveal={onRevealApp}
        />
      )}

      {/* Section Live Drag-Over Adoption Highlight */}
      {node.type === 'section' && isSectionHovered && (
        <Rect
          width={node.width}
          height={node.height}
          fill="rgba(56, 189, 248, 0.08)"
          stroke={accentColor}
          strokeWidth={2.2 / screenScale}
          cornerRadius={node.cornerRadius ?? 14}
          listening={false}
          perfectDrawEnabled={false}
        />
      )}

      {/* Broken Path Missing Badge */}
      {isBroken && (
        <Group
          x={node.type === 'app' && (node.appStyle || 'tile') === 'tile' ? 6 : Math.max(6, node.width - 62)}
          y={6}
          listening={false}
        >
          <Rect
            width={56}
            height={18}
            fill="rgba(245, 158, 11, 0.22)"
            stroke="rgba(245, 158, 11, 0.7)"
            strokeWidth={1}
            cornerRadius={5}
            perfectDrawEnabled={false}
          />
          <Text
            width={56}
            height={18}
            text="Missing"
            fill="#fbbf24"
            fontSize={9.5}
            fontStyle="bold"
            align="center"
            verticalAlign="middle"
            perfectDrawEnabled={false}
          />
        </Group>
      )}

      {/* In-Board Find Match Highlight */}
      {isFindMatch && (
        <Rect
          x={-4}
          y={-4}
          width={node.width + 8}
          height={node.height + 8}
          stroke={accentColor}
          strokeWidth={2.5 / screenScale}
          cornerRadius={8}
          dash={[6 / screenScale, 4 / screenScale]}
          listening={false}
          perfectDrawEnabled={false}
        />
      )}

      {/* Lock badge */}
      {node.locked && (
        <Text
          x={node.width - 20}
          y={6}
          text="🔒"
          fontSize={11}
          listening={false}
          perfectDrawEnabled={false}
        />
      )}
    </Group>
  );
});

const BoardNodesLayer: React.FC<{
  nodes: CanvasNode[];
  exportImages: ExportImages | null;
  selectedSet: Set<string>;
  hoveredNodeId: string | null;
  editingNodeId: string | null;
  hoveredSectionId: string | null;
  findMatchIds: Set<string>;
  brokenPaths: Set<string>;
  isSelectTool: boolean;
  spacePressed: boolean;
  accentColor: string;
  showTextHoverOutline: boolean;
  quantizedScale: number;
  handlersRef: React.RefObject<CanvasItemHandlers>;
}> = React.memo(({
  nodes,
  exportImages,
  selectedSet,
  hoveredNodeId,
  editingNodeId,
  hoveredSectionId,
  findMatchIds,
  brokenPaths,
  isSelectTool,
  spacePressed,
  accentColor,
  showTextHoverOutline,
  quantizedScale,
  handlersRef,
}) => (
  <>
    {nodes.map((node) => {
      const isSelected = !exportImages && selectedSet.has(node.id);
      const isEditing = !exportImages && editingNodeId === node.id;
      const isHovered = isSelectTool && hoveredNodeId === node.id;
      const isFindMatch = !exportImages && findMatchIds.has(node.id);
      const isSectionHovered = node.type === 'section' && hoveredSectionId === node.id;
      const isBroken = Boolean(
        (node.type === 'file' && node.file && brokenPaths.has(node.file)) ||
          (node.type === 'app' && node.appPath && brokenPaths.has(node.appPath)),
      );
      const needsScale = isSelected || (node.type === 'text' && isHovered && showTextHoverOutline) || isFindMatch || isSectionHovered;
      return (
        <MemoNodeItem
          key={node.id}
          node={node}
          isSelected={isSelected}
          isHovered={isHovered}
          isEditing={isEditing}
          isFindMatch={isFindMatch}
          isBroken={isBroken}
          isSectionHovered={isSectionHovered}
          draggable={isSelectTool && !spacePressed && !isEditing && !node.locked}
          accentColor={accentColor}
          showTextHoverOutline={showTextHoverOutline}
          screenScale={needsScale ? quantizedScale : 1}
          exportImages={exportImages}
          handlersRef={handlersRef}
        />
      );
    })}
  </>
));

const MemoEdgeItem: React.FC<{
  edge: CanvasEdge;
  geom: ComputedEdge;
  isSelected: boolean;
  isMatch: boolean;
  showLabel: boolean;
  accentColor: string;
  handlersRef: React.RefObject<CanvasItemHandlers>;
}> = React.memo(({
  edge,
  geom,
  isSelected,
  isMatch,
  showLabel,
  accentColor,
  handlersRef,
}) => {
  const col = isSelected || isMatch ? accentColor : edge.color || '#94a3b8';
  const sw = edge.strokeWidth ?? 2.5;
  const dash = edge.strokeStyle === 'dashed' ? DASH_PATTERN : undefined;
  const headMode = edge.arrowHead || 'end';

  return (
    <Group id={edge.id}>
      {headMode === 'none' ? (
        <Line
          points={geom.points}
          stroke={col}
          strokeWidth={isSelected ? sw + 1 : sw}
          dash={dash}
          lineCap="round"
          lineJoin="round"
          hitStrokeWidth={18}
          perfectDrawEnabled={false}
          shadowForStrokeEnabled={false}
          onClick={(e) => handlersRef.current.onEdgeClick(edge, e)}
          onDblClick={(e) => handlersRef.current.onEdgeDblClick(edge, e)}
          onContextMenu={(e) => handlersRef.current.onItemContextMenu(e, edge.id)}
        />
      ) : (
        <Arrow
          points={geom.points}
          stroke={col}
          fill={col}
          strokeWidth={isSelected ? sw + 1 : sw}
          dash={dash}
          pointerLength={10}
          pointerWidth={9}
          pointerAtBeginning={headMode === 'both'}
          pointerAtEnding
          lineCap="round"
          lineJoin="round"
          hitStrokeWidth={18}
          perfectDrawEnabled={false}
          shadowForStrokeEnabled={false}
          onClick={(e) => handlersRef.current.onEdgeClick(edge, e)}
          onDblClick={(e) => handlersRef.current.onEdgeDblClick(edge, e)}
          onContextMenu={(e) => handlersRef.current.onItemContextMenu(e, edge.id)}
        />
      )}

      {showLabel && edge.label && (
        <Group
          x={geom.mid.x}
          y={geom.mid.y}
          onDblClick={(e) => handlersRef.current.onEdgeDblClick(edge, e)}
        >
          <Rect
            x={-(edge.label.length * 4 + 10)}
            y={-12}
            width={edge.label.length * 8 + 20}
            height={24}
            fill="#161a22"
            stroke={col}
            strokeWidth={isMatch ? 2 : 1}
            cornerRadius={6}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
          />
          <Text
            x={-(edge.label.length * 4 + 10)}
            y={-12}
            width={edge.label.length * 8 + 20}
            height={24}
            text={edge.label}
            fill="#f1f5f9"
            fontSize={12}
            align="center"
            verticalAlign="middle"
            listening={false}
            perfectDrawEnabled={false}
          />
        </Group>
      )}
    </Group>
  );
});

const BoardEdgesLayer: React.FC<{
  edges: CanvasEdge[];
  edgeGeomMap: Map<string, ComputedEdge | null>;
  exporting: boolean;
  selectedSet: Set<string>;
  findMatchIds: Set<string>;
  editingEdgeId: string | null;
  accentColor: string;
  handlersRef: React.RefObject<CanvasItemHandlers>;
}> = React.memo(({
  edges,
  edgeGeomMap,
  exporting,
  selectedSet,
  findMatchIds,
  editingEdgeId,
  accentColor,
  handlersRef,
}) => (
  <>
    {edges.map((edge) => {
      const geom = edgeGeomMap.get(edge.id);
      if (!geom) return null;
      return (
        <MemoEdgeItem
          key={edge.id}
          edge={edge}
          geom={geom}
          isSelected={!exporting && selectedSet.has(edge.id)}
          isMatch={!exporting && findMatchIds.has(edge.id)}
          showLabel={Boolean(edge.label && (exporting || editingEdgeId !== edge.id))}
          accentColor={accentColor}
          handlersRef={handlersRef}
        />
      );
    })}
  </>
));

interface CanvasStageProps {
  spacePressed: boolean;
}

export const CanvasStage: React.FC<CanvasStageProps> = ({ spacePressed }) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const mainLayerRef = useRef<Konva.Layer | null>(null);
  useCanvasMotion(stageRef);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const edgeInputRef = useRef<HTMLInputElement | null>(null);
  const hoveredAnyNodeRef = useRef(false);
  const hitSuspendedRef = useRef(false);
  const hitRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPanRef = useRef<{ x: number; y: number; scale: number } | null>(null);
  const panRafRef = useRef<number | null>(null);
  const pendingWheelRef = useRef<{
    panDx: number;
    panDy: number;
    zoomFactor: number;
    zoomX: number;
    zoomY: number;
    zoomIsPinch: boolean;
  } | null>(null);
  const wheelRafRef = useRef<number | null>(null);

  // Suspend Konva's duplicate Hit Canvas during active pan/zoom frames (~2x faster rasterization),
  // restoring synchronously on any pointerdown so clicks never miss.
  const restoreHitGraph = useCallback((redrawHit = true) => {
    if (hitRestoreTimerRef.current !== null) {
      clearTimeout(hitRestoreTimerRef.current);
      hitRestoreTimerRef.current = null;
    }
    if (!hitSuspendedRef.current) return;
    hitSuspendedRef.current = false;
    const layer = mainLayerRef.current;
    if (layer) {
      layer.hitGraphEnabled(true);
      if (redrawHit) layer.drawHit();
    }
  }, []);

  const suspendHitGraph = useCallback((forDrag = false) => {
    const layer = mainLayerRef.current;
    if (layer && !hitSuspendedRef.current) {
      hitSuspendedRef.current = true;
      layer.hitGraphEnabled(false);
    }
    if (hitRestoreTimerRef.current !== null) {
      clearTimeout(hitRestoreTimerRef.current);
      hitRestoreTimerRef.current = null;
    }
    if (!forDrag) {
      hitRestoreTimerRef.current = setTimeout(() => {
        hitRestoreTimerRef.current = null;
        if (!panningRef.current.active && !groupDragRef.current && hitSuspendedRef.current) {
          hitSuspendedRef.current = false;
          const l = mainLayerRef.current;
          if (l) {
            l.hitGraphEnabled(true);
            l.drawHit();
          }
        }
      }, 85);
    }
  }, []);

  const flushPendingPan = useCallback(() => {
    if (panRafRef.current !== null) {
      cancelAnimationFrame(panRafRef.current);
      panRafRef.current = null;
    }
    const next = pendingPanRef.current;
    if (next) {
      pendingPanRef.current = null;
      useSlateStore.getState().setViewport(next);
    }
  }, []);

  const nodes = useSlateStore((s) => s.nodes);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const edges = useSlateStore((s) => s.edges);
  const strokes = useSlateStore((s) => s.strokes);
  const viewport = useSlateStore((s) => s.viewport);
  const tool = useSlateStore((s) => s.tool);
  const toolLocked = useSlateStore((s) => s.toolLocked);
  const activeShapeKind = useSlateStore((s) => s.activeShapeKind);
  const strokeColor = useSlateStore((s) => s.strokeColor);
  const strokeWidth = useSlateStore((s) => s.strokeWidth);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const editingNodeId = useSlateStore((s) => s.editingNodeId);
  const editingEdgeId = useSlateStore((s) => s.editingEdgeId);
  const pulseNodeId = useSlateStore((s) => s.pulseNodeId);
  const findMatches = useSlateStore(selectFindMatches);
  const brokenPaths = useSlateStore((s) => s.brokenPaths);
  const formatPainterActive = useSlateStore((s) => s.formatPainterActive);
  const presenting = useSlateStore((s) => s.presenting);
  const insertTemplate = useSlateStore((s) => s.insertTemplate);
  const settings = useSlateStore((s) => s.settings);

  const setViewport = useSlateStore((s) => s.setViewport);
  const setTool = useSlateStore((s) => s.setTool);
  const setSelectedIds = useSlateStore((s) => s.setSelectedIds);
  const expandGroupSelection = useSlateStore((s) => s.expandGroupSelection);
  const setEditingNodeId = useSlateStore((s) => s.setEditingNodeId);
  const setEditingEdgeId = useSlateStore((s) => s.setEditingEdgeId);
  const setCroppingNodeId = useSlateStore((s) => s.setCroppingNodeId);
  const setDrilledGroupNodeId = useSlateStore((s) => s.setDrilledGroupNodeId);
  const pulseNode = useSlateStore((s) => s.pulseNode);
  const quickFlowSpawn = useSlateStore((s) => s.quickFlowSpawn);
  const applyCopiedStyleTo = useSlateStore((s) => s.applyCopiedStyleTo);
  const recordAltDragOrigin = useSlateStore((s) => s.recordAltDragOrigin);
  const setContextMenu = useSlateStore((s) => s.setContextMenu);
  const addNode = useSlateStore((s) => s.addNode);
  const updateNode = useSlateStore((s) => s.updateNode);
  const addEdge = useSlateStore((s) => s.addEdge);
  const updateEdge = useSlateStore((s) => s.updateEdge);
  const addStroke = useSlateStore((s) => s.addStroke);
  const removeStroke = useSlateStore((s) => s.removeStroke);
  const pushHistory = useSlateStore((s) => s.pushHistory);
  const moveSelectionBy = useSlateStore((s) => s.moveSelectionBy);
  const selectBoard = useSlateStore((s) => s.selectBoard);
  const showToast = useSlateStore((s) => s.showToast);

  const [exportImages, setExportImages] = useState<ExportImages | null>(null);
  const [stageSize, setStageSize] = useState({
    width: window.innerWidth,
    height: window.innerHeight,
  });

  const [isPanning, setIsPanning] = useState(false);
  const [isDraggingNode, setIsDraggingNode] = useState(false);
  const [isTransforming, setIsTransforming] = useState(false);
  const [altPressed, setAltPressed] = useState(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredStrokeId, setHoveredStrokeId] = useState<string | null>(null);
  const [activeSnapAnchor, setActiveSnapAnchor] = useState<{
    nodeId: string;
    side: AnchorSide;
    x: number;
    y: number;
  } | null>(null);
  const [guides, setGuides] = useState<AlignmentGuide[]>([]);
  const [spacingGuides, setSpacingGuides] = useState<SpacingGuide[]>([]);
  const [rotationFeedback, setRotationFeedback] = useState<{
    deg: number;
    x: number;
    y: number;
  } | null>(null);
  const [eraserPos, setEraserPos] = useState<{ x: number; y: number } | null>(null);
  const [hoveredSectionId, setHoveredSectionId] = useState<string | null>(null);

  const [draftStroke, setDraftStroke] = useState<Stroke | null>(null);
  const draftStrokePointsRef = useRef<number[]>([]);
  const draftShapeRef = useRef<Konva.Shape | null>(null);
  const draftPointerMoveSeenRef = useRef(false);
  const [magicSnapPreview, setMagicSnapPreview] = useState<RecognizedShape | null>(null);
  const magicSnapRef = useRef<RecognizedShape | null>(null);
  const magicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const magicAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const clearMagicInk = useCallback(() => {
    if (magicTimerRef.current !== null) {
      clearTimeout(magicTimerRef.current);
      magicTimerRef.current = null;
    }
    magicAnchorRef.current = null;
    if (magicSnapRef.current) {
      magicSnapRef.current = null;
      setMagicSnapPreview(null);
    }
  }, []);
  const laserLayerRef = useRef<Konva.Layer | null>(null);
  const laserActiveRef = useRef(false);
  const laserPointerMoveSeenRef = useRef(false);
  const laserPointsRef = useRef<{ x: number; y: number; t: number }[]>([]);
  const laserRafRef = useRef<number | null>(null);
  const [draftShape, setDraftShape] = useState<{
    type: ShapeKind;
    startX: number;
    startY: number;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [draftArrow, setDraftArrow] = useState<{
    fromNode?: string;
    fromSide?: AnchorSide;
    fromPoint: [number, number];
    toNode?: string;
    toSide?: AnchorSide;
    toPoint: [number, number];
  } | null>(null);
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    x: number;
    y: number;
    width: number;
    height: number;
    fromRightClick: boolean;
    additive?: boolean;
    startClientX: number;
    startClientY: number;
  } | null>(null);
  const [draggingEndpoint, setDraggingEndpoint] = useState<{
    edgeId: string;
    end: 'from' | 'to';
  } | null>(null);

  const panningRef = useRef<{
    active: boolean;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    samples?: { x: number; y: number; t: number }[];
  }>({ active: false, startClientX: 0, startClientY: 0, origX: 0, origY: 0 });

  const erasingRef = useRef(false);
  // One undo step per eraser drag, however many strokes it removes.
  const eraseRecordedRef = useRef(false);
  const eraseAt = (wx: number, wy: number) => {
    const hit = useSlateStore.getState().strokes.find(
      (st) => !st.locked && pointNearStroke(wx, wy, st, 14 / viewport.scale),
    );
    if (!hit) return;
    removeStroke(hit.id, !eraseRecordedRef.current);
    eraseRecordedRef.current = true;
  };
  const groupDragRef = useRef<{
    leaderId: string;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    wasAltClone: boolean;
    extraChildIds: string[];
    recorded: boolean;
    konvaNode?: Konva.Node;
  } | null>(null);
  const quickFlowDragRef = useRef<{
    nodeId: string;
    side: Exclude<AnchorSide, 'auto'>;
    startX: number;
    startY: number;
  } | null>(null);
  const pointerScreenRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const clickIntentRef = useRef<{
    downX: number;
    downY: number;
    maxTravel: number;
    isDown: boolean;
    prevClick: { x: number; y: number; travel: number; time: number } | null;
    lastClick: { x: number; y: number; travel: number; time: number } | null;
    lastInteractionEndMs: number;
  }>({
    downX: 0,
    downY: 0,
    maxTravel: 0,
    isDown: false,
    prevClick: null,
    lastClick: null,
    lastInteractionEndMs: 0,
  });

  useEffect(() => {
    registerStageExporter(async ({ selectionOnly, transparentBg, pixelRatio }) => {
      const stage = stageRef.current;
      if (!stage) return null;
      const state = useSlateStore.getState();
      const sub = selectionOnly
        ? collectSectionSubtreeWithStrokes(state.selectedIds, state.nodes, state.edges, state.strokes)
        : null;
      const exportIdSet = sub
        ? new Set<string>([...sub.nodeIds, ...sub.edgeIds, ...sub.strokeIds])
        : null;
      const nMap = new Map(state.nodes.map((n) => [n.id, n]));
      const tNodes = sub
        ? state.nodes.filter((n) => sub.nodeIds.has(n.id))
        : state.nodes;
      const tEdges = sub
        ? state.edges.filter((e) => sub.edgeIds.has(e.id))
        : state.edges;
      const tStrokes = sub
        ? state.strokes.filter((s) => sub.strokeIds.has(s.id))
        : state.strokes;
      const bounds = computeBoundsForItems(tNodes, tEdges, tStrokes, nMap);
      if (!bounds) return null;

      const paths = new Set(tNodes.map((n) => n.type === 'image' ? n.file : n.iconFile).filter((p): p is string => !!p));
      const images: ExportImages = new Map();
      for (const path of paths) {
        images.set(path, await loadBoardImage(path, true).catch(() => null));
      }
      const latest = useSlateStore.getState();
      if (stageRef.current !== stage || latest.activeBoardId !== state.activeBoardId ||
          latest.nodes !== state.nodes || latest.edges !== state.edges || latest.strokes !== state.strokes) {
        throw new Error('Board changed during export. Try again.');
      }
      flushSync(() => setExportImages(images));
      const prevPos = stage.position();
      const prevScale = stage.scale();
      const layer = stage.getLayers()[0];
      const hidden = layer.getChildren().filter((item) =>
        item.visible() && (!item.id() || (exportIdSet !== null && !exportIdSet.has(item.id()))));
      let bgRect: Konva.Rect | null = null;

      try {
        laserLayerRef.current?.hide();
        for (const item of hidden) item.hide();
        const pad = 28;
        if (!transparentBg && layer) {
          bgRect = new Konva.Rect({
            x: bounds.x - pad,
            y: bounds.y - pad,
            width: bounds.width + pad * 2,
            height: bounds.height + pad * 2,
            fill: state.settings.canvasBg,
            listening: false,
          });
          layer.add(bgRect);
          bgRect.moveToBottom();
        }
        stage.position({ x: -(bounds.x - pad), y: -(bounds.y - pad) });
        stage.scale({ x: 1, y: 1 });
        stage.batchDraw();
        const exportRatio = Math.max(1, Math.min(3, Math.round(pixelRatio ?? 2)));
        return stage.toDataURL({
          pixelRatio: exportRatio,
          x: 0,
          y: 0,
          width: Math.ceil(bounds.width + pad * 2),
          height: Math.ceil(bounds.height + pad * 2),
        });
      } finally {
        for (const item of hidden) item.show();
        laserLayerRef.current?.show();
        if (bgRect) bgRect.destroy();
        stage.position(prevPos);
        stage.scale(prevScale);
        flushSync(() => setExportImages(null));
        stage.batchDraw();
      }
    });
    return () => registerStageExporter(null);
  }, []);

  const nodeMap = useMemo(() => {
    const m = new Map<string, CanvasNode>();
    for (const n of nodes) m.set(n.id, n);
    return m;
  }, [nodes]);

  // Incremental per-edge geometry cache: moving 1 node only recalculates its 1–3 attached edges, not all 145+.
  const prevEdgeGeomCacheRef = useRef<
    Map<string, { edge: CanvasEdge; fromNode?: CanvasNode; toNode?: CanvasNode; geom: ComputedEdge | null }>
  >(new Map());
  const edgeGeomMap = useMemo(() => {
    const prev = prevEdgeGeomCacheRef.current;
    const nextCache = new Map<string, { edge: CanvasEdge; fromNode?: CanvasNode; toNode?: CanvasNode; geom: ComputedEdge | null }>();
    const m = new Map<string, ComputedEdge | null>();
    for (let i = 0; i < edges.length; i++) {
      const ed = edges[i];
      const fromNode = ed.fromNode ? nodeMap.get(ed.fromNode) : undefined;
      const toNode = ed.toNode ? nodeMap.get(ed.toNode) : undefined;
      const cached = prev.get(ed.id);
      if (cached && cached.edge === ed && cached.fromNode === fromNode && cached.toNode === toNode) {
        nextCache.set(ed.id, cached);
        m.set(ed.id, cached.geom);
      } else {
        const geom = computeEdgeGeometry(ed, nodeMap);
        nextCache.set(ed.id, { edge: ed, fromNode, toNode, geom });
        m.set(ed.id, geom);
      }
    }
    prevEdgeGeomCacheRef.current = nextCache;
    return m;
  }, [edges, nodeMap]);

  // Stable callbacks so React.memo(AppNodeView) hits cache on pan/zoom/hover.
  const handleAppLaunch = useCallback((node: CanvasNode) => {
    if (!node.appPath) return;
    const st = useSlateStore.getState();
    st.pulseNode(node.id);
    ipc
      .launchApp(node.appPath)
      .then(() => st.showToast(`Launched ${node.label || 'App'}`))
      .catch((err) => st.showToast(String(err)));
  }, []);

  const handleAppReveal = useCallback((node: CanvasNode) => {
    if (!node.appPath) return;
    ipc
      .revealInExplorer(node.appPath)
      .catch((err) => useSlateStore.getState().showToast(String(err)));
  }, []);

  // Multi-monitor / HiDPI DPR change listener
  useEffect(() => {
    let mq: MediaQueryList | null = null;
    const onDprChange = () => {
      Konva.pixelRatio = computeKonvaPixelRatio();
      setStageSize({ width: window.innerWidth, height: window.innerHeight });
      stageRef.current?.batchDraw();
      bind();
    };
    const bind = () => {
      if (mq) mq.removeEventListener('change', onDprChange);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      mq.addEventListener('change', onDprChange);
    };
    bind();
    return () => {
      if (mq) mq.removeEventListener('change', onDprChange);
    };
  }, []);

  // Evict decoded image bitmaps belonging to inactive boards when switching boards
  useEffect(() => {
    const activePaths = new Set<string>();
    for (const n of useSlateStore.getState().nodes) {
      if (n.type === 'image' && n.file) activePaths.add(n.file);
      if (n.type === 'app' && n.iconFile) activePaths.add(n.iconFile);
    }
    evictUnusedBoardImages(activePaths);
  }, [activeBoardId]);

  useEffect(() => {
    const onResize = () =>
      setStageSize({ width: window.innerWidth, height: window.innerHeight });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltPressed(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltPressed(false);
    };
    const onBlur = () => setAltPressed(false);
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Auto edge-panning when dragging an element, arrow endpoint, or marquee near viewport edges
  useEffect(() => {
    const active = isDraggingNode || Boolean(draggingEndpoint) || Boolean(marquee);
    if (!active) return;
    let rafId = 0;
    const tick = () => {
      const { x, y } = pointerScreenRef.current;
      const margin = 36;
      const speed = 10;
      let panX = 0;
      let panY = 0;
      if (x > 0 && x < margin) panX = speed;
      else if (x > window.innerWidth - margin) panX = -speed;
      if (y > 0 && y < margin) panY = speed;
      else if (y > window.innerHeight - margin) panY = -speed;
      if (panX !== 0 || panY !== 0) {
        const vp = useSlateStore.getState().viewport;
        useSlateStore.setState({ viewport: { ...vp, x: vp.x + panX, y: vp.y + panY } });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isDraggingNode, draggingEndpoint, marquee]);

  useEffect(() => {
    if (editingNodeId && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
    }
  }, [editingNodeId]);

  useEffect(() => {
    if (editingEdgeId && edgeInputRef.current) {
      edgeInputRef.current.focus();
      edgeInputRef.current.select();
    }
  }, [editingEdgeId]);

  const toWorld = (clientX: number, clientY: number): [number, number] => [
    (clientX - viewport.x) / viewport.scale,
    (clientY - viewport.y) / viewport.scale,
  ];

  const snapCoord = (v: number): number => {
    if (!settings.snapToGrid) return v;
    const g = Math.max(8, settings.gridSpacing);
    return Math.round(v / g) * g;
  };

  const gestureScale = useRef<number | null>(null);
  const wheelClassifierRef = useRef(createWheelClassifierState());
  const touchPairRef = useRef<{ a: TouchPoint; b: TouchPoint } | null>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    // Restore Hit Canvas synchronously BEFORE Konva evaluates click targets after a pan/zoom.
    const onCapturePointerDown = () => {
      restoreHitGraph(true);
    };

    const flushWheelRaf = () => {
      wheelRafRef.current = null;
      const pending = pendingWheelRef.current;
      if (!pending) return;
      pendingWheelRef.current = null;
      if (pending.panDx !== 0 || pending.panDy !== 0) {
        const vp = useSlateStore.getState().viewport;
        setViewport({ ...vp, x: vp.x - pending.panDx, y: vp.y - pending.panDy });
      }
      if (pending.zoomFactor !== 1) {
        zoomAtPoint(pending.zoomX, pending.zoomY, pending.zoomFactor, pending.zoomIsPinch);
      }
    };

    // Non-passive native wheel listener on the full canvas wrapper so trackpad pinch-to-zoom
    // and two-finger 2D pan work everywhere (including over TransformOverlay handles) and
    // never leak to WebView2/WKWebView page zoom.
    const onWheel = (evt: WheelEvent) => {
      const target = evt.target;
      if (
        !evt.ctrlKey &&
        !evt.metaKey &&
        target instanceof HTMLTextAreaElement &&
        target.classList.contains('inline-node-editor') &&
        target.scrollHeight > target.clientHeight + 1
      ) {
        return;
      }
      evt.preventDefault();
      if (gestureScale.current !== null) return;

      const state = useSlateStore.getState();
      state.stopViewportMotion();
      const action = classifyWheelEvent(
        evt,
        state.settings.navigationMode,
        wheelClassifierRef.current,
        performance.now(),
        window.innerHeight,
      );
      if (action.kind === 'ignore') return;
      suspendHitGraph();
      let pending = pendingWheelRef.current;
      if (!pending) {
        pending = { panDx: 0, panDy: 0, zoomFactor: 1, zoomX: 0, zoomY: 0, zoomIsPinch: false };
        pendingWheelRef.current = pending;
      }
      if (action.kind === 'pan') {
        pending.panDx += action.dx;
        pending.panDy += action.dy;
      } else {
        const rect = wrapper.getBoundingClientRect();
        pending.zoomFactor *= action.factor;
        pending.zoomX = evt.clientX - rect.left;
        pending.zoomY = evt.clientY - rect.top;
        pending.zoomIsPinch = action.isPinch;
      }
      if (wheelRafRef.current === null) {
        wheelRafRef.current = requestAnimationFrame(flushWheelRaf);
      }
    };

    // Two-finger touchscreen pinch-to-zoom + pan for 2-in-1 laptops.
    const onTouchStart = (evt: TouchEvent) => {
      if (evt.touches.length === 2) {
        evt.preventDefault();
        useSlateStore.getState().stopViewportMotion();
        touchPairRef.current = {
          a: { x: evt.touches[0].clientX, y: evt.touches[0].clientY },
          b: { x: evt.touches[1].clientX, y: evt.touches[1].clientY },
        };
      } else {
        touchPairRef.current = null;
      }
    };
    const onTouchMove = (evt: TouchEvent) => {
      if (evt.touches.length !== 2 || !touchPairRef.current) return;
      evt.preventDefault();
      const nextA = { x: evt.touches[0].clientX, y: evt.touches[0].clientY };
      const nextB = { x: evt.touches[1].clientX, y: evt.touches[1].clientY };
      const tf = computeTwoFingerTouchTransform(
        touchPairRef.current.a,
        touchPairRef.current.b,
        nextA,
        nextB,
      );
      touchPairRef.current = { a: nextA, b: nextB };
      const { viewport: vp, settings: st, setViewport: applyVp } = useSlateStore.getState();
      const nextScale = Math.min(5, Math.max(0.1, vp.scale * Math.pow(tf.scaleFactor, st.zoomSpeed)));
      const ratio = nextScale / vp.scale;
      const rect = wrapper.getBoundingClientRect();
      const cx = tf.centerX - rect.left;
      const cy = tf.centerY - rect.top;
      const shiftedX = vp.x + tf.panDx;
      const shiftedY = vp.y + tf.panDy;
      applyVp({
        x: cx - (cx - shiftedX) * ratio,
        y: cy - (cy - shiftedY) * ratio,
        scale: nextScale,
      });
    };
    const onTouchEnd = (evt: TouchEvent) => {
      if (evt.touches.length < 2) touchPairRef.current = null;
    };

    wrapper.addEventListener('pointerdown', onCapturePointerDown, true);
    wrapper.addEventListener('mousedown', onCapturePointerDown, true);
    wrapper.addEventListener('wheel', onWheel, { passive: false });
    wrapper.addEventListener('touchstart', onTouchStart, { passive: false });
    wrapper.addEventListener('touchmove', onTouchMove, { passive: false });
    wrapper.addEventListener('touchend', onTouchEnd);
    wrapper.addEventListener('touchcancel', onTouchEnd);

    // macOS WKWebView native trackpad pinch gestures.
    const start = (event: Event) => {
      event.preventDefault();
      useSlateStore.getState().stopViewportMotion();
      suspendHitGraph();
      gestureScale.current = 1;
    };
    const change = (event: Event) => {
      event.preventDefault();
      const gesture = event as MouseEvent & { scale: number };
      const previous = gestureScale.current;
      if (previous === null || !Number.isFinite(gesture.scale) || gesture.scale <= 0) return;
      gestureScale.current = gesture.scale;
      suspendHitGraph();
      const bounds = wrapper.getBoundingClientRect();
      zoomAtPoint(
        gesture.clientX - bounds.left,
        gesture.clientY - bounds.top,
        gesture.scale / previous,
        true,
      );
    };
    const end = () => {
      gestureScale.current = null;
    };
    if (isMacOS()) {
      wrapper.addEventListener('gesturestart', start, { passive: false });
      wrapper.addEventListener('gesturechange', change, { passive: false });
      window.addEventListener('gestureend', end);
    }
    return () => {
      if (wheelRafRef.current !== null) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
      if (panRafRef.current !== null) {
        cancelAnimationFrame(panRafRef.current);
        panRafRef.current = null;
      }
      if (hitRestoreTimerRef.current !== null) {
        clearTimeout(hitRestoreTimerRef.current);
        hitRestoreTimerRef.current = null;
      }
      wrapper.removeEventListener('pointerdown', onCapturePointerDown, true);
      wrapper.removeEventListener('mousedown', onCapturePointerDown, true);
      wrapper.removeEventListener('wheel', onWheel);
      wrapper.removeEventListener('touchstart', onTouchStart);
      wrapper.removeEventListener('touchmove', onTouchMove);
      wrapper.removeEventListener('touchend', onTouchEnd);
      wrapper.removeEventListener('touchcancel', onTouchEnd);
      if (isMacOS()) {
        wrapper.removeEventListener('gesturestart', start);
        wrapper.removeEventListener('gesturechange', change);
        window.removeEventListener('gestureend', end);
      }
      end();
    };
  }, [setViewport, suspendHitGraph, restoreHitGraph]);

  const handleMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const evt = e.evt;
    const stage = stageRef.current;
    if (!stage) return;

    setContextMenu(null);
    useSlateStore.getState().stopViewportMotion();
    const button = effectiveMouseButton(evt);

    if (button === 0) {
      clickIntentRef.current.downX = evt.clientX;
      clickIntentRef.current.downY = evt.clientY;
      clickIntentRef.current.maxTravel = 0;
      clickIntentRef.current.isDown = true;
    }

    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    const [wx, wy] = toWorld(pointer.x, pointer.y);

    // Universal pan fallbacks: Middle mouse or Space+drag
    if (button === 1 || spacePressed) {
      evt.preventDefault();
      panningRef.current = {
        active: true,
        startClientX: evt.clientX,
        startClientY: evt.clientY,
        origX: viewport.x,
        origY: viewport.y,
        samples: [],
      };
      setIsPanning(true);
      return;
    }

    // Right-click on empty canvas: starts right-click marquee (or opens context menu on release if no drag)
    // (macOS Control-click counts as right-click.)
    if (button === 2) {
      evt.preventDefault();
      if (presenting) return;
      if (e.target === stage) {
        setEditingNodeId(null);
        setEditingEdgeId(null);
        setMarquee({
          startX: wx,
          startY: wy,
          x: wx,
          y: wy,
          width: 0,
          height: 0,
          fromRightClick: true,
          startClientX: evt.clientX,
          startClientY: evt.clientY,
        });
      }
      return;
    }

    if (button !== 0) return;

    if (tool === 'pen' || tool === 'highlighter') {
      setEditingNodeId(null);
      setEditingEdgeId(null);
      setSelectedIds([]);
      const col =
        tool === 'highlighter' ? settings.defaultHighlighterColor : strokeColor;
      draftStrokePointsRef.current = [wx, wy];
      draftPointerMoveSeenRef.current = false;
      setDraftStroke({
        id: makeId('stroke'),
        tool,
        points: [wx, wy],
        color: strokeColor || col,
        strokeWidth: tool === 'highlighter' ? Math.max(20, strokeWidth * 4) : strokeWidth,
        opacity: tool === 'highlighter' ? 0.34 : 1,
      });
      return;
    }

    if (tool === 'laser') {
      setEditingNodeId(null);
      setEditingEdgeId(null);
      laserActiveRef.current = true;
      laserPointerMoveSeenRef.current = false;
      const now = performance.now();
      laserPointsRef.current.push({ x: wx, y: wy, t: now });
      startLaserLoop();
      return;
    }

    if (tool === 'eraser') {
      erasingRef.current = true;
      eraseRecordedRef.current = false;
      eraseAt(wx, wy);
      return;
    }

    if (tool === 'shapes') {
      setEditingNodeId(null);
      setEditingEdgeId(null);
      setSelectedIds([]);
      const sx = snapCoord(wx);
      const sy = snapCoord(wy);
      setDraftShape({
        type: activeShapeKind,
        startX: sx,
        startY: sy,
        x: sx,
        y: sy,
        width: 0,
        height: 0,
      });
      return;
    }

    if (tool === 'arrow') {
      setEditingNodeId(null);
      setEditingEdgeId(null);
      const snap = findMagneticAnchor(wx, wy, nodes, 20 / viewport.scale);
      setDraftArrow({
        fromNode: snap?.nodeId,
        fromSide: snap?.side,
        fromPoint: snap ? [snap.x, snap.y] : [wx, wy],
        toPoint: [wx, wy],
      });
      return;
    }

    if (tool === 'text') {
      evt.preventDefault();
      const id = makeId('text');
      addNode({
        id,
        type: 'text',
        x: Math.round(wx - 20),
        y: Math.round(wy - 14),
        width: 240,
        height: 44,
        text: '',
        hasBackground: false,
        fontSize: 16,
        fontFamily: 'sans',
        textColor: settings.defaultTextColor,
        textAlign: 'left',
      });
      setSelectedIds([id]);
      if (!toolLocked) setTool('select');
      setEditingNodeId(id);
      return;
    }

    // Unified Select (V) on empty canvas:
    if (e.target === stage) {
      setEditingNodeId(null);
      setEditingEdgeId(null);
      const wantMarquee = evt.shiftKey || settings.emptyDragMode === 'marquee';
      if (wantMarquee) {
        if (!evt.shiftKey) setSelectedIds([]);
        setMarquee({
          startX: wx,
          startY: wy,
          x: wx,
          y: wy,
          width: 0,
          height: 0,
          fromRightClick: false,
          additive: evt.shiftKey,
          startClientX: evt.clientX,
          startClientY: evt.clientY,
        });
      } else {
        setSelectedIds([]);
        panningRef.current = {
          active: true,
          startClientX: evt.clientX,
          startClientY: evt.clientY,
          origX: viewport.x,
          origY: viewport.y,
          samples: [],
        };
        setIsPanning(true);
      }
    }
  };

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const evt = e.evt;
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();

    if (clickIntentRef.current.isDown) {
      const dist = Math.hypot(
        evt.clientX - clickIntentRef.current.downX,
        evt.clientY - clickIntentRef.current.downY,
      );
      if (dist > clickIntentRef.current.maxTravel) {
        clickIntentRef.current.maxTravel = dist;
      }
    }

    if (pointer) {
      pointerScreenRef.current = { x: evt.clientX, y: evt.clientY };
      const [cwx, cwy] = toWorld(pointer.x, pointer.y);
      fastCursorWorld = { x: cwx, y: cwy };
    }

    // Quick Flow drag threshold -> start live magnetic arrow from that edge
    if (quickFlowDragRef.current && pointer) {
      const qf = quickFlowDragRef.current;
      if (Math.hypot(evt.clientX - qf.startX, evt.clientY - qf.startY) > 6) {
        const src = nodeMap.get(qf.nodeId);
        if (src) {
          const anchor = getNodeAnchors(src).find((a) => a.side === qf.side);
          const [wx, wy] = toWorld(pointer.x, pointer.y);
          setDraftArrow({
            fromNode: src.id,
            fromSide: qf.side,
            fromPoint: anchor ? [anchor.x, anchor.y] : [wx, wy],
            toPoint: [wx, wy],
          });
        }
        quickFlowDragRef.current = null;
      }
      return;
    }

    if (tool === 'eraser' && pointer) {
      setEraserPos({ x: pointer.x, y: pointer.y });
    } else if (eraserPos) {
      setEraserPos(null);
    }

    if (panningRef.current.active) {
      const dx = evt.clientX - panningRef.current.startClientX;
      const dy = evt.clientY - panningRef.current.startClientY;
      const samples = panningRef.current.samples;
      if (samples) {
        const t = performance.now();
        samples.push({ x: evt.clientX, y: evt.clientY, t });
        while (samples.length > 2 && t - samples[0].t > 80) samples.shift();
      }
      suspendHitGraph();
      const vpNow = useSlateStore.getState().viewport;
      pendingPanRef.current = {
        x: panningRef.current.origX + dx,
        y: panningRef.current.origY + dy,
        scale: vpNow.scale,
      };
      if (panRafRef.current === null) {
        panRafRef.current = requestAnimationFrame(flushPendingPan);
      }
      return;
    }

    if (!pointer) return;
    const [wx, wy] = toWorld(pointer.x, pointer.y);

    if (laserActiveRef.current) {
      // High-frequency window pointermove handles real input; keep fallback for synthetic MouseEvents
      if (!laserPointerMoveSeenRef.current) {
        const now = performance.now();
        const pts = laserPointsRef.current;
        const prev = pts[pts.length - 1];
        if (!prev || Math.hypot(wx - prev.x, wy - prev.y) >= 1.5 / viewport.scale) {
          pts.push({ x: wx, y: wy, t: now });
        }
        if (pts.length > 240) pts.splice(0, pts.length - 240);
        startLaserLoop();
      }
      return;
    }
    if (draggingEndpoint) {
      const edge = edges.find((ed) => ed.id === draggingEndpoint.edgeId);
      if (!edge) return;
      const exclude =
        draggingEndpoint.end === 'from' ? edge.toNode : edge.fromNode;
      const snap = findMagneticAnchor(wx, wy, nodes, 22 / viewport.scale, exclude);
      setActiveSnapAnchor(snap);
      if (draggingEndpoint.end === 'from') {
        updateEdge(
          edge.id,
          snap
            ? { fromNode: snap.nodeId, fromSide: snap.side, fromPoint: undefined }
            : { fromNode: undefined, fromSide: undefined, fromPoint: [wx, wy] },
          false,
        );
      } else {
        updateEdge(
          edge.id,
          snap
            ? { toNode: snap.nodeId, toSide: snap.side, toPoint: undefined }
            : { toNode: undefined, toSide: undefined, toPoint: [wx, wy] },
          false,
        );
      }
      return;
    }

    if (tool === 'arrow') {
      const snap = findMagneticAnchor(
        wx,
        wy,
        nodes,
        22 / viewport.scale,
        draftArrow?.fromNode,
      );
      setActiveSnapAnchor(snap);
      if (draftArrow) {
        setDraftArrow((prev) =>
          prev
            ? {
                ...prev,
                toNode: snap?.nodeId,
                toSide: snap?.side,
                toPoint: snap ? [snap.x, snap.y] : [wx, wy],
              }
            : null,
        );
      }
      return;
    } else if (activeSnapAnchor) {
      setActiveSnapAnchor(null);
    }

    if (draftStroke) {
      // High-frequency pointermove handles real mouse/trackpad/stylus input; keep fallback for synthetic MouseEvents
      if (!draftPointerMoveSeenRef.current) {
        const pts = draftStrokePointsRef.current;
        if (evt.shiftKey && pts.length >= 2) {
          const startPt = { x: pts[0], y: pts[1] };
          const endPt = constrainStraightLinePoint(startPt, { x: wx, y: wy });
          draftStrokePointsRef.current = [startPt.x, startPt.y, endPt.x, endPt.y];
          draftShapeRef.current?.getLayer()?.batchDraw();
        } else if (appendSmoothedPoint(pts, wx, wy, viewport.scale)) {
          draftShapeRef.current?.getLayer()?.batchDraw();
        }
      }
      return;
    }

    if (erasingRef.current) {
      eraseAt(wx, wy);
      return;
    }

    if (draftShape) {
      let curX = snapCoord(wx);
      let curY = snapCoord(wy);
      if (evt.shiftKey) {
        const dx = curX - draftShape.startX;
        const dy = curY - draftShape.startY;
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        curX = draftShape.startX + Math.sign(dx || 1) * side;
        curY = draftShape.startY + Math.sign(dy || 1) * side;
      }
      setDraftShape((prev) =>
        prev
          ? {
              ...prev,
              x: Math.min(prev.startX, curX),
              y: Math.min(prev.startY, curY),
              width: Math.abs(curX - prev.startX),
              height: Math.abs(curY - prev.startY),
            }
          : null,
      );
      return;
    }

    if (marquee) {
      setMarquee((prev) =>
        prev
          ? {
              ...prev,
              x: Math.min(prev.startX, wx),
              y: Math.min(prev.startY, wy),
              width: Math.abs(wx - prev.startX),
              height: Math.abs(wy - prev.startY),
            }
          : null,
      );
    }
  };

  const endPointerGesture = (evt: MouseEvent) => {
    const e = { evt };
    if (quickFlowDragRef.current) {
      const { nodeId, side } = quickFlowDragRef.current;
      quickFlowDragRef.current = null;
      quickFlowSpawn(nodeId, side);
      return;
    }
    const now = performance.now();
    if (e.evt.button === 0 && clickIntentRef.current.isDown) {
      clickIntentRef.current.isDown = false;
      clickIntentRef.current.prevClick = clickIntentRef.current.lastClick;
      clickIntentRef.current.lastClick = {
        x: e.evt.clientX,
        y: e.evt.clientY,
        travel: clickIntentRef.current.maxTravel,
        time: now,
      };
    }

    if (panningRef.current.active) {
      flushPendingPan();
      panningRef.current.active = false;
      setIsPanning(false);
      // Momentum: carry the release velocity into a short friction glide.
      const samples = panningRef.current.samples;
      let startedInertia = false;
      if (samples && samples.length >= 2 && !motionReduced()) {
        const first = samples[0];
        const lastS = samples[samples.length - 1];
        const dt = lastS.t - first.t;
        const idle = performance.now() - lastS.t;
        if (dt > 8 && idle < 60) {
          const vx = (lastS.x - first.x) / dt;
          const vy = (lastS.y - first.y) / dt;
          const speed = Math.hypot(vx, vy);
          if (speed > 0.5) {
            const k = Math.min(1, 2.8 / speed); // cap fling speed
            useSlateStore.getState().startViewportInertia(vx * k, vy * k);
            startedInertia = true;
          }
        }
      }
      if (!startedInertia) restoreHitGraph(true);
      if (clickIntentRef.current.maxTravel > 4) {
        clickIntentRef.current.lastInteractionEndMs = now;
      }
      return;
    }
    if (laserActiveRef.current) {
      laserActiveRef.current = false;
      startLaserLoop();
      return;
    }
    if (draggingEndpoint) {
      setDraggingEndpoint(null);
      setActiveSnapAnchor(null);
      useSlateStore.getState().discardHistoryIfUnchanged();
      return;
    }
    if (erasingRef.current) {
      erasingRef.current = false;
      return;
    }
    if (draftStroke) {
      const snapped = magicSnapRef.current;
      clearMagicInk();
      const rawPts = draftStrokePointsRef.current.length >= 2 ? draftStrokePointsRef.current : draftStroke.points;
      const finalPts = finalizeStrokePoints(rawPts, viewport.scale);
      if (snapped) {
        const rawStroke: Stroke = { ...draftStroke, points: finalPts };
        if (snapped.kind === 'line') {
          const lineId = draftStroke.id;
          addStroke({ ...draftStroke, points: snapped.points });
          showToast('Snapped to Straight Line', {
            label: 'Keep Sketch',
            run: () => useSlateStore.getState().replaceMagicInkStroke(lineId, rawStroke),
          });
        } else if (snapped.kind === 'arrow') {
          const edgeId = makeId('edge');
          const snapR = 24 / viewport.scale;
          const fromSnap = findMagneticAnchor(snapped.fromPoint[0], snapped.fromPoint[1], nodes, snapR);
          const toSnap = findMagneticAnchor(
            snapped.toPoint[0],
            snapped.toPoint[1],
            nodes,
            snapR,
            fromSnap?.nodeId,
          );
          addEdge({
            id: edgeId,
            fromNode: fromSnap?.nodeId,
            fromSide: fromSnap?.side,
            fromPoint: fromSnap ? undefined : snapped.fromPoint,
            toNode: toSnap?.nodeId,
            toSide: toSnap?.side,
            toPoint: toSnap ? undefined : snapped.toPoint,
            color: draftStroke.color,
            strokeWidth: Math.max(2, Math.min(8, draftStroke.strokeWidth)),
            strokeStyle: 'solid',
            lineStyle: 'straight',
            arrowHead: 'end',
          });
          showToast('Snapped to Arrow', {
            label: 'Keep Sketch',
            run: () => useSlateStore.getState().replaceMagicInkEdgeWithStroke(edgeId, rawStroke),
          });
        } else {
          const id = makeId(snapped.kind);
          addNode({
            id,
            type: snapped.kind,
            x: snapped.x,
            y: snapped.y,
            width: snapped.width,
            height: snapped.height,
            ...(snapped.flipY ? { flipY: true } : {}),
            color: 'transparent',
            strokeColor: draftStroke.color,
            strokeWidth: draftStroke.strokeWidth,
            strokeStyle: 'solid',
            opacity: 1,
            text: '',
            textColor: settings.defaultTextColor,
            fontSize: 15,
            fontFamily: 'sans',
            textAlign: 'center',
          });
          showToast(`Snapped to ${snapped.label}`, {
            label: 'Keep Sketch',
            run: () => useSlateStore.getState().replaceMagicInkNodeWithStroke(id, rawStroke),
          });
        }
      } else if (finalPts.length >= 4) {
        addStroke({ ...draftStroke, points: finalPts });
      }
      draftStrokePointsRef.current = [];
      draftPointerMoveSeenRef.current = false;
      setDraftStroke(null);
      return;
    }
    if (draftShape) {
      const defaultW =
        draftShape.type === 'section' ? 380 : draftShape.type === 'line' ? 180 : 140;
      const defaultH =
        draftShape.type === 'section' ? 260 : draftShape.type === 'line' ? 24 : 100;
      const w = draftShape.width > 8 ? draftShape.width : defaultW;
      const h = draftShape.height > 8 ? draftShape.height : defaultH;
      const id = makeId(draftShape.type);
      skipSpawnFx(id);
      addNode({
        id,
        type: draftShape.type,
        x: Math.round(draftShape.x),
        y: Math.round(draftShape.y),
        width: Math.round(w),
        height: Math.round(h),
        color:
          draftShape.type === 'section'
            ? 'rgba(30, 41, 59, 0.24)'
            : settings.defaultShapeFill,
        strokeColor:
          draftShape.type === 'section'
            ? 'rgba(148, 163, 184, 0.35)'
            : settings.defaultShapeStroke,
        strokeWidth: draftShape.type === 'section' ? 1.5 : 2,
        strokeStyle: 'solid',
        opacity: 1,
        text: draftShape.type === 'section' ? 'Section' : '',
        textColor: settings.defaultTextColor,
        ...(draftShape.type === 'sticky' && STICKY_STYLE),
        fontSize: 15,
        fontFamily: 'sans',
        textAlign: 'center',
      });
      setSelectedIds([id]);
      setDraftShape(null);
      if (!toolLocked) setTool('select');
      return;
    }
    if (draftArrow) {
      const [tx, ty] = draftArrow.toPoint;
      const [fx, fy] = draftArrow.fromPoint;
      if (Math.hypot(tx - fx, ty - fy) > 12) {
        const id = makeId('edge');
        addEdge({
          id,
          fromNode: draftArrow.fromNode,
          fromSide: draftArrow.fromSide,
          toNode: draftArrow.toNode,
          toSide: draftArrow.toSide,
          fromPoint: draftArrow.fromNode ? undefined : draftArrow.fromPoint,
          toPoint: draftArrow.toNode ? undefined : draftArrow.toPoint,
          color: strokeColor,
          strokeWidth: 2.5,
          strokeStyle: 'solid',
          lineStyle: settings.defaultConnectorStyle,
          arrowHead: 'end',
        });
        setSelectedIds([id]);
        if (!toolLocked) setTool('select');
      }
      setDraftArrow(null);
      setActiveSnapAnchor(null);
      return;
    }
    if (marquee) {
      const dragDist = Math.hypot(
        evt.clientX - marquee.startClientX,
        evt.clientY - marquee.startClientY,
      );
      if (marquee.fromRightClick && dragDist <= 4) {
        setContextMenu({
          x: e.evt.clientX,
          y: e.evt.clientY,
          worldX: marquee.startX,
          worldY: marquee.startY,
          targetId: null,
        });
      } else if (marquee.width > 3 || marquee.height > 3) {
        clickIntentRef.current.lastInteractionEndMs = now;
        const box = {
          x: marquee.x,
          y: marquee.y,
          width: marquee.width,
          height: marquee.height,
        };
        const hitIds: string[] = [];
        for (const n of nodes) {
          if (!n.locked && rectsIntersect(box, getRotatedAABB(n))) hitIds.push(n.id);
        }
        for (const st of strokes) {
          if (!st.locked && rectsIntersect(box, getStrokeBounds(st))) hitIds.push(st.id);
        }
        for (const ed of edges) {
          if (ed.locked) continue;
          const geom = computeEdgeGeometry(ed, nodeMap);
          if (!geom) continue;
          const minX = Math.min(geom.start.x, geom.end.x, geom.mid.x);
          const minY = Math.min(geom.start.y, geom.end.y, geom.mid.y);
          const maxX = Math.max(geom.start.x, geom.end.x, geom.mid.x);
          const maxY = Math.max(geom.start.y, geom.end.y, geom.mid.y);
          if (
            rectsIntersect(box, {
              x: minX,
              y: minY,
              width: Math.max(4, maxX - minX),
              height: Math.max(4, maxY - minY),
            })
          ) {
            hitIds.push(ed.id);
          }
        }
        const combined = marquee.additive
          ? Array.from(new Set([...useSlateStore.getState().selectedIds, ...hitIds]))
          : hitIds;
        setSelectedIds(expandGroupSelection(combined));
      }
      setMarquee(null);
    }
  };

  const handleMouseUp = (e: Konva.KonvaEventObject<MouseEvent>) => {
    endPointerGesture(e.evt);
  };

  // Releasing over the sidebar, toolbar, or outside the window never reaches Konva's
  // container listeners, so finish the gesture at window level instead of leaving it stuck.
  const endPointerGestureRef = useRef(endPointerGesture);
  endPointerGestureRef.current = endPointerGesture;

  useEffect(() => {
    const onWindowMouseUp = (evt: MouseEvent) => {
      const container = stageRef.current?.container();
      if (container && evt.target instanceof Node && container.contains(evt.target)) return;
      endPointerGestureRef.current(evt);
    };
    const onWindowBlur = () => {
      if (panningRef.current.active) {
        flushPendingPan();
        panningRef.current.active = false;
        setIsPanning(false);
        restoreHitGraph(true);
      }
      erasingRef.current = false;
      laserActiveRef.current = false;
      quickFlowDragRef.current = null;
      clickIntentRef.current.isDown = false;
      draftStrokePointsRef.current = [];
      draftPointerMoveSeenRef.current = false;
      clearMagicInk();
      setDraftStroke(null);
      setDraftShape(null);
      setDraftArrow(null);
      setMarquee(null);
      setDraggingEndpoint(null);
      setActiveSnapAnchor(null);
    };
    window.addEventListener('mouseup', onWindowMouseUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('mouseup', onWindowMouseUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, []);

  // Ephemeral Laser Pointer: fades smoothly via rAF only while points exist (zero idle CPU, zero board mutations)
  const laserLifetimeMs = () => (motionReduced() ? 350 : 750);

  const startLaserLoop = () => {
    if (laserRafRef.current !== null) return;
    const step = () => {
      const now = performance.now();
      const cutoff = now - laserLifetimeMs();
      const pts = laserPointsRef.current;
      let drop = 0;
      while (drop < pts.length && pts[drop].t < cutoff) drop++;
      if (drop > 0) pts.splice(0, drop);
      laserLayerRef.current?.batchDraw();
      if (pts.length > 0 || laserActiveRef.current) {
        laserRafRef.current = requestAnimationFrame(step);
      } else {
        laserRafRef.current = null;
      }
    };
    laserRafRef.current = requestAnimationFrame(step);
  };

  useEffect(() => {
    // Clear ephemeral laser trail on board switch or when leaving laser tool
    laserActiveRef.current = false;
    laserPointsRef.current = [];
    if (laserRafRef.current !== null) {
      cancelAnimationFrame(laserRafRef.current);
      laserRafRef.current = null;
    }
    laserLayerRef.current?.batchDraw();
  }, [activeBoardId, tool]);

  useEffect(() => {
    if (tool !== 'laser') return;
    const onPointerMove = (evt: PointerEvent) => {
      if (!laserActiveRef.current) return;
      laserPointerMoveSeenRef.current = true;
      const container = stageRef.current?.container();
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const vp = useSlateStore.getState().viewport;
      const coalesced =
        typeof evt.getCoalescedEvents === 'function' ? evt.getCoalescedEvents() : [evt];
      const samples = coalesced.length > 0 ? coalesced : [evt];
      const now = performance.now();
      const pts = laserPointsRef.current;
      for (const s of samples) {
        const wx = (s.clientX - rect.left - vp.x) / vp.scale;
        const wy = (s.clientY - rect.top - vp.y) / vp.scale;
        const prev = pts[pts.length - 1];
        if (!prev || Math.hypot(wx - prev.x, wy - prev.y) >= 1.5 / vp.scale) {
          pts.push({ x: wx, y: wy, t: now });
        }
      }
      if (pts.length > 240) pts.splice(0, pts.length - 240);
      startLaserLoop();
    };
    const onPointerUp = () => {
      if (!laserActiveRef.current) return;
      laserActiveRef.current = false;
      startLaserLoop();
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [tool]);

  useEffect(() => {
    return () => {
      if (laserRafRef.current !== null) {
        cancelAnimationFrame(laserRafRef.current);
        laserRafRef.current = null;
      }
    };
  }, []);

  // High-frequency coalesced pointer sampling for silky-smooth live drawing without per-pixel React re-renders
  useEffect(() => {
    if (!draftStroke) return;
    const onPointerMove = (evt: PointerEvent) => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      draftPointerMoveSeenRef.current = true;
      const rect = wrapper.getBoundingClientRect();
      const vp = useSlateStore.getState().viewport;
      const pts = draftStrokePointsRef.current;

      if (evt.shiftKey && pts.length >= 2) {
        clearMagicInk();
        const wx = (evt.clientX - rect.left - vp.x) / vp.scale;
        const wy = (evt.clientY - rect.top - vp.y) / vp.scale;
        const startPt = { x: pts[0], y: pts[1] };
        const endPt = constrainStraightLinePoint(startPt, { x: wx, y: wy });
        draftStrokePointsRef.current = [startPt.x, startPt.y, endPt.x, endPt.y];
        draftShapeRef.current?.getLayer()?.batchDraw();
        return;
      }

      const coalesced =
        typeof evt.getCoalescedEvents === 'function' ? evt.getCoalescedEvents() : [];
      const samples = coalesced.length > 0 ? coalesced : [evt];
      let changed = false;
      for (const sample of samples) {
        const wx = (sample.clientX - rect.left - vp.x) / vp.scale;
        const wy = (sample.clientY - rect.top - vp.y) / vp.scale;
        if (appendSmoothedPoint(pts, wx, wy, vp.scale)) {
          changed = true;
        }
      }
      if (changed) {
        draftShapeRef.current?.getLayer()?.batchDraw();
      }

      // Magic Ink: hold pen still for ~420ms at the end of a stroke to snap into a crisp geometric shape
      if (
        draftStroke.tool === 'pen' &&
        useSlateStore.getState().settings.magicInkSnap !== false
      ) {
        const anchor = magicAnchorRef.current;
        const moved = !anchor || Math.hypot(evt.clientX - anchor.x, evt.clientY - anchor.y) > 6;
        if (moved) {
          magicAnchorRef.current = { x: evt.clientX, y: evt.clientY };
          if (magicSnapRef.current) {
            magicSnapRef.current = null;
            setMagicSnapPreview(null);
          }
          if (magicTimerRef.current !== null) clearTimeout(magicTimerRef.current);
          magicTimerRef.current = setTimeout(() => {
            magicTimerRef.current = null;
            const latestVp = useSlateStore.getState().viewport;
            const rec = recognizeDrawnShape(draftStrokePointsRef.current, latestVp.scale);
            if (rec) {
              magicSnapRef.current = rec;
              setMagicSnapPreview(rec);
            }
          }, 420);
        }
      }
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      clearMagicInk();
    };
  }, [draftStroke, clearMagicInk]);

  // Esc while drawing a stroke, shape, arrow, marquee, or dragging cancels cleanly.
  const draftActiveRef = useRef(false);
  draftActiveRef.current = Boolean(draftStroke || draftShape || draftArrow || marquee);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (groupDragRef.current) {
        e.preventDefault();
        e.stopPropagation();
        const drag = groupDragRef.current;
        groupDragRef.current = null;
        drag.konvaNode?.stopDrag();
        restoreHitGraph(true);
        setIsDraggingNode(false);
        setHoveredSectionId(null);
        setGuides([]);
        setSpacingGuides([]);
        useSlateStore.getState().cancelHistoryGesture();
        return;
      }
      if (!draftActiveRef.current) return;
      e.preventDefault();
      clickIntentRef.current.isDown = false;
      quickFlowDragRef.current = null;
      draftStrokePointsRef.current = [];
      draftPointerMoveSeenRef.current = false;
      setDraftStroke(null);
      setDraftShape(null);
      setDraftArrow(null);
      setMarquee(null);
      setActiveSnapAnchor(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const handleStageDblClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const ci = clickIntentRef.current;
    const c1 = ci.prevClick;
    const c2 = ci.lastClick;
    const allowed = shouldAllowEmptyCanvasDblClick({
      tool,
      isEmptyTarget: e.target === stage,
      firstClickTravelPx: c1 ? c1.travel : 999,
      secondClickTravelPx: c2 ? c2.travel : 999,
      clickDistancePx: c1 && c2 ? Math.hypot(c2.x - c1.x, c2.y - c1.y) : 999,
      nowMs: performance.now(),
      lastInteractionEndMs: ci.lastInteractionEndMs,
    });
    if (!allowed) return;

    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    const [wx, wy] = toWorld(pointer.x, pointer.y);
    const id = makeId('text');
    addNode({
      id,
      type: 'text',
      x: Math.round(wx - 20),
      y: Math.round(wy - 14),
      width: 240,
      height: 44,
      text: '',
      hasBackground: false,
      fontSize: 16,
      fontFamily: 'sans',
      textColor: settings.defaultTextColor,
      textAlign: 'left',
    });
    setSelectedIds([id]);
    setEditingNodeId(id);
  };

  const handleItemSelect = (
    id: string,
    shiftKey: boolean,
    ctrlKey = false,
    clientX?: number,
    clientY?: number,
  ) => {
    if (formatPainterActive) {
      applyCopiedStyleTo([id]);
      return;
    }
    if (tool !== 'select') return;

    // Ctrl+Click on text containing a URL opens it; otherwise Select-Through overlapping layers
    if (ctrlKey && clientX !== undefined && clientY !== undefined) {
      const clickedNode = nodeMap.get(id);
      const url = clickedNode?.type === 'text' ? extractFirstUrl(clickedNode.text) : null;
      if (url) {
        ipc.openUrl(url).catch((err) => showToast(String(err)));
        return;
      }
      const [wx, wy] = toWorld(clientX, clientY);
      const hitsTopDown = [...nodes]
        .reverse()
        .filter((n) => {
          const local = worldToLocal(n.x, n.y, n.rotation || 0, wx, wy);
          return local.x >= 0 && local.x <= n.width && local.y >= 0 && local.y <= n.height;
        });
      if (hitsTopDown.length > 1) {
        const curIdx = hitsTopDown.findIndex((n) => selectedIds.includes(n.id));
        const next = hitsTopDown[(curIdx + 1) % hitsTopDown.length];
        setSelectedIds(expandGroupSelection([next.id]));
        return;
      }
    }

    // Plain click directly on a checklist checkbox glyph (☐ / ☑) toggles it in place
    if (!shiftKey && !ctrlKey && clientX !== undefined && clientY !== undefined) {
      const clickedNode = nodeMap.get(id);
      const sticky = clickedNode?.type === 'sticky';
      if (
        clickedNode &&
        !clickedNode.locked &&
        (clickedNode.type === 'text' || sticky) &&
        clickedNode.text &&
        (clickedNode.text.includes('☐') || clickedNode.text.includes('☑'))
      ) {
        const [wx, wy] = toWorld(clientX, clientY);
        const local = worldToLocal(clickedNode.x, clickedNode.y, clickedNode.rotation || 0, wx, wy);
        const padX = sticky ? 16 : clickedNode.hasBackground ? 12 : 4;
        const padY = sticky ? 16 : clickedNode.hasBackground ? 10 : 4;
        const fontSize = clickedNode.fontSize || (sticky ? 15 : 16);
        const linePx = fontSize * (clickedNode.lineHeight || (sticky ? 1.35 : 1.4));
        const lines = clickedNode.text.split('\n');
        const innerW = Math.max(16, clickedNode.width - padX * 2);
        const innerH = Math.max(16, clickedNode.height - padY * 2);
        const vAlign = sticky ? (clickedNode.verticalAlign || 'middle') : 'top';
        const textH = lines.length * linePx;
        const startY =
          vAlign === 'middle'
            ? padY + Math.max(0, (innerH - textH) / 2)
            : vAlign === 'bottom'
              ? padY + Math.max(0, innerH - textH)
              : padY;
        const lineIdx = Math.floor((local.y - startY) / linePx);
        if (lineIdx >= 0 && lineIdx < lines.length) {
          const rawLine = lines[lineIdx];
          const indentStr = rawLine.match(/^(\s*)/)?.[1] ?? '';
          const align = clickedNode.textAlign || (sticky ? 'center' : 'left');
          let lineStartX = padX;
          let indentW = indentStr.length * fontSize * 0.45;
          if (align !== 'left' || indentStr.length > 0) {
            const mCanvas = document.createElement('canvas');
            const mCtx = mCanvas.getContext('2d');
            if (mCtx) {
              const weight = clickedNode.fontWeight === 'bold' ? 'bold ' : '';
              const style = clickedNode.fontStyle === 'italic' ? 'italic ' : '';
              mCtx.font = `${style}${weight}${fontSize}px ${fontCss(clickedNode.fontFamily)}`;
              const measuredLineW = Math.min(innerW, mCtx.measureText(rawLine).width);
              if (align === 'center') {
                lineStartX = padX + Math.max(0, (innerW - measuredLineW) / 2);
              } else if (align === 'right') {
                lineStartX = padX + Math.max(0, innerW - measuredLineW);
              }
              if (indentStr.length > 0) {
                indentW = mCtx.measureText(indentStr).width;
              }
            }
          }
          const glyphX = lineStartX + indentW;
          if (local.x >= glyphX - 6 && local.x <= glyphX + fontSize * 1.6) {
            const toggled = toggleChecklistLine(clickedNode.text, lineIdx);
            if (toggled !== null) {
              updateNode(clickedNode.id, { text: toggled }, true);
              setSelectedIds(expandGroupSelection([id]));
              return;
            }
          }
        }
      }
    }

    const groupIds = expandGroupSelection([id]);
    if (shiftKey) {
      const already = selectedIds.includes(id);
      const groupSet = new Set(groupIds);
      setSelectedIds(
        already
          ? selectedIds.filter((s) => !groupSet.has(s))
          : Array.from(new Set([...selectedIds, ...groupIds])),
      );
    } else if (!selectedIds.includes(id)) {
      setSelectedIds(groupIds);
    }
  };

  const openObjectContextMenu = (e: Konva.KonvaEventObject<MouseEvent>, id: string) => {
    e.evt.preventDefault();
    e.cancelBubble = true;
    if (presenting) return;
    if (!selectedIds.includes(id)) setSelectedIds(expandGroupSelection([id]));
    const [wx, wy] = toWorld(e.evt.clientX, e.evt.clientY);
    setContextMenu({
      x: e.evt.clientX,
      y: e.evt.clientY,
      worldX: wx,
      worldY: wy,
      targetId: id,
    });
  };

  // Real-time multi-select drag + Alt+Drag clone + alignment guides
  const handleNodeDragStart = (
    node: CanvasNode,
    e: Konva.KonvaEventObject<DragEvent>,
  ) => {
    const curSel = useSlateStore.getState().selectedIds;
    if (!curSel.includes(node.id)) {
      setSelectedIds(expandGroupSelection([node.id]));
    }
    if (e.evt.altKey) {
      // Alt+Drag: leave stationary clones behind while dragging the active selection
      const s = useSlateStore.getState();
      const idSet = new Set(s.selectedIds);
      const subtree = collectSectionSubtree(s.selectedIds, s.nodes, s.edges);
      const origNodes = s.nodes.filter((n) => subtree.nodeIds.has(n.id) && !n.locked);
      const origStrokes = s.strokes.filter((st) => idSet.has(st.id) && !st.locked);
      const origEdges = s.edges.filter((ed) => !ed.locked && subtree.edgeIds.has(ed.id));
      if (origNodes.length > 0 || origStrokes.length > 0) {
        suppressSpawnFx();
        pushHistory();
        const nodeIdMap = new Map<string, string>();
        const groupIdMap = new Map<string, string>();
        const mapGrp = (g?: string) => {
          if (!g) return undefined;
          let m = groupIdMap.get(g);
          if (!m) {
            m = makeId('grp');
            groupIdMap.set(g, m);
          }
          return m;
        };
        const behindNodes = origNodes.map((n) => {
          const nid = makeId(n.type);
          nodeIdMap.set(n.id, nid);
          return { ...n, id: nid, groupId: mapGrp(n.groupId) };
        });
        const behindStrokes = origStrokes.map((st) => ({
          ...st,
          id: makeId('stroke'),
          points: [...st.points],
          groupId: mapGrp(st.groupId),
        }));
        const behindEdges = origEdges
          .filter((ed) => (!ed.fromNode || nodeIdMap.has(ed.fromNode)) && (!ed.toNode || nodeIdMap.has(ed.toNode)))
          .map((ed) => ({
            ...ed,
            id: makeId('edge'),
            fromNode: ed.fromNode ? nodeIdMap.get(ed.fromNode) : undefined,
            toNode: ed.toNode ? nodeIdMap.get(ed.toNode) : undefined,
            groupId: mapGrp(ed.groupId),
          }));
        useSlateStore.setState((st) => ({
          nodes: [...behindNodes, ...st.nodes],
          strokes: [...behindStrokes, ...st.strokes],
          edges: [...behindEdges, ...st.edges],
        }));
      }
    } else {
      pushHistory();
    }
    const sNow = useSlateStore.getState();
    const extraChildIds =
      node.type === 'section'
        ? getSectionChildren(node, sNow.nodes)
            .map((c) => c.id)
            .filter((cid) => !sNow.selectedIds.includes(cid))
        : [];
    suspendHitGraph(true);
    setIsDraggingNode(true);
    groupDragRef.current = {
      leaderId: node.id,
      startX: node.x,
      startY: node.y,
      lastX: node.x,
      lastY: node.y,
      wasAltClone: Boolean(e.evt.altKey),
      extraChildIds,
      recorded: true,
      konvaNode: e.target,
    };
  };

  const handleNodeDragMove = (
    node: CanvasNode,
    e: Konva.KonvaEventObject<DragEvent>,
  ) => {
    const target = e.target;
    let nextX = target.x();
    let nextY = target.y();

    const altBypass = e.evt.altKey;
    if (!altBypass && settings.snapToGrid) {
      nextX = snapCoord(nextX);
      nextY = snapCoord(nextY);
    }

    const selSet = new Set(useSlateStore.getState().selectedIds);
    if (!altBypass && settings.snapToObjects && selSet.size === 1 && node.type !== 'section') {
      const others = visibleItems.nodes.filter((o) => !selSet.has(o.id) && o.type !== 'section');
      const thresh = 6 / viewport.scale;
      const res = computeAlignmentGuides(
        { x: nextX, y: nextY, width: node.width, height: node.height },
        others,
        thresh,
      );
      nextX = res.x;
      nextY = res.y;
      if (res.guides.length > 0 || guides.length > 0) setGuides(res.guides);

      const sp = computeSpacingGuides(
        { x: nextX, y: nextY, width: node.width, height: node.height },
        others,
        thresh,
      );
      if (sp.spacingGuides.length > 0) {
        nextX = sp.x;
        nextY = sp.y;
      }
      if (sp.spacingGuides.length > 0 || spacingGuides.length > 0) {
        setSpacingGuides(sp.spacingGuides);
      }
    } else {
      if (guides.length > 0) setGuides([]);
      if (spacingGuides.length > 0) setSpacingGuides([]);
    }

    target.x(nextX);
    target.y(nextY);

    const drag = groupDragRef.current;
    if (!drag || drag.leaderId !== node.id) return;
    const dx = nextX - drag.lastX;
    const dy = nextY - drag.lastY;
    drag.lastX = nextX;
    drag.lastY = nextY;

    if (dx !== 0 || dy !== 0) {
      moveSelectionBy(dx, dy, false);
      if (drag.extraChildIds.length > 0) {
        const extraSet = new Set(drag.extraChildIds);
        useSlateStore.setState((st) => ({
          nodes: st.nodes.map((n) =>
            extraSet.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n,
          ),
        }));
      }
    }

    // Live Section adoption highlight while dragging non-section elements
    if (node.type !== 'section') {
      const cx = nextX + node.width / 2;
      const cy = nextY + node.height / 2;
      let nextSecId: string | null = null;
      for (let i = nodes.length - 1; i >= 0; i--) {
        const o = nodes[i];
        if (
          o.type === 'section' &&
          !selSet.has(o.id) &&
          cx >= o.x &&
          cx <= o.x + o.width &&
          cy >= o.y &&
          cy <= o.y + o.height
        ) {
          nextSecId = o.id;
          break;
        }
      }
      if (nextSecId !== hoveredSectionId) setHoveredSectionId(nextSecId);
    }
  };

  const handleNodeDragEnd = () => {
    const drag = groupDragRef.current;
    if (drag && drag.wasAltClone) {
      const totalDx = Math.round(drag.lastX - drag.startX);
      const totalDy = Math.round(drag.lastY - drag.startY);
      if (Math.abs(totalDx) > 2 || Math.abs(totalDy) > 2) {
        recordAltDragOrigin(useSlateStore.getState().selectedIds, totalDx, totalDy);
      }
    }
    groupDragRef.current = null;
    restoreHitGraph(true);
    setIsDraggingNode(false);
    setHoveredSectionId(null);
    setGuides([]);
    setSpacingGuides([]);
    clickIntentRef.current.lastInteractionEndMs = performance.now();
    // A click-drag that didn't move must not leave an empty undo step or wipe redo.
    if (drag) {
      useSlateStore.getState().discardHistoryIfUnchanged();
    }
  };

  const handleStrokeDragStart = (
    st: Stroke,
    e: Konva.KonvaEventObject<DragEvent>,
  ) => {
    const curSel = useSlateStore.getState().selectedIds;
    if (!curSel.includes(st.id)) {
      setSelectedIds(expandGroupSelection([st.id]));
    }
    pushHistory();
    suspendHitGraph(true);
    setIsDraggingNode(true);
    groupDragRef.current = {
      leaderId: st.id,
      startX: st.x ?? 0,
      startY: st.y ?? 0,
      lastX: st.x ?? 0,
      lastY: st.y ?? 0,
      wasAltClone: false,
      extraChildIds: [],
      recorded: true,
      konvaNode: e.target,
    };
  };

  const handleStrokeDragMove = (
    st: Stroke,
    e: Konva.KonvaEventObject<DragEvent>,
  ) => {
    const drag = groupDragRef.current;
    if (!drag || drag.leaderId !== st.id) return;
    const nextX = e.target.x();
    const nextY = e.target.y();
    const dx = nextX - drag.lastX;
    const dy = nextY - drag.lastY;
    drag.lastX = nextX;
    drag.lastY = nextY;
    if (dx !== 0 || dy !== 0) {
      moveSelectionBy(dx, dy, false);
    }
  };

  const editingNode = editingNodeId ? nodeMap.get(editingNodeId) : undefined;
  const editingEdge = editingEdgeId
    ? edges.find((ed) => ed.id === editingEdgeId)
    : undefined;
  const editingEdgeGeom = editingEdge
    ? edgeGeomMap.get(editingEdge.id)
    : null;

  const singleSelectedNode =
    selectedIds.length === 1 ? nodeMap.get(selectedIds[0]) : undefined;

  // Zoom-adaptive GPU-composited background grid (pure translate3d during pan -> 0 main-thread paints)
  const adaptiveGrid = computeAdaptiveGrid(settings.gridSpacing, viewport.scale);
  const gridStep = Math.max(8, adaptiveGrid.spacingPx);
  const gridTx = (((viewport.x + 160) % gridStep) + gridStep) % gridStep - gridStep;
  const gridTy = (((viewport.y + 160) % gridStep) + gridStep) % gridStep - gridStep;
  const gridBgStyle: React.CSSProperties | null = useMemo(() => {
    if (settings.gridStyle === 'off') return null;
    const base: React.CSSProperties = {
      backgroundSize: `${gridStep}px ${gridStep}px`,
      transform: `translate3d(${gridTx.toFixed(2)}px, ${gridTy.toFixed(2)}px, 0)`,
    };
    if (settings.gridStyle === 'dots') {
      const dotAlpha = +(0.22 * adaptiveGrid.opacity).toFixed(2);
      base.backgroundImage =
        `radial-gradient(circle, rgba(148, 163, 184, ${dotAlpha}) 1.2px, transparent 1.2px)`;
    } else if (settings.gridStyle === 'lines') {
      const lineAlpha = +(0.09 * adaptiveGrid.opacity).toFixed(2);
      base.backgroundImage =
        `linear-gradient(to right, rgba(148, 163, 184, ${lineAlpha}) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, ${lineAlpha}) 1px, transparent 1px)`;
    }
    return base;
  }, [settings.gridStyle, gridStep, gridTx, gridTy, adaptiveGrid.opacity]);

  const stageCursor = isPanning
    ? 'grabbing'
    : spacePressed || (tool === 'select' && settings.emptyDragMode === 'pan' && !hoveredAnyNodeRef.current)
      ? 'grab'
      : tool === 'pen' || tool === 'highlighter' || tool === 'shapes' || tool === 'arrow' || tool === 'laser'
        ? 'crosshair'
        : tool === 'eraser'
          ? 'none'
          : tool === 'text'
            ? 'text'
            : 'default';

  const anchorDisplayNodeId =
    tool === 'arrow' || draggingEndpoint
      ? activeSnapAnchor?.nodeId || hoveredNodeId
      : null;
  const anchorDisplayNode = anchorDisplayNodeId
    ? nodeMap.get(anchorDisplayNodeId)
    : undefined;

  const selectedEdge =
    selectedIds.length === 1
      ? edges.find((ed) => ed.id === selectedIds[0])
      : undefined;
  const selectedEdgeGeom = selectedEdge
    ? edgeGeomMap.get(selectedEdge.id)
    : null;

  // Buffered Hysteresis Viewport Culling: keeps the exact same visibleItems reference during panning/zooming
  // as long as the screen viewport stays inside the 560px overdraw buffer -> 0 item mount/unmount churn!
  const cullCacheRef = useRef<{
    box: RectBox;
    scale: number;
    nodes: CanvasNode[];
    edges: CanvasEdge[];
    strokes: Stroke[];
    alwaysKey: string;
    result: { nodes: CanvasNode[]; edges: CanvasEdge[]; strokes: Stroke[] };
  } | null>(null);

  const visibleItems = useMemo(() => {
    if (exportImages) return { nodes, edges, strokes };
    const alwaysKey = `${selectedIds.join(',')}|${editingNodeId ?? ''}|${editingEdgeId ?? ''}|${pulseNodeId ?? ''}`;
    const innerBox = computeViewportWorldBox(viewport, stageSize.width, stageSize.height, 40);
    const prev = cullCacheRef.current;
    if (
      prev &&
      prev.nodes === nodes &&
      prev.edges === edges &&
      prev.strokes === strokes &&
      prev.alwaysKey === alwaysKey &&
      Math.abs(viewport.scale / prev.scale - 1) < 0.25 &&
      innerBox.x >= prev.box.x &&
      innerBox.y >= prev.box.y &&
      innerBox.x + innerBox.width <= prev.box.x + prev.box.width &&
      innerBox.y + innerBox.height <= prev.box.y + prev.box.height
    ) {
      return prev.result;
    }
    const outerBox = computeViewportWorldBox(viewport, stageSize.width, stageSize.height, 240);
    const always = new Set<string>(selectedIds);
    if (editingNodeId) always.add(editingNodeId);
    if (editingEdgeId) always.add(editingEdgeId);
    if (pulseNodeId) always.add(pulseNodeId);
    const result = filterVisibleBoardItems(nodes, edges, strokes, nodeMap, outerBox, always, edgeGeomMap);
    cullCacheRef.current = {
      box: outerBox,
      scale: viewport.scale,
      nodes,
      edges,
      strokes,
      alwaysKey,
      result,
    };
    return result;
  }, [exportImages, nodes, edges, strokes, nodeMap, edgeGeomMap, viewport, stageSize.width, stageSize.height, selectedIds, editingNodeId, editingEdgeId, pulseNodeId]);

  const quantizedScale = Math.max(0.25, Math.round(viewport.scale * 4) / 4);
  const findMatchIds = useMemo(() => new Set(findMatches.map(m => m.id)), [findMatches]);
  const [visibleHighlighterStrokes, visiblePenStrokes] = useMemo(() => {
    const highlighters: Stroke[] = [], pens: Stroke[] = [];
    for (const stroke of visibleItems.strokes) {
      (stroke.tool === 'highlighter' ? highlighters : pens).push(stroke);
    }
    return [highlighters, pens];
  }, [visibleItems.strokes]);
  const isBoardEmpty = nodes.length === 0 && edges.length === 0 && strokes.length === 0;

  // Stable ref-backed dispatcher so React.memo canvas items never re-render due to closure identity churn.
  const itemHandlersRef = useRef<CanvasItemHandlers>(null as unknown as CanvasItemHandlers);
  itemHandlersRef.current = {
    onNodeMouseEnter: (node) => {
      hoveredAnyNodeRef.current = true;
      if (wrapperRef.current && tool === 'select' && !isPanning && !spacePressed) {
        wrapperRef.current.style.cursor = 'default';
      }
      // Only trigger React hover state when the node actually has a visual hover reaction.
      const needsHoverState =
        tool === 'arrow' ||
        Boolean(draggingEndpoint) ||
        altPressed ||
        node.type === 'app' ||
        (node.type === 'text' && settings.showTextHoverOutline);
      if (needsHoverState) {
        setHoveredNodeId((prev) => (prev === node.id ? prev : node.id));
      }
    },
    onNodeMouseLeave: (nodeId) => {
      hoveredAnyNodeRef.current = false;
      if (wrapperRef.current && tool === 'select' && !isPanning && !spacePressed && settings.emptyDragMode === 'pan') {
        wrapperRef.current.style.cursor = 'grab';
      }
      setHoveredNodeId((prev) => (prev === nodeId ? null : prev));
    },
    onNodeClick: (node, e) => {
      if (effectiveMouseButton(e.evt) !== 0) return;
      e.cancelBubble = true;
      handleItemSelect(
        node.id,
        e.evt.shiftKey,
        e.evt.ctrlKey || e.evt.metaKey,
        e.evt.clientX,
        e.evt.clientY,
      );
    },
    onNodeDblClick: (node, e) => {
      e.cancelBubble = true;
      if (presenting || tool !== 'select') return;
      if (node.locked) {
        const st = useSlateStore.getState();
        st.showToast(`Locked. Press ${formatKeybinding(st.settings.keybindings.toggleLock)} to unlock`);
        return;
      }
      if (node.groupId && selectedIds.length > 1) {
        setSelectedIds([node.id]);
        setDrilledGroupNodeId(node.id);
        if (node.type === 'text' || (isShapeType(node.type) && node.type !== 'line')) {
          setEditingNodeId(node.id);
        }
        return;
      }
      if (node.type === 'image') {
        setCroppingNodeId(node.id);
      } else if (node.type === 'text' || (isShapeType(node.type) && node.type !== 'line')) {
        setEditingNodeId(node.id);
      } else if (node.type === 'app' && node.appPath) {
        pulseNode(node.id);
        ipc
          .launchApp(node.appPath)
          .then(() => showToast(`Launched ${node.label || 'App'}`))
          .catch((err) => showToast(String(err)));
      } else if (node.type === 'file' && node.file) {
        ipc.openLocalPath(node.file).catch((err) => showToast(String(err)));
      } else if (node.type === 'link' && node.url) {
        ipc.openUrl(node.url).catch((err) => showToast(String(err)));
      } else if (node.type === 'board' && node.boardTarget) {
        void selectBoard(node.boardTarget);
      }
    },
    onNodeDragStart: (node, e) => handleNodeDragStart(node, e),
    onNodeDragMove: (node, e) => handleNodeDragMove(node, e),
    onNodeDragEnd: () => handleNodeDragEnd(),
    onItemContextMenu: (e, id) => openObjectContextMenu(e, id),
    onOpenLocalPath: (p) => { ipc.openLocalPath(p).catch((err) => showToast(String(err))); },
    onRevealLocalPath: (p) => { ipc.revealInExplorer(p).catch((err) => showToast(String(err))); },
    onOpenUrl: (u) => { ipc.openUrl(u).catch((err) => showToast(String(err))); },
    onSelectBoard: (id) => { void selectBoard(id); },
    onLaunchApp: handleAppLaunch,
    onRevealApp: handleAppReveal,
    onEdgeClick: (edge, e) => {
      if (effectiveMouseButton(e.evt) !== 0) return;
      e.cancelBubble = true;
      handleItemSelect(edge.id, e.evt.shiftKey);
    },
    onEdgeDblClick: (edge, e) => {
      e.cancelBubble = true;
      if (presenting || tool !== 'select') return;
      if (!edge.locked) setEditingEdgeId(edge.id);
    },
    onStrokeMouseEnter: (id) => {
      if (tool === 'select') setHoveredStrokeId((prev) => (prev === id ? prev : id));
    },
    onStrokeMouseLeave: (id) => {
      setHoveredStrokeId((prev) => (prev === id ? null : prev));
    },
    onStrokeClick: (st, e) => {
      if (effectiveMouseButton(e.evt) !== 0) return;
      if (tool === 'eraser' && !st.locked) {
        e.cancelBubble = true;
        removeStroke(st.id);
      } else if (tool === 'select') {
        e.cancelBubble = true;
        handleItemSelect(st.id, e.evt.shiftKey);
      }
    },
    onStrokeDragStart: (st, e) => handleStrokeDragStart(st, e),
    onStrokeDragMove: (st, e) => handleStrokeDragMove(st, e),
  };

  return (
    <div
      ref={wrapperRef}
      className="canvas-wrapper"
      style={{ backgroundColor: settings.canvasBg, cursor: stageCursor }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {gridBgStyle && <div className="canvas-grid-bg" style={gridBgStyle} aria-hidden="true" />}
      {isBoardEmpty && !presenting && !draftStroke && !draftShape && !draftArrow && !marquee && (
        <div className="empty-board-hint">
          <div className="empty-hint-copy">
            <strong>Double-click anywhere to write</strong>
            <span>
              Drop images, files or apps · Hold pen to snap shapes ·{' '}
              <kbd>{formatKeybinding(settings.keybindings.showShortcuts)}</kbd> Shortcuts
            </span>
          </div>
          <div className="empty-starter-row" role="group" aria-label="Quick-start templates">
            {BOARD_TEMPLATES.map((tpl) => {
              const Icon =
                tpl.id === 'flowchart'
                  ? GitBranch
                  : tpl.id === 'kanban'
                    ? Kanban
                  : tpl.id === 'mindmap'
                    ? Network
                    : tpl.id === 'pros-cons'
                      ? Scale
                      : Presentation;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  className="empty-starter-btn"
                  title={tpl.subtitle}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => insertTemplate(tpl.id as BoardTemplateId)}
                >
                  <Icon size={14} />
                  <span>{tpl.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <Stage
        ref={stageRef}
        width={stageSize.width}
        height={stageSize.height}
        x={viewport.x}
        y={viewport.y}
        scaleX={viewport.scale}
        scaleY={viewport.scale}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onDblClick={handleStageDblClick}
      >
        <Layer ref={mainLayerRef}>
          {/* Subtle world origin (0, 0) crosshair when grid is visible */}
          {!exportImages && !presenting && settings.gridStyle !== 'off' && (
            <Group listening={false} opacity={0.32}>
              <Line
                points={[-10 / quantizedScale, 0, 10 / quantizedScale, 0]}
                stroke={settings.accentColor}
                strokeWidth={1 / quantizedScale}
                perfectDrawEnabled={false}
              />
              <Line
                points={[0, -10 / quantizedScale, 0, 10 / quantizedScale]}
                stroke={settings.accentColor}
                strokeWidth={1 / quantizedScale}
                perfectDrawEnabled={false}
              />
            </Group>
          )}

          {/* Highlighter strokes behind cards/text so text stays crisp */}
          <BoardStrokesLayer
            strokes={visibleHighlighterStrokes}
            isHighlighter
            exporting={Boolean(exportImages)}
            selectedSet={selectedSet}
            hoveredStrokeId={hoveredStrokeId}
            isSelectTool={tool === 'select'}
            spacePressed={spacePressed}
            accentColor={settings.accentColor}
            quantizedScale={quantizedScale}
            handlersRef={itemHandlersRef}
          />

          {draftStroke && draftStroke.tool === 'highlighter' && (
            <Shape
              ref={draftShapeRef}
              sceneFunc={(ctx, shape) => {
                ctx.beginPath();
                traceSmoothStrokePath(ctx, draftStrokePointsRef.current);
                ctx.strokeShape(shape);
              }}
              stroke={draftStroke.color}
              strokeWidth={draftStroke.strokeWidth}
              opacity={draftStroke.opacity}
              lineCap="round"
              lineJoin="round"
              listening={false}
              perfectDrawEnabled={false}
            />
          )}

          {/* Nodes (viewport-culled, memoized to avoid re-renders on pan/zoom/hover) */}
          <BoardNodesLayer
            nodes={visibleItems.nodes}
            exportImages={exportImages}
            selectedSet={selectedSet}
            hoveredNodeId={hoveredNodeId}
            editingNodeId={editingNodeId}
            hoveredSectionId={hoveredSectionId}
            findMatchIds={findMatchIds}
            brokenPaths={brokenPaths}
            isSelectTool={tool === 'select'}
            spacePressed={spacePressed}
            accentColor={settings.accentColor}
            showTextHoverOutline={settings.showTextHoverOutline}
            quantizedScale={quantizedScale}
            handlersRef={itemHandlersRef}
          />

          {/* Smart Arrows & Connectors (viewport-culled, incrementally cached & memoized) */}
          <BoardEdgesLayer
            edges={visibleItems.edges}
            edgeGeomMap={edgeGeomMap}
            exporting={Boolean(exportImages)}
            selectedSet={selectedSet}
            findMatchIds={findMatchIds}
            editingEdgeId={editingEdgeId}
            accentColor={settings.accentColor}
            handlersRef={itemHandlersRef}
          />

          {/* Draft Arrow Preview */}
          {draftArrow && (
            <Arrow
              points={[
                draftArrow.fromPoint[0],
                draftArrow.fromPoint[1],
                draftArrow.toPoint[0],
                draftArrow.toPoint[1],
              ]}
              stroke={strokeColor}
              fill={strokeColor}
              strokeWidth={2.5}
              dash={[6, 4]}
              pointerLength={10}
              pointerWidth={9}
            />
          )}

          {/* Selected Arrow Endpoint & Midpoint Bend Drag Handles */}
          {selectedEdge && selectedEdgeGeom && !selectedEdge.locked && (
            <>
              {(selectedEdge.lineStyle === 'curved' || selectedEdge.lineStyle === 'elbow') && (
                <KonvaCircle
                  x={selectedEdgeGeom.mid.x}
                  y={selectedEdgeGeom.mid.y}
                  radius={6 / viewport.scale}
                  fill="#161a22"
                  stroke="#fbbf24"
                  strokeWidth={2 / viewport.scale}
                  draggable
                  onDragStart={(e) => {
                    e.cancelBubble = true;
                    pushHistory();
                  }}
                  onDragMove={(e) => {
                    e.cancelBubble = true;
                    const baseGeom = computeEdgeGeometry(
                      { ...selectedEdge, bendOffset: undefined },
                      nodeMap,
                    );
                    if (!baseGeom) return;
                    const dx = e.target.x() - baseGeom.mid.x;
                    const dy = e.target.y() - baseGeom.mid.y;
                    // For cubic bezier, shifting both control points by (4/3 * delta) moves t=0.5 by exact delta
                    const mul = selectedEdge.lineStyle === 'curved' ? 4 / 3 : 1;
                    updateEdge(
                      selectedEdge.id,
                      { bendOffset: [Math.round(dx * mul), Math.round(dy * mul)] },
                      false,
                    );
                  }}
                  onDragEnd={(e) => {
                    e.cancelBubble = true;
                  }}
                  onDblClick={(e) => {
                    e.cancelBubble = true;
                    if (presenting || tool !== 'select') return;
                    updateEdge(selectedEdge.id, { bendOffset: undefined }, true);
                  }}
                />
              )}
              <KonvaCircle
                x={selectedEdgeGeom.start.x}
                y={selectedEdgeGeom.start.y}
                radius={7 / viewport.scale}
                fill="#0f1115"
                stroke={settings.accentColor}
                strokeWidth={2 / viewport.scale}
                onMouseDown={(e) => {
                  e.cancelBubble = true;
                  pushHistory();
                  setDraggingEndpoint({ edgeId: selectedEdge.id, end: 'from' });
                }}
              />
              <KonvaCircle
                x={selectedEdgeGeom.end.x}
                y={selectedEdgeGeom.end.y}
                radius={7 / viewport.scale}
                fill="#0f1115"
                stroke={settings.accentColor}
                strokeWidth={2 / viewport.scale}
                onMouseDown={(e) => {
                  e.cancelBubble = true;
                  pushHistory();
                  setDraggingEndpoint({ edgeId: selectedEdge.id, end: 'to' });
                }}
              />
            </>
          )}

          {/* Magnetic Anchor Dots on Hovered / Target Node */}
          {anchorDisplayNode &&
            getNodeAnchors(anchorDisplayNode).map((a) => {
              const isSnapped =
                activeSnapAnchor?.nodeId === a.nodeId &&
                activeSnapAnchor?.side === a.side;
              return (
                <KonvaCircle
                  key={`${a.nodeId}-${a.side}`}
                  x={a.x}
                  y={a.y}
                  radius={(isSnapped ? 7 : 5) / viewport.scale}
                  fill={isSnapped ? settings.accentColor : '#0f1115'}
                  stroke={settings.accentColor}
                  strokeWidth={2 / viewport.scale}
                  listening={false}
                />
              );
            })}

          {/* Freehand Pen Strokes (Viewport-Culled + Normalized Group + Generous Hitbox) */}
          <BoardStrokesLayer
            strokes={visiblePenStrokes}
            isHighlighter={false}
            exporting={Boolean(exportImages)}
            selectedSet={selectedSet}
            hoveredStrokeId={hoveredStrokeId}
            isSelectTool={tool === 'select'}
            spacePressed={spacePressed}
            accentColor={settings.accentColor}
            quantizedScale={quantizedScale}
            handlersRef={itemHandlersRef}
          />

          {draftStroke && draftStroke.tool !== 'highlighter' && (
            <Shape
              ref={draftShapeRef}
              sceneFunc={(ctx, shape) => {
                ctx.beginPath();
                traceSmoothStrokePath(ctx, draftStrokePointsRef.current);
                ctx.strokeShape(shape);
              }}
              stroke={draftStroke.color}
              strokeWidth={draftStroke.strokeWidth}
              opacity={magicSnapPreview ? draftStroke.opacity * 0.22 : draftStroke.opacity}
              lineCap="round"
              lineJoin="round"
              listening={false}
              perfectDrawEnabled={false}
            />
          )}

          {/* Magic Ink Live Snap Ghost Preview */}
          {draftStroke && magicSnapPreview && (() => {
            const s = viewport.scale;
            const badgeText = magicSnapPreview.label;
            const badgeW = (badgeText.length * 6.8 + 16) / s;
            const badgeH = 20 / s;
            const topX =
              magicSnapPreview.kind === 'line'
                ? (magicSnapPreview.points[0] + magicSnapPreview.points[2]) / 2
                : magicSnapPreview.kind === 'arrow'
                  ? (magicSnapPreview.fromPoint[0] + magicSnapPreview.toPoint[0]) / 2
                  : magicSnapPreview.x + magicSnapPreview.width / 2;
            const topY =
              magicSnapPreview.kind === 'line'
                ? Math.min(magicSnapPreview.points[1], magicSnapPreview.points[3]) - 14 / s
                : magicSnapPreview.kind === 'arrow'
                  ? Math.min(magicSnapPreview.fromPoint[1], magicSnapPreview.toPoint[1]) - 14 / s
                  : magicSnapPreview.y - 14 / s;
            return (
              <Group listening={false}>
                {magicSnapPreview.kind === 'line' ? (
                  <Line
                    points={magicSnapPreview.points}
                    stroke={settings.accentColor}
                    strokeWidth={draftStroke.strokeWidth}
                    lineCap="round"
                    shadowColor={settings.accentColor}
                    shadowBlur={10 / s}
                  />
                ) : magicSnapPreview.kind === 'arrow' ? (
                  <Arrow
                    points={[
                      magicSnapPreview.fromPoint[0],
                      magicSnapPreview.fromPoint[1],
                      magicSnapPreview.toPoint[0],
                      magicSnapPreview.toPoint[1],
                    ]}
                    stroke={settings.accentColor}
                    fill={settings.accentColor}
                    strokeWidth={Math.max(2, Math.min(8, draftStroke.strokeWidth))}
                    pointerLength={11 / Math.min(1.5, Math.max(0.6, s))}
                    pointerWidth={10 / Math.min(1.5, Math.max(0.6, s))}
                    lineCap="round"
                    lineJoin="round"
                    shadowColor={settings.accentColor}
                    shadowBlur={10 / s}
                  />
                ) : (
                  <Group x={magicSnapPreview.x} y={magicSnapPreview.y}>
                    <ShapeRenderer
                      node={{
                        id: '__magic_snap__',
                        type: magicSnapPreview.kind,
                        x: 0,
                        y: 0,
                        width: magicSnapPreview.width,
                        height: magicSnapPreview.height,
                        ...(magicSnapPreview.flipY ? { flipY: true } : {}),
                        color: 'transparent',
                        strokeColor: settings.accentColor,
                        strokeWidth: draftStroke.strokeWidth,
                        strokeStyle: 'solid',
                        opacity: 0.96,
                      }}
                      isSelected={false}
                      isEditing={false}
                      accentColor={settings.accentColor}
                    />
                  </Group>
                )}
                <Rect
                  x={topX - badgeW / 2}
                  y={topY - badgeH}
                  width={badgeW}
                  height={badgeH}
                  fill={settings.accentColor}
                  cornerRadius={10 / s}
                />
                <Text
                  x={topX - badgeW / 2}
                  y={topY - badgeH}
                  width={badgeW}
                  height={badgeH}
                  text={badgeText}
                  fill="#0b0f17"
                  fontSize={11 / s}
                  fontStyle="bold"
                  align="center"
                  verticalAlign="middle"
                />
              </Group>
            );
          })()}

          {/* Draft Shape Preview */}
          {draftShape && (
            <Group x={draftShape.x} y={draftShape.y}>
              <ShapeRenderer
                node={{
                  id: '__draft__',
                  type: draftShape.type,
                  x: 0,
                  y: 0,
                  width: Math.max(4, draftShape.width),
                  height: Math.max(4, draftShape.height),
                  color: settings.defaultShapeFill,
                  strokeColor: settings.defaultShapeStroke,
                  strokeWidth: 2,
                  strokeStyle: 'dashed',
                  ...(draftShape.type === 'sticky' && STICKY_STYLE),
                  opacity: 0.85,
                }}
                isSelected={false}
                isEditing={false}
                accentColor={settings.accentColor}
              />
            </Group>
          )}

          {/* Canva-Style Smart Alignment Guides */}
          {guides.map((g, idx) => (
            <Line
              key={`ag-${idx}`}
              points={
                g.orientation === 'v'
                  ? [g.pos, g.start, g.pos, g.end]
                  : [g.start, g.pos, g.end, g.pos]
              }
              stroke={settings.accentColor}
              strokeWidth={1 / viewport.scale}
              dash={[4 / viewport.scale, 4 / viewport.scale]}
              listening={false}
            />
          ))}

          {/* Equal-Spacing & Alt+Hover Distance Guides */}
          {(() => {
            if (exportImages) return null;
            const target = tool === 'select' && altPressed && selectedIds.length > 0 &&
              !isDraggingNode && !isTransforming && !isPanning &&
              hoveredNodeId && !selectedSet.has(hoveredNodeId)
              ? nodeMap.get(hoveredNodeId)
              : undefined;
            const source = target && computeBoundsForItems(
              nodes.filter((n) => selectedSet.has(n.id)),
              edges.filter((e) => selectedSet.has(e.id)),
              strokes.filter((st) => selectedSet.has(st.id)),
              nodeMap,
            );
            const measurements = source && target
              ? computeDistanceMeasurements(source, getRotatedAABB(target))
              : spacingGuides.map(spacingMeasurement);
            const color = source ? settings.accentColor : '#f472b6';
            return measurements.map(({ x1, y1, x2, y2, label }, idx) => {
              const s = viewport.scale;
              const midX = (x1 + x2) / 2;
              const midY = (y1 + y2) / 2;
              const bw = (label.length * 6.5 + 10) / s;
              const bh = 18 / s;
              return (
                <Group key={`sg-${idx}`} listening={false}>
                  <Line
                    points={[x1, y1, x2, y2]}
                    stroke={color}
                    strokeWidth={1 / s}
                  />
                  <Rect
                    x={midX - bw / 2}
                    y={midY - bh / 2}
                    width={bw}
                    height={bh}
                    fill={color}
                    cornerRadius={9 / s}
                  />
                  <Text
                    x={midX - bw / 2}
                    y={midY - bh / 2}
                    width={bw}
                    height={bh}
                    text={label}
                    fill="#0f1115"
                    fontSize={10 / s}
                    fontStyle="bold"
                    align="center"
                    verticalAlign="middle"
                  />
                </Group>
              );
            });
          })()}

          {/* Quick Flow (+) Ghost Dots for Single Selected Shape */}
          {tool === 'select' &&
            !isDraggingNode &&
            !editingNodeId &&
            singleSelectedNode &&
            !singleSelectedNode.locked &&
            isShapeType(singleSelectedNode.type) &&
            singleSelectedNode.type !== 'line' &&
            singleSelectedNode.type !== 'section' &&
            getNodeAnchors(singleSelectedNode).map((a) => {
              const off = 20 / viewport.scale;
              const ox = a.side === 'right' ? off : a.side === 'left' ? -off : 0;
              const oy = a.side === 'bottom' ? off : a.side === 'top' ? -off : 0;
              const r = 8 / viewport.scale;
              return (
                <Group
                  key={`qf-${a.side}`}
                  x={a.x + ox}
                  y={a.y + oy}
                  onMouseDown={(e) => {
                    e.cancelBubble = true;
                    quickFlowDragRef.current = {
                      nodeId: singleSelectedNode.id,
                      side: a.side,
                      startX: e.evt.clientX,
                      startY: e.evt.clientY,
                    };
                  }}
                >
                  <KonvaCircle
                    radius={r}
                    fill="#161a22"
                    stroke={settings.accentColor}
                    strokeWidth={1.5 / viewport.scale}
                    opacity={0.85}
                  />
                  <Text
                    x={-r}
                    y={-r}
                    width={r * 2}
                    height={r * 2}
                    text="+"
                    fill={settings.accentColor}
                    fontSize={12 / viewport.scale}
                    fontStyle="bold"
                    align="center"
                    verticalAlign="middle"
                    listening={false}
                  />
                </Group>
              );
            })}

          {/* Ctrl+K Jump Pulse Highlight Ring */}
          {pulseNodeId && nodeMap.get(pulseNodeId) && (() => {
            const pn = nodeMap.get(pulseNodeId)!;
            const pad = 8 / viewport.scale;
            return (
              <Rect
                key={pulseNodeId}
                ref={(r) => {
                  // Ripple: ring breathes outward and fades, twice.
                  if (!r || r.getAttr('rippling') || motionReduced()) return;
                  r.setAttr('rippling', true);
                  const grow = 14 / viewport.scale;
                  const base = { x: r.x(), y: r.y(), width: r.width(), height: r.height() };
                  let runs = 0;
                  const play = () => {
                    if (!r.getStage() || runs >= 2) return;
                    runs += 1;
                    r.setAttrs({ ...base, opacity: 1 });
                    const tw = new Konva.Tween({
                      node: r,
                      duration: 0.55,
                      easing: Konva.Easings.EaseOut,
                      x: base.x - grow,
                      y: base.y - grow,
                      width: base.width + grow * 2,
                      height: base.height + grow * 2,
                      opacity: 0,
                      onFinish: () => {
                        tw.destroy();
                        play();
                      },
                    });
                    tw.play();
                  };
                  play();
                }}
                x={pn.x - pad}
                y={pn.y - pad}
                width={pn.width + pad * 2}
                height={pn.height + pad * 2}
                stroke={settings.accentColor}
                strokeWidth={3 / viewport.scale}
                cornerRadius={12 / viewport.scale}
                shadowColor={settings.accentColor}
                shadowBlur={18 / viewport.scale}
                listening={false}
              />
            );
          })()}

          {/* Selection Marquee */}
          {marquee && (marquee.width > 3 || marquee.height > 3) && (
            <Rect
              x={marquee.x}
              y={marquee.y}
              width={marquee.width}
              height={marquee.height}
              fill="rgba(56, 189, 248, 0.14)"
              stroke={settings.accentColor}
              strokeWidth={1.2 / viewport.scale}
              dash={[5 / viewport.scale, 4 / viewport.scale]}
              listening={false}
            />
          )}

        </Layer>

        {/* Ephemeral Laser Pointer Layer (mounted on-demand only in Laser/Presentation mode to save a full-screen canvas) */}
        {(tool === 'laser' || presenting) && (
        <Layer ref={laserLayerRef} listening={false}>
          <Shape
            listening={false}
            sceneFunc={(ctx) => {
              const pts = laserPointsRef.current;
              if (pts.length === 0) return;
              const now = performance.now();
              const life = laserLifetimeMs();
              const invScale = 1 / Math.max(0.05, viewport.scale);
              const accent = settings.accentColor || '#38bdf8';

              ctx.save();
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';

              if (pts.length >= 2) {
                const livePts = pts.filter((p) => (now - p.t) / life < 0.99);
                if (livePts.length >= 2) {
                  const fillTaperedRibbon = (
                    maxHalfWidth: number,
                    fillStyle: string,
                    alpha: number,
                    blurPx: number,
                  ) => {
                    const left: Array<[number, number]> = [];
                    const right: Array<[number, number]> = [];
                    for (let i = 0; i < livePts.length; i++) {
                      const prev = livePts[Math.max(0, i - 1)];
                      const next = livePts[Math.min(livePts.length - 1, i + 1)];
                      const dx = next.x - prev.x;
                      const dy = next.y - prev.y;
                      const len = Math.hypot(dx, dy) || 1;
                      const nx = -dy / len;
                      const ny = dx / len;
                      const p = livePts[i];
                      const lifeFactor = Math.max(0, 1 - (now - p.t) / life);
                      const posFactor = i / Math.max(1, livePts.length - 1);
                      const r = maxHalfWidth * lifeFactor * (0.15 + 0.85 * posFactor) * invScale;
                      left.push([p.x + nx * r, p.y + ny * r]);
                      right.push([p.x - nx * r, p.y - ny * r]);
                    }
                    ctx.save();
                    ctx.beginPath();
                    ctx.moveTo(left[0][0], left[0][1]);
                    for (let i = 1; i < left.length; i++) ctx.lineTo(left[i][0], left[i][1]);
                    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
                    ctx.closePath();
                    ctx.fillStyle = fillStyle;
                    ctx.globalAlpha = alpha;
                    if (blurPx > 0) {
                      ctx.shadowColor = accent;
                      ctx.shadowBlur = blurPx;
                    }
                    ctx.fill();
                    ctx.restore();
                  };

                  // Liquid-smooth glowing outer ribbon + crisp white core (zero joint beads)
                  fillTaperedRibbon(6.5, accent, 0.52, 10);
                  fillTaperedRibbon(2.4, '#ffffff', 0.96, 0);
                }
              }

              // Live glowing tip dot at the newest point
              const tip = pts[pts.length - 1];
              const tipAlpha = Math.max(0, 1 - (now - tip.t) / life);
              if (tipAlpha > 0.05) {
                ctx.beginPath();
                ctx.arc(tip.x, tip.y, 7 * invScale * tipAlpha, 0, Math.PI * 2);
                ctx.fillStyle = accent;
                ctx.globalAlpha = tipAlpha * 0.4;
                ctx.fill();

                ctx.beginPath();
                ctx.arc(tip.x, tip.y, 3.2 * invScale * tipAlpha, 0, Math.PI * 2);
                ctx.fillStyle = '#ffffff';
                ctx.globalAlpha = tipAlpha * 0.98;
                ctx.fill();
              }
              ctx.restore();
            }}
          />
        </Layer>
        )}
      </Stage>

      {/* Zero-Jitter Pointer-Driven Transform Handles (Resize + Single Bottom Rotate) */}
      <TransformOverlay
        disabled={
          isDraggingNode ||
          isPanning ||
          Boolean(draftStroke) ||
          Boolean(draftShape) ||
          Boolean(draftArrow) ||
          Boolean(marquee)
        }
        onTransformingChange={setIsTransforming}
        onRotationFeedback={setRotationFeedback}
      />

      {/* Floating Micro-Action Pill, Live Degree Pill & In-Place Image Cropper */}
      <SelectionOverlay
        isInteracting={
          isDraggingNode ||
          isTransforming ||
          isPanning ||
          Boolean(draftStroke) ||
          Boolean(draftShape) ||
          Boolean(draftArrow) ||
          Boolean(marquee) ||
          Boolean(rotationFeedback)
        }
        rotationFeedback={rotationFeedback}
      />

      {/* Eraser Cursor Indicator */}
      {tool === 'eraser' && eraserPos && (
        <div
          className="eraser-cursor"
          style={{
            left: eraserPos.x,
            top: eraserPos.y,
          }}
        />
      )}

      {/* Inline Text / Card / App / Section Label Editor Overlay */}
      {editingNode && (() => {
        const isSection = editingNode.type === 'section';
        const isApp = editingNode.type === 'app';
        const isLabelCard =
          editingNode.type === 'file' ||
          editingNode.type === 'link' ||
          editingNode.type === 'board';
        const isLabelOnly = isApp || isLabelCard;
        const isPlainText = editingNode.type === 'text';
        const sc = editingNode.cardScale || 1;
        const appTileL = isApp && (editingNode.appStyle || 'tile') === 'tile'
          ? computeAppTileLayout(editingNode.width, editingNode.height)
          : null;
        const appCardL = isApp && editingNode.appStyle === 'card'
          ? computeAppCardLayout(editingNode.width, editingNode.height)
          : null;
        const padX = editingNode.type === 'sticky' ? 16 : isPlainText ? (editingNode.hasBackground ? 12 : 4) : 12;
        const padY = editingNode.type === 'sticky' ? 16 : isPlainText ? (editingNode.hasBackground ? 10 : 4) : 10;
        const labelCardBadgeW = editingNode.type === 'link' ? 46 * sc : 54 * sc;
        const labelCardX = 14 * sc + labelCardBadgeW + 10 * sc;
        const localStart = isSection
          ? localToWorld(editingNode.x, editingNode.y, editingNode.rotation || 0, 16, -11)
          : appTileL
            ? localToWorld(editingNode.x, editingNode.y, editingNode.rotation || 0, appTileL.labelX, appTileL.labelY)
            : appCardL
              ? localToWorld(editingNode.x, editingNode.y, editingNode.rotation || 0, appCardL.textX, appCardL.titleY)
              : isLabelCard
                ? localToWorld(editingNode.x, editingNode.y, editingNode.rotation || 0, labelCardX, 16 * sc)
                : localToWorld(editingNode.x, editingNode.y, editingNode.rotation || 0, padX, padY);
        const left = localStart.x * viewport.scale + viewport.x;
        const top = localStart.y * viewport.scale + viewport.y;
        const width = isSection
          ? Math.max(90, 180 * viewport.scale)
          : appTileL
            ? Math.max(60, appTileL.labelW * viewport.scale)
            : appCardL
              ? Math.max(80, appCardL.textW * viewport.scale)
              : isLabelCard
                ? Math.max(60, (editingNode.width - labelCardX - 14 * sc) * viewport.scale)
                : Math.max(40, (editingNode.width - padX * 2) * viewport.scale);
        const height = isSection || isLabelOnly
          ? Math.max(22, (appTileL ? appTileL.labelH : 24) * viewport.scale)
          : Math.max(28, (editingNode.height - padY * 2) * viewport.scale);
        // Text boxes hug their content: every text change also refits the height.
        const textPatch = (val: string): Partial<CanvasNode> => {
          if (!isPlainText) return { text: val };
          return {
            text: val,
            height: measureTightTextHeight(
              applyTextCase(val, editingNode.textCase),
              editingNode.width,
              editingNode.fontSize || 16,
              fontCss(editingNode.fontFamily),
              editingNode.lineHeight || 1.4,
              editingNode.letterSpacing || 0,
              Boolean(editingNode.hasBackground),
              editingNode.fontWeight,
              editingNode.fontStyle,
            ),
          };
        };
        const finishEdit = (value: string) => {
          if (isLabelOnly) {
            updateNode(editingNode.id, { label: value.trim() || (isApp ? 'Application' : 'Untitled') });
          }
          setEditingNodeId(null);
        };

        return (
          <textarea
            ref={textareaRef}
            className="inline-node-editor"
            value={isLabelOnly ? editingNode.label || '' : editingNode.text || ''}
            onChange={(e) => {
              if (isLabelOnly) {
                updateNode(editingNode.id, { label: e.target.value }, false);
                return;
              }
              let val = e.target.value;
              // Clean bullet & checklist auto-formatting on "- ", "* ", "[] ", "[ ] ", "[x] " at line start
              val = formatAutoListPrefix(val);
              updateNode(editingNode.id, textPatch(val), false);
            }}
            onBlur={(e) => finishEdit(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (
                e.key === 'Escape' ||
                ((e.ctrlKey || e.metaKey) && e.key === 'Enter') ||
                ((isSection || isLabelOnly) && e.key === 'Enter')
              ) {
                e.preventDefault();
                finishEdit(e.currentTarget.value);
                return;
              }
              // Ctrl+Shift+V: paste unformatted plain text cleanly
              if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
                e.preventDefault();
                const el = e.currentTarget;
                navigator.clipboard
                  ?.readText()
                  .then((plain) => {
                    if (!plain || !el.isConnected || document.activeElement !== el) return;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const next = el.value.slice(0, start) + plain + el.value.slice(end);
                    updateNode(editingNode.id, isLabelOnly ? { label: next } : textPatch(next), false);
                    requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = start + plain.length;
                    });
                  })
                  .catch(() => {});
                return;
              }
              // Tab / Shift+Tab: indent / outdent list lines cleanly without losing focus
              if (e.key === 'Tab' && !isSection && !isLabelOnly) {
                e.preventDefault();
                const el = e.currentTarget;
                const pos = el.selectionStart;
                const before = el.value.slice(0, pos);
                const lineStart = before.lastIndexOf('\n') + 1;
                const lineEndIdx = el.value.indexOf('\n', pos);
                const lineEnd = lineEndIdx === -1 ? el.value.length : lineEndIdx;
                const line = el.value.slice(lineStart, lineEnd);
                let nextLine = line;
                let delta = 0;
                if (e.shiftKey) {
                  if (line.startsWith('  ')) {
                    nextLine = line.slice(2);
                    delta = -2;
                  } else if (line.startsWith('\t')) {
                    nextLine = line.slice(1);
                    delta = -1;
                  }
                } else {
                  nextLine = '  ' + line;
                  delta = 2;
                }
                const next = el.value.slice(0, lineStart) + nextLine + el.value.slice(lineEnd);
                updateNode(editingNode.id, textPatch(next), false);
                requestAnimationFrame(() => {
                  el.selectionStart = el.selectionEnd = Math.max(lineStart, pos + delta);
                });
                return;
              }
              // Ctrl+Shift+X: toggle checklist checkbox (☐ <-> ☑) on the current line while typing
              if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'x' && !isSection && !isLabelOnly) {
                e.preventDefault();
                const el = e.currentTarget;
                const pos = el.selectionStart;
                const lineIdx = el.value.slice(0, pos).split('\n').length - 1;
                const toggled = toggleChecklistLine(el.value, lineIdx);
                if (toggled !== null) {
                  updateNode(editingNode.id, textPatch(toggled), false);
                  requestAnimationFrame(() => {
                    el.selectionStart = el.selectionEnd = pos;
                  });
                } else {
                  const before = el.value.slice(0, pos);
                  const lineStart = before.lastIndexOf('\n') + 1;
                  const next = el.value.slice(0, lineStart) + '☐ ' + el.value.slice(lineStart);
                  updateNode(editingNode.id, textPatch(next), false);
                  requestAnimationFrame(() => {
                    el.selectionStart = el.selectionEnd = pos + 2;
                  });
                }
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !isSection) {
                const el = e.currentTarget;
                const pos = el.selectionStart;
                const before = el.value.slice(0, pos);
                const lineStart = before.lastIndexOf('\n') + 1;
                const curLine = before.slice(lineStart);
                const numMatch = curLine.match(/^(\s*)(\d+)\.\s(.*)$/);
                const bulletMatch = curLine.match(/^(\s*)•\s(.*)$/);
                const checkMatch = curLine.match(/^(\s*)[☐☑]\s(.*)$/);
                if (
                  (bulletMatch && bulletMatch[2] === '') ||
                  (numMatch && numMatch[3] === '') ||
                  (checkMatch && checkMatch[2] === '')
                ) {
                  e.preventDefault();
                  const next = el.value.slice(0, lineStart) + el.value.slice(pos);
                  updateNode(editingNode.id, textPatch(next), false);
                } else if (bulletMatch) {
                  e.preventDefault();
                  const insert = `\n${bulletMatch[1]}• `;
                  const next = before + insert + el.value.slice(pos);
                  updateNode(editingNode.id, textPatch(next), false);
                  requestAnimationFrame(() => {
                    el.selectionStart = el.selectionEnd = pos + insert.length;
                  });
                } else if (checkMatch) {
                  e.preventDefault();
                  const insert = `\n${checkMatch[1]}☐ `;
                  const next = before + insert + el.value.slice(pos);
                  updateNode(editingNode.id, textPatch(next), false);
                  requestAnimationFrame(() => {
                    el.selectionStart = el.selectionEnd = pos + insert.length;
                  });
                } else if (numMatch) {
                  e.preventDefault();
                  const nextNum = Number(numMatch[2]) + 1;
                  const insert = `\n${numMatch[1]}${nextNum}. `;
                  const next = before + insert + el.value.slice(pos);
                  updateNode(editingNode.id, textPatch(next), false);
                  requestAnimationFrame(() => {
                    el.selectionStart = el.selectionEnd = pos + insert.length;
                  });
                }
              }
            }}
            style={{
              left,
              top,
              width,
              height,
              fontSize: `${(
                isSection
                  ? 12.5
                  : appTileL
                    ? appTileL.labelFontSize
                    : appCardL
                      ? appCardL.titleFontSize
                      : isLabelCard
                        ? 14 * sc
                        : editingNode.fontSize || 16
              ) * viewport.scale}px`,
              lineHeight: isLabelOnly ? 1.25 : editingNode.lineHeight || 1.4,
              letterSpacing: `${(editingNode.letterSpacing || 0) * viewport.scale}px`,
              textTransform:
                editingNode.textCase === 'upper'
                  ? 'uppercase'
                  : editingNode.textCase === 'title'
                    ? 'capitalize'
                    : 'none',
              fontFamily: fontCss(editingNode.fontFamily),
              fontWeight: isSection || isLabelOnly ? 'bold' : editingNode.fontWeight || 'normal',
              fontStyle: editingNode.fontStyle || 'normal',
              textDecoration: editingNode.textDecoration || 'none',
              color: isLabelOnly ? '#f8fafc' : editingNode.textColor || '#f1f5f9',
              textAlign: isSection || isLabelCard || Boolean(appCardL)
                ? 'left'
                : appTileL
                  ? 'center'
                  : editingNode.textAlign || (isPlainText ? 'left' : 'center'),
              transformOrigin: 'top left',
              transform: editingNode.rotation
                ? `rotate(${editingNode.rotation}deg)`
                : undefined,
            }}
          />
        );
      })()}

      {/* Inline Edge Label Editor */}
      {editingEdge && editingEdgeGeom && (
        <input
          ref={edgeInputRef}
          className="inline-edge-editor"
          value={editingEdge.label || ''}
          placeholder="Connector label..."
          onChange={(e) => updateEdge(editingEdge.id, { label: e.target.value }, false)}
          onBlur={() => setEditingEdgeId(null)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault();
              setEditingEdgeId(null);
            }
          }}
          style={{
            left: editingEdgeGeom.mid.x * viewport.scale + viewport.x,
            top: editingEdgeGeom.mid.y * viewport.scale + viewport.y,
          }}
        />
      )}
    </div>
  );
};
