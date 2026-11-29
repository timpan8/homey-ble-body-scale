'use strict';

const Homey = require('homey');
const {
  computeMetrics, ageFromBirthdate, energyNeed, ffmi, bmiCategory, estimateBodyFat,
} = require('../../lib/metrics');
const {
  addEntry, crossed, average, trend, trendDirection, DAY_MS, MAX_ENTRIES,
} = require('../../lib/history');
const backup = require('../../lib/backup');
const { t: tr } = require('../../lib/i18n');
const { weighingLabel } = require('../../lib/format');
const { ext, LEGACY } = require('../../lib/capids');

const round = (v, dec = 1) => (v == null ? null : Math.round(v * 10 ** dec) / 10 ** dec);

/** Capability groups. Which ones a person shows depends on its settings (see syncCapabilities). */
const CAPS = {
  base: [
    'measure_weight', 'weight_change', 'weight_avg_7d', 'weight_trend', 'days_since_weighing',
    'bmi', 'bmi_category', 'ffmi', 'body_fat', 'muscle_mass', 'energy_need', 'last_weighing',
  ],
  claim: ['button.claim'], // only while there are unknown weighings
  weightTarget: ['target_weight', 'weight_to_goal'],
  fatTarget: ['target_body_fat', 'fat_to_goal'],
  weightAlarm: ['alarm_generic'], // opt-in
  // "bmi_category" in the lists above is shown as one of these, so the figure follows the category.
  shapes: ['body_shape_under', 'body_shape_normal', 'body_shape_over', 'body_shape_obese'],
  advanced: ['body_water', 'bone_mass', 'protein', 'visceral_fat', 'bmr', 'metabolic_age', 'impedance'],
};
const ALL_CAPS = [...CAPS.base, ...CAPS.claim, ...CAPS.weightTarget, ...CAPS.fatTarget, ...CAPS.weightAlarm,
  ...CAPS.shapes, ...CAPS.advanced];
/** Capabilities a device can have; "bmi_category" itself is only a placeholder for a body_shape_* one. */
const REAL_CAPS = ALL_CAPS.filter((c) => c !== 'bmi_category');
const VALUE_CAPS = REAL_CAPS.filter((c) => !c.startsWith('button.'));

class PersonDevice extends Homey.Device {

  async onInit() {
    this.log('Person init', this.getName());
    // Older versions had a single "show advanced" checkbox.
    const st = this.getSettings();
    if (st.show_advanced === true && !this.getStoreValue('value_set_migrated')) {
      await this.setSettings({ value_set: 'all' }).catch(this.error);
    }
    await this.setStoreValue('value_set_migrated', true);
    await this.syncCapabilities();
    // Button "This was me" – takes the latest unknown weighing. Shown only while there is one.
    this.registerCapabilityListener('button.claim', async () => {
      await this.homey.app.assignWeighing(this);
    });
    // Persons weighed before targets had a default: keep their latest weight as target.
    const last = this.getLastEntry();
    if (last) await this.setDefaultTarget(last.w);
    // A recent unknown weighing chosen in the pairing guide: take it now.
    const pending = this.getStoreValue('pending_claim');
    if (pending) {
      await this.unsetStoreValue('pending_claim');
      await this.homey.app.assignWeighing(this, pending).catch((err) => this.error('pending claim', err));
    }
    for (const kind of ['weight', 'fat']) {
      const t = this.targetDef(kind);
      if (this.getSettings()[t.setting] > 0 && !this.getStoreValue(t.dirKey)) {
        await this.storeTargetDirection(kind, this.getSettings()[t.setting]);
      }
    }
    // Show the weighing from the pairing wizard right away.
    // Recompute every value from the history on start: fills values that are new after an
    // app update (or renamed), and the weighing chosen in the pairing guide.
    if (this.getHistory().length) await this.refresh();
    else await this.updateDerivedCaps();
  }

