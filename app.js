'use strict';

const Homey = require('homey');
const crypto = require('crypto');
const { parseKnown, getModel } = require('./lib/scales');
const { decode, StabilityTracker } = require('./lib/learn');
const { t } = require('./lib/i18n');
const {
  matchWeight, medianImpedance, mergeUnknown, compactUnknown, removeRepeats,
} = require('./lib/matching');

const SCAN_MS = 8000;       // length of each BLE scan
const PAUSE_OPTIONS_S = [1, 3, 5]; // pause between scans (app setting "scan_pause"; 1 s = default)
const QUIET_CHECK_MS = 60 * 1000;  // during quiet hours: check once a minute whether they are over
const ERROR_PAUSE_MS = 30000;
const IMPEDANCE_WAIT_MS = 15000; // how long to wait for impedance after a stable weight
const REPEAT_WINDOW_MS = 3 * 60 * 1000;
const REPEAT_KG = 0.2;              // same weighing from the same scale: within this many kg
const LEARNED_REPEAT_MS = 10 * 60 * 1000; // learned scales may keep broadcasting a locked weight
const LEARNED_REPEAT_KG = 0.3;
const HOURLY_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOURLY_MS;
const SEEN_UPDATE_MS = 60 * 1000;
const UNASSIGNED_MAX = 20;
const UNASSIGNED_KEEP_MS = DAY_MS; // unknown weighings (e.g. guests) disappear after 24 h

class MiBodyScaleApp extends Homey.App {

  async onInit() {
    this.pending = new Map();   // key -> { measurement, timer }
    // Recently finalized keys (dedupe). Persisted: the scale keeps broadcasting its last
    // weighing, which would otherwise be registered again after every app restart.
    this.handled = this.homey.settings.get('handledKeys') || [];
    this.lastFinal = null;      // { t, weight } of the last finalized weighing
    // Last finalized weighing per scale address ({ w, t }), to drop repeats whose dedupe key
    // differs (2-minute nodate buckets, packet dates that are a running clock).
    this.lastByAddress = new Map();
    // Same for learned scales, persisted: their stability tracker lives in memory and re-arms
    // after a gap, so a scale that keeps showing its locked weight would otherwise be
    // registered again after an app restart, quiet hours or missed scans.
    this.learnedLastEmit = this.homey.settings.get('learnedLastEmit') || {};
    this.pairingListeners = new Set();
    this.adListeners = new Set();       // guides learning a generic scale (onAdvertisement)
    // Stable readings of learned (generic) scales. Homey delivers about one advertisement per
    // scale and scan round (~9 s), so "stable" = two readings in a row with the same weight.
    this.tracker = new StabilityTracker({ stableMs: 0, minSamples: 2 });
    this.lastSeenUpdate = 0;
    this.unassignedTrigger = this.homey.flow.getTriggerCard('unassigned_weighing');
    this.running = true;

    // "Scale not heard for X days" – the scale reports no battery level, so silence
    // is the best sign of empty batteries.
    this.lastHeard = this.homey.settings.get('scaleLastHeard') || Date.now();
    this.lastSilentCheck = this.homey.settings.get('scaleLastSilentCheck') || Date.now();
    this.scaleSilentTrigger = this.homey.flow.getTriggerCard('scale_silent')
      .registerRunListener(async (args, state) => state.prevDays < args.days && state.days >= args.days);
    this.homey.setInterval(() => this.checkScaleSilent().catch(this.error), HOURLY_MS);
    this.homey.setInterval(() => this.pruneUnassigned().catch(this.error), HOURLY_MS);

    // Dashboard widget: pick a person.
    this.homey.dashboards.getWidget('weight_chart')
      .registerSettingAutocompleteListener('person', async (query) => {
        const q = String(query || '').toLowerCase();
        return this.getPersons()
          .map((d) => ({ name: d.getName(), id: d.getData().id }))
          .filter((p) => p.name.toLowerCase().includes(q));
      });

    // Older versions could store many repeats of the same unknown weighing.
    const compacted = compactUnknown(this.getUnassigned());
    if (compacted.length !== this.getUnassigned().length) this.homey.settings.set('unassigned', compacted);

    this.log('Mi Body Composition Scale app started, scanning BLE');
    this.scanLoop().catch((err) => this.error('Scan loop crashed', err));
  }

