export type NavigationMode = 'auto' | 'trackpad' | 'mouse';

export interface WheelLikeEvent {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface WheelClassifierState {
  mode: 'pan' | 'zoom' | null;
  lastTime: number;
}

export type WheelAction =
  | { kind: 'ignore' }
  | { kind: 'pan'; dx: number; dy: number }
  | { kind: 'zoom'; factor: number; isPinch: boolean };

const GESTURE_LOCK_MS = 260;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function createWheelClassifierState(): WheelClassifierState {
  return { mode: null, lastTime: 0 };
}

/** Normalize DOM_DELTA_LINE / DOM_DELTA_PAGE wheel deltas into CSS pixels. */
export function normalizeWheelDeltas(
  evt: Pick<WheelLikeEvent, 'deltaX' | 'deltaY' | 'deltaMode'>,
  viewportHeight = 900,
): { dx: number; dy: number } {
  const factor =
    evt.deltaMode === 1 ? 16 : evt.deltaMode === 2 ? Math.max(320, viewportHeight) : 1;
  const dx = Number.isFinite(evt.deltaX) ? evt.deltaX * factor : 0;
  const dy = Number.isFinite(evt.deltaY) ? evt.deltaY * factor : 0;
  return { dx, dy };
}

/**
 * Heuristic distinguishing a discrete notched mouse wheel from a smooth trackpad scroll.
 * - Trackpads emit small pixel deltas (< 48px), non-zero deltaX, or continuous rapid streams.
 * - Notched desktop mice emit deltaX === 0 with either line/page mode or large >= 48px pixel jumps
 *   (covering 100/120px at 100% DPI and 80/66.67px at 125%/150% Windows DPI scaling).
 */
export function isLikelyMouseWheel(
  evt: Pick<WheelLikeEvent, 'deltaX' | 'deltaY' | 'deltaMode'>,
): boolean {
  if (Math.abs(evt.deltaX) > 0.01) return false;
  if (evt.deltaMode !== 0) return Math.abs(evt.deltaY) > 0.01;
  return Math.abs(evt.deltaY) >= 48;
}

/**
 * Classify a wheel event into pan, pinch-zoom, or wheel-zoom across Windows Precision Touchpads,
 * macOS trackpads, and desktop scroll-wheel mice.
 */
export function classifyWheelEvent(
  evt: WheelLikeEvent,
  navMode: NavigationMode,
  state: WheelClassifierState,
  now: number,
  viewportHeight = 900,
): WheelAction {
  const { dx, dy } = normalizeWheelDeltas(evt, viewportHeight);
  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
    return { kind: 'ignore' };
  }

  // 1. Pinch-to-zoom (Windows Precision Touchpad / Chromium sends ctrlKey=true + small pixel deltaY)
  //    and Ctrl/Cmd + Wheel ALWAYS zoom at the cursor regardless of navigation mode.
  if (evt.ctrlKey || evt.metaKey) {
    if (Math.abs(dy) < 0.01) return { kind: 'ignore' };
    state.mode = 'zoom';
    state.lastTime = now;
    const isPinch = evt.deltaMode === 0 && Math.abs(evt.deltaY) < 40;
    if (isPinch) {
      const clamped = clamp(dy, -60, 60);
      return { kind: 'zoom', factor: Math.exp(-clamped * 0.01), isPinch: true };
    }
    const clamped = clamp(dy, -180, 180);
    return { kind: 'zoom', factor: Math.pow(1.0014, -clamped), isPinch: false };
  }

  // 2. Shift + Wheel pans horizontally (classic desktop shortcut; in trackpad mode keep 2D if deltaX present).
  if (evt.shiftKey) {
    const panX = Math.abs(dx) < 0.01 ? dy : dx;
    if (Math.abs(panX) < 0.01) return { kind: 'ignore' };
    state.mode = 'pan';
    state.lastTime = now;
    return { kind: 'pan', dx: clamp(panX, -240, 240), dy: 0 };
  }

  // 3. Explicit Trackpad mode: all two-finger scrolling pans smoothly in 2D.
  if (navMode === 'trackpad') {
    state.mode = 'pan';
    state.lastTime = now;
    return { kind: 'pan', dx: clamp(dx, -240, 240), dy: clamp(dy, -240, 240) };
  }

  // 4. Explicit Mouse mode: vertical wheel zooms, horizontal tilt-wheel pans sideways.
  if (navMode === 'mouse') {
    if (Math.abs(dx) > Math.abs(dy)) {
      state.mode = 'pan';
      state.lastTime = now;
      return { kind: 'pan', dx: clamp(dx, -240, 240), dy: 0 };
    }
    if (Math.abs(dy) < 0.01) return { kind: 'ignore' };
    state.mode = 'zoom';
    state.lastTime = now;
    return { kind: 'zoom', factor: Math.pow(1.0014, -clamp(dy, -180, 180)), isPinch: false };
  }

  // 5. Auto mode: detect trackpad 2-finger scroll vs notched mouse wheel with 260ms gesture lock
  //    so diagonal swipes, fast flicks, and inertia tails never flip mid-gesture.
  const activeGesture = state.mode !== null && now - state.lastTime < GESTURE_LOCK_MS;
  let resolved: 'pan' | 'zoom';
  if (activeGesture) {
    if (state.mode === 'zoom' && Math.abs(dx) > 0.5) {
      resolved = 'pan';
    } else {
      resolved = state.mode!;
    }
  } else {
    resolved = isLikelyMouseWheel(evt) ? 'zoom' : 'pan';
  }
  state.mode = resolved;
  state.lastTime = now;

  if (resolved === 'pan') {
    return { kind: 'pan', dx: clamp(dx, -240, 240), dy: clamp(dy, -240, 240) };
  }
  if (Math.abs(dy) < 0.01) return { kind: 'ignore' };
  return { kind: 'zoom', factor: Math.pow(1.0014, -clamp(dy, -180, 180)), isPinch: false };
}

export interface TouchPoint {
  x: number;
  y: number;
}

export interface TwoFingerTransform {
  centerX: number;
  centerY: number;
  panDx: number;
  panDy: number;
  scaleFactor: number;
}

/** Compute simultaneous 2-finger pan + pinch scale factor for touchscreen laptops. */
export function computeTwoFingerTouchTransform(
  prevA: TouchPoint,
  prevB: TouchPoint,
  nextA: TouchPoint,
  nextB: TouchPoint,
): TwoFingerTransform {
  const prevCx = (prevA.x + prevB.x) / 2;
  const prevCy = (prevA.y + prevB.y) / 2;
  const nextCx = (nextA.x + nextB.x) / 2;
  const nextCy = (nextA.y + nextB.y) / 2;
  const prevDist = Math.hypot(prevB.x - prevA.x, prevB.y - prevA.y);
  const nextDist = Math.hypot(nextB.x - nextA.x, nextB.y - nextA.y);
  const scaleFactor =
    prevDist > 4 && nextDist > 4 ? clamp(nextDist / prevDist, 0.5, 2.0) : 1;
  return {
    centerX: nextCx,
    centerY: nextCy,
    panDx: nextCx - prevCx,
    panDy: nextCy - prevCy,
    scaleFactor,
  };
}
