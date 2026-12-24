import { ModalBackdrop } from './ModalBackdrop';
import React, { useState } from 'react';
import Konva from 'konva';
import { Copy, Download, X } from 'lucide-react';
import { copyPngToSystemClipboard } from '../clipboardPng';
import { buildSvgExport, edgesWithinSelection } from '../geometry';
import { ipc } from '../ipc';
import { exportStageToPngDataUrl, useSlateStore } from '../store';

export const ExportModal: React.FC = () => {
  const open = useSlateStore((s) => s.exportModalOpen);
  const setExportModalOpen = useSlateStore((s) => s.setExportModalOpen);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const showToast = useSlateStore((s) => s.showToast);

  const [format, setFormat] = useState<'png' | 'svg'>('png');
  const [scope, setScope] = useState<'all' | 'selection'>('all');
  const [scale, setScale] = useState<1 | 2 | 3>(2);
  const [transparentBg, setTransparentBg] = useState(false);
  const [busy, setBusy] = useState<'save' | 'copy' | null>(null);

  if (!open) return null;

  const hasSelection = selectedIds.length > 0;
  const effectiveScope = scope === 'selection' && hasSelection ? 'selection' : 'all';

  const generateSvg = async (): Promise<string | null> => {
    const s = useSlateStore.getState();
    const selSet = new Set(s.selectedIds);
    const nodeMap = new Map(s.nodes.map((n) => [n.id, n]));
    const nodes =
      effectiveScope === 'selection'
        ? s.nodes.filter((n) => selSet.has(n.id))
        : s.nodes;
    const edges =
      effectiveScope === 'selection'
        ? edgesWithinSelection(s.edges, selSet)
        : s.edges;
    const strokes =
      effectiveScope === 'selection'
        ? s.strokes.filter((st) => selSet.has(st.id))
        : s.strokes;
    if (nodes.length === 0 && edges.length === 0 && strokes.length === 0) {
      return null;
    }
    const imageData = new Map<string, string>();
    const imagePaths = new Set(
      nodes
        .map((n) => (n.type === 'image' ? n.file : n.type === 'app' ? n.iconFile : undefined))
        .filter((p): p is string => Boolean(p)),
    );
    await Promise.all(
      [...imagePaths].map(async (path) => {
        try {
          imageData.set(path, await ipc.readImageDataUrl(path));
        } catch {
          // Broken asset: SVG falls back to a placeholder tile.
        }
      }),
    );
    return buildSvgExport(
      nodes,
      edges,
      strokes,
      nodeMap,
      transparentBg,
      s.settings.canvasBg,
      imageData,
      (layout) => {
        // Use the same line breaks as the canvas, including off-screen notes.
        const text = new Konva.Text(layout);
        const lines = text.textArr.map((line) => line.text);
        text.destroy();
        return lines;
      },
    );
  };

  const handleExport = async () => {
    if (busy) return;
    setBusy('save');
    const scopeSuffix = effectiveScope === 'selection' ? ' (selection)' : '';
    const baseName = `${activeBoardId || 'slate'}${scopeSuffix}.${format}`;
    try {
      if (format === 'png') {
        const dataUrl = await exportStageToPngDataUrl({
          selectionOnly: effectiveScope === 'selection',
          transparentBg,
          pixelRatio: scale,
        });
        if (!dataUrl) {
          showToast('Nothing to export');
          return;
        }
        const saved = await ipc.saveExportFile(baseName, 'png', dataUrl, true);
        if (saved) showToast(`Exported ${scale}x PNG to ${saved}`);
      } else {
        const svg = await generateSvg();
        if (!svg) {
          showToast('Nothing to export');
          return;
        }
        const saved = await ipc.saveExportFile(baseName, 'svg', svg, false);
        if (saved) showToast(`Exported SVG to ${saved}`);
      }
      setExportModalOpen(false);
    } catch (err) {
      showToast(`Export failed: ${String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async () => {
    if (busy) return;
    setBusy('copy');
    try {
      if (format === 'png') {
        const ok = await copyPngToSystemClipboard(effectiveScope === 'selection', {
          transparentBg,
          pixelRatio: scale,
        });
        if (!ok) {
          showToast('Nothing to copy');
          return;
        }
        showToast(`Copied ${scale}x PNG to clipboard`);
      } else {
        const svg = await generateSvg();
        if (!svg) {
          showToast('Nothing to copy');
          return;
        }
        await navigator.clipboard.writeText(svg);
        showToast('Copied SVG to clipboard');
      }
      setExportModalOpen(false);
    } catch (err) {
      showToast(`Copy failed: ${String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <ModalBackdrop label="Export board" onClick={() => setExportModalOpen(false)}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (!busy && !e.nativeEvent.isComposing && e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault();
            void handleExport();
          }
        }}
      >
        <div className="modal-header">
          <span className="sidebar-brand">Export Board</span>
          <button aria-label="Close export" className="icon-btn" onClick={() => setExportModalOpen(false)}>
            <X size={15} />
          </button>
        </div>

        <div className="setting-row">
          <span>Format</span>
          <div className="modal-tabs">
            <button
              className={format === 'png' ? 'active' : ''}
              onClick={() => setFormat('png')}
            >
              PNG
            </button>
            <button
              className={format === 'svg' ? 'active' : ''}
              onClick={() => setFormat('svg')}
            >
              SVG
            </button>
          </div>
        </div>

        <div className="setting-row">
          <span>Area</span>
          <div className="modal-tabs">
            <button
              className={effectiveScope === 'all' ? 'active' : ''}
              onClick={() => setScope('all')}
            >
              Full Board
            </button>
            <button
              className={effectiveScope === 'selection' ? 'active' : ''}
              disabled={!hasSelection}
              onClick={() => setScope('selection')}
            >
              Selection
            </button>
          </div>
        </div>

        {format === 'png' && (
          <div className="setting-row">
            <span>Scale</span>
            <div className="modal-tabs">
              {([1, 2, 3] as const).map((s) => (
                <button
                  key={s}
                  aria-pressed={scale === s}
                  className={scale === s ? 'active' : ''}
                  onClick={() => setScale(s)}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="setting-row">
          <span>Transparent background</span>
          <input
            type="checkbox"
            checked={transparentBg}
            onChange={(e) => setTransparentBg(e.target.checked)}
          />
        </label>

        <div className="modal-actions">
          <button className="btn-secondary" onClick={() => setExportModalOpen(false)}>
            Cancel
          </button>
          <button className="btn-secondary" disabled={Boolean(busy)} onClick={() => void handleCopy()}>
            <Copy size={14} /> {busy === 'copy' ? 'Copying...' : `Copy ${format.toUpperCase()}`}
          </button>
          <button className="btn-primary" disabled={Boolean(busy)} autoFocus onClick={() => void handleExport()}>
            <Download size={14} /> {busy === 'save' ? 'Exporting...' : `Export ${format.toUpperCase()}`}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
};