  async onUninit() {
    this.running = false;
    this.wakeScanner();
    for (const p of this.pending.values()) this.homey.clearTimeout(p.timer);
  }

  getPersons() {
    return this.homey.drivers.getDriver('person').getDevices();
  }

  /** Scales of a known model and learned (generic) scales. */
  getScales() {
    return ['scale', 'generic_scale'].flatMap((id) => {
      try { return this.homey.drivers.getDriver(id).getDevices(); } catch (err) { return []; }
    });
  }

  /**
   * Does this weighing come from a scale without impedance (weight-only model or learned
   * scale)? Then body fat is estimated from BMI instead. `m` has model and/or address.
   */
  estimatesFat(m) {
    let model = m && m.model;
    if (!model && m && m.address) {
      const scale = this.getScales().find((s) => s.getAddress() === String(m.address).toLowerCase());
      if (scale) model = scale.getRecipe ? 'learned' : scale.getStoreValue('model');
    }
    if (model === 'learned') return true;
    const known = model ? getModel(model) : null;
    return Boolean(known && !known.hasImpedance);
  }

  // ---------- BLE ----------

  async scanLoop() {
    while (this.running) {
      try {
        if (!this.hasScanListeners() && (!this.scanningEnabled() || this.inQuietHours())) {
          // Paused on purpose: the time doesn't count as "scale not heard" (battery alarm).
          const start = Date.now();
          await this.pausedSleep(QUIET_CHECK_MS);
          this.lastHeard = Math.min(Date.now(), this.lastHeard + (Date.now() - start));
          continue;
        }
        const ads = await this.homey.ble.discover([], SCAN_MS);
        for (const ad of ads) this.handleAdvertisement(ad);
        await this.sleep(this.scanPauseMs());
      } catch (err) {
        this.error('BLE discover failed:', err.message || err);
        await this.sleep(ERROR_PAUSE_MS);
      }
    }
  }

  /** Pairing guides are listening (advertisements or a weighing): keep scanning even when paused. */
  hasScanListeners() {
    return this.adListeners.size > 0 || this.pairingListeners.size > 0;
  }

  /**
   * Pause between BLE scans. A longer pause leaves Homey's Bluetooth more free for other apps,
   * at a small risk of missing a very short weighing (the scale broadcasts for several seconds).
   */
  scanPauseMs() {
    const s = Number(this.homey.settings.get('scan_pause'));
    return (PAUSE_OPTIONS_S.includes(s) ? s : PAUSE_OPTIONS_S[0]) * 1000;
  }

