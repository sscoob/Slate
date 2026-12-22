import React, { useLayoutEffect, useRef, useState } from 'react';

type Props = React.PropsWithChildren<{ label: string; onClick: () => void }>;

export function ModalBackdrop({ label, onClick, children }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);
  useLayoutEffect(() => {
    const dialog = root.current!;
    if (!dialog.contains(document.activeElement)) dialog.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  return (
    <div ref={root} className="modal-backdrop" role="dialog" aria-modal="true"
      aria-label={label} tabIndex={-1} onClick={onClick}
      onKeyDown={e => {
        if (e.key !== 'Tab' || e.defaultPrevented) return;
        const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
          'button, input, select, textarea, a[href], [tabindex]',
        )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length);
        const first = controls[0], last = controls[controls.length - 1];
        if (!first || e.target === e.currentTarget || e.target === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }}>
      {children}
    </div>
  );
}
