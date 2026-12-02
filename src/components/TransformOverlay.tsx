import React, { useEffect, useRef } from 'react';
import { RotateCw } from 'lucide-react';
import {
  applyTextCase,
  computeAnchoredResize,
  computeBoundsForItems,
  computeCenterLockedRotation,
  localToWorld,
  measureTightTextHeight,
  snapRotationAngle,
  type Point,
  type TransformHandleId,
  type TransformSnapshot,
} from '../geometry';
import { useSlateStore } from '../store';
import { FONT_FAMILIES, type CanvasNode, type Stroke } from '../types';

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

export const TransformOverlay: React.FC<TransformOverlayProps> = ({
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
  } | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  if (
    disabled ||
    tool !== 'select' ||
    editingNodeId ||
    editingEdgeId ||
    croppingNodeId ||
    selectedIds.length === 0
  ) {
    return null;
  }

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
          const nextRot = (n.rotation || 0) + deltaDeg;
          const r2 = (nextRot * Math.PI) / 180;
          const nx = newCx - ((n.width / 2) * Math.cos(r2) - (n.height / 2) * Math.sin(r2));
          const ny = newCy - ((n.width / 2) * Math.sin(r2) + (n.height / 2) * Math.cos(r2));
          nodesPatch.set(n.id, {
            x: Number(nx.toFixed(2)),
            y: Number(ny.toFixed(2)),
            rotation: Number(nextRot.toFixed(1)),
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
          const nextRot = (st.rotation || 0) + deltaDeg;
          const r2 = (nextRot * Math.PI) / 180;
          const nx = newCx - ((sw / 2) * Math.cos(r2) - (sh / 2) * Math.sin(r2));
          const ny = newCy - ((sw / 2) * Math.sin(r2) + (sh / 2) * Math.cos(r2));
          strokesPatch.set(st.id, {
            x: Number(nx.toFixed(2)),
            y: Number(ny.toFixed(2)),
            rotation: Number(nextRot.toFixed(1)),
          });
        }
        onRotationFeedback({ deg: deltaDeg, x: ev.clientX + 16, y: ev.clientY - 26 });
      }
      applyLiveTransform(nodesPatch, strokesPatch);
      return;
    }

    // Resize handling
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
      const res = computeAnchoredResize(sess.snap, sess.handle, curWorld, {
        mode,
        keepRatio,
        minWidth: n.type === 'line' ? 24 : 28,
        minHeight: n.type === 'line' ? 12 : 24,
        node: n,
        fontCss: FONT_FAMILIES[n.fontFamily || 'sans'].css,
      });
      const patch: Partial<CanvasNode> = {
        x: res.x,
        y: res.y,
        width: res.width,
        height: res.height,
      };
      if (res.fontSize !== undefined && n.type === 'text') patch.fontSize = res.fontSize;
      if (res.cardScale !== undefined && (mode === 'card' || mode === 'app')) {
        patch.cardScale = res.cardScale;
      }
      nodesPatch.set(n.id, patch);
    } else if (sess.singleStroke) {
      const st = sess.singleStroke;
      const res = computeAnchoredResize(sess.snap, sess.handle, curWorld, {
        mode: 'box',
        keepRatio: ev.shiftKey,
        minWidth: 16,
        minHeight: 16,
      });
      const sx = res.width / Math.max(1, sess.snap.width);
      const sy = res.height / Math.max(1, sess.snap.height);
      const scaledPts = st.points.map((v, idx) => (idx % 2 === 0 ? v * sx : v * sy));
      strokesPatch.set(st.id, {
        x: res.x,
        y: res.y,
        width: res.width,
        height: res.height,
        points: scaledPts,
      });
    } else {
      // Multi-select proportional group resize anchored to opposite corner
      const res = computeAnchoredResize(sess.snap, sess.handle, curWorld, {
        mode: 'box',
        keepRatio: true,
        minWidth: 32,
        minHeight: 32,
      });
      const sx = res.width / Math.max(1, sess.snap.width);
      const sy = res.height / Math.max(1, sess.snap.height);
      const uniform = (sx + sy) / 2;

      for (const n of sess.groupNodes) {
        const nx = res.x + (n.x - sess.snap.x) * sx;
        const ny = res.y + (n.y - sess.snap.y) * sy;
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
            FONT_FAMILIES[n.fontFamily || 'sans'].css,
            n.lineHeight || 1.4,
            n.letterSpacing || 0,
            Boolean(n.hasBackground),
            n.fontWeight,
            n.fontStyle,
          );
          patch.height = nh;
        } else if (n.type === 'file' || n.type === 'link' || n.type === 'board' || n.type === 'app') {
          const nextSc = Math.max(0.5, Number(((n.cardScale || 1) * uniform).toFixed(3)));
          patch.cardScale = nextSc;
          if (n.type === 'app' && (n.appStyle || 'tile') === 'tile') {
            patch.width = Math.round(108 * nextSc);
            patch.height = Math.round(124 * nextSc);
          } else {
            patch.height = Math.round((n.type === 'file' ? 122 : 114) * nextSc);
          }
        }
        nodesPatch.set(n.id, patch);
      }
      for (const st of sess.groupStrokes) {
        const nx = res.x + ((st.x ?? 0) - sess.snap.x) * sx;
        const ny = res.y + ((st.y ?? 0) - sess.snap.y) * sy;
        strokesPatch.set(st.id, {
          x: Number(nx.toFixed(2)),
          y: Number(ny.toFixed(2)),
          width: Math.max(8, Math.round((st.width ?? 8) * sx)),
          height: Math.max(8, Math.round((st.height ?? 8) * sy)),
          points: st.points.map((v, idx) => (idx % 2 === 0 ? v * sx : v * sy)),
        });
      }
    }

    applyLiveTransform(nodesPatch, strokesPatch);
  };

  const startHandleTransform = (
    handle: TransformHandleId,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);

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
    onRotationFeedback(null);
    onTransformingChange(false);
    commitTransform();
  };

  return (
    <div className="transform-overlay" aria-hidden="true">
      {/* Crisp Vector Selection Box & Single Bottom Rotate Stalk */}
      <svg className="transform-svg">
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
        title="Drag to rotate (Shift: 15° snap, Alt: free)"
        style={{
          left: rotatePos.x,
          top: rotatePos.y,
          transform: 'translate(-50%, -50%)',
        }}
        onPointerDown={(e) => startHandleTransform('rotate', e)}
        onPointerMove={handlePointerMove}
        onPointerUp={endHandleTransform}
        onPointerCancel={endHandleTransform}
      >
        <RotateCw size={11} />
      </div>
    </div>
  );
};
