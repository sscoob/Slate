import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyWheelEvent,
  computeTwoFingerTouchTransform,
  createWheelClassifierState,
  isLikelyMouseWheel,
  normalizeWheelDeltas,
} from '../src/trackpad.ts';
import { normalizeKeyEvent } from '../src/geometry.ts';

const baseWheel = {
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

test('Windows Precision Touchpad pinch (ctrlKey + small pixel deltaY) zooms smoothly in every mode', () => {
  for (const navMode of ['auto', 'trackpad', 'mouse'] as const) {
    const state = createWheelClassifierState();
    const res = classifyWheelEvent(
      { ...baseWheel, ctrlKey: true, deltaY: -4 },
      navMode,
      state,
      1000,
    );
    assert.equal(res.kind, 'zoom');
    assert.equal(res.isPinch, true);
    // ~4% smooth zoom-in per frame (vs the old 0.4% that felt completely broken on Windows)
    assert.ok(res.factor > 1.03 && res.factor < 1.06, `unexpected pinch factor ${res.factor}`);

    const out = classifyWheelEvent(
      { ...baseWheel, ctrlKey: true, deltaY: 4 },
      navMode,
      state,
      1016,
    );
    assert.equal(out.kind, 'zoom');
    assert.equal(out.isPinch, true);
    assert.ok(out.factor < 0.97 && out.factor > 0.94, `unexpected pinch-out factor ${out.factor}`);
  }
});

test('Ctrl + notched desktop mouse wheel zooms crisply without 10x pinch overshoot', () => {
  const state = createWheelClassifierState();
  const res = classifyWheelEvent(
    { ...baseWheel, ctrlKey: true, deltaY: -120 },
    'auto',
    state,
    1000,
  );
  assert.equal(res.kind, 'zoom');
  assert.equal(res.isPinch, false);
  assert.ok(res.factor > 1.14 && res.factor < 1.24, `expected ~1.18x, got ${res.factor}`);
});

test('Auto mode pans in 2D on trackpad 2-finger scroll and locks through fast flicks & inertia', () => {
  const state = createWheelClassifierState();

  // Pure vertical 2-finger trackpad scroll starts with small pixel delta
  const first = classifyWheelEvent({ ...baseWheel, deltaY: 12 }, 'auto', state, 1000);
  assert.deepEqual(first, { kind: 'pan', dx: 0, dy: 12 });

  // Mid-flick acceleration above 48px stays locked to pan (never flips to zoom!)
  const fast = classifyWheelEvent({ ...baseWheel, deltaY: 75 }, 'auto', state, 1016);
  assert.deepEqual(fast, { kind: 'pan', dx: 0, dy: 75 });

  // Diagonal 2-finger scroll pans both axes simultaneously
  const diag = classifyWheelEvent({ ...baseWheel, deltaX: -14, deltaY: 18 }, 'auto', state, 1032);
  assert.deepEqual(diag, { kind: 'pan', dx: -14, dy: 18 });
});

test('Auto mode zooms on desktop notched mouse wheel across Windows DPI scalings and line mode', () => {
  for (const evt of [
    { ...baseWheel, deltaY: -100 }, // 100% DPI
    { ...baseWheel, deltaY: -120 }, // standard mouse wheel
    { ...baseWheel, deltaY: -80 }, // 125% DPI
    { ...baseWheel, deltaY: -66.67 }, // 150% DPI
    { ...baseWheel, deltaY: -3, deltaMode: 1 }, // DOM_DELTA_LINE
  ]) {
    const state = createWheelClassifierState();
    assert.equal(isLikelyMouseWheel(evt), true);
    const res = classifyWheelEvent(evt, 'auto', state, 2000);
    assert.equal(res.kind, 'zoom');
    assert.equal(res.isPinch, false);
    assert.ok(res.factor > 1.05, `expected zoom-in for deltaY=${evt.deltaY}, got ${res.factor}`);
  }
});

test('Explicit Trackpad and Mouse navigation modes honor user preference', () => {
  // Trackpad mode pans even on large single-axis deltas
  const tpState = createWheelClassifierState();
  assert.deepEqual(
    classifyWheelEvent({ ...baseWheel, deltaY: 120 }, 'trackpad', tpState, 1000),
    { kind: 'pan', dx: 0, dy: 120 },
  );

  // Mouse mode zooms on small vertical wheel ticks and pans sideways on tilt wheel
  const mState = createWheelClassifierState();
  const z = classifyWheelEvent({ ...baseWheel, deltaY: -20 }, 'mouse', mState, 1000);
  assert.equal(z.kind, 'zoom');
  assert.equal(z.isPinch, false);

  const h = classifyWheelEvent({ ...baseWheel, deltaX: 30, deltaY: 2 }, 'mouse', mState, 1016);
  assert.deepEqual(h, { kind: 'pan', dx: 30, dy: 0 });
});

test('Shift+Wheel pans horizontally and deltaMode line/page normalize to pixels', () => {
  const state = createWheelClassifierState();
  assert.deepEqual(
    classifyWheelEvent({ ...baseWheel, shiftKey: true, deltaY: 40 }, 'auto', state, 1000),
    { kind: 'pan', dx: 40, dy: 0 },
  );
  assert.deepEqual(normalizeWheelDeltas({ deltaX: 2, deltaY: -3, deltaMode: 1 }), {
    dx: 32,
    dy: -48,
  });
  assert.deepEqual(normalizeWheelDeltas({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 800), {
    dx: 0,
    dy: 800,
  });
});

test('Two-finger touchscreen transform computes simultaneous pan and pinch scale', () => {
  const tf = computeTwoFingerTouchTransform(
    { x: 100, y: 100 },
    { x: 200, y: 100 },
    { x: 60, y: 120 },
    { x: 260, y: 120 },
  );
  assert.equal(tf.centerX, 160);
  assert.equal(tf.centerY, 120);
  assert.equal(tf.panDx, 10);
  assert.equal(tf.panDy, 20);
  assert.equal(tf.scaleFactor, 2);
});

test('Laptop Ctrl+Shift+= (Ctrl++) and Numpad zoom keys normalize cleanly', () => {
  assert.equal(
    normalizeKeyEvent({ key: '+', code: 'Equal', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }, false),
    'ctrl+=',
  );
  assert.equal(
    normalizeKeyEvent({ key: '+', code: 'Equal', ctrlKey: false, metaKey: true, altKey: false, shiftKey: true }, true),
    'ctrl+=',
  );
  assert.equal(
    normalizeKeyEvent({ key: '+', code: 'NumpadAdd', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, false),
    'ctrl+=',
  );
  assert.equal(
    normalizeKeyEvent({ key: '-', code: 'NumpadSubtract', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, false),
    'ctrl+-',
  );
  assert.equal(
    normalizeKeyEvent({ key: '0', code: 'Numpad0', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, false),
    'ctrl+0',
  );
});
