'use strict';

/**
 * Learning a generic (unknown) BLE scale from its advertisements.
 *
 * The user stands on the scale and types the weight shown on its display; we
 * search recently seen advertisements for 16-bit fields that encode that
 * weight. A match is described by a "recipe":
 *   { address, source, offset, endian: 'le'|'be', factor, unit: 'kg'|'lb' }
 * raw = uint16 at `offset` of payload `source`;
 * kg  = unit 'kg' ? raw / factor : raw / factor * 0.45359237.
 */
const { normaliseUuid } = require('./scales/uuid');

const LBS_TO_KG = 0.45359237;
const FACTORS = { kg: [10, 100, 200], lb: [10, 100] };
const MIN_KG = 5;
const MAX_KG = 300;

const round2 = (v) => Math.round(v * 100) / 100;

function toBuffer(data) {
  if (data == null) return null;
  try { return Buffer.from(data); } catch (e) { return null; }
}

/** All payloads in an advertisement: [{ source: 'service:<uuid>' | 'manufacturer', data: Buffer }]. */
function payloads(ad) {
  const out = [];
  if (!ad) return out;
  for (const sd of Array.isArray(ad.serviceData) ? ad.serviceData : []) {
    if (!sd) continue;
    const data = toBuffer(sd.data);
    if (data && data.length) out.push({ source: `service:${normaliseUuid(sd.uuid)}`, data });
  }
  const mfr = toBuffer(ad.manufacturerData);
  if (mfr && mfr.length) out.push({ source: 'manufacturer', data: mfr });
  return out;
}

function rawToKg(raw, factor, unit) {
  return unit === 'kg' ? raw / factor : (raw / factor) * LBS_TO_KG;
}

function readRaw(data, offset, endian) {
  if (!data || offset < 0 || offset + 2 > data.length) return null;
  return endian === 'be' ? data.readUInt16BE(offset) : data.readUInt16LE(offset);
}

/** Decodes a recipe against an advertisement: kg (2 decimals) or null. */
function decode(recipe, ad) {
  if (!recipe || !ad || String(ad.address || '').toLowerCase() !== String(recipe.address || '').toLowerCase()) return null;
  const p = payloads(ad).find((x) => x.source === recipe.source);
  if (!p) return null;
  const raw = readRaw(p.data, recipe.offset, recipe.endian);
  if (!raw || !(recipe.factor > 0)) return null;
  return round2(rawToKg(raw, recipe.factor, recipe.unit));
}

const recipeKey = (r) => `${String(r.address).toLowerCase()}|${r.source}|${r.offset}|${r.endian}|${r.factor}|${r.unit}`;

/** Every recipe that decodes `targetKg` (within tolerance, 5–300 kg) in one advertisement. */
function matchesInAd(ad, targetKg, toleranceKg) {
  const found = [];
  if (!ad || !ad.address) return found;
  const address = String(ad.address).toLowerCase();
  for (const { source, data } of payloads(ad)) {
    for (let offset = 0; offset + 2 <= data.length; offset++) {
      for (const endian of ['le', 'be']) {
        const raw = readRaw(data, offset, endian);
        if (!raw) continue;
        for (const unit of ['kg', 'lb']) {
          for (const factor of FACTORS[unit]) {
            const kg = rawToKg(raw, factor, unit);
            if (kg < MIN_KG || kg > MAX_KG) continue;
            if (Math.abs(kg - targetKg) <= toleranceKg) {
              found.push({ address, source, offset, endian, factor, unit });
            }
          }
        }
      }
    }
  }
  return found;
}

/**
 * Searches samples ([{ t, ad }]) for recipes decoding `targetKg`.
 * Returns deduped recipes with `hits`, `localName` and `rssi` (of the latest
 * sample from that address), sorted by hits desc then offset asc.
 */
