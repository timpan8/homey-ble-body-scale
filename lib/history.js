'use strict';

/** Pure helpers for the per-person weighing history: [{ t: ms, w: kg, imp: ohm|null }] */

const MAX_ENTRIES = 1500; // ~4 years of daily weighings
const DAY_MS = 24 * 60 * 60 * 1000;

function addEntry(history, entry) {
  const next = [...(history || []), entry].sort((a, b) => a.t - b.t);
  return next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
}

function stats(history, days, now = Date.now()) {
  const from = now - days * DAY_MS;
  const entries = (history || []).filter((e) => e.t >= from && e.t <= now);
  if (entries.length === 0) {
    return { count: 0, average: 0, min: 0, max: 0, change: 0, latest: 0 };
  }
  const ws = entries.map((e) => e.w);
  const r = (v) => Math.round(v * 100) / 100;
  return {
    count: entries.length,
    average: r(ws.reduce((a, b) => a + b, 0) / ws.length),
    min: r(Math.min(...ws)),
    max: r(Math.max(...ws)),
    change: r(ws[ws.length - 1] - ws[0]),
    latest: r(ws[ws.length - 1]),
  };
}

/** True if the weight went from prev to cur across `value` in `direction` ('down' | 'up'). */
function crossed(prev, cur, value, direction) {
  if (prev == null || cur == null) return false;
  if (direction === 'down') return prev > value && cur <= value;
  if (direction === 'up') return prev < value && cur >= value;
  return false;
}

/** Average weight over the last `days` days, or null. */
function average(history, days, now = Date.now()) {
  const e = (history || []).filter((x) => x.t >= now - days * DAY_MS && x.t <= now);
  if (!e.length) return null;
  return Math.round((e.reduce((a, x) => a + x.w, 0) / e.length) * 100) / 100;
}

/**
 * Trend in kg/week: least-squares slope over the last `days` days.
 * Needs at least 3 weighings spread over at least 3 days, otherwise null.
 */
function trend(history, days = 14, now = Date.now()) {
  const e = (history || []).filter((x) => x.t >= now - days * DAY_MS && x.t <= now);
  if (e.length < 3 || (e[e.length - 1].t - e[0].t) < 3 * DAY_MS) return null;
  const xs = e.map((x) => (x.t - e[0].t) / DAY_MS);
  const ys = e.map((x) => x.w);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  if (den === 0) return null;
  return Math.round((num / den) * 7 * 100) / 100;
}

const TREND_STABLE_KG_PER_WEEK = 0.1;
function trendDirection(kgPerWeek) {
  if (kgPerWeek == null) return null;
  if (kgPerWeek <= -TREND_STABLE_KG_PER_WEEK) return 'down';
  if (kgPerWeek >= TREND_STABLE_KG_PER_WEEK) return 'up';
  return 'stable';
}

/**
 * Is the entry at time t a new lowest/highest weight compared with the earlier
 * weighings in the `days` days before it? False when there is nothing to compare with.
 */
function isNewExtreme(history, t, w, days, type) {
  const earlier = (history || []).filter((x) => x.t < t && x.t >= t - days * DAY_MS);
  if (!earlier.length) return false;
  const ws = earlier.map((x) => x.w);
  return type === 'low' ? w < Math.min(...ws) : w > Math.max(...ws);
}

/** Same calendar day in the given time zone. */
function isSameDay(a, b, timeZone) {
  const f = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone });
  return f(a) === f(b);
}

module.exports = {
  MAX_ENTRIES,
  addEntry, stats, crossed, isSameDay, average, trend, trendDirection, isNewExtreme, DAY_MS,
};