  async onSettings({ newSettings, changedKeys }) {
    if (this.age(newSettings) === null) throw new Error(this.homey.__('errors.birthdate'));
    // Settings are saved only after this returns: until then getSettings() returns the new ones.
    // Nothing in this path may call setSettings.
    this._pendingSettings = newSettings;
    try {
      for (const kind of ['weight', 'fat']) {
        const t = this.targetDef(kind);
        if (changedKeys.includes(t.setting)) await this.storeTargetDirection(kind, newSettings[t.setting]);
      }
      // Show/hide values and recompute everything (refresh syncs the capabilities once).
      await this.refresh().catch(this.error);
    } finally {
      this._pendingSettings = null;
    }
  }

  /** The settings, or the new ones while onSettings is running (before Homey saves them). */
  getSettings() {
    return this._pendingSettings || super.getSettings();
  }

  /** Age in years from the birthdate setting (in Homey's time zone), or null. */
  age(s = this.getSettings()) {
    return ageFromBirthdate(s.birthdate, new Date(), this.homey.clock.getTimezone());
  }

  /** Under 18: adult limits and the Xiaomi body composition formulas don't apply. */
  isChild(s = this.getSettings()) {
    return (this.age(s) ?? 35) < 18;
  }

  /** Does this value have something to show yet? */
  hasData(cap) {
    const history = this.getHistory();
    if (cap === 'measure_weight' || cap.startsWith('button.') || cap === 'alarm_generic' || cap === 'target_weight' || cap === 'target_body_fat') return true;
    if (!history.length) return false;
    switch (cap) {
      case 'weight_change': return history.length >= 2;
      case 'weight_trend': return trend(history, 14) != null;
      case 'impedance': return history.some((e) => e.imp);
      // From body fat – measured (impedance), imported, or estimated from BMI (scales without impedance).
      case 'body_fat': case 'muscle_mass': case 'ffmi': case 'fat_to_goal':
        return !this.isChild() && Boolean(this.lastFatEntry(history));
      // Only from an impedance measurement.
      case 'body_water': case 'bone_mass': case 'protein': case 'metabolic_age':
        return !this.isChild() && history.some((e) => e.imp);
      case 'visceral_fat': return !this.isChild(); // adult formula
      default: return true; // BMI, BMR, energy, visceral fat, averages, dates… exist after one weighing
    }
  }

  /** body_shape_* for the latest weighing's BMI category; null for children or without a weighing. */
  currentShape(s = this.getSettings()) {
    const last = this.getLastEntry();
    if (!last || this.isChild(s)) return null;
    const category = bmiCategory(this.metricsFor(last).bmi);
    return category ? `body_shape_${category}` : null;
  }

  /** Values chosen in the settings: standard, all, or custom (one checkbox per value). Weight always. */
  shownValues(s = this.getSettings()) {
    const mode = s.value_set || (s.show_advanced ? 'all' : 'standard'); // show_advanced: older versions
    if (mode === 'all') return [...CAPS.base, ...CAPS.advanced];
    if (mode === 'custom') {
      return ['measure_weight', ...[...CAPS.base, ...CAPS.advanced]
        .filter((c) => c !== 'measure_weight' && s[`show_${c}`] === true)];
    }
    return [...CAPS.base];
  }

