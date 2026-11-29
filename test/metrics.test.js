'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeMetrics, ageFromBirthdate, energyNeed, ffmi, bmiCategory, ACTIVITY_FACTORS,
} = require('../lib/metrics');

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('bmiCategory', () => {
  assert.equal(bmiCategory(null), null);
  assert.equal(bmiCategory(18.4), 'under');
  assert.equal(bmiCategory(18.5), 'normal');
  assert.equal(bmiCategory(24.99), 'normal');
  assert.equal(bmiCategory(25), 'over');
  assert.equal(bmiCategory(30), 'obese');
});

test('energyNeed uses activity factor, default moderate', () => {
  close(energyNeed(1000, 'sedentary'), 1200);
  close(energyNeed(1000, 'very_active'), 1900);
  close(energyNeed(1000, 'unknown'), 1000 * ACTIVITY_FACTORS.moderate);
});

test('ffmi', () => {
  assert.equal(ffmi(80, 180, null), null);
  close(ffmi(80, 180, 20), 64 / 3.24);
  close(ffmi(70, 170, 25), 52.5 / (1.7 * 1.7) + 6.1 * 0.1);
});

test('computeMetrics: bmi always, composition only with impedance', () => {
  const base = computeMetrics({ weight: 72, height: 180, age: 40, sex: 'male' });
  close(base.bmi, 72 / 3.24);
  assert.ok(base.bmr > 500);
  assert.equal(base.body_fat, undefined);
  const full = computeMetrics({ weight: 72, height: 180, age: 40, sex: 'male', impedance: 500 });
  assert.ok(full.body_fat > 5 && full.body_fat < 40, `body_fat ${full.body_fat}`);
  assert.ok(full.muscle_mass > 40 && full.muscle_mass < 72);
  const female = computeMetrics({ weight: 60, height: 165, age: 35, sex: 'female', impedance: 550 });
  assert.ok(female.body_fat > 10 && female.body_fat < 50);
});

test('ageFromBirthdate basics', () => {
  const now = new Date(2026, 10, 29, 12); // process-local time
  assert.equal(ageFromBirthdate('1980-11-29', now), 46);
  assert.equal(ageFromBirthdate('1980-11-30', now), 45);
  assert.equal(ageFromBirthdate('1980-12-01', now), 45);
  assert.equal(ageFromBirthdate('1980-10-30', now), 46);
  assert.equal(ageFromBirthdate('not a date', now), null);
  assert.equal(ageFromBirthdate('', now), null);
  assert.equal(ageFromBirthdate('2030-01-01', now), null);
});

test('ageFromBirthdate with time zone: birthday starts at local midnight', () => {
  // 23:30 UTC on 29 Nov = 00:30 on 30 Nov in Stockholm
  const now = new Date(Date.UTC(2026, 10, 29, 23, 30));
  assert.equal(ageFromBirthdate('1980-11-30', now, 'UTC'), 45);
  assert.equal(ageFromBirthdate('1980-11-30', now, 'Europe/Stockholm'), 46);
  // New Year's Eve in UTC, already 1 January in Stockholm
  const nye = new Date(Date.UTC(2026, 11, 31, 23, 15));
  assert.equal(ageFromBirthdate('2000-01-01', nye, 'UTC'), 26);
  assert.equal(ageFromBirthdate('2000-01-01', nye, 'Europe/Stockholm'), 27);
});

test('estimateBodyFat: Deurenberg sanity values', () => {
  const { estimateBodyFat } = require('../lib/metrics');
  const bmiM = 80 / (1.8 * 1.8);
  close(estimateBodyFat({ weight: 80, height: 180, age: 40, sex: 'male' }), 1.2 * bmiM + 9.2 - 10.8 - 5.4);
  close(estimateBodyFat({ weight: 80, height: 180, age: 40, sex: 'male' }), 22.6296, 1e-3);
  const bmiF = 60 / (1.65 * 1.65);
  close(estimateBodyFat({ weight: 60, height: 165, age: 30, sex: 'female' }), 1.2 * bmiF + 6.9 - 5.4);
  assert.ok(estimateBodyFat({ weight: 70, height: 175, age: 35, sex: 'female' })
    > estimateBodyFat({ weight: 70, height: 175, age: 35, sex: 'male' }));
  // clamps
  assert.equal(estimateBodyFat({ weight: 40, height: 200, age: 18, sex: 'male' }), 3);
  assert.equal(estimateBodyFat({ weight: 250, height: 150, age: 80, sex: 'female' }), 60);
  // invalid inputs
  assert.equal(estimateBodyFat({ weight: 0, height: 180, age: 40, sex: 'male' }), null);
  assert.equal(estimateBodyFat({ weight: 80, height: null, age: 40, sex: 'male' }), null);
  assert.equal(estimateBodyFat({ weight: 80, height: 180, age: NaN, sex: 'male' }), null);
  assert.equal(estimateBodyFat({ weight: 80, height: 180, age: 40, sex: 'x' }), null);
  assert.equal(estimateBodyFat(), null);
});
