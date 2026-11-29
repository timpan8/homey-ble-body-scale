'use strict';

/**
 * Learning a generic (unknown) BLE scale from its advertisements.
 *
 * The user stands on the scale and types the weight shown on its display; we
 * search recently seen advertisements for 16-bit fields that encode that
 * weight. A match is described by a "recipe":
 *   { address, source, offset, endian: 'le'|'be', factor, unit: 'kg'|'lb', length?, header? }
 * raw = uint16 at `offset` of payload `source`;
 * kg  = unit 'kg' ? raw / factor : raw / factor * 0.45359237.
 * Optional guards (recipes learned before they existed lack them and decode as before):
 *   length – payload byte length the weight was seen in;
 *   header – hex of the first 1–2 payload bytes, constant in every matching sample and
 *            outside the weight field (typically a packet type / flags byte).
 * A payload whose length or header differs is another packet type: decode() returns null.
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

/** A weight typed by the user ("176", "72,4") in 'kg' or 'lb' → kg; null if not a number. */
function toKg(value, unit) {
  const text = String(value == null ? '' : value).trim().replace(',', '.');
  if (!text) return null;
  const v = Number(text);
  if (!Number.isFinite(v)) return null;
  return String(unit || 'kg').toLowerCase() === 'lb' ? v * LBS_TO_KG : v;
}

/** Does payload `data` satisfy the recipe's optional length/header guards? */
function guardsMatch(recipe, data) {
  if (recipe.length != null && Number.isFinite(Number(recipe.length)) && data.length !== Number(recipe.length)) return false;
  if (recipe.header) {
    const h = String(recipe.header).toLowerCase();
    if (data.subarray(0, h.length / 2).toString('hex') !== h) return false;
  }
  return true;
}

/** Decodes a recipe against an advertisement: kg (2 decimals) or null. */
function decode(recipe, ad) {
  if (!recipe || !ad || String(ad.address || '').toLowerCase() !== String(recipe.address || '').toLowerCase()) return null;
  if (!(recipe.factor > 0)) return null;
  for (const p of payloads(ad)) {
    if (p.source !== recipe.source || !guardsMatch(recipe, p.data)) continue;
    const raw = readRaw(p.data, recipe.offset, recipe.endian);
    if (raw) return round2(rawToKg(raw, recipe.factor, recipe.unit));
  }
  return null;
}

/** Header candidate bytes (first up to 2, none inside the weight field at `offset`). */
function headerBytes(data, offset) {
  return [...data.subarray(0, Math.min(2, offset, data.length))];
}

/** Common prefix of two byte arrays. */
function commonPrefix(a, b) {
  const out = [];
  for (let i = 0; i < Math.min(a.length, b.length) && a[i] === b[i]; i++) out.push(a[i]);
  return out;
}

const toHex = (bytes) => Buffer.from(bytes).toString('hex');

const recipeKey = (r) => `${String(r.address).toLowerCase()}|${r.source}|${r.offset}|${r.endian}|${r.factor}|${r.unit}`;

/** Every match ({ recipe, data }) that decodes `targetKg` (within tolerance, 5–300 kg) in one advertisement. */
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
              found.push({
                recipe: {
                  address, source, offset, endian, factor, unit,
                },
                data,
              });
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
 * sample from that address), sorted by hits desc then offset asc. Each recipe
 * carries `length` when the payload length was the same in all matching samples,
 * and `header` when its first 1–2 bytes (outside the weight field) were.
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
    for (const { recipe: r, data } of matchesInAd(s.ad, target, toleranceKg)) {
      const k = recipeKey(r);
      if (seen.has(k)) continue;
      seen.add(k);
      const entry = byKey.get(k);
      if (entry) {
        entry.hits += 1;
        if (entry.len !== data.length) entry.len = null; // varying: no length guard
        entry.hdr = commonPrefix(entry.hdr, headerBytes(data, r.offset));
      } else {
        byKey.set(k, {
          ...r, hits: 1, len: data.length, hdr: headerBytes(data, r.offset),
        });
      }
    }
  }
  const out = [...byKey.values()].map(({ hdr, len, ...r }) => {
    const l = latest.get(r.address) || {};
    const res = { ...r };
    if (len != null) res.length = len;
    if (hdr.length) res.header = toHex(hdr);
    return { ...res, localName: l.localName, rssi: l.rssi };
  });
  out.sort((a, b) => (b.hits - a.hits) || (a.offset - b.offset));
  return out;
}

