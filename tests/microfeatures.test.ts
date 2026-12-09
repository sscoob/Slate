import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composeCropRect,
  computeCroppedFrame,
  formatRelativeTime,
  fuzzyScore,
  localToWorld,
  selectionPlainText,
} from '../src/geometry.ts';
import type { CanvasEdge, CanvasNode } from '../src/types.ts';

const img = (patch: Partial<CanvasNode> = {}): CanvasNode => ({
  id: 'img', type: 'image', x: 100, y: 50, width: 400, height: 200, ...patch,
});

test('cropping shrinks the frame to the kept area instead of stretching it', () => {
  const node = img();
  const sub = { x: 0.25, y: 0.5, w: 0.5, h: 0.5 };
  const frame = computeCroppedFrame(node, sub, false);
  assert.deepEqual(frame, { x: 200, y: 150, width: 200, height: 100 });
  // On-screen pixels per source pixel stay the same on both axes (no distortion).
  const crop = composeCropRect(undefined, sub);
  assert.equal(frame.width / crop.w, node.width);
  assert.equal(frame.height / crop.h, node.height);
});

test('crop frame follows rotation so the kept area does not jump', () => {
  const node = img({ rotation: 90 });
  const frame = computeCroppedFrame(node, { x: 0.5, y: 0, w: 0.5, h: 1 }, false);
  const expected = localToWorld(node.x, node.y, 90, 200, 0);
  assert.equal(frame.x, Math.round(expected.x));
  assert.equal(frame.y, Math.round(expected.y));
  assert.equal(frame.width, 200);
  assert.equal(frame.height, 200);
});

test('reset crop restores the full image around the visible part', () => {
  const cropped = img({ x: 200, y: 150, width: 200, height: 100, cropX: 0.25, cropY: 0.5, cropWidth: 0.5, cropHeight: 0.5 });
  assert.deepEqual(computeCroppedFrame(cropped, { x: 0, y: 0, w: 1, h: 1 }, true), {
    x: 100, y: 50, width: 400, height: 200,
  });
});

test('copied items give readable OS clipboard text, top to bottom', () => {
  const nodes: CanvasNode[] = [
    { id: 'b', type: 'text', x: 0, y: 100, width: 10, height: 10, text: 'second' },
    { id: 'a', type: 'rect', x: 0, y: 0, width: 10, height: 10, text: 'first', textCase: 'upper' },
    { id: 'l', type: 'link', x: 0, y: 200, width: 10, height: 10, url: 'https://example.com', label: 'Ex' },
    { id: 's', type: 'section', x: 0, y: -50, width: 10, height: 10, text: 'Section' },
    { id: 'e', type: 'circle', x: 0, y: 300, width: 10, height: 10, text: '   ' },
  ];
  const edges: CanvasEdge[] = [{ id: 'x', label: 'flows to' }, { id: 'y' }];
  assert.equal(selectionPlainText(nodes, edges), 'FIRST\nsecond\nhttps://example.com\nflows to');
  assert.equal(selectionPlainText([], []), '');
});

test('fuzzy palette ranking prefers prefix, then word start, then initials, then scattered letters', () => {
  const q = 'zo';
  const prefix = fuzzyScore('Zoom to Fit All', q);
  const wordStart = fuzzyScore('Reset Zoom', q);
  const inside = fuzzyScore('Ozone', 'zo');
  assert.ok(prefix > wordStart && wordStart > inside, `${prefix} ${wordStart} ${inside}`);
  assert.ok(fuzzyScore('Copy Board as PNG', 'cbp') > fuzzyScore('Copy Board as PNG', 'cbz'));
  assert.ok(fuzzyScore('Copy Board as PNG', 'cbp') >= 0);
  assert.equal(fuzzyScore('Select All', 'xyz'), -1);
  assert.equal(fuzzyScore('anything', '  '), 0);
});

test('relative edit time reads naturally', () => {
  const now = 1_800_000_000_000;
  const sec = now / 1000;
  assert.equal(formatRelativeTime(sec - 10, now), 'just now');
  assert.equal(formatRelativeTime(sec - 300, now), '5 min ago');
  assert.equal(formatRelativeTime(sec - 7200, now), '2 h ago');
  assert.equal(formatRelativeTime(sec - 86400 * 3, now), '3 d ago');
  assert.equal(formatRelativeTime(0, now), '');
  assert.equal(formatRelativeTime(sec + 50, now), 'just now');
});
