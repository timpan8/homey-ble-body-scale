'use strict';

/**
 * Export and import of the weighing history.
 *
 * Import understands:
 *  - this app's own backup (JSON object with `history`, or CSV with time/weight_kg/impedance/body_fat_pct)
 *  - Zepp Life data export (BODY/BODY_*.csv: time,weight,height,bmi,fatRate,…,impedance)
 *  - Mi Fitness export (CSV with Key/Value columns, Key "weight", Value = JSON)
 *  - generic CSV with a time/date column and a weight column (, or ; separated)
 */

const MIN_KG = 5;
const MAX_KG = 300;
const DUPLICATE_WINDOW_MS = 60 * 1000;

// ---------- export ----------

function toJSON(person, history) {
  return JSON.stringify({
    app: 'io.github.timpan8.blebodyscale',
    format: 1,
    exported: new Date().toISOString(),
    person,
    history: history.map((e) => ({
      time: new Date(e.t).toISOString(), weight: e.w, impedance: e.imp ?? null, body_fat: e.f ?? null,
    })),
  }, null, 1);
}

function toCSV(history) {
  const rows = history.map((e) => [new Date(e.t).toISOString(), e.w, e.imp ?? '', e.f ?? ''].join(','));
  return ['time,weight_kg,impedance,body_fat_pct', ...rows].join('\n');
}

// ---------- parsing helpers ----------

/** RFC 4180-ish CSV parser (quotes, doubled quotes, newlines in quotes). */
function parseCSV(text, sep) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

function toNumber(v) {
  if (v == null || v === '') return null;
  const n = Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// Date or date-time without an offset (after normalizing "YYYY-MM-DD hh:mm" to "YYYY-MM-DDThh:mm").
const NAIVE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/;

/** Offset (ms) of the time zone from UTC at the given instant. */
function zoneOffset(utcMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return wall - Math.floor(utcMs / 1000) * 1000;
}

/** Converts a wall-clock time (expressed as if it were UTC) in `timeZone` to a UTC instant. */
function wallClockToUtc(wallMs, timeZone) {
  const guess = wallMs - zoneOffset(wallMs, timeZone);
  return wallMs - zoneOffset(guess, timeZone); // second pass corrects across DST changes
}

/**
 * Accepts epoch seconds/ms or date strings like "2021-01-03 07:52:58+0000".
 * Strings without an offset are read as wall-clock time in `timeZone` when one is given.
 */
function toTime(v, timeZone) {
  if (v == null || v === '') return null;
  const n = toNumber(v);
  if (n != null && n > 1e9) return n < 1e12 ? n * 1000 : n;
  let s = String(v).trim();
  s = s.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, '$1T$2').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const m = timeZone ? NAIVE_RE.exec(s) : null;
  if (m) {
    const [y, mo, d, h, mi, sec] = m.slice(1, 7).map((x) => Number(x || 0));
    const ms = m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0;
    const wall = Date.UTC(y, mo - 1, d, h, mi, sec, ms);
    try {
      if (Number.isFinite(wall)) return wallClockToUtc(wall, timeZone);
    } catch (e) {
      // unknown time zone: fall through to the default parsing
    }
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

function makeEntry(time, weight, impedance, fat, timeZone) {
  const t = toTime(time, timeZone);
  const w = toNumber(weight);
  if (t == null || w == null || w < MIN_KG || w > MAX_KG) return null;
  const imp = toNumber(impedance);
  const f = toNumber(fat);
  const entry = { t, w: Math.round(w * 100) / 100, imp: imp && imp > 0 && imp < 3000 ? Math.round(imp) : null };
  if (f != null && f > 0 && f < 80) entry.f = Math.round(f * 10) / 10;
  return entry;
}

const findCol = (header, patterns) => header.findIndex((h) => patterns.some((p) => p.test(h)));

// ---------- import ----------

/**
 * @param {string} text file contents
 * @param {{ timeZone?: string }} [options] IANA time zone for date-times without an offset
 */
function parseImport(text, { timeZone } = {}) {
  const src = String(text || '').replace(/^﻿/, '').trim();
  if (!src) return [];

  // JSON (own backup, or a plain array)
  if (src.startsWith('{') || src.startsWith('[')) {
    const data = JSON.parse(src);
    const list = Array.isArray(data) ? data : data.history || [];
    return list.map((e) => makeEntry(
      e.time ?? e.t ?? e.timestamp, e.weight ?? e.w, e.impedance ?? e.imp, e.body_fat ?? e.f ?? e.fatRate, timeZone,
    )).filter(Boolean);
  }

  const firstLine = src.split(/\r?\n/, 1)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = parseCSV(src, sep);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());

  // Mi Fitness: Key/Value columns, Value is JSON
  const keyCol = header.indexOf('key');
  const valueCol = header.indexOf('value');
  if (keyCol >= 0 && valueCol >= 0) {
    const timeCol = header.indexOf('time');
    return rows.slice(1).map((r) => {
      if (!/weight/i.test(r[keyCol] || '')) return null;
      let v;
      try { v = JSON.parse(r[valueCol]); } catch (e) { return null; }
      return makeEntry(v.time ?? r[timeCol], v.weight, v.impedance ?? v.impedanceLow, v.body_fat_rate ?? v.bodyFat ?? v.fat_rate, timeZone);
    }).filter(Boolean);
  }

  // Own CSV, Zepp Life BODY csv, or generic
  const tCol = findCol(header, [/^time$/, /^date$/, /^timestamp$/, /^datum$/, /^tid$/, /time/, /date/]);
  const wCol = findCol(header, [/^weight(_kg)?$/, /^vikt/, /weight/]);
  const iCol = findCol(header, [/impedance/, /impedans/]);
  const fCol = findCol(header, [/^fatrate$/, /^body_fat/, /fat.?(rate|pct|percent)/, /kroppsfett/]);
  if (tCol < 0 || wCol < 0) throw new Error(`no time/weight columns in header: ${rows[0].join(sep)}`);
  return rows.slice(1)
    .map((r) => makeEntry(r[tCol], r[wCol], iCol >= 0 ? r[iCol] : null, fCol >= 0 ? r[fCol] : null, timeZone))
    .filter(Boolean);
}

/** Merges imported entries into the history; entries within a minute of an existing one are skipped. */
function mergeHistory(history, imported, maxEntries) {
  const merged = [...history];
  let added = 0;
  let skipped = 0;
  for (const e of imported) {
    if (merged.some((x) => Math.abs(x.t - e.t) < DUPLICATE_WINDOW_MS)) { skipped++; continue; }
    merged.push(e);
    added++;
  }
  merged.sort((a, b) => a.t - b.t);
  const trimmed = merged.length > maxEntries ? merged.slice(merged.length - maxEntries) : merged;
  return { history: trimmed, added, skipped };
}

module.exports = {
  toJSON, toCSV, parseImport, mergeHistory, parseCSV, toTime,
};
