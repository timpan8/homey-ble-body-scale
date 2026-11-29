'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBodyScale } = require('../lib/parser');

const hex = (s) => Buffer.from(s, 'hex');

test('parses a stabilized packet with impedance', () => {
  const r = parseBodyScale(hex('0226e5070b0f0d1c2bfd013e32'));
  assert.deepEqual(r.date, { year: 2021, month: 11, day: 15, hour: 13, minute: 28, second: 43 });
  assert.equal(r.impedance, 509);
  assert.equal(r.weight, 64.31);
  assert.equal(r.weightRaw, 12862);
  assert.equal(r.isStabilized, true);
  assert.equal(r.isRemoved, false);
  assert.equal(r.isDateInvalid, false);
});

test('packet without impedance flag and not stabilized', () => {
  // ctrl1 = 0x04: no impedance bit (0x02), not stabilized (0x20)
  const r = parseBodyScale(hex('0204e5070b0f0d1c2b00003e32'));
  assert.equal(r.impedance, null);
  assert.equal(r.isStabilized, false);
  assert.equal(r.isRemoved, false);
  assert.equal(r.weight, 64.31);
});

test('impedance is ignored when the flag is missing even if bytes are set', () => {
  const r = parseBodyScale(hex('0224e5070b0f0d1c2bfd013e32'));
  assert.equal(r.impedance, null);
  assert.equal(r.isStabilized, true);
});

test('removed and date-invalid flags', () => {
  const r = parseBodyScale(hex('02e6e5070b0f0d1c2bfd013e32'));
  assert.equal(r.isRemoved, true);
  assert.equal(r.isDateInvalid, true);
  assert.equal(r.isStabilized, true);
});

test('lbs unit is converted to kg', () => {
  // 141.80 lbs = 14180 = 0x3764 -> LE 64 37
  const r = parseBodyScale(hex('0326e5070b0f0d1c2b00006437'));
  assert.equal(r.weight, Math.round(141.8 * 0.45359237 * 100) / 100);
});

test('impedance out of range is null', () => {
  // 3000 = 0x0bb8 -> LE b8 0b
  assert.equal(parseBodyScale(hex('0226e5070b0f0d1c2bb80b3e32')).impedance, null);
});

test('short or missing buffer returns null', () => {
  assert.equal(parseBodyScale(null), null);
  assert.equal(parseBodyScale(hex('0226e5070b0f')), null);
});
