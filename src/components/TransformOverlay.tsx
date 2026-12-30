import { effectiveMouseButton, formatPlatformHint } from '../platform.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import {
  applyTextCase,
  computeAnchoredResize,
  computeBoundsForItems,
  computeCenterLockedRotation,
  computeResetRotationPosition,
  computeResizeSnap,
  localToWorld,
  measureTightTextHeight,
  snapRotationAngle,
  normalizeRotation,
  type AlignmentGuide,
  type DimensionMatchGuide,
  type Point,
  type TransformHandleId,
  type TransformSnapshot,
} from '../geometry';
import { useSlateStore } from '../store';
import { fontCss, type CanvasNode, type Stroke } from '../types';

interface ResizeFeedback {
  width: number;
  height: number;
  x: number;
  y: number;
  guides: AlignmentGuide[];
  dimMatches: DimensionMatchGuide[];
}

interface TransformOverlayProps {
  disabled: boolean;
  onTransformingChange: (active: boolean) => void;
  onRotationFeedback: (fb: { deg: number; x: number; y: number } | null) => void;
}

interface ActiveTransformSession {
  handle: TransformHandleId;
  startPointerWorld: Point;
  singleNode?: CanvasNode;
  singleStroke?: Stroke;
  snap: TransformSnapshot;
  // Multi-select snapshots
  groupNodes: CanvasNode[];
  groupStrokes: Stroke[];
}

function getHandleCursor(handle: TransformHandleId, rotDeg: number): string {
  if (handle === 'rotate') return 'grab';
  const baseAngles: Record<Exclude<TransformHandleId, 'rotate'>, number> = {
    n: 0,
    ne: 45,
    e: 90,
    se: 135,
    s: 180,
    sw: 225,
    w: 270,
    nw: 315,
  };
  const norm = (((baseAngles[handle] + rotDeg) % 180) + 180) % 180;
  if (norm < 22.5 || norm >= 157.5) return 'ns-resize';
  if (norm < 67.5) return 'nesw-resize';
  if (norm < 112.5) return 'ew-resize';
  return 'nwse-resize';
}

export const TransformOverlay: React.FC<TransformOverlayProps> = React.memo(({
  disabled,
  onTransformingChange,
  onRotationFeedback,
}) => {
  // Outer-gate heavy store subscriptions so panning/zooming/drawing with nothing selected costs 0 renders.
  const canRender = useSlateStore(
    (s) =>
      s.tool === 'select' &&
      s.selectedIds.length > 0 &&
      !s.editingNodeId &&
      !s.editingEdgeId &&
      !s.croppingNodeId,
  );
  if (disabled || !canRender) return null;
  return (
    <TransformOverlayInner
      disabled={disabled}
      onTransformingChange={onTransformingChange}
      onRotationFeedback={onRotationFeedback}
    />
  );
});

