import { ModalBackdrop } from './ModalBackdrop';
import React, { useEffect, useState } from 'react';
import Konva from 'konva';
import { Copy, Download, X } from 'lucide-react';
import { copyPngToSystemClipboard } from '../clipboardPng';
import { buildMarkdownExport, buildSvgExport, collectSectionSubtreeWithStrokes } from '../geometry';
import { ipc } from '../ipc';
import { exportStageToPngDataUrl, useSlateStore } from '../store';

export const ExportModal: React.FC = () => {
  const open = useSlateStore((s) => s.exportModalOpen);
  const setExportModalOpen = useSlateStore((s) => s.setExportModalOpen);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const selectedIds = useSlateStore((s) => s.selectedIds);
  const showToast = useSlateStore((s) => s.showToast);

  const [format, setFormat] = useState<'png' | 'svg' | 'md'>('png');
  const [scope, setScope] = useState<'all' | 'selection'>('all');
  const [scale, setScale] = useState<1 | 2 | 3>(2);
  const [transparentBg, setTransparentBg] = useState(false);
  const [busy, setBusy] = useState<'save' | 'copy' | null>(null);

  useEffect(() => {
    if (open) {
      setScope(useSlateStore.getState().selectedIds.length > 0 ? 'selection' : 'all');
    }
  }, [open]);

  if (!open) return null;

  const hasSelection = selectedIds.length > 0;
  const effectiveScope = scope === 'selection' && hasSelection ? 'selection' : 'all';

  const getScopedItems = () => {
    const s = useSlateStore.getState();
    const nodeMap = new Map(s.nodes.map((n) => [n.id, n]));
    if (effectiveScope !== 'selection') {
      return { state: s, nodeMap, nodes: s.nodes, edges: s.edges, strokes: s.strokes };
    }
    const sub = collectSectionSubtreeWithStrokes(s.selectedIds, s.nodes, s.edges, s.strokes);
    return {
      state: s,
      nodeMap,
      nodes: s.nodes.filter((n) => sub.nodeIds.has(n.id)),
      edges: s.edges.filter((e) => sub.edgeIds.has(e.id)),
      strokes: s.strokes.filter((st) => sub.strokeIds.has(st.id)),
    };
  };

  const generateSvg = async (): Promise<string | null> => {
    const { state: s, nodeMap, nodes, edges, strokes } = getScopedItems();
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

  const generateMarkdown = (): string | null => {
    const { state: s, nodes, edges } = getScopedItems();
    const title = s.boards.find((b) => b.id === s.activeBoardId)?.name || s.activeBoardId || 'Slate Board';
    const md = buildMarkdownExport(title, nodes, edges);
    return md || null;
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
        if (!saved) return;
        showToast(`Exported ${scale}x PNG to ${saved}`);
      } else if (format === 'svg') {
        const svg = await generateSvg();
        if (!svg) {
          showToast('Nothing to export');
          return;
        }
        const saved = await ipc.saveExportFile(baseName, 'svg', svg, false);
        if (!saved) return;
        showToast(`Exported SVG to ${saved}`);
      } else {
        const md = generateMarkdown();
        if (!md) {
          showToast('Nothing to export');
          return;
        }
        const saved = await ipc.saveExportFile(baseName, 'md', md, false);
        if (!saved) return;
        showToast(`Exported Markdown to ${saved}`);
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
      } else if (format === 'svg') {
        const svg = await generateSvg();
        if (!svg) {
          showToast('Nothing to copy');
          return;
        }
        await navigator.clipboard.writeText(svg);
        showToast('Copied SVG to clipboard');
      } else {
        const md = generateMarkdown();
        if (!md) {
          showToast('Nothing to copy');
          return;
        }
        await navigator.clipboard.writeText(md);
        showToast('Copied Markdown to clipboard');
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
            <button
              className={format === 'md' ? 'active' : ''}
              onClick={() => setFormat('md')}
            >
              MD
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

        {format !== 'md' && (
          <label className="setting-row">
            <span>Transparent background</span>
            <input
              type="checkbox"
              checked={transparentBg}
              onChange={(e) => setTransparentBg(e.target.checked)}
            />
          </label>
        )}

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