  /**
   * Optional quiet hours (app settings "scan_quiet_from"/"scan_quiet_to", whole hours in Homey's
   * time zone). Off by default – some people weigh themselves at night. from === to means off.
   */
  inQuietHours(now = new Date()) {
    const from = this.homey.settings.get('scan_quiet_from');
    const to = this.homey.settings.get('scan_quiet_to');
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) return false;
    const hour = Number(now.toLocaleString('en-GB', {
      timeZone: this.homey.clock.getTimezone(), hour: '2-digit', hourCycle: 'h23',
    }));
    return from < to ? hour >= from && hour < to : hour >= from || hour < to; // e.g. 23–06 wraps midnight
  }

  /** Scanning is on unless every scale device has its on/off switched off (flows or tile). */
  scanningEnabled() {
    const scales = this.getScales();
    return scales.length === 0 || scales.some((s) => s.getCapabilityValue('onoff') !== false);
  }

  /** A sleep that wakeScanner() can end early, so turning scanning on takes effect at once. */
  pausedSleep(ms) {
    return new Promise((resolve) => {
      const timer = this.homey.setTimeout(() => { this.wake = null; resolve(); }, ms);
      this.wake = () => { this.homey.clearTimeout(timer); this.wake = null; resolve(); };
    });
  }

  wakeScanner() {
    if (this.wake) this.wake();
  }

  sleep(ms) {
    return new Promise((resolve) => this.homey.setTimeout(resolve, ms));
  }

  /**
   * Every advertisement, to pairing guides that learn an unknown scale. Returns an unsubscribe
   * function. While anyone listens the app keeps scanning, even if scanning is switched off.
   */
  onAdvertisement(listener) {
    this.adListeners.add(listener);
    this.wakeScanner();
    return () => this.adListeners.delete(listener);
  }

  handleAdvertisement(ad) {
    const address = String(ad.address || ad.uuid || '').toLowerCase();
    for (const listener of this.adListeners) {
      try { listener({ ...ad, address }); } catch (err) { this.error('Advertisement listener', err); }
    }

    // A known model (lib/scales): decoded from its own format.
    const m = parseKnown({ ...ad, address });
    if (m) {
      this.markSeen(address);
      this.handleKnown(m, address);
      return;
    }
    // A learned (generic) scale: the weight field the pairing guide found.
    for (const scale of this.getScales()) {
      const recipe = scale.getRecipe ? scale.getRecipe() : null;
      if (!recipe || !scale.matchesAddress(address) || !scale.getAddress()) continue;
      this.markSeen(address);
      const reading = this.tracker.feed(address, decode(recipe, { ...ad, address }), Date.now());
      if (reading) {
        this.log(`Learned scale ${address}: stable at ${reading.weight} kg`);
        this.finalize(`learned|${address}|${Date.now()}`, {
          weight: reading.weight, impedance: null, address, model: 'learned',
        });
      }
    }
  }

  /** A packet from a known model: wait for a stable weight (and impedance, if the model measures it). */
  handleKnown(m, address) {
    if (!m.isStabilized || m.weight <= 0) return;
    const model = getModel(m.model);
    // Weight-only models: a "stepped off" packet is accepted too. discover() returns only the
    // latest advertisement per scan, so it is often the only one seen; echoes are deduped.
    m.address = address;

    const d = m.date;
    // Same key format as before 1.12 for the body composition scale, so the persisted
    // dedupe keys stay valid across the update; other models get their id as prefix.
    const base = m.isDateInvalid || !d
      ? `nodate|${m.weightRaw}|${Math.floor(Date.now() / 120000)}`
      : `${d.year}-${d.month}-${d.day} ${d.hour}:${d.minute}:${d.second}|${m.weightRaw}`;
    const key = m.model === 'xiaomi_bc' ? base : `${m.model}|${base}`;
    if (this.handled.includes(key)) return;

    if (m.impedance || !model.hasImpedance) {
      this.finalize(key, m);
      return;
    }
    if (!this.pending.has(key)) {
      this.log(`Stable weight ${m.weight} kg, waiting for impedance…`);
      const timer = this.homey.setTimeout(() => this.finalize(key, m), IMPEDANCE_WAIT_MS);
      this.pending.set(key, { m, timer });
    }
  }

  /** Any packet from the scale counts as "alive" (used for the silence alarm and the scale device). */
  markSeen(address) {
    const now = Date.now();
    this.lastHeard = now;
    if (now - this.lastSeenUpdate < SEEN_UPDATE_MS) return;
    this.lastSeenUpdate = now;
    for (const scale of this.getScales()) {
      if (scale.matchesAddress(address)) scale.setSeen(now).catch(this.error);
    }
  }

  async checkScaleSilent(now = Date.now()) {
    const prevCheck = this.lastSilentCheck;
    this.lastSilentCheck = now;
    this.homey.settings.set('scaleLastSilentCheck', now);
    this.homey.settings.set('scaleLastHeard', this.lastHeard);
    const days = (now - this.lastHeard) / DAY_MS;
    const prevDays = (prevCheck - this.lastHeard) / DAY_MS;
    await this.scaleSilentTrigger.trigger({ days_silent: Math.floor(days) }, { days, prevDays });
  }

  finalize(key, m) {
    if (this.handled.includes(key)) return;
    const p = this.pending.get(key);
    if (p) this.homey.clearTimeout(p.timer);
    this.pending.delete(key);
    this.handled.push(key);
    if (this.handled.length > 50) this.handled.shift();
    this.homey.settings.set('handledKeys', this.handled);

    // The scale sometimes re-broadcasts a finished weighing without impedance
    // shortly afterwards; ignore that echo.
    const last = this.lastFinal;
    // (Only the body composition scale does this; other scales have no impedance at all.)
    if (m.model === 'xiaomi_bc' && !m.impedance && last
      && Date.now() - last.t < REPEAT_WINDOW_MS && Math.abs(last.weight - m.weight) <= 0.2) {
      this.log(`Ignoring repeat of ${m.weight} kg without impedance`);
      return;
    }
    if (this.isRepeatWeighing(m)) {
      this.log(`Ignoring repeat of ${m.weight} kg from scale ${m.address}`);
      return;
    }
    this.lastFinal = { t: Date.now(), weight: m.weight };
    m.t = Date.now();
    this.rememberWeighing(m, m.t);

    this.log(`Weighing: ${m.weight} kg, impedance ${m.impedance ?? '-'}, scale ${m.address}`);

    // Pairing wizards waiting for a weighing. A person wizard takes the weighing for the new
    // person; the scale wizard only looks at it, so it is still assigned as usual.
    let consumed = false;
    for (const listener of this.pairingListeners) consumed = listener(m) || consumed;
    this.pairingListeners.clear();
    if (consumed) return;

    this.dispatch(m).catch((err) => this.error('Dispatch failed', err));
  }

  /**
   * Is this the same weighing as the last one from the same scale (same weight, shortly after)?
   * A repeat refreshes the time, so a scale that keeps broadcasting stays suppressed.
   */
  isRepeatWeighing(m, now = Date.now()) {
    const address = String(m.address || '').toLowerCase();
    if (!address) return false;
    const learned = m.model === 'learned';
    const last = this.lastByAddress.get(address) || (learned ? this.learnedLastEmit[address] : null);
    const windowMs = learned ? LEARNED_REPEAT_MS : REPEAT_WINDOW_MS;
    const tolKg = learned ? LEARNED_REPEAT_KG : REPEAT_KG;
    if (!last || now - last.t > windowMs || Math.abs(last.w - m.weight) > tolKg) return false;
    this.rememberWeighing({ ...m, weight: last.w }, now);
    return true;
  }

  /** Remembers the last weighing per scale (persisted for learned scales). */
  rememberWeighing(m, now = Date.now()) {
    const address = String(m.address || '').toLowerCase();
    if (!address) return;
    const rec = { w: m.weight, t: now };
    this.lastByAddress.set(address, rec);
    if (m.model !== 'learned') return;
    const kept = {};
    for (const [a, r] of Object.entries(this.learnedLastEmit)) {
      if (r && now - r.t <= LEARNED_REPEAT_MS) kept[a] = r; // drop expired entries
    }
    kept[address] = rec;
    this.learnedLastEmit = kept;
    this.homey.settings.set('learnedLastEmit', kept);
  }

  /**
   * Resolves with the next finalized weighing (used by the pairing wizards).
   * `consume`: the weighing is used by the wizard and not assigned to anyone else.
   */
  waitForWeighing(timeoutMs, { consume = true } = {}) {
    let listener;
    let timer;
    const promise = new Promise((resolve, reject) => {
      listener = (m) => { this.homey.clearTimeout(timer); resolve(m); return consume; };
      timer = this.homey.setTimeout(() => {
        this.pairingListeners.delete(listener);
        reject(new Error(this.homey.__('errors.no_weighing_found')));
      }, timeoutMs);
      this.pairingListeners.add(listener);
      this.wakeScanner(); // keep scanning while the guide waits, even if scanning is paused
    });
    // Closing a wizard must stop the wait – otherwise a closed wizard would still take
    // (and lose) the next weighing. The promise then simply never settles.
    promise.cancel = () => {
      this.homey.clearTimeout(timer);
      this.pairingListeners.delete(listener);
    };
    return promise;
  }

  // ---------- assigning weighings to persons ----------

  /** The person's reference weight: latest weighing, or the approximate weight given when added. */
  referenceWeight(person) {
    const last = person.getLastEntry();
    if (last) return last.w;
    const approx = person.getStoreValue('approx_weight');
    return approx > 0 ? approx : null;
  }

  /** Median impedance of the person's latest weighings with impedance, or null. */
  referenceImpedance(person) {
    return medianImpedance(person.getHistory());
  }

  /**
   * Finds the person by nearest reference weight, with impedance as tie-breaker when two
   * persons weigh about the same (see lib/matching.js). Null when unknown or ambiguous.
   */
  findPerson(m) {
    const persons = this.getPersons().filter((dev) => {
      const scale = String(dev.getSettings().scale_address || '').trim().toLowerCase();
      return !scale || !m.address || scale === m.address;
    });
    const result = matchWeight(m.weight, persons.map((p) => ({
      id: p, ref: this.referenceWeight(p), imp: this.referenceImpedance(p),
    })), m.impedance);
    if (result.reason === 'ambiguous') {
      this.log(`Ambiguous weighing ${m.weight} kg: ${result.candidates.map((p) => p.getName()).join(', ')}`);
    } else if (result.reason === 'impedance') {
      this.log(`Weighing ${m.weight} kg told apart by impedance ${m.impedance} Ω: ${result.id.getName()}`);
    }
    return result.id;
  }

  async dispatch(m) {
    const person = this.findPerson(m);
    if (!person) {
      this.log('No person matched this weight; saved as unassigned');
      await this.addUnassigned(m);
      await this.unassignedTrigger.trigger({ weight: m.weight, impedance: m.impedance || 0 }).catch(this.error);
      await this.notifyScales(m, null);
      return;
    }
    await person.applyMeasurement(m, m.t);
    await this.notifyScales(m, person);
    this.homey.api.realtime('weighing', { device: person.getData().id });
  }

  async notifyScales(m, person) {
    for (const scale of this.getScales()) {
      if (scale.matchesAddress(m.address)) {
        // Remember which known model this is (scales added before 1.12 have no model stored).
        if (!scale.getRecipe && m.model && m.model !== 'learned' && scale.getStoreValue('model') !== m.model) {
          await scale.setStoreValue('model', m.model).catch(this.error);
        }
        await scale.showWeighing(m, person ? person.getName() : null).catch(this.error);
      }
    }
  }

  getUnassigned() {
    const cutoff = Date.now() - UNASSIGNED_KEEP_MS;
    return (this.homey.settings.get('unassigned') || []).filter((u) => u.t >= cutoff);
  }

  async saveUnassigned(list) {
    this.homey.settings.set('unassigned', list);
    for (const scale of this.getScales()) await scale.showUnassigned(list).catch(this.error);
    // The "This was me" button is shown on the persons only while there is something to take.
    for (const person of this.getPersons()) await person.syncCapabilities().catch(this.error);
    this.homey.api.realtime('unassigned', { count: list.length });
  }

  async addUnassigned(m) {
    const u = {
      id: crypto.randomUUID(), t: m.t || Date.now(), w: m.weight, imp: m.impedance || null, address: m.address || '',
      model: m.model || null, // so estimatesFat() knows the model when no scale device is paired
    };
    const { list, merged } = mergeUnknown(this.getUnassigned(), u);
    await this.saveUnassigned(list.slice(-UNASSIGNED_MAX));
    if (!merged) {
      // Repeats of the same weighing (same weight within minutes) only notify once.
      await this.homey.notifications.createNotification({
        excerpt: t(this.homey, 'notify.unknown', { weight: m.weight.toFixed(1) }),
      }).catch(this.error);
    }
  }

  /** Gives an unassigned weighing (by id, or the latest when no id) to a person. */
  async assignWeighing(person, id = null) {
    const list = this.getUnassigned();
    const idx = id ? list.findIndex((u) => u.id === id) : list.length - 1;
    if (idx < 0) throw new Error(this.homey.__('errors.no_unassigned'));
    const u = list[idx];
    // Entries from older versions have no model; estimatesFat() then looks at the address.
    await person.claimWeighing({
      weight: u.w, impedance: u.imp, address: u.address, model: u.model || undefined,
    }, u.t);
    // Repeats of the same weighing are the same person – remove them too.
    await this.saveUnassigned(removeRepeats(list, u));
    this.homey.api.realtime('weighing', { device: person.getData().id });
    return { person: person.getName(), weight: u.w };
  }

  /** Drops expired unknown weighings from storage (getUnassigned already hides them). */
  async pruneUnassigned() {
    const stored = this.homey.settings.get('unassigned') || [];
    const live = this.getUnassigned();
    if (live.length !== stored.length) await this.saveUnassigned(live);
  }

  async discardWeighing(id) {
    await this.saveUnassigned(this.getUnassigned().filter((u) => u.id !== id));
  }

}

module.exports = MiBodyScaleApp;
