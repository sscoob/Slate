import React, { useEffect, useMemo, useRef } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { findInBoardItems } from '../geometry';
import { useSlateStore } from '../store';

export const FindBar: React.FC = () => {
  const open = useSlateStore((s) => s.findOpen);
  if (!open) return null;
  return <FindBarInner />;
};

const FindBarInner: React.FC = () => {
  const query = useSlateStore((s) => s.findQuery);
  const matchIndex = useSlateStore((s) => s.findMatchIndex);
  const nodes = useSlateStore((s) => s.nodes);
  const edges = useSlateStore((s) => s.edges);

  const setFindOpen = useSlateStore((s) => s.setFindOpen);
  const setFindQuery = useSlateStore((s) => s.setFindQuery);
  const setFindMatchIndex = useSlateStore((s) => s.setFindMatchIndex);
  const animateViewportTo = useSlateStore((s) => s.animateViewportTo);
  const setSelectedIds = useSlateStore((s) => s.setSelectedIds);
  const pulseNode = useSlateStore((s) => s.pulseNode);

  const inputRef = useRef<HTMLInputElement | null>(null);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const matches = useMemo(
    () => findInBoardItems(nodes, edges, nodeMap, query),
    [nodes, edges, nodeMap, query],
  );

  useEffect(() => {
    const t = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    return () => clearTimeout(t);
  }, []);

  const glideToMatch = (step: -1 | 1) => {
    if (matches.length === 0) return;
    const idx = matchIndex < 0 ? (step === 1 ? 0 : matches.length - 1) : matchIndex + step;
    const wrapped = ((idx % matches.length) + matches.length) % matches.length;
    setFindMatchIndex(wrapped);
    const hit = matches[wrapped];
    const vp = useSlateStore.getState().viewport;
    const scale = Math.max(0.75, Math.min(1.5, vp.scale));
    animateViewportTo({
      x: window.innerWidth / 2 - hit.center.x * scale,
      y: window.innerHeight / 2 - hit.center.y * scale,
      scale,
    });
    setSelectedIds([hit.id]);
    if (hit.kind === 'node') pulseNode(hit.id);
  };

  const safeIdx = matches.length > 0 && matchIndex >= 0 ? matchIndex % matches.length : -1;

  return (
    <div className="floating-bar find-bar" onMouseDown={(e) => e.stopPropagation()}>
      <Search size={14} className="muted-icon" />
      <input
        ref={inputRef}
        type="text"
        className="find-input"
        placeholder="Find on board..."
        value={query}
        onChange={(e) => setFindQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            setFindOpen(false);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            glideToMatch(e.shiftKey ? -1 : 1);
          }
        }}
      />
      <span className="find-count">
        {query.trim()
          ? matches.length > 0
            ? safeIdx < 0 ? `${matches.length} match${matches.length === 1 ? '' : 'es'}` : `${safeIdx + 1} / ${matches.length}`
            : '0 / 0'
          : ''}
      </span>
      <button
        className="mini-icon-btn"
        title="Previous match (Shift+Enter)"
        disabled={matches.length === 0}
        onClick={() => glideToMatch(-1)}
      >
        <ChevronUp size={14} />
      </button>
      <button
        className="mini-icon-btn"
        title="Next match (Enter)"
        disabled={matches.length === 0}
        onClick={() => glideToMatch(1)}
      >
        <ChevronDown size={14} />
      </button>
      <button
        className="mini-icon-btn"
        title="Close Find (Esc)"
        onClick={() => setFindOpen(false)}
      >
        <X size={14} />
      </button>
    </div>
  );
};