  /** Adds/removes capabilities so the device shows base values, set targets and (opt-in) advanced values. */
  async syncCapabilities(s = this.getSettings()) {
    const wanted = new Set([
      ...this.shownValues(s),
      ...(this.homey.app.getUnassigned().length > 0 ? CAPS.claim : []),
      ...(s.target_weight > 0 ? CAPS.weightTarget : []),
      ...(s.target_fat > 0 ? CAPS.fatTarget : []),
      ...(s.weight_alarm ? CAPS.weightAlarm : []),
    ]);
    if (wanted.delete('bmi_category')) {
      const shape = this.currentShape(s);
      if (shape) wanted.add(shape);
    }
    // Values without data yet are not shown (no empty boxes); weight always is.
    for (const cap of [...wanted]) if (!this.hasData(cap)) wanted.delete(cap);
    // Also removes "bmi_category" from devices of version 1.9.0 (it is now one of the body shapes).
    // Internal names are mapped to the Homey capability ids (lib/capids.js).
    for (const cap of REAL_CAPS) {
      const id = ext(cap);
      if (wanted.has(cap) && !this.hasCapability(id)) await this.addCapability(id).catch(this.error);
      if (!wanted.has(cap) && this.hasCapability(id)) await this.removeCapability(id).catch(this.error);
    }
    // Ids from older versions (before measure_*/alarm_* names, and 1.9.0's bmi_category).
    for (const old of [...LEGACY, 'bmi_category']) {
      if (old !== ext(old) && this.hasCapability(old)) await this.removeCapability(old).catch(this.error);
    }
    if (this.hasCapability('button.claim')) await this.setClaimButtonOptions();
  }

  /** The button says which weighing it takes: "This was me: 72.3 kg · 01:16". */
  async setClaimButtonOptions() {
    const list = this.homey.app.getUnassigned();
    const latest = list[list.length - 1];
    if (!latest) return;
    const label = weighingLabel(latest, this.homey.__('last_weighing_locale'), this.homey.clock.getTimezone());
    if (label === this.claimLabel) return; // unchanged – avoid needless updates
    this.claimLabel = label;
    await this.setCapabilityOptions('button.claim', {
      maintenanceAction: false,
      title: { en: `This was me: ${label}`, sv: `Det var jag: ${label}` },
      desc: {
        en: 'Takes the latest weighing that was not recognised.',
        sv: 'Tar den senaste vägningen som inte kändes igen.',
      },
    }).catch(this.error);
  }

  async setCaps(values) {
    for (const [cap, value] of Object.entries(values)) {
      const id = ext(cap);
      if (this.hasCapability(id)) await this.setCapabilityValue(id, value).catch((err) => this.error(id, err));
    }
  }

  // ---------- history ----------

  getHistory() {
    return this.getStoreValue('history') || [];
  }

  getLastEntry() {
    const h = this.getHistory();
    return h.length ? h[h.length - 1] : null;
  }

  metricsFor(entry) {
    const s = this.getSettings();
    return computeMetrics({
      weight: entry.w, height: s.height, age: this.age(s) ?? 35, sex: s.sex, impedance: entry.imp,
    });
  }

  /** Body fat % of an entry: stored (own or imported), computed from impedance, or null. */
  fatOf(entry) {
    if (!entry) return null;
    if (entry.f != null) return entry.f;
    return entry.imp ? round(this.metricsFor(entry).body_fat) : null;
  }

  lastFatEntry(history = this.getHistory()) {
    for (let i = history.length - 1; i >= 0; i--) if (history[i].imp || history[i].f != null) return history[i];
    return null;
  }

  // ---------- targets (weight and body fat) ----------

  targetDef(kind) {
    return kind === 'fat'
      ? { setting: 'target_fat', dirKey: 'fat_dir', reachedKey: 'fat_reached' }
      : { setting: 'target_weight', dirKey: 'target_dir', reachedKey: 'target_reached' };
  }

  currentValue(kind) {
    return kind === 'fat' ? this.fatOf(this.lastFatEntry()) : (this.getLastEntry() || {}).w ?? null;
  }

  async storeTargetDirection(kind, target) {
    const t = this.targetDef(kind);
    const current = this.currentValue(kind);
    let dir = null;
    if (target > 0 && current != null) dir = Math.abs(target - current) < 0.05 ? 'maintain' : (target < current ? 'down' : 'up');
    await this.setStoreValue(t.dirKey, dir);
    await this.setStoreValue(t.reachedKey, false);
  }

