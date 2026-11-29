'use strict';

/**
 * Who stood on the scale? Each person has a reference weight (latest weighing, or the
 * approximate weight given when the person was added). A weighing goes to the nearest
 * person when it is close enough and clearly closer than anyone else.
 */

const MIN_TOLERANCE_KG = 3;
const TOLERANCE_PCT = 0.04;
const MIN_MARGIN_KG = 1.5;

const tolerance = (ref) => Math.max(MIN_TOLERANCE_KG, ref * TOLERANCE_PCT);

/**
 * @param {number} weight measured weight
 * @param {{id: any, ref: number|null}[]} people reference weights (null = unknown)
 * @returns {{ id: any, reason: 'match' } | { id: null, reason: 'none'|'ambiguous', candidates: any[] }}
 */
function matchWeight(weight, people) {
  const near = people
    .filter((p) => p.ref != null && Math.abs(weight - p.ref) <= tolerance(p.ref))
    .map((p) => ({ id: p.id, dist: Math.abs(weight - p.ref) }))
    .sort((a, b) => a.dist - b.dist);
  if (near.length === 0) return { id: null, reason: 'none', candidates: [] };
  if (near.length > 1 && near[1].dist - near[0].dist < MIN_MARGIN_KG) {
    return { id: null, reason: 'ambiguous', candidates: near.map((n) => n.id) };
  }
  return { id: near[0].id, reason: 'match' };
}

// ---------- unknown weighings ----------

const MERGE_WINDOW_MS = 10 * 60 * 1000;
const MERGE_KG = 0.5;

const isSameWeighing = (a, b) => Math.abs(a.t - b.t) <= MERGE_WINDOW_MS && Math.abs(a.w - b.w) <= MERGE_KG;

/** Merges one unknown weighing into the list. Returns { list, merged }. Keeps the newest; impedance is kept if either had it. */
function mergeUnknown(list, u) {
  const out = [...list];
  const idx = out.findIndex((x) => isSameWeighing(x, u));
  if (idx < 0) {
    out.push(u);
    return { list: out.sort((a, b) => a.t - b.t), merged: false };
  }
  const old = out[idx];
  const newer = u.t >= old.t ? u : old;
  out[idx] = { ...newer, id: old.id, imp: newer.imp || old.imp || null };
  return { list: out.sort((a, b) => a.t - b.t), merged: true };
}

/** Collapses an existing list (e.g. from an older app version). */
function compactUnknown(list) {
  return (list || []).reduce((acc, u) => mergeUnknown(acc, u).list, []);
}

/** Removes the unknowns that are repeats of the given (claimed) weighing. */
function removeRepeats(list, claimed) {
  return list.filter((x) => x.id !== claimed.id && !isSameWeighing(x, claimed));
}

module.exports = {
  matchWeight, tolerance, mergeUnknown, compactUnknown, removeRepeats, isSameWeighing,
};
