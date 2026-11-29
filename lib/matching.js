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

// Impedance as tie-breaker when persons weigh about the same. A person's impedance varies
// some tens of ohms from day to day (hydration, time of day), while it typically differs
// 50–150 Ω between persons – so only a clear difference decides.
const IMP_MAX_DIFF = 60;  // the chosen person's reference must be at most this far off
const IMP_MARGIN = 50;    // and everyone else in the tie at least this much further away
const IMP_SAMPLES = 5;    // reference = median of the latest weighings with impedance

/** Median impedance of the latest `samples` history entries that have one, or null. */
function medianImpedance(history, samples = IMP_SAMPLES) {
  const imps = (history || []).filter((e) => e.imp > 0).slice(-samples).map((e) => e.imp).sort((a, b) => a - b);
  if (!imps.length) return null;
  const mid = Math.floor(imps.length / 2);
  return imps.length % 2 ? imps[mid] : (imps[mid - 1] + imps[mid]) / 2;
}

/** Picks one of the tied persons by impedance, or null when impedance doesn't clearly tell. */
function byImpedance(tied, impedance) {
  if (!(impedance > 0) || tied.some((p) => !(p.imp > 0))) return null;
  const ranked = tied.map((p) => ({ id: p.id, diff: Math.abs(impedance - p.imp) })).sort((a, b) => a.diff - b.diff);
  if (ranked[0].diff > IMP_MAX_DIFF || ranked[1].diff - ranked[0].diff < IMP_MARGIN) return null;
  return ranked[0].id;
}

/**
 * @param {number} weight measured weight
 * @param {{id: any, ref: number|null, imp?: number|null}[]} people reference weights (null = unknown)
 *   and optional reference impedance
 * @param {number|null} [impedance] measured impedance, used only to break a tie
 * @returns {{ id: any, reason: 'match'|'impedance' } | { id: null, reason: 'none'|'ambiguous', candidates: any[] }}
 */
function matchWeight(weight, people, impedance = null) {
  const near = people
    .filter((p) => p.ref != null && Math.abs(weight - p.ref) <= tolerance(p.ref))
    .map((p) => ({ id: p.id, imp: p.imp, dist: Math.abs(weight - p.ref) }))
    .sort((a, b) => a.dist - b.dist);
  if (near.length === 0) return { id: null, reason: 'none', candidates: [] };
  if (near.length > 1 && near[1].dist - near[0].dist < MIN_MARGIN_KG) {
    const tied = near.filter((n) => n.dist - near[0].dist < MIN_MARGIN_KG);
    const id = byImpedance(tied, impedance);
    if (id != null) return { id, reason: 'impedance' };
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
  matchWeight, medianImpedance, tolerance, mergeUnknown, compactUnknown, removeRepeats, isSameWeighing,
};
