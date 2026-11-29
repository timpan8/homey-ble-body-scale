'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  payloads, decode, findCandidates, confirmCandidates, StabilityTracker,
} = require('../lib/learn');

const QN = 'c4:aa:bb:00:11:22';
const OTHER = '11:22:33:44:55:66';

/** QN-style manufacturer data: weight at offset 3, BE, x100, surrounded by noise fields. */
function qnAd(kg, seq) {
  const b = Buffer.alloc(12);
  b[0] = 0xff; b[1] = 0xff; b[2] = 0x12;
  b.writeUInt16BE(Math.round(kg * 100), 3);
  b[5] = (seq * 37 + 11) & 0xff;
  b[6] = (seq * 91 + 3) & 0xff;
  b.writeUInt16LE((seq * 1237 + 77) & 0xffff, 7);
  b[9] = 0xa1; b[10] = seq & 0xff; b[11] = 0x00;
  return {
    address: QN, localName: 'QN-Scale', rssi: -60 - seq, serviceData: [], manufacturerData: b,
  };
}
/** Unrelated device advertising changing service data. */
function otherAd(seq) {
  const b = Buffer.alloc(10);
  for (let i = 0; i < b.length; i++) b[i] = (seq * 53 + i * 29 + 5) & 0xff;
  return {
    address: OTHER, localName: 'Phone', rssi: -80, serviceData: [{ uuid: 'fe9f', data: b }], manufacturerData: null,
  };
}
function samplesFor(kg, start = 0, n = 6) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ t: 1000 * (start + i), ad: qnAd(kg, start + i) });
    out.push({ t: 1000 * (start + i) + 500, ad: otherAd(start + i) });
  }
  return out;
}
const EXPECTED = {
  address: QN, source: 'manufacturer', offset: 3, endian: 'be', factor: 100, unit: 'kg',
};
const isExpected = (r) => Object.keys(EXPECTED).every((k) => r[k] === EXPECTED[k]);

test('payloads lists service data and manufacturer data', () => {
  const p = payloads({
    address: QN,
    serviceData: [
      { uuid: '181B', data: [1, 2] },
      { uuid: '0000fe95-0000-1000-8000-00805f9b34fb', data: new Uint8Array([3]) },
      { uuid: '12345678-1234-1234-1234-123456789ABC', data: Buffer.from([4]) },
    ],
    manufacturerData: [9, 9],
  });
  assert.deepEqual(p.map((x) => x.source),
    ['service:181b', 'service:fe95', 'service:12345678-1234-1234-1234-123456789abc', 'manufacturer']);
  assert.ok(p.every((x) => Buffer.isBuffer(x.data)));
  assert.deepEqual(payloads({ address: QN, serviceData: [] }), []);
  assert.deepEqual(payloads({ address: QN, serviceData: [], manufacturerData: null }), []);
  assert.deepEqual(payloads(null), []);
});

test('decode applies a recipe, null on mismatch', () => {
  assert.equal(decode(EXPECTED, qnAd(72.35, 1)), 72.35);
  assert.equal(decode({ ...EXPECTED, address: QN.toUpperCase() }, qnAd(72.35, 1)), 72.35);
  assert.equal(decode(EXPECTED, otherAd(1)), null); // address mismatch
  assert.equal(decode({ ...EXPECTED, offset: 11 }, qnAd(72.35, 1)), null); // too short
  assert.equal(decode({ ...EXPECTED, source: 'service:181b' }, qnAd(72.35, 1)), null); // payload missing
  assert.equal(decode(EXPECTED, qnAd(0, 1)), null); // raw 0
  const lb = {
    address: QN, source: 'manufacturer', offset: 3, endian: 'be', factor: 10, unit: 'lb',
  };
  const a = qnAd(0, 1);
  a.manufacturerData.writeUInt16BE(1595, 3); // 159.5 lb
  assert.equal(decode(lb, a), 72.35);
});

test('findCandidates finds the weight field among noise', () => {
  const c = findCandidates(samplesFor(72.35), 72.35);
  assert.ok(c.length >= 1);
  assert.ok(isExpected(c[0]), JSON.stringify(c[0]));
  assert.equal(c[0].hits, 6);
  assert.equal(c[0].localName, 'QN-Scale');
  assert.equal(c[0].rssi, -65); // from the latest sample
  const keys = c.map((r) => [r.address, r.source, r.offset, r.endian, r.factor, r.unit].join('|'));
  assert.equal(new Set(keys).size, keys.length);
  for (let i = 1; i < c.length; i++) {
    assert.ok(c[i - 1].hits > c[i].hits || (c[i - 1].hits === c[i].hits && c[i - 1].offset <= c[i].offset));
  }
});

test('confirmCandidates narrows to the right recipe', () => {
  const first = findCandidates(samplesFor(72.35), 72.35);
  const second = samplesFor(68.9, 20);
  const confirmed = confirmCandidates(first, second, 68.9);
  assert.equal(confirmed.length, 1, JSON.stringify(confirmed));
  assert.ok(isExpected(confirmed[0]));
  assert.deepEqual(confirmCandidates(first, second, 120), []);
  const foreign = second.map((s) => ({ ...s, ad: { ...s.ad, address: 'de:ad:be:ef:00:00' } }));
  assert.deepEqual(confirmCandidates(first, foreign, 68.9), []);
});