  /**
   * Without a target of its own, a person's target is to keep the first weight ("maintain"):
   * "left to target" then shows the deviation, and "target reached" never fires.
   * Done once – a target set to 0 by the user later stays 0.
   */
  async setDefaultTarget(weight) {
    if (this.getStoreValue('default_target_done')) return;
    await this.setStoreValue('default_target_done', true);
    if (this.getSettings().target_weight > 0) return;
    const target = Math.round(weight * 10) / 10;
    await this.setSettings({ target_weight: target }).catch(this.error);
    await this.setStoreValue('target_dir', 'maintain');
    await this.setStoreValue('target_reached', false);
    await this.syncCapabilities();
    this.log(`Default target (keep weight): ${target} kg`);
  }

  async setTarget(kind, value) {
    await this.setSettings({ [this.targetDef(kind).setting]: value });
    await this.storeTargetDirection(kind, value);
    await this.updateDerivedCaps(); // also syncs the capabilities
  }

  /** Checks whether `cur` reaches the target (once per target). Returns the target or null. */
  async checkTarget(kind, prevVal, curVal) {
    const t = this.targetDef(kind);
    const target = this.getSettings()[t.setting];
    if (!(target > 0) || curVal == null) return null;
    if (!this.getStoreValue(t.dirKey)) {
      // Target set before any value existed: the first value decides the direction.
      const ref = prevVal ?? curVal;
      await this.setStoreValue(t.dirKey, Math.abs(target - ref) < 0.05 ? 'maintain' : (target < ref ? 'down' : 'up'));
      await this.setStoreValue(t.reachedKey, false);
    }
    if (prevVal == null || this.getStoreValue(t.reachedKey)) return null;
    if (!crossed(prevVal, curVal, target, this.getStoreValue(t.dirKey))) return null;
    await this.setStoreValue(t.reachedKey, true);
    return target;
  }

  // ---------- derived values ----------

  /**
   * Values computed from the whole history. Sets the capabilities and returns the values.
   * sync: false when the capabilities were synced right before (after showEntry).
   */
  async updateDerivedCaps(now = Date.now(), { sync = true } = {}) {
    if (sync) await this.syncCapabilities(); // e.g. the trend appears once there is enough data
    const s = this.getSettings();
    const history = this.getHistory();
    const last = history.length ? history[history.length - 1] : null;
    const fat = this.fatOf(this.lastFatEntry(history));
    const values = {
      target_weight: s.target_weight > 0 ? s.target_weight : null,
      weight_to_goal: s.target_weight > 0 && last ? round(Math.abs(last.w - s.target_weight), 1) : null,
      target_body_fat: s.target_fat > 0 ? s.target_fat : null,
      fat_to_goal: s.target_fat > 0 && fat != null ? round(Math.abs(fat - s.target_fat), 1) : null,
      weight_avg_7d: average(history, 7, now),
      weight_trend: trend(history, 14, now),
      days_since_weighing: last ? Math.floor((now - last.t) / DAY_MS) : null,
    };
    await this.setCaps(values);
    return values;
  }

  /**
   * Opt-in weight alarm from BMI (WHO adult categories). The alarm is on when BMI is below the
   * lower limit (default 18.5) or at/above the upper limit (default 25). Not used under 18 years,
   * as adult limits don't apply to children. Returns the category id.
   */
  async updateWeightAlarm(bmi) {
    const s = this.getSettings();
    const category = bmiCategory(bmi);
    if (!s.weight_alarm || category == null) return category;
    await this.setCaps({ alarm_generic: this.weightRange(bmi) !== 'ok' });
    return category;
  }

  /** 'under' | 'over' | 'ok' against the alarm limits (adults only – children are always 'ok'). */
  weightRange(bmi, s = this.getSettings()) {
    if (bmi == null || this.isChild(s)) return 'ok';
    const low = s.alarm_bmi_low > 0 ? s.alarm_bmi_low : 18.5;
    const high = s.alarm_bmi_high > 0 ? s.alarm_bmi_high : 25;
    if (bmi < low) return 'under';
    if (bmi >= high) return 'over';
    return 'ok';
  }

