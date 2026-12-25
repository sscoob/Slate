import React from 'react';
import { ChevronLeft, ChevronRight, Crosshair, X } from 'lucide-react';
import { useSlateStore } from '../store';

export const PresentationHud: React.FC = () => {
  const presenting = useSlateStore((s) => s.presenting);
  if (!presenting) return null;
  return <PresentationHudInner />;
};

const PresentationHudInner: React.FC = () => {
  const slides = useSlateStore((s) => s.presentSlides);
  const idx = useSlateStore((s) => s.presentSlideIndex);
  const stepPresentation = useSlateStore((s) => s.stepPresentation);
  const stopPresentation = useSlateStore((s) => s.stopPresentation);

  const total = Math.max(1, slides.length);
  const current = slides[idx];
  const progressPct = Math.min(100, Math.max(0, ((idx + 1) / total) * 100));

  return (
    <>
      <div className="present-progress-track" aria-hidden="true">
        <div className="present-progress-bar" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="floating-bar present-hud" role="region" aria-label="Presentation controls">
        <span className="present-counter">
          {idx + 1} / {total}
        </span>
        {current?.title && (
          <>
            <div className="divider" />
            <span className="present-title" title={current.title}>
              {current.title}
            </span>
          </>
        )}
        <div className="divider" />
        <button
          type="button"
          className="icon-btn sm"
          disabled={idx <= 0}
          title="Previous Slide (← / Backspace)"
          onClick={() => stepPresentation(-1)}
        >
          <ChevronLeft size={15} />
        </button>
        <button
          type="button"
          className="icon-btn sm"
          disabled={idx >= total - 1}
          title="Next Slide (→ / Space)"
          onClick={() => stepPresentation(1)}
        >
          <ChevronRight size={15} />
        </button>
        <div className="divider" />
        <span className="present-laser-badge" title="Drag anywhere to spotlight with the Laser Pointer">
          <Crosshair size={13} />
          Laser
        </span>
        <button
          type="button"
          className="mini-pill-btn present-exit-btn"
          title="Exit Presentation (Esc)"
          onClick={stopPresentation}
        >
          <X size={13} />
          Exit
        </button>
      </div>
    </>
  );
};