const TransformOverlayInner: React.FC<TransformOverlayProps> = React.memo(({
  disabled,
  onTransformingChange,
  onRotationFeedback,
}) => {
  const tool = useSlateStore((s) => s.tool);
  const nodes = useSlateStore((s) => s.nodes);
  const strokes = useSlateStore((s) => s.strokes);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const viewport = useSlateStore((s) => s.viewport);
  const settings = useSlateStore((s) => s.settings);
  const editingNodeId = useSlateStore((s) => s.editingNodeId);
  const editingEdgeId = useSlateStore((s) => s.editingEdgeId);
  const croppingNodeId = useSlateStore((s) => s.croppingNodeId);

  const pushHistory = useSlateStore((s) => s.pushHistory);
  const applyLiveTransform = useSlateStore((s) => s.applyLiveTransform);
  const commitTransform = useSlateStore((s) => s.commitTransform);

  const sessionRef = useRef<ActiveTransformSession | null>(null);
  const rafRef = useRef<number | null>(null);
  const latestEvtRef = useRef<{
    clientX: number;
    clientY: number;
    shiftKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
  } | null>(null);
  const [resizeFeedback, setResizeFeedback] = useState<ResizeFeedback | null>(null);

  useEffect(() => {
    // Esc mid-resize/rotate puts everything back where it was.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !sessionRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      sessionRef.current = null;
      latestEvtRef.current = null;
      setResizeFeedback(null);
      onRotationFeedback(null);
      onTransformingChange(false);
      useSlateStore.getState().cancelHistoryGesture();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [onRotationFeedback, onTransformingChange]);

  const isHidden =
    disabled ||
    tool !== 'select' ||
    Boolean(editingNodeId) ||
    Boolean(editingEdgeId) ||
    Boolean(croppingNodeId) ||
    selectedIds.length === 0;

  // If the overlay hides or unmounts mid-drag (e.g. external reload, tool change), cancel cleanly so
  // `isTransforming` never gets stuck true and hides the SelectionOverlay pill.
  useEffect(() => {
    if (!isHidden || !sessionRef.current) return;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    sessionRef.current = null;
    latestEvtRef.current = null;
    setResizeFeedback(null);
    onRotationFeedback(null);
    onTransformingChange(false);
    useSlateStore.getState().cancelHistoryGesture();
  }, [isHidden, onRotationFeedback, onTransformingChange]);

  useEffect(() => {
    return () => {
      if (sessionRef.current) {
        sessionRef.current = null;
        latestEvtRef.current = null;
        onRotationFeedback(null);
        onTransformingChange(false);
        useSlateStore.getState().cancelHistoryGesture();
      }
    };
  }, [onRotationFeedback, onTransformingChange]);

  // Memoize unlocked selection & multi-select world bounds so pan/zoom never rescans nodes/strokes.
  const selectionGeom = useMemo(() => {
    if (isHidden) return null;
    const selSet = new Set(selectedIds);
    const selNodes = nodes.filter((n) => selSet.has(n.id) && !n.locked);
    const selStrokes = strokes.filter((st) => selSet.has(st.id) && !st.locked);
    const totalUnlocked = selNodes.length + selStrokes.length;
    if (totalUnlocked === 0) return null;

    const isSingleNode = selNodes.length === 1 && selStrokes.length === 0;
    const isSingleStroke = selStrokes.length === 1 && selNodes.length === 0;
    const isMulti = totalUnlocked >= 2;
    const singleNode = isSingleNode ? selNodes[0] : undefined;
    const singleStroke = isSingleStroke ? selStrokes[0] : undefined;

    let boxX = 0;
    let boxY = 0;
    let boxW = 0;
    let boxH = 0;
    let boxRot = 0;

    if (singleNode) {
      boxX = singleNode.x;
      boxY = singleNode.y;
      boxW = singleNode.width;
      boxH = singleNode.height;
      boxRot = singleNode.rotation || 0;
    } else if (singleStroke) {
      boxX = singleStroke.x ?? 0;
      boxY = singleStroke.y ?? 0;
      boxW = Math.max(8, singleStroke.width ?? 8);
      boxH = Math.max(8, singleStroke.height ?? 8);
      boxRot = singleStroke.rotation || 0;
    } else {
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));
      const bounds = computeBoundsForItems(selNodes, [], selStrokes, nodeMap);
      if (!bounds) return null;
      boxX = bounds.x;
      boxY = bounds.y;
      boxW = bounds.width;
      boxH = bounds.height;
      boxRot = 0;
    }
    return { selNodes, selStrokes, isMulti, singleNode, singleStroke, boxX, boxY, boxW, boxH, boxRot };
  }, [isHidden, nodes, strokes, selectedIds]);

  if (!selectionGeom) {
    return null;
  }

  const { selNodes, selStrokes, isMulti, singleNode, singleStroke, boxX, boxY, boxW, boxH, boxRot } = selectionGeom;

  const toScreen = (wx: number, wy: number): Point => ({
    x: wx * viewport.scale + viewport.x,
    y: wy * viewport.scale + viewport.y,
  });

  const localToScreen = (lx: number, ly: number): Point => {
    const w = localToWorld(boxX, boxY, boxRot, lx, ly);
    return toScreen(w.x, w.y);
  };

  // Determine which handles to show
  const isAppTile = Boolean(
    singleNode && singleNode.type === 'app' && (singleNode.appStyle || 'tile') === 'tile',
  );
  const isTextOrCard = Boolean(
    singleNode &&
      (singleNode.type === 'text' ||
        singleNode.type === 'file' ||
        singleNode.type === 'link' ||
        singleNode.type === 'board' ||
        (singleNode.type === 'app' && singleNode.appStyle === 'card')),
  );

  const activeHandles: Exclude<TransformHandleId, 'rotate'>[] =
    isMulti || isAppTile
      ? ['nw', 'ne', 'se', 'sw']
      : isTextOrCard
        ? ['nw', 'ne', 'se', 'sw', 'w', 'e']
        : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  const handleLocalPos: Record<Exclude<TransformHandleId, 'rotate'>, [number, number]> = {
    nw: [0, 0],
    n: [boxW / 2, 0],
    ne: [boxW, 0],
    e: [boxW, boxH / 2],
    se: [boxW, boxH],
    s: [boxW / 2, boxH],
    sw: [0, boxH],
    w: [0, boxH / 2],
  };

  // Four screen corners for crisp SVG selection polygon
  const c0 = localToScreen(0, 0);
  const c1 = localToScreen(boxW, 0);
  const c2 = localToScreen(boxW, boxH);
  const c3 = localToScreen(0, boxH);
  const polyPoints = `${c0.x},${c0.y} ${c1.x},${c1.y} ${c2.x},${c2.y} ${c3.x},${c3.y}`;

  // Single rotate handle cleanly BELOW bottom edge, transformed by exact rotation matrix
  const bottomMid = localToScreen(boxW / 2, boxH);
  const rotateOffsetWorld = 28 / viewport.scale;
  const rotatePos = localToScreen(boxW / 2, boxH + rotateOffsetWorld);

  const processFrame = () => {
    rafRef.current = null;
    const sess = sessionRef.current;
    const ev = latestEvtRef.current;
    if (!sess || !ev) return;

    const vp = useSlateStore.getState().viewport;
    const curWorld: Point = {
      x: (ev.clientX - vp.x) / vp.scale,
      y: (ev.clientY - vp.y) / vp.scale,
    };

    const nodesPatch = new Map<string, Partial<CanvasNode>>();
    const strokesPatch = new Map<string, Partial<Stroke>>();

    if (sess.handle === 'rotate') {
      if (sess.singleNode) {
        const res = computeCenterLockedRotation(
          sess.snap,
          sess.startPointerWorld,
          curWorld,
          ev.shiftKey,
          ev.altKey,
        );
        nodesPatch.set(sess.singleNode.id, res);
        onRotationFeedback({ deg: res.rotation, x: ev.clientX + 16, y: ev.clientY - 26 });
      } else if (sess.singleStroke) {
        const res = computeCenterLockedRotation(
          sess.snap,
          sess.startPointerWorld,
          curWorld,
          ev.shiftKey,
          ev.altKey,
        );
        strokesPatch.set(sess.singleStroke.id, res);
        onRotationFeedback({ deg: res.rotation, x: ev.clientX + 16, y: ev.clientY - 26 });
      } else {
        // Group center-locked rotation
        const cx = sess.snap.x + sess.snap.width / 2;
        const cy = sess.snap.y + sess.snap.height / 2;
        const a0 = Math.atan2(sess.startPointerWorld.y - cy, sess.startPointerWorld.x - cx);
        const a1 = Math.atan2(curWorld.y - cy, curWorld.x - cx);
        const deltaDeg = snapRotationAngle(((a1 - a0) * 180) / Math.PI, ev.shiftKey, ev.altKey);
        const rad = (deltaDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        for (const n of sess.groupNodes) {
          const nc = localToWorld(n.x, n.y, n.rotation || 0, n.width / 2, n.height / 2);
          const dx = nc.x - cx;
          const dy = nc.y - cy;
          const newCx = cx + dx * cos - dy * sin;
          const newCy = cy + dx * sin + dy * cos;
          const nextRot = normalizeRotation((n.rotation || 0) + deltaDeg);
          const r2 = (nextRot * Math.PI) / 180;
          const nx = newCx - ((n.width / 2) * Math.cos(r2) - (n.height / 2) * Math.sin(r2));
          const ny = newCy - ((n.width / 2) * Math.sin(r2) + (n.height / 2) * Math.cos(r2));
          nodesPatch.set(n.id, {
            x: Number(nx.toFixed(2)),
            y: Number(ny.toFixed(2)),
            rotation: nextRot,
          });
        }
        for (const st of sess.groupStrokes) {
          const sw = Math.max(8, st.width ?? 8);
          const sh = Math.max(8, st.height ?? 8);
          const sc = localToWorld(st.x ?? 0, st.y ?? 0, st.rotation || 0, sw / 2, sh / 2);
          const dx = sc.x - cx;
          const dy = sc.y - cy;
          const newCx = cx + dx * cos - dy * sin;
          const newCy = cy + dx * sin + dy * cos;
          const nextRot = normalizeRotation((st.rotation || 0) + deltaDeg);
          const r2 = (nextRot * Math.PI) / 180;
          const nx = newCx - ((sw / 2) * Math.cos(r2) - (sh / 2) * Math.sin(r2));
          const ny = newCy - ((sw / 2) * Math.sin(r2) + (sh / 2) * Math.cos(r2));
          strokesPatch.set(st.id, {
            x: Number(nx.toFixed(2)),
            y: Number(ny.toFixed(2)),
            rotation: nextRot,
          });
        }
        onRotationFeedback({ deg: deltaDeg, x: ev.clientX + 16, y: ev.clientY - 26 });
      }
      applyLiveTransform(nodesPatch, strokesPatch);
      return;
    }

    // Resize handling (with live Alt center-scaling + universal smart alignment & dimension-matching)
    const stateNow = useSlateStore.getState();
    const excludeSet = new Set(stateNow.selectedIds);
    const snapOthers =
      !ev.ctrlKey && stateNow.settings.snapToObjects && Math.abs(sess.snap.rotation) < 0.01
        ? stateNow.nodes.filter((o) => !excludeSet.has(o.id))
        : [];
    const snapThreshold = 7 / Math.max(0.1, vp.scale);

    let feedbackW = sess.snap.width;
    let feedbackH = sess.snap.height;
    let guides: AlignmentGuide[] = [];
    let dimMatches: DimensionMatchGuide[] = [];

    if (sess.singleNode) {
      const n = sess.singleNode;
      const mode =
        n.type === 'text'
          ? 'text'
          : n.type === 'app'
            ? 'app'
            : n.type === 'file' || n.type === 'link' || n.type === 'board'
              ? 'card'
              : 'box';
      const keepRatio = n.type === 'image' ? !ev.shiftKey : ev.shiftKey;
      const minW = n.type === 'line' ? 24 : n.type === 'app' && (n.appStyle || 'tile') === 'tile' ? 38 : 28;
      const minH = n.type === 'line' ? 12 : n.type === 'app' && (n.appStyle || 'tile') === 'tile' ? 44 : 24;
      const res = computeAnchoredResize(sess.snap, sess.handle, curWorld, {
        mode,
        keepRatio,
        fromCenter: ev.altKey,
        minWidth: minW,
        minHeight: minH,
        node: n,
        fontCss: fontCss(n.fontFamily),
      });

      let finalX = res.x;
      let finalY = res.y;
      let finalW = res.width;
      let finalH = res.height;
      let finalFont = res.fontSize;
      let finalCardScale = res.cardScale;

      if (snapOthers.length > 0) {
        const isCornerHandle =
          sess.handle === 'nw' || sess.handle === 'ne' || sess.handle === 'se' || sess.handle === 'sw';
        const lockRatioForSnap =
          keepRatio || (isCornerHandle && (mode === 'text' || mode === 'card' || mode === 'app'));
        const snapped = computeResizeSnap(
          { x: finalX, y: finalY, width: finalW, height: finalH },
          sess.handle,
          snapOthers,
          snapThreshold,
          { fromCenter: ev.altKey, keepRatio: lockRatioForSnap, minWidth: minW, minHeight: minH },
        );
        guides = snapped.guides;
        dimMatches = snapped.dimMatches;
        if (guides.length > 0 || dimMatches.length > 0) {
          finalX = snapped.box.x;
          finalY = snapped.box.y;
          finalW = snapped.box.width;
          finalH = snapped.box.height;
          if (mode === 'app' && (n.appStyle || 'tile') === 'tile') {
            finalCardScale = Math.max(0.35, Number(Math.min(finalW / 108, finalH / 124).toFixed(3)));
          } else if (mode === 'card' || mode === 'app') {
            const baseH = n.type === 'file' ? 122 : 114;
            finalCardScale = Math.max(0.35, Number((finalH / baseH).toFixed(3)));
          } else if (mode === 'text') {
            if (isCornerHandle && finalFont !== undefined) {
              const r = finalW / Math.max(1, res.width);
              finalFont = Math.max(8, Number((finalFont * r).toFixed(2)));
            }
            const nextH = measureTightTextHeight(
              applyTextCase(n.text || '', n.textCase),
              finalW + 1,
              finalFont ?? (n.fontSize || 16),
              fontCss(n.fontFamily),
              n.lineHeight || 1.4,
              n.letterSpacing || 0,
              Boolean(n.hasBackground),
              n.fontWeight,
              n.fontStyle,
            );
            if (sess.handle === 'nw' || sess.handle === 'ne') {
              finalY = Number((sess.snap.y + sess.snap.height - nextH).toFixed(2));
            }
            finalH = nextH;
          }
        }
      }

      const patch: Partial<CanvasNode> = {
        x: finalX,
        y: finalY,
        width: finalW,
        height: finalH,
      };
      if (finalFont !== undefined && n.type === 'text') patch.fontSize = finalFont;
      if (finalCardScale !== undefined && (mode === 'card' || mode === 'app')) {
        patch.cardScale = finalCardScale;
      }
      nodesPatch.set(n.id, patch);
      feedbackW = finalW;
      feedbackH = finalH;
    } else if (sess.singleStroke) {
      const st = sess.singleStroke;
      const res = computeAnchoredResize(sess.snap, sess.handle, curWorld, {
        mode: 'box',
        keepRatio: ev.shiftKey,
        fromCenter: ev.altKey,
        minWidth: 16,
        minHeight: 16,
      });
      let box = { x: res.x, y: res.y, width: res.width, height: res.height };
      if (snapOthers.length > 0) {
        const snapped = computeResizeSnap(box, sess.handle, snapOthers, snapThreshold, {
          fromCenter: ev.altKey,
          minWidth: 16,
          minHeight: 16,
        });
        box = snapped.box;
        guides = snapped.guides;
        dimMatches = snapped.dimMatches;
      }
      const sx = box.width / Math.max(1, sess.snap.width);
      const sy = box.height / Math.max(1, sess.snap.height);
      const scaledPts = st.points.map((v, idx) => (idx % 2 === 0 ? v * sx : v * sy));
      strokesPatch.set(st.id, {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        points: scaledPts,
      });
      feedbackW = box.width;
      feedbackH = box.height;
    } else {
      // Multi-select proportional group resize anchored to opposite corner (or center with Alt)
      const res = computeAnchoredResize(sess.snap, sess.handle, curWorld, {
        mode: 'box',
        keepRatio: true,
        fromCenter: ev.altKey,
        minWidth: 32,
        minHeight: 32,
      });
      let box = { x: res.x, y: res.y, width: res.width, height: res.height };
      if (snapOthers.length > 0) {
        const snapped = computeResizeSnap(box, sess.handle, snapOthers, snapThreshold, {
          fromCenter: ev.altKey,
          keepRatio: true,
          minWidth: 32,
          minHeight: 32,
        });
        box = snapped.box;
        guides = snapped.guides;
        dimMatches = snapped.dimMatches;
      }
      const sx = box.width / Math.max(1, sess.snap.width);
      const sy = box.height / Math.max(1, sess.snap.height);
      const uniform = (sx + sy) / 2;

      for (const n of sess.groupNodes) {
        const nx = box.x + (n.x - sess.snap.x) * sx;
        const ny = box.y + (n.y - sess.snap.y) * sy;
        const nw = Math.max(24, Math.round(n.width * sx));
        let nh = Math.max(16, Math.round(n.height * sy));
        const patch: Partial<CanvasNode> = {
          x: Number(nx.toFixed(2)),
          y: Number(ny.toFixed(2)),
          width: nw,
          height: nh,
        };
        if (n.type === 'text') {
          const nextFs = Math.max(8, Number(((n.fontSize || 16) * uniform).toFixed(1)));
          patch.fontSize = nextFs;
          nh = measureTightTextHeight(
            applyTextCase(n.text || '', n.textCase),
            nw,
            nextFs,
            fontCss(n.fontFamily),
            n.lineHeight || 1.4,
            n.letterSpacing || 0,
            Boolean(n.hasBackground),
            n.fontWeight,
            n.fontStyle,
          );
          patch.height = nh;
        } else if (n.type === 'file' || n.type === 'link' || n.type === 'board' || n.type === 'app') {
          const nextSc = Math.max(0.35, Number(((n.cardScale || 1) * uniform).toFixed(3)));
          patch.cardScale = nextSc;
          if (n.type === 'app' && (n.appStyle || 'tile') === 'tile') {
            patch.width = Math.max(38, Math.round(n.width * sx));
            patch.height = Math.max(44, Math.round(n.height * sy));
          } else {
            patch.height = Math.max(52, Math.round((n.type === 'file' ? 122 : 114) * nextSc));
          }
        }
        nodesPatch.set(n.id, patch);
      }
      for (const st of sess.groupStrokes) {
        const nx = box.x + ((st.x ?? 0) - sess.snap.x) * sx;
        const ny = box.y + ((st.y ?? 0) - sess.snap.y) * sy;
        strokesPatch.set(st.id, {
          x: Number(nx.toFixed(2)),
          y: Number(ny.toFixed(2)),
          width: Math.max(8, Math.round((st.width ?? 8) * sx)),
          height: Math.max(8, Math.round((st.height ?? 8) * sy)),
          strokeWidth: Math.max(1, Number((st.strokeWidth * uniform).toFixed(2))),
          points: st.points.map((v, idx) => (idx % 2 === 0 ? v * sx : v * sy)),
        });
      }
      feedbackW = box.width;
      feedbackH = box.height;
    }

    setResizeFeedback({
      width: Math.round(feedbackW),
      height: Math.round(feedbackH),
      x: Math.min(window.innerWidth - 110, ev.clientX + 16),
      y: Math.min(window.innerHeight - 38, ev.clientY + 18),
      guides,
      dimMatches,
    });
    applyLiveTransform(nodesPatch, strokesPatch);
  };

  const startHandleTransform = (
    handle: TransformHandleId,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    if (effectiveMouseButton(e) !== 0 || sessionRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    useSlateStore.getState().setContextMenu(null);
    pushHistory();
    const vp = useSlateStore.getState().viewport;
    sessionRef.current = {
      handle,
      startPointerWorld: {
        x: (e.clientX - vp.x) / vp.scale,
        y: (e.clientY - vp.y) / vp.scale,
      },
      singleNode: singleNode ? { ...singleNode } : undefined,
      singleStroke: singleStroke
        ? { ...singleStroke, points: [...singleStroke.points] }
        : undefined,
      snap: {
        x: boxX,
        y: boxY,
        width: boxW,
        height: boxH,
        rotation: boxRot,
        fontSize: singleNode?.fontSize,
        cardScale: singleNode?.cardScale,
      },
      groupNodes: selNodes.map((n) => ({ ...n })),
      groupStrokes: selStrokes.map((st) => ({ ...st, points: [...st.points] })),
    };
    onTransformingChange(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sessionRef.current) return;
    e.stopPropagation();
    latestEvtRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey || e.metaKey,
    };
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(processFrame);
    }
  };

  const endHandleTransform = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sessionRef.current) return;
    e.stopPropagation();
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      processFrame();
    }
    sessionRef.current = null;
    latestEvtRef.current = null;
    setResizeFeedback(null);
    onRotationFeedback(null);
    onTransformingChange(false);
    // A press on a handle without moving must not leave an empty undo step (or wipe redo).
    useSlateStore.getState().discardHistoryIfUnchanged();
    commitTransform();
  };

  // Double-clicking the rotate handle resets rotation of selected item(s) to 0° around their center.
  const resetRotationToZero = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const anyRotated =
      selNodes.some((n) => (n.rotation || 0) !== 0) ||
      selStrokes.some((st) => (st.rotation || 0) !== 0);
    if (!anyRotated) return;

    const nodesPatch = new Map<string, Partial<CanvasNode>>();
    const strokesPatch = new Map<string, Partial<Stroke>>();

    for (const n of selNodes) {
      if ((n.rotation || 0) === 0) continue;
      const pos = computeResetRotationPosition(n.x, n.y, n.width, n.height, n.rotation || 0);
      nodesPatch.set(n.id, {
        x: pos.x,
        y: pos.y,
        rotation: 0,
      });
    }
    for (const st of selStrokes) {
      if ((st.rotation || 0) === 0) continue;
      const sx = st.x ?? 0;
      const sy = st.y ?? 0;
      const sw = Math.max(8, st.width ?? 8);
      const sh = Math.max(8, st.height ?? 8);
      const pos = computeResetRotationPosition(sx, sy, sw, sh, st.rotation || 0);
      strokesPatch.set(st.id, {
        x: pos.x,
        y: pos.y,
        rotation: 0,
      });
    }

    pushHistory();
    applyLiveTransform(nodesPatch, strokesPatch);
    commitTransform();
    useSlateStore.getState().showToast('Rotation reset to 0°');
  };

  return (
    <div className="transform-overlay" aria-hidden="true">
      {/* Crisp Vector Selection Box, Single Bottom Rotate Stalk, & Live Resize Guides */}
      <svg className="transform-svg">
        {resizeFeedback?.guides.map((g, idx) =>
          g.orientation === 'v' ? (
            <line
              key={`rg-v-${idx}`}
              x1={toScreen(g.pos, 0).x}
              y1={toScreen(0, g.start).y}
              x2={toScreen(g.pos, 0).x}
              y2={toScreen(0, g.end).y}
              stroke="#f43f5e"
              strokeWidth={1.25}
              strokeDasharray="4 4"
            />
          ) : (
            <line
              key={`rg-h-${idx}`}
              x1={toScreen(g.start, 0).x}
              y1={toScreen(0, g.pos).y}
              x2={toScreen(g.end, 0).x}
              y2={toScreen(0, g.pos).y}
              stroke="#f43f5e"
              strokeWidth={1.25}
              strokeDasharray="4 4"
            />
          ),
        )}
        {resizeFeedback?.dimMatches.map((dm, idx) => {
          const boxes = [dm.targetBox, dm.matchBox];
          return boxes.map((b, bIdx) => {
            if (dm.axis === 'w') {
              const p1 = toScreen(b.x, b.y + b.height);
              const p2 = toScreen(b.x + b.width, b.y + b.height);
              const yBar = p1.y + 10;
              return (
                <g key={`dm-w-${idx}-${bIdx}`}>
                  <line x1={p1.x} y1={yBar} x2={p2.x} y2={yBar} stroke="var(--accent)" strokeWidth={1.5} />
                  <line x1={p1.x} y1={yBar - 4} x2={p1.x} y2={yBar + 4} stroke="var(--accent)" strokeWidth={1.5} />
                  <line x1={p2.x} y1={yBar - 4} x2={p2.x} y2={yBar + 4} stroke="var(--accent)" strokeWidth={1.5} />
                </g>
              );
            }
            const p1 = toScreen(b.x + b.width, b.y);
            const p2 = toScreen(b.x + b.width, b.y + b.height);
            const xBar = p1.x + 10;
            return (
              <g key={`dm-h-${idx}-${bIdx}`}>
                <line x1={xBar} y1={p1.y} x2={xBar} y2={p2.y} stroke="var(--accent)" strokeWidth={1.5} />
                <line x1={xBar - 4} y1={p1.y} x2={xBar + 4} y2={p1.y} stroke="var(--accent)" strokeWidth={1.5} />
                <line x1={xBar - 4} y1={p2.y} x2={xBar + 4} y2={p2.y} stroke="var(--accent)" strokeWidth={1.5} />
              </g>
            );
          });
        })}
        <polygon
          points={polyPoints}
          fill="none"
          stroke={settings.accentColor}
          strokeWidth={1.5}
        />
        <line
          x1={bottomMid.x}
          y1={bottomMid.y}
          x2={rotatePos.x}
          y2={rotatePos.y}
          stroke={settings.accentColor}
          strokeWidth={1.25}
          strokeOpacity={0.75}
        />
      </svg>

      {resizeFeedback?.dimMatches.map((dm, idx) => {
        const mb = dm.matchBox;
        const pos =
          dm.axis === 'w'
            ? toScreen(mb.x + mb.width / 2, mb.y + mb.height)
            : toScreen(mb.x + mb.width, mb.y + mb.height / 2);
        return (
          <div
            key={`dm-pill-${idx}`}
            className="dim-match-pill"
            style={{
              left: dm.axis === 'w' ? pos.x : pos.x + 16,
              top: dm.axis === 'w' ? pos.y + 18 : pos.y,
            }}
          >
            {dm.value}px
          </div>
        );
      })}

      {resizeFeedback && (
        <div
          className="resize-dim-pill"
          style={{ left: resizeFeedback.x, top: resizeFeedback.y }}
        >
          {resizeFeedback.width} × {resizeFeedback.height}
        </div>
      )}

      {/* Corner Circles & Slim Pill Edge Handles */}
      {activeHandles.map((h) => {
        const [lx, ly] = handleLocalPos[h];
        const pos = localToScreen(lx, ly);
        const isVertPill = h === 'w' || h === 'e';
        const isHorizPill = h === 'n' || h === 's';
        const kindClass = isVertPill
          ? 'edge-pill-v'
          : isHorizPill
            ? 'edge-pill-h'
            : 'corner-dot';
        return (
          <div
            key={h}
            className={`transform-handle ${kindClass}`}
            style={{
              left: pos.x,
              top: pos.y,
              cursor: getHandleCursor(h, boxRot),
              transform: `translate(-50%, -50%) rotate(${boxRot}deg)`,
            }}
            onPointerDown={(e) => startHandleTransform(h, e)}
            onPointerMove={handlePointerMove}
            onPointerUp={endHandleTransform}
            onPointerCancel={endHandleTransform}
          />
        );
      })}

      {/* Single Clean Circular Rotate Handle Below Bottom Edge */}
      <div
        className="transform-handle rotate-handle"
        title={formatPlatformHint('Drag to rotate (Shift: 15° snap, Alt: free) — double-click to reset 0°')}
        style={{
          left: rotatePos.x,
          top: rotatePos.y,
          transform: 'translate(-50%, -50%)',
        }}
        onPointerDown={(e) => startHandleTransform('rotate', e)}
        onPointerMove={handlePointerMove}
        onPointerUp={endHandleTransform}
        onPointerCancel={endHandleTransform}
        onDoubleClick={resetRotationToZero}
      >
        <RotateCw size={11} />
      </div>
    </div>
  );
});
