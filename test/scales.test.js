'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MODELS, parseKnown, getModel, isScaleUuid, normaliseUuid,
} = require('../lib/scales');
const xiaomiWeight = require('../lib/scales/xiaomi_weight');
const xiaomiBc = require('../lib/scales/xiaomi_bc');

const ADDR = 'aa:bb:cc:dd:ee:ff';
const FULL = (s) => `0000${s}-0000-1000-8000-00805f9b34fb`;

/** Builds a 10-byte 0x181D packet by hand. */
function pkt181d(ctrl, raw, {
  year = 2024, month = 3, day = 14, hour = 7, minute = 30, second = 5,
} = {}) {
  const b = Buffer.alloc(10);
  b[0] = ctrl;
  b.writeUInt16LE(raw, 1);
  b.writeUInt16LE(year, 3);
  b[5] = month; b[6] = day; b[7] = hour; b[8] = minute; b[9] = second;
  return b;
}
const ad = (uuid, data, extra = {}) => ({ address: ADDR, serviceData: [{ uuid, data }], ...extra });

test('uuid helpers normalise short and 128-bit forms', () => {
  assert.equal(normaliseUuid('181B'), '181b');
  assert.equal(normaliseUuid(FULL('181B').toUpperCase()), '181b');
  assert.equal(normaliseUuid('0x181d'), '181d');
  assert.equal(normaliseUuid('12345678-1234-1234-1234-123456789ABC'), '12345678-1234-1234-1234-123456789abc');
  assert.equal(normaliseUuid(null), '');
  assert.ok(isScaleUuid('181b'));
  assert.ok(isScaleUuid(FULL('181d')));
  assert.ok(!isScaleUuid('180f'));
  assert.ok(isScaleUuid(FULL('181b'), '181b'));
  assert.ok(!isScaleUuid('181b', '181d'));
});

test('registry: model shape and getModel', () => {
  assert.ok(MODELS.length >= 2);
  for (const m of MODELS) {
    assert.equal(typeof m.id, 'string');
    assert.equal(typeof m.name, 'string');
    assert.equal(typeof m.hasImpedance, 'boolean');
    assert.equal(typeof m.matches, 'function');
    assert.equal(typeof m.parse, 'function');
  }
  assert.equal(new Set(MODELS.map((m) => m.id)).size, MODELS.length);
  assert.equal(getModel('xiaomi_bc'), xiaomiBc);
  assert.equal(getModel('xiaomi_weight').hasImpedance, false);
  assert.equal(getModel('xiaomi_bc').hasImpedance, true);
  assert.equal(getModel('nope'), null);
});

test('181B via registry: known packet', () => {
  const data = Buffer.from('0226e5070b0f0d1c2bfd013e32', 'hex');
  for (const uuid of ['181b', FULL('181b')]) {
    const r = parseKnown(ad(uuid, data));
    assert.equal(r.model, 'xiaomi_bc');
    assert.equal(r.weight, 64.31);
    assert.equal(r.impedance, 509);
    assert.equal(r.isStabilized, true);
    assert.equal(r.isRemoved, false);
    assert.equal(r.weightRaw, 12862);
    assert.deepEqual(r.date, { year: 2021, month: 11, day: 15, hour: 13, minute: 28, second: 43 });
  }
  assert.equal(parseKnown(ad('181b', [...data])).weight, 64.31);
  assert.equal(parseKnown(ad('181b', new Uint8Array(data))).weight, 64.31);
  assert.equal(parseKnown(ad('181b', data.subarray(0, 12))), null);
});

test('181D kg, stabilized', () => {
  const r = parseKnown(ad('181d', pkt181d(0x20, 14470)));
  assert.equal(r.model, 'xiaomi_weight');
  assert.equal(r.weight, 72.35);
  assert.equal(r.weightRaw, 14470);
  assert.equal(r.impedance, null);
  assert.equal(r.isStabilized, true);
  assert.equal(r.isRemoved, false);
  assert.equal(r.isDateInvalid, false);
  assert.deepEqual(r.date, { year: 2024, month: 3, day: 14, hour: 7, minute: 30, second: 5 });
});

test('181D lbs', () => {
  const r = parseKnown(ad(FULL('181d'), pkt181d(0x21, 15950)));
  assert.equal(r.weight, Math.round(159.5 * 0.45359237 * 100) / 100);
  assert.equal(r.weight, 72.35);
  assert.equal(r.isStabilized, true);
});

test('181D jin (catty)', () => {
  const r = parseKnown(ad('181d', pkt181d(0x30, 14470)));
  assert.equal(r.weight, 72.35);
  assert.equal(r.isStabilized, true);
});

test('181D unstable and removed flags', () => {
  const unstable = parseKnown(ad('181d', pkt181d(0x00, 10000)));
  assert.equal(unstable.isStabilized, false);
  assert.equal(unstable.isRemoved, false);
  assert.equal(unstable.weight, 50);
  const removed = parseKnown(ad('181d', pkt181d(0xa0, 14470)));
  assert.equal(removed.isRemoved, true);
  assert.equal(removed.isStabilized, true);
});

test('181D invalid date and short packets', () => {
  assert.equal(xiaomiWeight.parseWeightScale(pkt181d(0x20, 1000, { year: 1999 })).isDateInvalid, true);
  assert.equal(xiaomiWeight.parseWeightScale(pkt181d(0x20, 1000, { month: 0 })).isDateInvalid, true);
  assert.equal(xiaomiWeight.parseWeightScale(Buffer.alloc(9)), null);
  assert.equal(parseKnown(ad('181d', Buffer.alloc(9))), null);
});

test('parseKnown returns null for unrelated ads', () => {
  assert.equal(parseKnown(null), null);
  assert.equal(parseKnown({ address: ADDR }), null);
  assert.equal(parseKnown({ address: ADDR, serviceData: [] }), null);
  assert.equal(parseKnown(ad('180f', Buffer.from([0x55]))), null);
  assert.equal(parseKnown(ad('fe95', Buffer.alloc(13, 1))), null);
  assert.equal(parseKnown({ address: ADDR, serviceData: [], manufacturerData: Buffer.alloc(20, 7) }), null);
  assert.equal(parseKnown({ address: ADDR, serviceData: [{ uuid: '181b', data: null }] }), null);
});

test('parseKnown picks the matching entry among several service data', () => {
  const r = parseKnown({
    address: ADDR,
    serviceData: [{ uuid: '180f', data: [99] }, { uuid: '181d', data: pkt181d(0x20, 16000) }],
  });
  assert.equal(r.model, 'xiaomi_weight');
  assert.equal(r.weight, 80);
});
