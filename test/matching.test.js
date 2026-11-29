'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  matchWeight, medianImpedance, tolerance, mergeUnknown, compactUnknown, removeRepeats, isSameWeighing,
} = require('../lib/matching');

const MIN = 60 * 1000;

test('tolerance is at least 3 kg, else 4 %', () => {
  assert.equal(tolerance(50), 3);
  assert.equal(tolerance(100), 4);
});

test('matchWeight: clear nearest person', () => {
  const people = [{ id: 'a', ref: 70 }, { id: 'b', ref: 85 }];
  assert.deepEqual(matchWeight(71, people), { id: 'a', reason: 'match' });
  assert.deepEqual(matchWeight(84, people), { id: 'b', reason: 'match' });
});

test('matchWeight: nobody close enough', () => {
  const r = matchWeight(120, [{ id: 'a', ref: 70 }, { id: 'b', ref: null }]);
  assert.deepEqual(r, { id: null, reason: 'none', candidates: [] });
});

test('matchWeight: persons with unknown ref are ignored', () => {
  assert.deepEqual(matchWeight(70, [{ id: 'a', ref: null }, { id: 'b', ref: 71 }]), { id: 'b', reason: 'match' });
});

test('matchWeight: tie by weight without impedance is ambiguous', () => {
  const people = [{ id: 'a', ref: 70, imp: 450 }, { id: 'b', ref: 71, imp: 550 }];
  const r = matchWeight(70.5, people);
  assert.equal(r.id, null);
  assert.equal(r.reason, 'ambiguous');
  assert.deepEqual([...r.candidates].sort(), ['a', 'b']);
});

test('matchWeight: tie broken by clearly different impedance', () => {
  const people = [{ id: 'a', ref: 70, imp: 450 }, { id: 'b', ref: 71, imp: 550 }];
  assert.deepEqual(matchWeight(70.5, people, 460), { id: 'a', reason: 'impedance' });
  assert.deepEqual(matchWeight(70.5, people, 545), { id: 'b', reason: 'impedance' });
});

test('matchWeight: stays ambiguous when impedance refs are too close', () => {
  const people = [{ id: 'a', ref: 70, imp: 480 }, { id: 'b', ref: 71, imp: 510 }];
  assert.equal(matchWeight(70.5, people, 485).reason, 'ambiguous');
});

test('matchWeight: stays ambiguous when a tied person has no impedance ref', () => {
  const people = [{ id: 'a', ref: 70, imp: 450 }, { id: 'b', ref: 71, imp: null }];
  assert.equal(matchWeight(70.5, people, 450).reason, 'ambiguous');
});

test('matchWeight: stays ambiguous when measured impedance is far from everyone', () => {
  const people = [{ id: 'a', ref: 70, imp: 400 }, { id: 'b', ref: 71, imp: 600 }];
  assert.equal(matchWeight(70.5, people, 500).reason, 'ambiguous');
});

test('matchWeight: invalid measured impedance is ignored', () => {
  const people = [{ id: 'a', ref: 70, imp: 450 }, { id: 'b', ref: 71, imp: 550 }];
  assert.equal(matchWeight(70.5, people, 0).reason, 'ambiguous');
});

test('medianImpedance uses the latest samples with impedance', () => {
  assert.equal(medianImpedance([]), null);
  assert.equal(medianImpedance(null), null);
  assert.equal(medianImpedance([{ imp: null }, { imp: 0 }]), null);
  assert.equal(medianImpedance([{ imp: 500 }, { imp: 520 }, { imp: 510 }]), 510);
  assert.equal(medianImpedance([{ imp: 500 }, { imp: 520 }]), 510);
  const h = [{ imp: 900 }, { imp: 900 }, { imp: 500 }, { imp: null }, { imp: 505 }, { imp: 510 }, { imp: 515 }, { imp: 520 }];
  assert.equal(medianImpedance(h), 510);
  assert.equal(medianImpedance(h, 2), 517.5);
});

test('isSameWeighing: within 10 min and 0.5 kg', () => {
  assert.equal(isSameWeighing({ t: 0, w: 70 }, { t: 10 * MIN, w: 70.5 }), true);
  assert.equal(isSameWeighing({ t: 0, w: 70 }, { t: 11 * MIN, w: 70 }), false);
  assert.equal(isSameWeighing({ t: 0, w: 70 }, { t: MIN, w: 70.6 }), false);
});

test('mergeUnknown adds new weighings sorted', () => {
  const { list, merged } = mergeUnknown([{ id: 1, t: 100 * MIN, w: 70 }], { id: 2, t: 0, w: 80 });
  assert.equal(merged, false);
  assert.deepEqual(list.map((x) => x.id), [2, 1]);
});

test('mergeUnknown keeps the newest, the old id and any impedance', () => {
  const old = { id: 1, t: 0, w: 70, imp: 500 };
  const { list, merged } = mergeUnknown([old], { id: 2, t: 2 * MIN, w: 70.2, imp: null });
  assert.equal(merged, true);
  assert.deepEqual(list, [{ id: 1, t: 2 * MIN, w: 70.2, imp: 500 }]);
  // an older repeat does not replace the newer one
  const r = mergeUnknown(list, { id: 3, t: MIN, w: 70.1, imp: 510 });
  assert.deepEqual(r.list, [{ id: 1, t: 2 * MIN, w: 70.2, imp: 500 }]);
});

test('compactUnknown collapses repeats', () => {
  const list = [
    { id: 1, t: 0, w: 70 }, { id: 2, t: MIN, w: 70.1 }, { id: 3, t: 2 * MIN, w: 70.2, imp: 480 },
    { id: 4, t: 60 * MIN, w: 85 },
  ];
  const out = compactUnknown(list);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { id: 1, t: 2 * MIN, w: 70.2, imp: 480 });
  assert.equal(out[1].id, 4);
  assert.deepEqual(compactUnknown(null), []);
});

test('removeRepeats drops the claimed weighing and its repeats', () => {
  const list = [{ id: 1, t: 0, w: 70 }, { id: 2, t: MIN, w: 70.2 }, { id: 3, t: 60 * MIN, w: 85 }];
  assert.deepEqual(removeRepeats(list, { id: 1, t: 0, w: 70 }).map((x) => x.id), [3]);
});
