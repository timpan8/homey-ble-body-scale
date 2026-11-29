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
    app: 'se.local.mibodyscale',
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

/** Accepts epoch seconds/ms or date strings like "2021-01-03 07:52:58+0000". */
function toTime(v) {
  if (v == null || v === '') return null;
  const n = toNumber(v);
  if (n != null && n > 1e9) return n < 1e12 ? n * 1000 : n;
  let s = String(v).trim();
  s = s.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, '$1T$2').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

function makeEntry(time, weight, impedance, fat) {
  const t = toTime(time);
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

function parseImport(text) {
  const src = String(text || '').replace(/^﻿/, '').trim();
  if (!src) return [];

  // JSON (own backup, or a plain array)
  if (src.startsWith('{') || src.startsWith('[')) {
    const data = JSON.parse(src);
    const list = Array.isArray(data) ? data : data.history || [];
    return list.map((e) => makeEntry(
      e.time ?? e.t ?? e.timestamp, e.weight ?? e.w, e.impedance ?? e.imp, e.body_fat ?? e.f ?? e.fatRate,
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
      return makeEntry(v.time ?? r[timeCol], v.weight, v.impedance ?? v.impedanceLow, v.body_fat_rate ?? v.bodyFat ?? v.fat_rate);
    }).filter(Boolean);
  }

  // Own CSV, Zepp Life BODY csv, or generic
  const tCol = findCol(header, [/^time$/, /^date$/, /^timestamp$/, /^datum$/, /^tid$/, /time/, /date/]);
  const wCol = findCol(header, [/^weight(_kg)?$/, /^vikt/, /weight/]);
  const iCol = findCol(header, [/impedance/, /impedans/]);
  const fCol = findCol(header, [/^fatrate$/, /^body_fat/, /fat.?(rate|pct|percent)/, /kroppsfett/]);
  if (tCol < 0 || wCol < 0) throw new Error(`no time/weight columns in header: ${rows[0].join(sep)}`);
  return rows.slice(1)
    .map((r) => makeEntry(r[tCol], r[wCol], iCol >= 0 ? r[iCol] : null, fCol >= 0 ? r[fCol] : null))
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
  toJSON, toCSV, parseImport, mergeHistory, parseCSV,
};
