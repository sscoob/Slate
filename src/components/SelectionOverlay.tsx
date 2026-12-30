import { formatPlatformHint } from '../platform.ts';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Copy, Lock, MoreHorizontal, Paintbrush, Trash2, Unlock } from 'lucide-react';
import { computeBoundsForItems, composeCropRect, computeCroppedFrame, worldToLocal } from '../geometry';
import { useSlateStore } from '../store';

interface SelectionOverlayProps {
  isInteracting: boolean;
  rotationFeedback: { deg: number; x: number; y: number } | null;
}

export const SelectionOverlay: React.FC<SelectionOverlayProps> = React.memo(({
  isInteracting,
  rotationFeedback,
}) => {
  const hasSelection = useSlateStore((s) => s.selectedIds.length > 0);
  const hasCropping = useSlateStore((s) => Boolean(s.croppingNodeId));
  // During active pan/drag/transform, the micro-action pill is hidden; avoid mounting inner store subscriptions.
  if ((!hasSelection || isInteracting) && !hasCropping && !rotationFeedback) return null;
  return (
    <SelectionOverlayInner
      isInteracting={isInteracting}
      rotationFeedback={rotationFeedback}
    />
  );
});

const SelectionOverlayInner: React.FC<SelectionOverlayProps> = ({
  isInteracting,
  rotationFeedback,
}) => {
  const nodes = useSlateStore((s) => s.nodes);
  const edges = useSlateStore((s) => s.edges);
  const strokes = useSlateStore((s) => s.strokes);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const viewport = useSlateStore((s) => s.viewport);
  const uiScale = useSlateStore((s) => s.settings.uiScale || 1);
  const sidebarOpen = useSlateStore((s) => s.sidebarOpen);
  const editingNodeId = useSlateStore((s) => s.editingNodeId);
  const editingEdgeId = useSlateStore((s) => s.editingEdgeId);
  const croppingNodeId = useSlateStore((s) => s.croppingNodeId);
  const formatPainterActive = useSlateStore((s) => s.formatPainterActive);

  const duplicateSelected = useSlateStore((s) => s.duplicateSelected);
  const copyStyleFromSelection = useSlateStore((s) => s.copyStyleFromSelection);
  const toggleLockSelected = useSlateStore((s) => s.toggleLockSelected);
  const deleteSelected = useSlateStore((s) => s.deleteSelected);
  const setContextMenu = useSlateStore((s) => s.setContextMenu);
  const updateNode = useSlateStore((s) => s.updateNode);
  const setCroppingNodeId = useSlateStore((s) => s.setCroppingNodeId);

  const croppingNode = croppingNodeId
    ? nodes.find((n) => n.id === croppingNodeId)
    : undefined;

  // Local non-destructive crop box (0..1 fractions) while cropping
  const [cropRect, setCropRect] = useState({ x: 0, y: 0, w: 1, h: 1 });
  const [resetCrop, setResetCrop] = useState(false);

  useEffect(() => {
    if (croppingNode) {
      // The frame already shows the stored crop, so a new window starts over the visible image.
      setCropRect({ x: 0, y: 0, w: 1, h: 1 });
      setResetCrop(false);
    }
  }, [croppingNodeId]);

  const cropPatch = (rect: typeof cropRect) => {
    // Resize the frame with the crop so the kept area is never stretched or squashed.
    const frame = croppingNode ? computeCroppedFrame(croppingNode, rect, resetCrop) : {};
    if (resetCrop) return { ...frame, cropX: 0, cropY: 0, cropWidth: 1, cropHeight: 1 };
    const next = composeCropRect(
      {
        x: croppingNode?.cropX,
        y: croppingNode?.cropY,
        width: croppingNode?.cropWidth,
        height: croppingNode?.cropHeight,
      },
      rect,
    );
    return {
      ...frame,
      cropX: Number(next.x.toFixed(4)),
      cropY: Number(next.y.toFixed(4)),
      cropWidth: Number(next.w.toFixed(4)),
      cropHeight: Number(next.h.toFixed(4)),
    };
  };

  const commitCrop = () => {
    if (!croppingNode) return;
    const untouched = !resetCrop && cropRect.x === 0 && cropRect.y === 0 && cropRect.w === 1 && cropRect.h === 1;
    if (!untouched) updateNode(croppingNode.id, cropPatch(cropRect), true);
    setCroppingNodeId(null);
  };

  useEffect(() => {
    if (!croppingNode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitCrop();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setCroppingNodeId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [croppingNode, cropRect, resetCrop, updateNode, setCroppingNodeId]);

  // Ends an in-flight crop drag if crop mode exits (Esc/Enter) or the overlay unmounts mid-drag.
  const cropDragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cropDragCleanup.current?.(), [croppingNodeId]);

  const startCropDrag = (
    edge: 'left' | 'right' | 'top' | 'bottom',
    e: React.MouseEvent,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    if (!croppingNode) return;
    setResetCrop(false);
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...cropRect };
    const screenW = croppingNode.width * viewport.scale;
    const screenH = croppingNode.height * viewport.scale;

    const onMove = (me: MouseEvent) => {
      const local = worldToLocal(startX, startY, croppingNode.rotation || 0, me.clientX, me.clientY);
      const dx = local.x / Math.max(1, screenW);
      const dy = local.y / Math.max(1, screenH);
      setCropRect((prev) => {
        const next = { ...prev };
        if (edge === 'left') {
          const nx = Math.max(0, Math.min(orig.x + orig.w - 0.15, orig.x + dx));
          next.w = orig.x + orig.w - nx;
          next.x = nx;
        } else if (edge === 'right') {
          next.w = Math.max(0.15, Math.min(1 - orig.x, orig.w + dx));
        } else if (edge === 'top') {
          const ny = Math.max(0, Math.min(orig.y + orig.h - 0.15, orig.y + dy));
          next.h = orig.y + orig.h - ny;
          next.y = ny;
        } else if (edge === 'bottom') {
          next.h = Math.max(0.15, Math.min(1 - orig.y, orig.h + dy));
        }
        return next;
      });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
      if (cropDragCleanup.current === onUp) cropDragCleanup.current = null;
    };
    cropDragCleanup.current?.();
    cropDragCleanup.current = onUp;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  // Floating Micro-Action Pill above selection
  const showPill =
    selectedIds.length > 0 &&
    !isInteracting &&
    !editingNodeId &&
    !editingEdgeId &&
    !croppingNodeId;

  // World bounds & lock state only change when items or selection change, NOT on every pan/zoom frame.
  const selectionInfo = useMemo(() => {
    if (selectedIds.length === 0) return null;
    const selSet = new Set(selectedIds);
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const selNodes = nodes.filter((n) => selSet.has(n.id));
    const selEdges = edges.filter((e) => selSet.has(e.id));
    const selStrokes = strokes.filter((s) => selSet.has(s.id));
    const locked =
      selNodes.some((n) => n.locked) ||
      selEdges.some((e) => e.locked) ||
      selStrokes.some((s) => s.locked);
    const bounds = computeBoundsForItems(selNodes, selEdges, selStrokes, nodeMap);
    return { bounds, locked };
  }, [nodes, edges, strokes, selectedIds]);

  const [topClearance, setTopClearance] = useState(128);
  useLayoutEffect(() => {
    const stack = document.querySelector('.floating-stack.top-center');
    const bottom = stack ? stack.getBoundingClientRect().bottom : 0;
    const next = Math.max(128 * uiScale, Math.ceil(bottom + 14));
    setTopClearance((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
  }, [selectedIds, uiScale, showPill]);

  let pillPos: { left: number; top: number } | null = null;
  const anyLocked = selectionInfo?.locked ?? false;
  if (showPill && selectionInfo?.bounds) {
    const bounds = selectionInfo.bounds;
    const minLeft = (sidebarOpen ? 286 : 120) * uiScale;
    const maxLeft = Math.max(minLeft, window.innerWidth - 120 * uiScale);
    const centerX = (bounds.x + bounds.width / 2) * viewport.scale + viewport.x;
    const safeTop = Math.max(128 * uiScale, topClearance);
    const aboveY = bounds.y * viewport.scale + viewport.y - 52 * uiScale;
    const belowY = (bounds.y + bounds.height) * viewport.scale + viewport.y + 54 * uiScale;
    const chosenTop =
      aboveY >= safeTop
        ? aboveY
        : Math.min(window.innerHeight - 64 * uiScale, belowY);
    pillPos = {
      left: Math.max(minLeft, Math.min(maxLeft, centerX)),
      top: Math.max(76 * uiScale, Math.min(window.innerHeight - 64 * uiScale, chosenTop)),
    };
  }

  return (
    <>
      {pillPos && (
        <div
          className="micro-action-pill"
          style={{ left: pillPos.left, top: pillPos.top }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            className="micro-btn"
            title={formatPlatformHint('Duplicate (Ctrl+D)')}
            onClick={duplicateSelected}
          >
            <Copy size={13} />
          </button>
          <button
            className={`micro-btn ${formatPainterActive ? 'active' : ''}`}
            title={formatPlatformHint('Copy Style / Format Painter (Ctrl+Alt+C)')}
            onClick={() => copyStyleFromSelection(true)}
          >
            <Paintbrush size={13} />
          </button>
          <button
            className={`micro-btn ${anyLocked ? 'active' : ''}`}
            title={formatPlatformHint(anyLocked ? 'Unlock (Ctrl+L)' : 'Lock (Ctrl+L)')}
            onClick={toggleLockSelected}
          >
            {anyLocked ? <Unlock size={13} /> : <Lock size={13} />}
          </button>
          <button
            className="micro-btn danger"
            title="Delete (Del)"
            onClick={deleteSelected}
          >
            <Trash2 size={13} />
          </button>
          <button
            className="micro-btn"
            title="More actions"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setContextMenu({
                x: rect.left,
                y: rect.bottom + 6,
                worldX: (rect.left - viewport.x) / viewport.scale,
                worldY: (rect.bottom - viewport.y) / viewport.scale,
                targetId: selectedIds[0],
              });
            }}
          >
            <MoreHorizontal size={13} />
          </button>
        </div>
      )}

      {/* Live Rotation Degree Pill */}
      {rotationFeedback && (
        <div
          className="degree-pill"
          style={{ left: rotationFeedback.x, top: rotationFeedback.y }}
        >
          {rotationFeedback.deg}°
        </div>
      )}

      {/* In-Place Image Cropper */}
      {croppingNode && (
        <div
          className="crop-overlay-backdrop"
          onMouseDown={() => {
            commitCrop();
          }}
        >
          <div
            className="crop-frame"
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              left: croppingNode.x * viewport.scale + viewport.x,
              top: croppingNode.y * viewport.scale + viewport.y,
              width: croppingNode.width * viewport.scale,
              height: croppingNode.height * viewport.scale,
              transform: `rotate(${croppingNode.rotation || 0}deg)`,
              transformOrigin: 'top left',
            }}
          >
            <div
              className="crop-window"
              style={{
                left: `${cropRect.x * 100}%`,
                top: `${cropRect.y * 100}%`,
                width: `${cropRect.w * 100}%`,
                height: `${cropRect.h * 100}%`,
              }}
            >
              <div className="crop-handle left" onMouseDown={(e) => startCropDrag('left', e)} />
              <div className="crop-handle right" onMouseDown={(e) => startCropDrag('right', e)} />
              <div className="crop-handle top" onMouseDown={(e) => startCropDrag('top', e)} />
              <div className="crop-handle bottom" onMouseDown={(e) => startCropDrag('bottom', e)} />
            </div>
            <div className="crop-actions">
              <button
                className="mini-pill-btn"
                onClick={() => {
                  setCropRect({ x: 0, y: 0, w: 1, h: 1 });
                  setResetCrop(true);
                }}
              >
                Reset
              </button>
              <button
                className="mini-pill-btn"
                onClick={() => setCroppingNodeId(null)}
              >
                Cancel
              </button>
              <button
                className="mini-pill-btn active"
                onClick={() => {
                  commitCrop();
                }}
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
