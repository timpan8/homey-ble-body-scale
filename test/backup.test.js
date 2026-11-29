'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  toJSON, toCSV, parseImport, mergeHistory, parseCSV,
} = require('../lib/backup');

const history = [
  { t: Date.UTC(2026, 0, 3, 6, 52), w: 72.35, imp: 512 },
  { t: Date.UTC(2026, 0, 4, 7, 1), w: 72.1, imp: null },
  { t: Date.UTC(2026, 0, 5, 6, 58), w: 71.9, imp: 498, f: 21.4 },
];

test('round-trip via JSON', () => {
  const json = toJSON({ name: 'Test' }, history);
  const data = JSON.parse(json);
  assert.equal(data.app, 'io.github.timpan8.blebodyscale');
  assert.deepEqual(data.person, { name: 'Test' });
  assert.deepEqual(parseImport(json), history);
  // a time zone must not change ISO strings with Z
  assert.deepEqual(parseImport(json, { timeZone: 'Europe/Stockholm' }), history);
});

test('round-trip via CSV', () => {
  const csv = toCSV(history);
  assert.equal(csv.split('\n')[0], 'time,weight_kg,impedance,body_fat_pct');
  assert.deepEqual(parseImport(csv), history);
  assert.deepEqual(parseImport(csv, { timeZone: 'Europe/Stockholm' }), history);
});

test('plain JSON array with epoch seconds and ms', () => {
  const r = parseImport(JSON.stringify([{ t: 1767423120, w: 70 }, { timestamp: 1767423120000, weight: 71 }]));
  assert.deepEqual(r.map((e) => e.t), [1767423120000, 1767423120000]);
});

test('Zepp Life BODY csv with +0000 offsets', () => {
  const csv = [
    'time,weight,height,bmi,fatRate,bodyWaterRate,boneMass,metabolism,muscleRate,visceralFat,impedance',
    '2021-01-03 07:52:58+0000,72.5,180.0,22.4,18.2,55.0,2.9,1600,55.1,8,512',
    '2021-07-03 06:10:00+0200,71.8,180.0,22.2,0.0,0,0,0,0,0,0',
  ].join('\n');
  for (const opts of [undefined, { timeZone: 'Europe/Stockholm' }]) {
    assert.deepEqual(parseImport(csv, opts), [
      { t: Date.UTC(2021, 0, 3, 7, 52, 58), w: 72.5, imp: 512, f: 18.2 },
      { t: Date.UTC(2021, 6, 3, 4, 10), w: 71.8, imp: null },
    ]);
  }
});

test('semicolon csv with comma decimals', () => {
  const csv = 'Datum;Vikt (kg);Impedans\n2026-01-03T07:00:00Z;72,4;505\n2026-01-04T07:00:00Z;"72,1";\n';
  assert.deepEqual(parseImport(csv), [
    { t: Date.UTC(2026, 0, 3, 7), w: 72.4, imp: 505 },
    { t: Date.UTC(2026, 0, 4, 7), w: 72.1, imp: null },
  ]);
});

test('Mi Fitness Key/Value export', () => {
  const val = (o) => `"${JSON.stringify(o).replace(/"/g, '""')}"`;
  const csv = [
    'Uid,Sid,Key,Time,Value,UpdateTime',
    `1,x,weight,1767423120,${val({ time: 1767423120, weight: 72.3, impedance: 501, body_fat_rate: 20.5 })},1`,
    `1,x,heart_rate,1767423120,${val({ time: 1767423120, bpm: 60 })},1`,
    `1,x,weight,1767509520,${val({ weight: 72.0 })},1`,
    '1,x,weight,1767509520,not json,1',
  ].join('\n');
  assert.deepEqual(parseImport(csv), [
    { t: 1767423120000, w: 72.3, imp: 501, f: 20.5 },
    { t: 1767509520000, w: 72, imp: null },
  ]);
});

test('naive date-times without timeZone keep the old behaviour', () => {
  assert.equal(parseImport('time,weight\n2021-01-03T07:52:00Z,70\n')[0].t, Date.UTC(2021, 0, 3, 7, 52));
  assert.equal(parseImport('time,weight\n2021-01-03 07:52,70\n')[0].t, Date.parse('2021-01-03T07:52'));
});