  // ---------- measurements ----------

  /** Takes an unassigned weighing (from the scale) as this person's. */
  async claimWeighing(m, t = Date.now()) {
    const locked = String(this.getSettings().scale_address || '').toLowerCase();
    if (m.address && !locked) {
      await this.setSettings({ scale_address: m.address }).catch(this.error);
    } else if (m.address && locked !== String(m.address).toLowerCase()) {
      // Claimed a weighing from another scale: this person uses several scales – unlock, so
      // weighings from any scale can be recognised automatically from now on.
      await this.setSettings({ scale_address: '' }).catch(this.error);
    }
    await this.applyMeasurement(m, t);
  }

  async applyMeasurement(m, t = Date.now()) {
    if (!this.getHistory().length) await this.setDefaultTarget(m.weight);
    const history = this.getHistory();
    const prev = history.length ? history[history.length - 1] : null;
    const prevFatEntry = this.lastFatEntry(history);
    const entry = { t, w: round(m.weight, 2), imp: m.impedance || null };
    if (entry.imp) entry.f = round(this.metricsFor(entry).body_fat);
    else if (this.homey.app.estimatesFat(m) && !this.isChild()) {
      // Scale without impedance (weight-only model or learned scale): rough estimate from BMI.
      const s = this.getSettings();
      const est = estimateBodyFat({ weight: entry.w, height: s.height, age: this.age(s) ?? 35, sex: s.sex });
      if (est != null) { entry.f = round(est); entry.fe = true; } // fe: estimated
    }

    await this.setStoreValue('history', addEntry(history, entry));
    const values = await this.showEntry(entry, prev);
    const derived = await this.updateDerivedCaps(t, { sync: false }); // showEntry just synced
    this.log(`Measurement applied to ${this.getName()}: ${entry.w} kg`);

    const { driver } = this;
    const fire = (card, tokens, state) => card.trigger(this, tokens, state).catch(this.error);
    const tok = (v) => (v == null ? 0 : v);
    const child = this.isChild();
    const body = (v) => (child ? 0 : tok(v)); // adult formulas: 0 for children

    // Every value we have, as tokens. Body values are 0 without impedance (and for children).
    await fire(driver.weighingTrigger, {
      weight: entry.w,
      weight_change: tok(values.weight_change),
      weight_avg_7d: tok(derived.weight_avg_7d),
      weight_trend: tok(derived.weight_trend),
      weight_to_goal: tok(derived.weight_to_goal),
      bmi: tok(values.bmi),
      bmr: tok(values.bmr),
      energy_need: tok(values.energy_need),
      visceral_fat: body(values.visceral_fat),
      body_fat: body(values.body_fat),
      body_water: body(values.body_water),
      muscle_mass: body(values.muscle_mass),
      bone_mass: body(values.bone_mass),
      protein: body(values.protein),
      metabolic_age: body(values.metabolic_age),
      ffmi: body(values.ffmi),
      impedance: entry.imp || 0,
      has_impedance: Boolean(entry.imp),
      person: this.getName(),
      bmi_category: values.bmi != null ? this.homey.__(`bmi.${bmiCategory(values.bmi)}`) : '',
    });

    await fire(driver.newExtremeTrigger, { weight: entry.w }, { t: entry.t, w: entry.w });

    // BMI category changed (e.g. normal → overweight)
    const category = bmiCategory(values.bmi);
    const prevCategory = this.getStoreValue('bmi_category');
    if (category && prevCategory && category !== prevCategory) {
      await fire(driver.bmiCategoryTrigger, {
        category: this.homey.__(`bmi.${category}`), previous: this.homey.__(`bmi.${prevCategory}`), bmi: values.bmi,
      });
    }
    if (category) await this.setStoreValue('bmi_category', category);

    // Every weighing outside the limits (works whether or not the alarm is on).
    const range = this.weightRange(values.bmi);
    if (range !== 'ok') {
      await fire(driver.outOfRangeTrigger, {
        weight: entry.w, bmi: values.bmi, category: this.homey.__(`bmi.${category}`),
      }, { range });
    }

    // Trend direction (only once there is enough data for a trend).
    const dir = trendDirection(derived.weight_trend);
    const prevDir = this.getStoreValue('trend_dir');
    if (dir) {
      if (prevDir && prevDir !== dir) {
        await fire(driver.trendChangedTrigger, { trend: derived.weight_trend, direction: this.homey.__(`trend.${dir}`) });
      }
      await this.setStoreValue('trend_dir', dir);
    }

    // Targets
    const wTarget = await this.checkTarget('weight', prev ? prev.w : null, entry.w);
    if (wTarget != null) await fire(driver.targetReachedTrigger, { weight: entry.w, target: wTarget });
    if (entry.imp) {
      const fTarget = await this.checkTarget('fat', this.fatOf(prevFatEntry), entry.f);
      if (fTarget != null) await fire(driver.fatTargetReachedTrigger, { body_fat: entry.f, target: fTarget });
    }

    if (!prev) return;

    const changeKg = round(entry.w - prev.w, 2);
    await fire(driver.weightChangedTrigger, {
      weight: entry.w,
      previous_weight: prev.w,
      change_kg: changeKg,
      change_pct: round((changeKg / prev.w) * 100, 2),
      days_since_previous: round((t - prev.t) / DAY_MS, 1),
    });
    await fire(driver.weightCrossedTrigger,
      { weight: entry.w, previous_weight: prev.w },
      { prev: prev.w, cur: entry.w });
  }

