'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../lib/history');

const { DAY_MS } = h;
const NOW = Date.UTC(2026, 10, 29, 12);

test('addEntry sorts and caps at MAX_ENTRIES', () => {
  assert.deepEqual(h.addEntry(null, { t: 1, w: 70 }), [{ t: 1, w: 70 }]);
  assert.deepEqual(h.addEntry([{ t: 5, w: 70 }], { t: 1, w: 71 }).map((e) => e.t), [1, 5]);
  const full = Array.from({ length: h.MAX_ENTRIES }, (_, i) => ({ t: i, w: 70 }));
  const next = h.addEntry(full, { t: h.MAX_ENTRIES, w: 72 });
  assert.equal(next.length, h.MAX_ENTRIES);
  assert.equal(next[0].t, 1);
  assert.equal(next[next.length - 1].w, 72);
});

test('stats and average over a window', () => {
  const hist = [
    { t: NOW - 40 * DAY_MS, w: 90 },
    { t: NOW - 20 * DAY_MS, w: 80 },
    { t: NOW - 10 * DAY_MS, w: 78 },
    { t: NOW - DAY_MS, w: 76.5 },
  ];
  assert.deepEqual(h.stats(hist, 30, NOW), {
    count: 3, average: 78.17, min: 76.5, max: 80, change: -3.5, latest: 76.5,
  });
  assert.deepEqual(h.stats([], 30, NOW), { count: 0, average: 0, min: 0, max: 0, change: 0, latest: 0 });
  assert.equal(h.average(hist, 30, NOW), 78.17);
  assert.equal(h.average(hist, 0.5, NOW), null);
});

test('crossed', () => {
  assert.equal(h.crossed(80.2, 79.9, 80, 'down'), true);
  assert.equal(h.crossed(80.2, 80, 80, 'down'), true);
  assert.equal(h.crossed(80, 79, 80, 'down'), false);
  assert.equal(h.crossed(79.8, 80, 80, 'up'), true);
  assert.equal(h.crossed(81, 82, 80, 'up'), false);
  assert.equal(h.crossed(null, 79, 80, 'down'), false);
  assert.equal(h.crossed(81, 79, 80, 'sideways'), false);
});

test('trend: kg per week via least squares', () => {
  const hist = [0, 1, 2, 3, 4, 5, 6, 7].map((d) => ({ t: NOW - (7 - d) * DAY_MS, w: 80 - d * 0.1 }));
  assert.equal(h.trend(hist, 14, NOW), -0.7);
  assert.equal(h.trend(hist.slice(-2), 14, NOW), null);
  const short = [2, 1, 0].map((i) => ({ t: NOW - i * DAY_MS, w: 80 }));
  assert.equal(h.trend(short, 14, NOW), null);
});

test('trendDirection', () => {
  assert.equal(h.trendDirection(null), null);
  assert.equal(h.trendDirection(-0.1), 'down');
  assert.equal(h.trendDirection(0.05), 'stable');
  assert.equal(h.trendDirection(-0.05), 'stable');
  assert.equal(h.trendDirection(0.1), 'up');
});

test('isNewExtreme', () => {
  const hist = [{ t: NOW - 40 * DAY_MS, w: 70 }, { t: NOW - 5 * DAY_MS, w: 80 }, { t: NOW - 2 * DAY_MS, w: 79 }];
  assert.equal(h.isNewExtreme(hist, NOW, 78.9, 30, 'low'), true);
  assert.equal(h.isNewExtreme(hist, NOW, 79, 30, 'low'), false);
  assert.equal(h.isNewExtreme(hist, NOW, 78.9, 60, 'low'), false);
  assert.equal(h.isNewExtreme(hist, NOW, 80.1, 30, 'high'), true);
  assert.equal(h.isNewExtreme(hist, NOW, 80, 30, 'high'), false);
  assert.equal(h.isNewExtreme([], NOW, 50, 30, 'low'), false);
  // the entry itself (same t) is not compared with
  assert.equal(h.isNewExtreme([{ t: NOW, w: 70 }], NOW, 70, 30, 'low'), false);
});

test('isSameDay respects the time zone', () => {
  const a = Date.UTC(2026, 10, 28, 22, 30); // 23:30 in Stockholm (CET)
  const b = Date.UTC(2026, 10, 28, 23, 30); // 00:30 next day in Stockholm
  assert.equal(h.isSameDay(a, b, 'UTC'), true);
  assert.equal(h.isSameDay(a, b, 'Europe/Stockholm'), false);
  const c = Date.UTC(2026, 10, 28, 23, 30);
  const d = Date.UTC(2026, 10, 29, 10, 0);
  assert.equal(h.isSameDay(c, d, 'UTC'), false);
  assert.equal(h.isSameDay(c, d, 'Europe/Stockholm'), true);
});