function findCandidates(samples, targetKg, { toleranceKg = 0.15 } = {}) {
  const target = Number(targetKg);
  if (!Number.isFinite(target)) return [];
  const byKey = new Map();
  const latest = new Map();
  for (const s of Array.isArray(samples) ? samples : []) {
    if (!s || !s.ad || !s.ad.address) continue;
    const address = String(s.ad.address).toLowerCase();
    const t = Number(s.t) || 0;
    const prev = latest.get(address);
    if (!prev || t >= prev.t) latest.set(address, { t, localName: s.ad.localName, rssi: s.ad.rssi });
    const seen = new Set();
    for (const r of matchesInAd(s.ad, target, toleranceKg)) {
      const k = recipeKey(r);
      if (seen.has(k)) continue;
      seen.add(k);
      const entry = byKey.get(k);
      if (entry) entry.hits += 1;
      else byKey.set(k, { ...r, hits: 1 });
    }
  }
  const out = [...byKey.values()].map((r) => {
    const l = latest.get(r.address) || {};
    return { ...r, localName: l.localName, rssi: l.rssi };
  });
  out.sort((a, b) => (b.hits - a.hits) || (a.offset - b.offset));
  return out;
}

/** Subset of `recipes` that also decode `secondKg` (within tolerance) in samples from the same address. */
function confirmCandidates(recipes, samples, secondKg, { toleranceKg = 0.15 } = {}) {
  const target = Number(secondKg);
  if (!Number.isFinite(target)) return [];
  const list = Array.isArray(samples) ? samples : [];
  return (Array.isArray(recipes) ? recipes : []).filter((r) => list.some((s) => {
    const kg = s && s.ad ? decode(r, s.ad) : null;
    return kg != null && kg >= MIN_KG && kg <= MAX_KG && Math.abs(kg - target) <= toleranceKg;
  }));
}

/**
 * Turns a stream of weight readings into single weighings per address.
 * feed(address, kg, now) returns { weight } exactly once when readings stayed
 * within toleranceKg for at least stableMs. After that it stays quiet for the
 * address until the person stepped off – a reading below minKg, or no readings for
 * gapMs (the scale went to sleep) – or the reading moved more than 1 kg and
 * stabilised again. A scale that keeps broadcasting its last weight therefore
 * never produces repeats. Undecodable readings (null: another packet type from
 * the same scale) are ignored.
 */
class StabilityTracker {
  constructor({
    stableMs = 3000, minSamples = 1, toleranceKg = 0.1, minKg = 5, gapMs = 30 * 1000,
  } = {}) {
    this.stableMs = stableMs;
    this.minSamples = minSamples; // readings within tolerance needed (in addition to stableMs)
    this.toleranceKg = toleranceKg;
    this.minKg = minKg;
    this.gapMs = gapMs;
    this.state = new Map();
  }

  _get(address) {
    const key = String(address || '').toLowerCase();
    let s = this.state.get(key);
    if (!s) {
      s = { run: null, lastEmit: null, seen: null };
      this.state.set(key, s);
    }
    return s;
  }

  feed(address, kg, now = Date.now()) {
    if (kg == null || !Number.isFinite(Number(kg))) return null; // another packet type
    const s = this._get(address);
    if (s.seen != null && now - s.seen > this.gapMs) { s.run = null; s.lastEmit = null; } // scale slept
    s.seen = now;
    if (Number(kg) < this.minKg) {
      s.run = null;
      s.lastEmit = null; // stepped off: re-arm
      return null;
    }
    const v = Number(kg);
    const run = s.run;
    if (!run || Math.max(run.max, v) - Math.min(run.min, v) > this.toleranceKg) {
      s.run = {
        start: now, min: v, max: v, last: v, count: 1,
      };
      if (this.stableMs > 0 || this.minSamples > 1) return null;
    } else {
      run.min = Math.min(run.min, v);
      run.max = Math.max(run.max, v);
      run.last = v;
      run.count += 1;
    }
    const cur = s.run;
    if (now - cur.start < this.stableMs || cur.count < this.minSamples) return null;
    const weight = round2(cur.last);
    const le = s.lastEmit;
    if (le && Math.abs(weight - le.weight) <= 1) return null;
    s.lastEmit = { weight, at: now };
    return { weight };
  }

  reset(address) {
    if (address === undefined) this.state.clear();
    else this.state.delete(String(address).toLowerCase());
  }
}

module.exports = {
  payloads, decode, findCandidates, confirmCandidates, StabilityTracker, FACTORS, LBS_TO_KG,
};
