import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Crosshair, LayoutGrid, X } from 'lucide-react';
import { useSlateStore } from '../store';

export const PresentationHud: React.FC = () => {
  const presenting = useSlateStore((s) => s.presenting);
  if (!presenting) return null;
  return <PresentationHudInner />;
};

const PresentationHudInner: React.FC = () => {
  const slides = useSlateStore((s) => s.presentSlides);
  const idx = useSlateStore((s) => s.presentSlideIndex);
  const overview = useSlateStore((s) => s.presentOverview);
  const goToPresentationSlide = useSlateStore((s) => s.goToPresentationSlide);
  const stepPresentation = useSlateStore((s) => s.stepPresentation);
  const togglePresentationOverview = useSlateStore((s) => s.togglePresentationOverview);
  const stopPresentation = useSlateStore((s) => s.stopPresentation);

  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: PointerEvent) => {
      if (pickerRef.current && e.target instanceof Node && !pickerRef.current.contains(e.target)) {
        setPickerOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPickerOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pickerOpen]);

  const total = Math.max(1, slides.length);
  const current = slides[idx];
  const progressPct = Math.min(100, Math.max(0, ((idx + 1) / total) * 100));

  return (
    <>
      <div className="present-progress-track" aria-hidden="true">
        <div className="present-progress-bar" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="floating-bar present-hud" role="region" aria-label="Presentation controls">
        <div className="popover-anchor" ref={pickerRef}>
          <button
            type="button"
            className={`present-slide-trigger ${pickerOpen ? 'active' : ''}`}
            title={total > 1 ? 'Jump to slide (or press 1–9)' : current?.title || 'Slide'}
            onClick={() => {
              if (total > 1) setPickerOpen((v) => !v);
            }}
          >
            <span className="present-counter">
              {idx + 1} / {total}
            </span>
            {current?.title && (
              <>
                <span className="present-dot" aria-hidden="true">·</span>
                <span className="present-title">{current.title}</span>
              </>
            )}
          </button>
          {pickerOpen && total > 1 && (
            <div className="present-slide-popover" role="listbox" aria-label="Jump to slide">
              {slides.map((sl, i) => (
                <button
                  key={sl.id ?? `slide-${i}`}
                  type="button"
                  role="option"
                  aria-selected={i === idx}
                  className={`present-slide-option ${i === idx ? 'active' : ''}`}
                  onClick={() => {
                    goToPresentationSlide(i);
                    setPickerOpen(false);
                  }}
                >
                  <span className="present-slide-num">{i + 1}</span>
                  <span className="present-slide-name">{sl.title || `Slide ${i + 1}`}</span>
                </button>
              ))}
            </div>
          )}
        </div>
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
        <button
          type="button"
          className={`icon-btn sm ${overview ? 'active' : ''}`}
          title="Toggle Board Overview (O)"
          onClick={togglePresentationOverview}
        >
          <LayoutGrid size={14} />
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
