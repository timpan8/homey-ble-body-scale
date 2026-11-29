'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { weighingLabel } = require('../lib/format');
const { EXTERNAL, ext, LEGACY } = require('../lib/capids');

const NOW = Date.UTC(2026, 10, 29, 10);

test('weighingLabel shows only the time for today', () => {
  const label = weighingLabel({ t: Date.UTC(2026, 10, 29, 0, 16), w: 72.34 }, 'sv-SE', 'Europe/Stockholm', NOW);
  assert.equal(label, '72.3 kg · 01:16');
});

test('weighingLabel shows the date for older weighings', () => {
  const label = weighingLabel({ t: Date.UTC(2026, 10, 28, 22, 5), w: 72.3 }, 'sv-SE', 'Europe/Stockholm', NOW);
  assert.equal(label, '72.3 kg · 28/11 23:05');
});

test('capids maps internal names', () => {
  assert.equal(ext('bmi'), 'measure_bmi');
  assert.equal(ext('alarm_generic'), 'alarm_weight');
  assert.equal(ext('measure_weight'), 'measure_weight');
  assert.deepEqual(LEGACY, Object.keys(EXTERNAL));
});
