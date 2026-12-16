// Canvas motion: pop-in for new nodes, fade-out ghosts for deleted nodes/strokes.
// Pure Konva tweens on existing nodes — never touches store state, never touches the Stage transform.
import { useEffect } from 'react';
import Konva from 'konva';
import { useSlateStore } from './store';
import { motionReduced } from './motion';

const MAX_ANIMATED = 60;
const skipIds = new Set<string>();

/** Call before adding a node that already has a live preview (e.g. drag-drawn shapes). */
export function skipSpawnFx(id: string) {
  skipIds.add(id);
}

let suppressUntil = 0;
/** Skip pop-in for everything added within the next `ms` (e.g. Alt+drag leave-behind clones). */
export function suppressSpawnFx(ms = 120) {
  suppressUntil = performance.now() + ms;
}

type Box = { x: number; y: number; width: number; height: number; rotation?: number };

// Konva groups rotate/scale around top-left (x, y). To scale around the visual
// center by factor s, shift the origin by R * ((1 - s) * w/2, (1 - s) * h/2).
function centeredOrigin(b: Box, s: number) {
  const rad = ((b.rotation || 0) * Math.PI) / 180;
  const ox = ((1 - s) * b.width) / 2;
  const oy = ((1 - s) * b.height) / 2;
  return {
    x: b.x + ox * Math.cos(rad) - oy * Math.sin(rad),
    y: b.y + ox * Math.sin(rad) + oy * Math.cos(rad),
  };
}

function diffIds<T extends { id: string }>(prev: T[], next: T[]) {
  const prevIds = new Set(prev.map((n) => n.id));
  const nextIds = new Set(next.map((n) => n.id));
  return {
    added: next.filter((n) => !prevIds.has(n.id)),
    removed: prev.filter((n) => !nextIds.has(n.id)),
  };
}

export function useCanvasMotion(stageRef: React.RefObject<Konva.Stage | null>) {
  useEffect(() => {
    const active = new Set<Konva.Tween>();
    let raf = 0;
    let pending: string[] = [];

    const finishAll = () => {
      for (const t of Array.from(active)) t.finish();
    };

    const ghostOut = (ids: Set<string>) => {
      const stage = stageRef.current;
      const layer = stage?.getLayers()[0];
      if (!stage || !layer) return;
      const found = stage.find((n: Konva.Node) => n.getParent() === layer && ids.has(n.id()));
      for (const kn of found) {
        const ghost = kn.clone({ listening: false, draggable: false, id: '' }) as Konva.Group;
        layer.add(ghost);
        const b: Box = {
          x: ghost.x(),
          y: ghost.y(),
          width: ghost.width() || ghost.getClientRect({ skipTransform: true }).width,
          height: ghost.height() || ghost.getClientRect({ skipTransform: true }).height,
          rotation: ghost.rotation(),
        };
        const end = centeredOrigin(b, 0.88);
        const tw = new Konva.Tween({
          node: ghost,
          duration: 0.18,
          easing: Konva.Easings.EaseIn,
          opacity: 0,
          scaleX: 0.88,
          scaleY: 0.88,
          x: end.x,
          y: end.y,
          onFinish: () => {
            active.delete(tw);
            tw.destroy();
            ghost.destroy();
          },
        });
        active.add(tw);
        tw.play();
      }
    };

    const popIn = () => {
      raf = 0;
      const stage = stageRef.current;
      const ids = pending;
      pending = [];
      if (!stage || ids.length === 0) return;
      const idSet = new Set(ids);
      const found = stage.find((n: Konva.Node) => idSet.has(n.id()) && n.getLayer() === n.getParent());
      for (const kn of found) {
        const id = kn.id();
        const b: Box = { x: kn.x(), y: kn.y(), width: kn.width(), height: kn.height(), rotation: kn.rotation() };
        const finalOpacity = kn.opacity();
        const start = centeredOrigin(b, 0.9);
        kn.setAttrs({ opacity: 0, scaleX: 0.9, scaleY: 0.9, x: start.x, y: start.y });
        const settle = () => {
          // Re-sync with the store in case the node moved while animating.
          const live = useSlateStore.getState().nodes.find((n) => n.id === id);
          kn.setAttrs({
            opacity: finalOpacity,
            scaleX: 1,
            scaleY: 1,
            x: live ? live.x : b.x,
            y: live ? live.y : b.y,
          });
          kn.off('dragstart.spawnfx');
        };
        const tw = new Konva.Tween({
          node: kn,
          duration: 0.26,
          easing: Konva.Easings.BackEaseOut,
          opacity: finalOpacity,
          scaleX: 1,
          scaleY: 1,
          x: b.x,
          y: b.y,
          onFinish: () => {
            active.delete(tw);
            settle();
            tw.destroy();
          },
        });
        kn.on('dragstart.spawnfx', () => tw.finish());
        active.add(tw);
        tw.play();
      }
    };

    const unsub = useSlateStore.subscribe((next, prev) => {
      if (next.activeBoardId !== prev.activeBoardId) {
        // Immediately settle any in-flight ghosts/tweens so they never leak onto the new board.
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        pending = [];
        finishAll();
        // Soft crossfade when switching boards (opacity only: canvas stays 1:1).
        const wrap = stageRef.current?.container().closest('.canvas-wrapper');
        if (wrap && prev.activeBoardId && !motionReduced()) {
          wrap.classList.remove('board-enter');
          void (wrap as HTMLElement).offsetWidth;
          wrap.classList.add('board-enter');
        }
        return;
      }
      if (!prev.activeBoardId) return;
      if (motionReduced()) return;

      if (next.nodes !== prev.nodes && next.nodes.length !== prev.nodes.length) {
        const { added, removed } = diffIds(prev.nodes, next.nodes);
        if (removed.length > 0 && removed.length <= MAX_ANIMATED) {
          ghostOut(new Set(removed.map((n) => n.id)));
        }
        const toPop = added.filter((n) => !skipIds.delete(n.id)).map((n) => n.id);
        if (toPop.length > 0 && toPop.length <= MAX_ANIMATED && performance.now() > suppressUntil) {
          pending.push(...toPop);
          if (!raf) raf = requestAnimationFrame(popIn);
        }
      }
      if (next.strokes !== prev.strokes && next.strokes.length < prev.strokes.length) {
        const { removed } = diffIds(prev.strokes, next.strokes);
        if (removed.length <= MAX_ANIMATED) ghostOut(new Set(removed.map((s) => s.id)));
      }
    });

    // Any new pointer interaction snaps running tweens to their end state.
    window.addEventListener('pointerdown', finishAll, true);
    return () => {
      unsub();
      window.removeEventListener('pointerdown', finishAll, true);
      if (raf) cancelAnimationFrame(raf);
      finishAll();
    };
  }, [stageRef]);
}
