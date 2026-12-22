import React from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { selectFindMatches, useSlateStore } from '../store';

export const FindBar: React.FC = () => {
  const open = useSlateStore((s) => s.findOpen);
  if (!open) return null;
  return <FindBarInner />;
};

const FindBarInner: React.FC = () => {
  const query = useSlateStore((s) => s.findQuery);
  const matchIndex = useSlateStore((s) => s.findMatchIndex);
  const matches = useSlateStore(selectFindMatches);

  const setFindOpen = useSlateStore((s) => s.setFindOpen);
  const setFindQuery = useSlateStore((s) => s.setFindQuery);
  const setFindMatchIndex = useSlateStore((s) => s.setFindMatchIndex);
  const jumpToMatch = useSlateStore((s) => s.jumpToMatch);

  const glideToMatch = (step: -1 | 1) => {
    if (matches.length === 0) return;
    const idx = matchIndex < 0 ? (step === 1 ? 0 : matches.length - 1) : matchIndex + step;
    const wrapped = ((idx % matches.length) + matches.length) % matches.length;
    setFindMatchIndex(wrapped);
    jumpToMatch(matches[wrapped]);
  };

  const safeIdx = matches.length > 0 && matchIndex >= 0 ? matchIndex % matches.length : -1;

  return (
    <div className="floating-bar find-bar" onMouseDown={(e) => e.stopPropagation()}>
      <Search size={14} className="muted-icon" />
      <input
        autoFocus
        aria-label="Find on board"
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
      <span className="find-count" role="status">
        {query.trim()
          ? matches.length > 0
            ? safeIdx < 0 ? `${matches.length} match${matches.length === 1 ? '' : 'es'}` : `${safeIdx + 1} / ${matches.length}`
            : 'No matches'
          : ''}
      </span>
      <button
        className="mini-icon-btn"
        title="Previous match (Shift+Enter)"
        disabled={matches.length === 0}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => glideToMatch(-1)}
      >
        <ChevronUp size={14} />
      </button>
      <button
        className="mini-icon-btn"
        title="Next match (Enter)"
        disabled={matches.length === 0}
        onMouseDown={(e) => e.preventDefault()}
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