  /** Computes all values for one entry and puts them on the capabilities. Returns the values. */
  async showEntry(entry, prev, { sync = true } = {}) {
    if (sync) await this.syncCapabilities(); // values that now have data appear
    const s = this.getSettings();
    const metrics = this.metricsFor(entry);
    const values = {
      measure_weight: entry.w,
      weight_change: prev ? round(entry.w - prev.w, 2) : null,
      bmi: round(metrics.bmi),
      bmr: round(metrics.bmr, 0),
      energy_need: round(energyNeed(metrics.bmr, s.activity), 0),
      visceral_fat: round(metrics.visceral_fat, 0),
      last_weighing: new Date(entry.t).toLocaleString(this.homey.__('last_weighing_locale'), {
        timeZone: this.homey.clock.getTimezone(), dateStyle: 'short', timeStyle: 'short',
      }),
    };
    if (entry.imp) {
      Object.assign(values, {
        body_fat: round(metrics.body_fat),
        body_water: round(metrics.body_water),
        muscle_mass: round(metrics.muscle_mass),
        bone_mass: round(metrics.bone_mass, 2),
        protein: round(metrics.protein),
        metabolic_age: round(metrics.metabolic_age, 0),
        ffmi: round(ffmi(entry.w, s.height, metrics.body_fat)),
        impedance: entry.imp,
      });
    } else if (entry.f != null) {
      // Body fat without impedance: imported, or estimated from BMI (scale without impedance).
      // Muscle mass is then a rough figure too: lean mass minus ~4 % of the weight for bone.
      Object.assign(values, {
        body_fat: entry.f,
        muscle_mass: round(entry.w * (1 - entry.f / 100) - entry.w * 0.04),
        ffmi: round(ffmi(entry.w, s.height, entry.f)),
      });
    }
    await this.setCaps(values);
    await this.updateWeightAlarm(values.bmi);
    await this.updateShape();
    return values;
  }

