// Chrome motion helpers: exit animations for overlays and animated tooltips.
// Both work at the DOM level so components keep their simple `if (!open) return null` pattern.

// Slate's own "Interface motion" setting is the single source of truth (it is seeded
// from the OS preference on first run). Windows "Animation effects: off" no longer
// silently kills every animation when the user picked Full in Settings.
export function motionReduced(): boolean {
  return document.documentElement.getAttribute('data-reduced-motion') === 'true';
}

/* ---------------------------------------------------------------------------
 * Exit ghosts: when an overlay root is removed by React, put a static,
 * non-interactive clone back in the same spot and let CSS animate it out.
 * ------------------------------------------------------------------------- */
const EXIT_SELECTOR = [
  '.modal-backdrop',
  '.sidebar',
  '.context-menu',
  '.toast',
  '.find-bar',
  '.shape-popover',
  '.spacing-popover',
  '.color-hex-popover',
  '.drop-halo-overlay',
].join(',');
const EXIT_MS = 190;

function installExitGhosts() {
  const observer = new MutationObserver((records) => {
    if (motionReduced()) return;
    for (const rec of records) {
      const parent = rec.target as Element;
      if (!parent.isConnected) continue;
      rec.removedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        if (node.classList.contains('slate-ghost') || !node.matches(EXIT_SELECTOR)) return;
        const ghost = node.cloneNode(true) as HTMLElement;
        ghost.classList.add('slate-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.removeAttribute('id');
        ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
        ghost.querySelectorAll('input, textarea, button, select').forEach((el) => {
          (el as HTMLElement).tabIndex = -1;
        });
        const next = rec.nextSibling && rec.nextSibling.parentNode === parent ? rec.nextSibling : null;
        parent.insertBefore(ghost, next);
        window.setTimeout(() => ghost.remove(), EXIT_MS);
      });
    }
  });
  observer.observe(document.getElementById('root') ?? document.body, { childList: true, subtree: true });
}

/* ---------------------------------------------------------------------------
 * Tooltips: replace slow native `title` tooltips with a quick animated one.
 * The title is parked in data-slate-tip while hovered and restored on leave.
 * ------------------------------------------------------------------------- */
function installTooltips() {
  const tip = document.createElement('div');
  tip.className = 'slate-tip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);

  let owner: HTMLElement | null = null;
  let showTimer = 0;
  let lastHiddenAt = 0;

  const restore = (el: HTMLElement) => {
    const parked = el.getAttribute('data-slate-tip');
    if (parked !== null) {
      if (!el.hasAttribute('title')) el.setAttribute('title', parked);
      el.removeAttribute('data-slate-tip');
    }
    if (el.hasAttribute('data-slate-tip-aria')) {
      el.removeAttribute('aria-label');
      el.removeAttribute('data-slate-tip-aria');
    }
  };

  const hide = () => {
    window.clearTimeout(showTimer);
    if (tip.classList.contains('show')) lastHiddenAt = performance.now();
    tip.classList.remove('show');
    if (owner) restore(owner);
    owner = null;
  };

  const render = (text: string) => {
    tip.textContent = '';
    // "Label (Ctrl+K)" → label + key chip
    const m = text.match(/^(.*?)\s*\(([^()]{1,24})\)\s*$/);
    const label = document.createElement('span');
    label.textContent = m ? m[1] : text;
    tip.appendChild(label);
    if (m && /cmd|option|ctrl|shift|alt|esc|del|enter|tab|^[a-z0-9?\\/,.+\-=]{1,3}$/i.test(m[2])) {
      const kbd = document.createElement('kbd');
      kbd.textContent = m[2];
      tip.appendChild(kbd);
    }
  };

  const place = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    const gap = 8;
    let top = r.bottom + gap;
    let below = true;
    if (top + tr.height > window.innerHeight - 6) {
      top = r.top - gap - tr.height;
      below = false;
    }
    let left = r.left + r.width / 2 - tr.width / 2;
    left = Math.max(6, Math.min(window.innerWidth - tr.width - 6, left));
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
    tip.dataset.side = below ? 'below' : 'above';
  };

  document.addEventListener(
    'pointerover',
    (e) => {
      const target = e.target as Element | null;
      const el = target?.closest?.('[title], [data-slate-tip]') as HTMLElement | null;
      if (el === owner) return;
      hide();
      if (!el || el.closest('.slate-ghost')) return;
      const text = el.getAttribute('title') ?? el.getAttribute('data-slate-tip') ?? '';
      if (!text.trim()) return;
      el.setAttribute('data-slate-tip', text);
      el.removeAttribute('title');
      if (!el.hasAttribute('aria-label')) {
        el.setAttribute('aria-label', text);
        el.setAttribute('data-slate-tip-aria', '');
      }
      owner = el;
      const warm = performance.now() - lastHiddenAt < 600;
      showTimer = window.setTimeout(() => {
        if (owner !== el || !el.isConnected) return;
        render(text);
        tip.classList.toggle('instant', warm || motionReduced());
        place(el);
        tip.classList.add('show');
      }, warm ? 40 : 420);
    },
    true,
  );
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', hide, true);
  window.addEventListener('blur', hide);
  document.addEventListener('wheel', hide, { capture: true, passive: true });
  // Owner unmounted while hovered
  window.setInterval(() => {
    if (owner && !owner.isConnected) hide();
  }, 500);
}

let installed = false;
export function installChromeMotion() {
  if (installed) return;
  installed = true;
  installExitGhosts();
  installTooltips();
}