test('naive date-times are read in the given time zone (winter and summer)', () => {
  const csv = 'time,weight\n2021-01-03 07:52,70\n2021-07-03 07:52:30,71\n2021-01-04,72\n2021-07-04,73\n';
  assert.deepEqual(parseImport(csv, { timeZone: 'Europe/Stockholm' }).map((e) => e.t), [
    Date.UTC(2021, 0, 3, 6, 52), // CET, +1
    Date.UTC(2021, 6, 3, 5, 52, 30), // CEST, +2
    Date.UTC(2021, 0, 3, 23, 0), // date only = local midnight
    Date.UTC(2021, 6, 3, 22, 0),
  ]);
  const ny = parseImport(csv, { timeZone: 'America/New_York' });
  assert.equal(ny[0].t, Date.UTC(2021, 0, 3, 12, 52));
  assert.equal(ny[1].t, Date.UTC(2021, 6, 3, 11, 52, 30));
});

test('naive date-times right around DST changes', () => {
  const p = (s) => parseImport(`time,weight\n${s},70\n`, { timeZone: 'Europe/Stockholm' })[0].t;
  // 2021-03-28: 02:00 CET -> 03:00 CEST
  assert.equal(p('2021-03-28 01:30'), Date.UTC(2021, 2, 28, 0, 30));
  assert.equal(p('2021-03-28 03:30'), Date.UTC(2021, 2, 28, 1, 30));
  // 2021-10-31: 03:00 CEST -> 02:00 CET
  assert.equal(p('2021-10-31 01:30'), Date.UTC(2021, 9, 30, 23, 30));
  assert.equal(p('2021-10-31 04:00'), Date.UTC(2021, 9, 31, 3, 0));
  assert.equal(p('2021-10-31 12:00:00.250'), Date.UTC(2021, 9, 31, 11, 0, 0, 250));
});

test('explicit offsets and epoch numbers ignore timeZone', () => {
  const csv = 'time,weight\n2021-07-03T07:00:00+01:00,70\n1625295600,71\n2021-07-03T07:00:00.000Z,72\n';
  const r = parseImport(csv, { timeZone: 'Europe/Stockholm' });
  assert.deepEqual(r.map((e) => e.t), [Date.UTC(2021, 6, 3, 6), 1625295600000, Date.UTC(2021, 6, 3, 7)]);
});

test('invalid rows are dropped; missing columns throw', () => {
  const r = parseImport('time,weight\nnot a date,70\n2021-01-03T00:00:00Z,2\n2021-01-03T00:00:00Z,400\n2021-01-03T00:00:00Z,70\n');
  assert.equal(r.length, 1);
  assert.throws(() => parseImport('foo,bar\n1,2\n'), /no time\/weight columns/);
  assert.deepEqual(parseImport(''), []);
  assert.deepEqual(parseImport('time,weight'), []);
});

test('parseCSV handles quotes, doubled quotes and newlines in quotes', () => {
  assert.deepEqual(parseCSV('a,"b,c","d ""e""\nf"\r\n\n1,2,3', ','), [['a', 'b,c', 'd "e"\nf'], ['1', '2', '3']]);
});

test('mergeHistory skips entries within a minute of an existing one and caps', () => {
  const imported = [
    { t: history[0].t + 30 * 1000, w: 72.3, imp: null },
    { t: Date.UTC(2026, 0, 2, 7), w: 73, imp: null },
    { t: Date.UTC(2026, 0, 6, 7), w: 71.5, imp: null },
  ];
  const r = mergeHistory(history, imported, 100);
  assert.equal(r.added, 2);
  assert.equal(r.skipped, 1);
  assert.equal(r.history.length, 5);
  const ts = r.history.map((e) => e.t);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b));
  const capped = mergeHistory(history, imported, 3);
  assert.equal(capped.history.length, 3);
  assert.equal(capped.history[2].t, Date.UTC(2026, 0, 6, 7));
  assert.equal(history.length, 3); // input not mutated
});

test('imports a backup exported by the app before the id change (se.local.mibodyscale)', () => {
  const old = JSON.stringify({
    app: 'se.local.mibodyscale', format: 1, exported: '2026-11-01T10:00:00.000Z', person: { name: 'Tim' },
    history: [{ time: '2026-10-30T06:30:00.000Z', weight: 72.4, impedance: 510, body_fat: 18.2 }],
  });
  const entries = parseImport(old);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].w, 72.4);
  assert.equal(entries[0].imp, 510);
});
