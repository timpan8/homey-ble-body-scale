'use strict';

/**
 * Body composition estimates from weight + impedance, using the formulas
 * reverse-engineered from the Xiaomi app (as used by openScale / bodymiscale).
 * These are estimates, not medical measurements.
 */
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

function computeMetrics({ weight, height, age, sex, impedance }) {
  const female = sex === 'female';
  const out = {
    bmi: clamp(weight / ((height / 100) ** 2), 10, 90),
    bmr: null,
  };

  let bmr = female
    ? 864.6 + weight * 10.2036 - height * 0.39336 - age * 6.204
    : 877.8 + weight * 14.916 - height * 0.726 - age * 8.976;
  if (female && bmr > 2996) bmr = 5000;
  else if (!female && bmr > 2322) bmr = 5000;
  out.bmr = clamp(bmr, 500, 10000);

  let vfal;
  if (female) {
    if (weight > (13 - height * 0.5) * -1) {
      const subsub = height * 1.45 + height * 0.1158 * height - 120;
      vfal = weight * 500 / subsub - 6 + age * 0.07;
    } else {
      const sub = 0.691 + height * -0.0024 + height * -0.0024;
      vfal = (height * 0.027 - sub * weight) * -1 + age * 0.07 - age;
    }
  } else if (height < weight * 1.6) {
    const sub = (height * 0.4 - height * (height * 0.0826)) * -1;
    vfal = weight * 305 / (sub + 48) - 2.9 + age * 0.15;
  } else {
    const sub = 0.765 + height * -0.0015;
    vfal = (height * 0.143 - weight * sub) * -1 + age * 0.15 - 5.0;
  }
  out.visceral_fat = clamp(vfal, 1, 50);

  if (!impedance) return out;

  const lbm = (height * 9.058 / 100) * (height / 100)
    + weight * 0.32 + 12.226 - impedance * 0.0068 - age * 0.0542;

  let constant = 0.8;
  if (female) constant = age <= 49 ? 9.25 : 7.25;
  let coef = 1.0;
  if (!female && weight < 61) coef = 0.98;
  else if (female && weight > 60) coef = height > 160 ? 0.96 * 1.03 : 0.96;
  else if (female && weight < 50) coef = height > 160 ? 1.02 * 1.03 : 1.02;
  let fat = (1.0 - ((lbm - constant) * coef) / weight) * 100;
  if (fat > 63) fat = 75;
  fat = clamp(fat, 5, 75);

  let water = (100 - fat) * 0.7;
  const wcoef = water <= 50 ? 1.02 : 0.98;
  if (water * wcoef >= 65) water = 75;
  water = clamp(water * wcoef, 35, 75);

  let bone = (female ? 0.245691014 : 0.18016894) - lbm * 0.05158;
  bone *= -1;
  bone += bone > 2.2 ? 0.1 : -0.1;
  if ((female && bone > 5.1) || (!female && bone > 5.2)) bone = 8;
  bone = clamp(bone, 0.5, 8);

  let muscle = weight - fat * 0.01 * weight - bone;
  if ((female && muscle >= 84) || (!female && muscle >= 93.5)) muscle = 120;
  muscle = clamp(muscle, 10, 120);

  const protein = clamp((muscle / weight) * 100 - water, 5, 32);

  const metAge = female
    ? height * -1.1165 + weight * 1.5784 + age * 0.4615 + impedance * 0.0415 + 83.2548
    : height * -0.7471 + weight * 0.9161 + age * 0.4184 + impedance * 0.0517 + 54.2267;

  return {
    ...out,
    body_fat: fat,
    body_water: water,
    bone_mass: bone,
    muscle_mass: muscle,
    protein,
    metabolic_age: clamp(metAge, 15, 80),
  };
}

/** Physical activity level factors (Harris–Benedict / FAO). */
const ACTIVITY_FACTORS = {
  sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9,
};

/** Daily energy need in kcal = BMR × activity factor. */
function energyNeed(bmr, activity) {
  return bmr * (ACTIVITY_FACTORS[activity] || ACTIVITY_FACTORS.moderate);
}

/** Normalized fat-free mass index (kg/m², normalized to 1.80 m). Null without body fat. */
function ffmi(weight, height, bodyFat) {
  if (bodyFat == null) return null;
  const h = height / 100;
  const lean = weight * (1 - bodyFat / 100);
  return lean / (h * h) + 6.1 * (1.8 - h);
}

/** WHO adult BMI categories. */
function bmiCategory(bmi) {
  if (bmi == null) return null;
  if (bmi < 18.5) return 'under';
  if (bmi < 25) return 'normal';
  if (bmi < 30) return 'over';
  return 'obese';
}

/** Age in whole years; "today" is taken in `timeZone` when given, else in the process time zone. */
function ageFromBirthdate(birthdate, now = new Date(), timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthdate || '').trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let [ty, tm, td] = [now.getFullYear(), now.getMonth() + 1, now.getDate()];
  if (timeZone) {
    const t = /^(\d{4})-(\d{2})-(\d{2})/.exec(new Date(now).toLocaleDateString('sv-SE', { timeZone }));
    if (t) [ty, tm, td] = [Number(t[1]), Number(t[2]), Number(t[3])];
  }
  let age = ty - y;
  if (tm < mo || (tm === mo && td < d)) age -= 1;
  return age > 0 && age < 120 ? age : null;
}

/**
 * Rough body-fat estimate from BMI, age and sex (Deurenberg et al., 1991):
 * BF% = 1.20 * BMI + 0.23 * age - 10.8 * (male ? 1 : 0) - 5.4, clamped 3-60.
 * Accuracy is only about +/-4-5 percentage points; used for scales without
 * impedance. Returns null when inputs are invalid.
 */
function estimateBodyFat({ weight, height, age, sex } = {}) {
  const w = Number(weight);
  const h = Number(height);
  const a = Number(age);
  if (!(w > 0) || !(h > 0) || !Number.isFinite(a) || a <= 0) return null;
  if (sex !== 'male' && sex !== 'female') return null;
  const bmi = w / ((h / 100) ** 2);
  const bf = 1.2 * bmi + 0.23 * a - 10.8 * (sex === 'male' ? 1 : 0) - 5.4;
  return clamp(bf, 3, 60);
}

module.exports = {
  estimateBodyFat, computeMetrics, ageFromBirthdate, energyNeed, ffmi, bmiCategory, ACTIVITY_FACTORS,
};