  /** Shows the BMI category on the body-shape capability whose figure matches it. */
  async updateShape() {
    const shape = this.currentShape(); // always from the latest weighing
    if (!shape) return;
    if (!this.hasCapability(shape)) await this.syncCapabilities(); // swaps the figure
    const category = shape.replace('body_shape_', '');
    if (this.hasCapability(shape)) await this.setCapabilityValue(shape, this.homey.__(`bmi.${category}`)).catch(this.error);
  }

  /** Re-shows the latest values from the history (after a delete, import or settings change). */
  async refresh() {
    const history = this.getHistory();
    if (!history.length) {
      await this.setCaps(Object.fromEntries(VALUE_CAPS.map((c) => [c, null])));
      await this.updateDerivedCaps();
      return;
    }
    const last = history[history.length - 1];
    await this.syncCapabilities(); // once for the whole refresh
    // Body composition comes from the latest weighing that had it.
    const withFat = this.lastFatEntry(history);
    if (withFat && withFat !== last) await this.showEntry(withFat, null, { sync: false });
    await this.showEntry(last, history.length > 1 ? history[history.length - 2] : null, { sync: false });
    await this.updateDerivedCaps(Date.now(), { sync: false });
  }

  async deleteLastWeighing() {
    const history = this.getHistory();
    if (history.length === 0) throw new Error(this.homey.__('errors.nothing_to_delete'));
    const removed = history.pop();
    await this.setStoreValue('history', history);
    this.log(`Deleted weighing ${removed.w} kg from ${new Date(removed.t).toISOString()}`);
    await this.resetStateAfterDelete(history);
    await this.refresh();
  }

  /** Store values that followed the deleted weighing: trend direction, BMI category, targets reached. */
  async resetStateAfterDelete(history = this.getHistory()) {
    await this.setStoreValue('trend_dir', trendDirection(trend(history, 14)));
    const last = history.length ? history[history.length - 1] : null;
    const category = last ? bmiCategory(this.metricsFor(last).bmi) : null;
    if (category) await this.setStoreValue('bmi_category', category);
    else await this.unsetStoreValue('bmi_category');
    for (const kind of ['weight', 'fat']) {
      const t = this.targetDef(kind);
      const target = this.getSettings()[t.setting];
      const dir = this.getStoreValue(t.dirKey);
      // 'maintain' (and no direction) is kept as it is.
      if (!this.getStoreValue(t.reachedKey) || !(target > 0) || (dir !== 'down' && dir !== 'up')) continue;
      const cur = this.currentValue(kind);
      const stillReached = cur != null && (dir === 'down' ? cur <= target : cur >= target);
      if (!stillReached) await this.setStoreValue(t.reachedKey, false);
    }
  }

  // ---------- backup ----------

  exportHistory(format = 'json') {
    const s = this.getSettings();
    if (format === 'csv') return backup.toCSV(this.getHistory());
    return backup.toJSON({
      name: this.getName(), height: s.height, birthdate: s.birthdate, sex: s.sex, activity: s.activity,
    }, this.getHistory());
  }

  async importHistory(text, mode = 'merge') {
    let imported;
    try {
      imported = backup.parseImport(text, { timeZone: this.homey.clock.getTimezone() });
    } catch (err) {
      throw new Error(tr(this.homey, 'errors.import_format', { message: err.message }));
    }
    if (!imported.length) throw new Error(this.homey.__('errors.import_empty'));
    const base = mode === 'replace' ? [] : this.getHistory();
    const result = backup.mergeHistory(base, imported, MAX_ENTRIES);
    await this.setStoreValue('history', result.history);
    await this.setStoreValue('trend_dir', null);
    this.log(`Imported ${result.added} weighings (${result.skipped} duplicates), mode ${mode}`);
    await this.refresh();
    return { added: result.added, skipped: result.skipped, total: result.history.length };
  }

}

module.exports = PersonDevice;
module.exports.CAPS = CAPS;