/**
 * Subset of `recipes` that also decode `secondKg` (within tolerance) in samples from the
 * same address, each with `confirmHits` (number of such samples). The length guard must
 * hold; the header guard is narrowed to the bytes that stayed constant in these samples
 * too (with few samples a byte may look constant while it really is a counter).
 */
function confirmCandidates(recipes, samples, secondKg, { toleranceKg = 0.15 } = {}) {
  const target = Number(secondKg);
  if (!Number.isFinite(target)) return [];
  const list = Array.isArray(samples) ? samples : [];
  const out = [];
  for (const r of Array.isArray(recipes) ? recipes : []) {
    if (!r || !(r.factor > 0)) continue;
    const loose = { ...r };
    delete loose.header;
    let hdr = r.header ? [...Buffer.from(String(r.header), 'hex')] : [];
    let hits = 0;
    for (const s of list) {
      if (!s || !s.ad || String(s.ad.address || '').toLowerCase() !== String(r.address || '').toLowerCase()) continue;
      for (const p of payloads(s.ad)) {
        if (p.source !== r.source || !guardsMatch(loose, p.data)) continue;
        const raw = readRaw(p.data, r.offset, r.endian);
        if (!raw) continue;
        const kg = round2(rawToKg(raw, r.factor, r.unit));
        if (kg < MIN_KG || kg > MAX_KG || Math.abs(kg - target) > toleranceKg) continue;
        hits += 1;
        hdr = commonPrefix(hdr, [...p.data.subarray(0, hdr.length)]);
        break;
      }
    }
    if (!hits) continue;
    const res = { ...r, confirmHits: hits };
    if (hdr.length) res.header = toHex(hdr);
    else delete res.header;
    out.push(res);
  }
  return out;
}

/**
 * Picks the learned recipe from confirmCandidates() output, or says why it can't:
 *   { recipe } | { error: 'none' | 'addresses' | 'weak' | 'ambiguous' }.
 * 'addresses': candidates remain from more than one device.
 * 'weak': the best matched the first weight fewer than 2 times and the second weight never.
 * 'ambiguous': another field (different source/offset) matched both weights too, and it
 *   disagrees with the best on some other sample in `samples`.
 * Best = most second-weight hits, then most first-weight hits, then lowest offset.
 */
function chooseRecipe(confirmed, samples = [], { toleranceKg = 0.3 } = {}) {
  const list = (Array.isArray(confirmed) ? confirmed : []).filter(Boolean);
  if (!list.length) return { error: 'none' };
  if (new Set(list.map((r) => String(r.address).toLowerCase())).size > 1) return { error: 'addresses' };
  const sorted = [...list].sort((a, b) => ((b.confirmHits || 0) - (a.confirmHits || 0))
    || ((b.hits || 0) - (a.hits || 0)) || (a.offset - b.offset));
  const best = sorted[0];
  if (!((best.hits || 0) >= 2 || (best.confirmHits || 0) >= 1)) return { error: 'weak' };
  const rivals = sorted.slice(1).filter((r) => r.source !== best.source || r.offset !== best.offset);
  for (const s of rivals.length && Array.isArray(samples) ? samples : []) {
    if (!s || !s.ad) continue;
    const a = decode(best, s.ad);
    if (a == null || a < MIN_KG || a > MAX_KG) continue;
    for (const r of rivals) {
      const b = decode(r, s.ad);
      if (b != null && b >= MIN_KG && b <= MAX_KG && Math.abs(a - b) > toleranceKg) return { error: 'ambiguous' };
    }
  }
  return { recipe: best };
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
  payloads, decode, findCandidates, confirmCandidates, chooseRecipe, toKg, StabilityTracker, FACTORS, LBS_TO_KG,
};
