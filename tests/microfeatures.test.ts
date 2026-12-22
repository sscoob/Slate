import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composeCropRect,
  computeCroppedFrame,
  fitImageSize,
  formatRelativeTime,
  fuzzyScore,
  searchExcerpt,
  localToWorld,
  normalizeNode,
  normalizeStroke,
  selectionPlainText,
} from '../src/geometry.ts';
import { fontCss } from '../src/types.ts';
import type { CanvasEdge, CanvasNode } from '../src/types.ts';

const img = (patch: Partial<CanvasNode> = {}): CanvasNode => ({
  id: 'img', type: 'image', x: 100, y: 50, width: 400, height: 200, ...patch,
});

test('palette previews matches beyond the first line and 64 characters', () => {
  const snippet = searchExcerpt('intro '.repeat(60) + '\nLaunch plan', 'launch');
  assert.match(snippet, /^….+Launch plan$/);
  assert.ok(fuzzyScore(snippet, 'launch') >= 0);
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

test('nodes from hand-edited files are made safe to render', () => {
  const bad = normalizeNode({ id: 'a', type: 'text', x: NaN, y: 5, width: undefined as unknown as number, height: -4, fontFamily: 'Inter' as never });
  assert.equal(bad.x, 0);
  assert.equal(bad.y, 5);
  assert.equal(bad.width, 240);
  assert.equal(bad.height, 1);
  assert.equal(bad.fontFamily, undefined);
  const group = normalizeNode({ id: 'g', type: 'group' as never, x: 0, y: 0, width: 400, height: 300, label: 'Ideas' });
  assert.equal(group.type, 'section');
  assert.equal(group.text, 'Ideas');
  const good = { id: 'ok', type: 'rect' as const, x: 1, y: 2, width: 3, height: 4, fontFamily: 'mono' as const };
  assert.equal(normalizeNode(good), good);
  assert.equal(fontCss('nope'), fontCss('sans'));
  assert.deepEqual(normalizeStroke({ id: 's', tool: 'pen', points: [0, 0, NaN, 5, 10, 10, 3], color: '#fff', strokeWidth: 2, opacity: 1 }).points.length % 2, 0);
});

test('inserted images fit the board without ever being stretched', () => {
  assert.deepEqual(fitImageSize(1000, 20), { width: 460, height: 9 });
  assert.deepEqual(fitImageSize(400, 8000), { width: 23, height: 460 });
  assert.deepEqual(fitImageSize(64, 32), { width: 64, height: 32 });
  assert.deepEqual(fitImageSize(0, 0), { width: 320, height: 220 });
});