test('findCandidates respects toleranceKg and plausible range', () => {
  const samples = samplesFor(72.35);
  assert.ok(findCandidates(samples, 72.45).some(isExpected)); // within default 0.15
  assert.ok(!findCandidates(samples, 72.6).some(isExpected));
  assert.ok(findCandidates(samples, 72.6, { toleranceKg: 0.3 }).some(isExpected));
  assert.deepEqual(findCandidates(samples, 2), []); // below 5 kg ignored
  assert.deepEqual(findCandidates(samples, 400), []); // above 300 kg ignored
  assert.deepEqual(findCandidates([], 72), []);
  assert.deepEqual(findCandidates(samples, 'abc'), []);
});

test('findCandidates finds an lb recipe', () => {
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const b = Buffer.from([0x01, 0x00, 0x00, 0x00, i]);
    b.writeUInt16LE(15950, 1); // 159.50 lb x100
    samples.push({ t: i, ad: { address: QN, serviceData: [{ uuid: 'ffb0', data: b }] } });
  }
  const lb = findCandidates(samples, 72.35).find((r) => r.unit === 'lb');
  assert.ok(lb);
  assert.deepEqual(
    {
      source: lb.source, offset: lb.offset, endian: lb.endian, factor: lb.factor, hits: lb.hits,
    },
    {
      source: 'service:ffb0', offset: 1, endian: 'le', factor: 100, hits: 3,
    },
  );
  assert.equal(decode(lb, samples[0].ad), 72.35);
});

test('StabilityTracker emits once per weighing', () => {
  const st = new StabilityTracker();
  assert.equal(st.feed(QN, 72.3, 0), null);
  assert.equal(st.feed(QN, 72.35, 1000), null);
  assert.equal(st.feed(QN, 72.32, 2000), null);
  assert.deepEqual(st.feed(QN, 72.34, 3000), { weight: 72.34 });
  assert.equal(st.feed(QN, 72.34, 4000), null);
  assert.equal(st.feed(QN, 72.33, 60000), null);
});

test('StabilityTracker re-emits after stepping off', () => {
  const st = new StabilityTracker();
  st.feed(QN, 72.3, 0);
  assert.deepEqual(st.feed(QN, 72.3, 3000), { weight: 72.3 });
  assert.equal(st.feed(QN, 0, 4000), null);
  assert.equal(st.feed(QN, 72.4, 5000), null);
  assert.deepEqual(st.feed(QN, 72.4, 8000), { weight: 72.4 });
});

test('StabilityTracker does not emit for fluctuating values', () => {
  const st = new StabilityTracker();
  [70, 71, 70.5, 72, 70.2, 71.5, 70.8, 72.2].forEach((v, i) => assert.equal(st.feed(QN, v, i * 1000), null));
});

test('StabilityTracker: null ignored, >1 kg move re-emits, gap re-arms, no repeats while broadcasting', () => {
  const st = new StabilityTracker({ gapMs: 30000 });
  st.feed(QN, 80, 0);
  assert.equal(st.feed(QN, null, 2000), null); // other packet type: ignored, run continues
  assert.deepEqual(st.feed(QN, 80, 3000), { weight: 80 });
  st.feed(QN, 80.5, 7000); // small move: no new weighing
  assert.equal(st.feed(QN, 80.5, 11000), null);
  st.feed(QN, 95, 12000); // big move, stabilises again
  assert.equal(st.feed(QN, 95, 14000), null);
  assert.deepEqual(st.feed(QN, 95, 15000), { weight: 95 });
  // The scale keeps broadcasting the same weight for 20 minutes: no repeats.
  for (let t = 20000; t <= 20 * 60000; t += 10000) assert.equal(st.feed(QN, 95, t), null);
  // Silent for more than gapMs (scale slept), then the same weight again: a new weighing.
  assert.equal(st.feed(QN, 95, 20 * 60000 + 31000), null);
  assert.deepEqual(st.feed(QN, 95, 20 * 60000 + 34000), { weight: 95 });
});

test('StabilityTracker keeps state per address', () => {
  const st = new StabilityTracker({ stableMs: 1000 });
  st.feed('a', 60, 0);
  st.feed('b', 90, 0);
  assert.deepEqual(st.feed('a', 60, 1000), { weight: 60 });
  assert.deepEqual(st.feed('b', 90, 1000), { weight: 90 });
  assert.equal(st.feed('a', 60, 2000), null);
  assert.equal(st.feed('b', 3, 2000), null); // below minKg: stepped off
  st.feed('b', 90, 2500);
  assert.deepEqual(st.feed('b', 90, 3500), { weight: 90 });
  assert.equal(st.feed('a', 60, 3500), null);
});

test('StabilityTracker with minSamples: two equal readings in a row, whatever the interval', () => {
  const st = new StabilityTracker({ stableMs: 0, minSamples: 2 });
  assert.equal(st.feed(QN, 71.2, 0), null);       // still settling
  assert.equal(st.feed(QN, 72.4, 9000), null);    // changed: new run
  assert.deepEqual(st.feed(QN, 72.4, 18000), { weight: 72.4 });
  assert.equal(st.feed(QN, 72.4, 27000), null);   // same weighing
});
