'use strict';

/**
 * Internal value names → Homey capability ids. Homey only lets the user pick numbers named
 * measure_* / meter_* and booleans named alarm_* as the tile "status indicator", so the
 * capabilities carry those prefixes while the code keeps the short names.
 */
const EXTERNAL = {
  weight_change: 'measure_weight_change',
  weight_avg_7d: 'measure_weight_avg',
  weight_trend: 'measure_weight_trend',
  days_since_weighing: 'measure_days_since_weighing',
  weight_to_goal: 'measure_weight_to_goal',
  bmi: 'measure_bmi',
  ffmi: 'measure_ffmi',
  body_fat: 'measure_body_fat',
  fat_to_goal: 'measure_fat_to_goal',
  muscle_mass: 'measure_muscle_mass',
  energy_need: 'measure_energy_need',
  body_water: 'measure_body_water',
  bone_mass: 'measure_bone_mass',
  protein: 'measure_protein',
  visceral_fat: 'measure_visceral_fat',
  bmr: 'measure_bmr',
  metabolic_age: 'measure_metabolic_age',
  impedance: 'measure_impedance',
  alarm_generic: 'alarm_weight',
  unassigned_count: 'measure_unassigned',
};

const ext = (name) => EXTERNAL[name] || name;
/** Capability ids used by versions before 1.11, to be removed from existing devices. */
const LEGACY = Object.keys(EXTERNAL);

module.exports = { EXTERNAL, ext, LEGACY };
