'use strict';

const Homey = require('homey');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  stats, crossed, isSameDay, isNewExtreme, trend, trendDirection, DAY_MS,
} = require('../../lib/history');
const { ageFromBirthdate, bmiCategory, ACTIVITY_FACTORS } = require('../../lib/metrics');

const HOURLY_MS = 60 * 60 * 1000;
const PAIR_UNKNOWN_MAX = 6;
const PAIR_WAIT_MS = 2 * 60 * 1000;
const ICON_DIR = path.join(__dirname, 'assets', 'icons');
/** Person icons in drivers/person/assets/icons, in this order first (the rest alphabetically). */
const ICON_ORDER = ['man', 'woman', 'boy', 'girl', 'baby', 'teen', 'athlete_man', 'athlete_woman',
  'senior_man', 'senior_woman', 'pregnant', 'person'];
function listIcons() {
  if (!fs.existsSync(ICON_DIR)) return [];
  const ids = fs.readdirSync(ICON_DIR).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4));
  const rank = (id) => (ICON_ORDER.includes(id) ? ICON_ORDER.indexOf(id) : 100);
  return ids.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Checks the profile entered in the pairing wizard; throws a readable error. */
function cleanProfile(p = {}, __ = (k) => k) {
  const name = String(p.name || '').trim() || 'Person';
  const height = Number(p.height);
  if (!(height >= 100 && height <= 230)) throw new Error(__('errors.height'));
  const birthdate = String(p.birthdate || '').trim();
  if (ageFromBirthdate(birthdate) === null) throw new Error(__('errors.birthdate'));
  const sex = p.sex === 'female' ? 'female' : 'male';
  const icon = listIcons().includes(p.icon) ? p.icon : null;
  const activity = ACTIVITY_FACTORS[p.activity] ? p.activity : 'moderate';
  // Weight: a recent unknown weighing ('unknown'), a weighing captured in the guide ('scale'),
  // or a weight typed in ('manual'). 'scale' is checked by the session (it holds the weighing).
  const mode = ['unknown', 'scale', 'manual'].includes(p.weight_mode) ? p.weight_mode : 'manual';
  const claimId = mode === 'unknown' && p.claim_id ? String(p.claim_id) : null;
  const approx = Number(String(p.approx_weight ?? '').replace(',', '.'));
  if (mode === 'unknown' && !claimId) throw new Error(__('errors.approx_weight'));
  if (mode === 'manual' && !(approx >= 20 && approx <= 250)) throw new Error(__('errors.approx_weight'));
  return {
    name, height, birthdate, sex, activity, icon, mode, claimId, approx: mode === 'manual' ? approx : null,
  };
}

class PersonDriver extends Homey.Driver {

  async onInit() {
    // Person icons are read once, so the pairing guide opens fast.
    this.icons = listIcons().map((id) => ({ id, svg: fs.readFileSync(path.join(ICON_DIR, `${id}.svg`), 'utf8') }));
    const { flow } = this.homey;

    // Triggers
    this.weighingTrigger = flow.getDeviceTriggerCard('weighing_received');
    this.weightChangedTrigger = flow.getDeviceTriggerCard('weight_changed');
    this.targetReachedTrigger = flow.getDeviceTriggerCard('target_reached');
    this.fatTargetReachedTrigger = flow.getDeviceTriggerCard('fat_target_reached');
    this.trendChangedTrigger = flow.getDeviceTriggerCard('trend_changed');
    this.bmiCategoryTrigger = flow.getDeviceTriggerCard('bmi_category_changed');
    this.outOfRangeTrigger = flow.getDeviceTriggerCard('weight_out_of_range')
      .registerRunListener(async (args, state) => args.range === 'any' || args.range === state.range);
    this.weightCrossedTrigger = flow.getDeviceTriggerCard('weight_crossed')
      .registerRunListener(async (args, state) => crossed(state.prev, state.cur, args.weight, args.direction));
    this.newExtremeTrigger = flow.getDeviceTriggerCard('new_extreme')
      .registerRunListener(async (args, state) => isNewExtreme(
        args.device.getHistory(), state.t, state.w, Number(args.period), args.type,
      ));
    this.noWeighingTrigger = flow.getDeviceTriggerCard('no_weighing')
      // Fires once, in the check where "days since" passes the chosen number of days.
      .registerRunListener(async (args, state) => state.prevDays < args.days && state.days >= args.days);

    // Conditions
    flow.getConditionCard('weighed_today').registerRunListener(async ({ device }) => {
      const last = device.getLastEntry();
      return Boolean(last) && isSameDay(last.t, Date.now(), this.homey.clock.getTimezone());
    });
    flow.getConditionCard('weighed_within').registerRunListener(async ({ device, hours }) => {
      const last = device.getLastEntry();
      return Boolean(last) && Date.now() - last.t <= hours * 60 * 60 * 1000;
    });
    flow.getConditionCard('bmi_category_is').registerRunListener(async ({ device, category }) => {
      const last = device.getLastEntry();
      return Boolean(last) && bmiCategory(device.metricsFor(last).bmi) === category;
    });
    flow.getConditionCard('trend_is').registerRunListener(async ({ device, direction }) => (
      trendDirection(trend(device.getHistory(), 14)) === direction
    ));

    // Actions
    flow.getActionCard('set_target_weight')
      .registerRunListener(async ({ device, weight }) => device.setTarget('weight', weight));
    flow.getActionCard('set_target_fat')
      .registerRunListener(async ({ device, fat }) => device.setTarget('fat', fat));
    flow.getActionCard('get_stats')
      .registerRunListener(async ({ device, period }) => stats(device.getHistory(), Number(period)));
    flow.getActionCard('export_history')
      .registerRunListener(async ({ device, format }) => ({
        data: device.exportHistory(format), count: device.getHistory().length,
      }));
    flow.getActionCard('claim_weighing')
      .registerRunListener(async ({ device }) => this.homey.app.assignWeighing(device));
    flow.getActionCard('delete_last_weighing')
      .registerRunListener(async ({ device }) => device.deleteLastWeighing());

    // Persisted, so a threshold passed while Homey was restarting still fires.
    this.lastCheck = this.homey.settings.get('lastNoWeighingCheck') || Date.now();
    this.homey.setInterval(() => this.hourly().catch(this.error), HOURLY_MS);
  }

  async hourly() {
    const now = Date.now();
    const prevCheck = this.lastCheck;
    this.lastCheck = now;
    this.homey.settings.set('lastNoWeighingCheck', now);
    for (const device of this.getDevices()) {
      await device.updateDerivedCaps(now).catch(this.error); // days since, 7-day average, trend
      const last = device.getLastEntry();
      if (!last) continue;
      const days = (now - last.t) / DAY_MS;
      const prevDays = (prevCheck - last.t) / DAY_MS;
      await this.noWeighingTrigger.trigger(device,
        { days_since: Math.floor(days) },
        { days, prevDays }).catch(this.error);
    }
  }

  async onPair(session) {
    const __ = this.homey.__.bind(this.homey);
    let profile = null;
    let captured = null;   // weighing caught by "Weigh me now"
    let wait = null;       // the current "Weigh me now" wait, cancelled when replaced or closed
    let created = false;

    const cancelWait = () => {
      if (wait) wait.cancel();
      wait = null;
    };

    // Name of an existing person this weighing looks like, so the view can warn.
    const matchingName = (m) => {
      try {
        const person = this.homey.app.findPerson(m);
        return person ? person.getName() : null;
      } catch (err) {
        this.error('Pairing person: findPerson failed', err);
        return null;
      }
    };

    // Recent unknown weighings to choose from ("Is one of these you?"), newest first.
    const unknowns = () => this.homey.app.getUnassigned()
      .slice(-PAIR_UNKNOWN_MAX).reverse()
      .map((u) => ({ id: u.id, t: u.t, w: u.w, imp: u.imp }));

    // Everything the guide needs in one round trip: is there a scale, recent unknowns, and the
    // person icons as inline SVG (works whatever paths the pair view may load).
    session.setHandler('init', async () => this.log('Pairing person: init') || ({
      hasScale: this.homey.app.getScales().length > 0,
      unknowns: unknowns(),
      icons: this.icons,
    }));
    session.setHandler('get_unknowns', async () => unknowns());
    session.setHandler('has_scale', async () => this.homey.app.getScales().length > 0);
    session.setHandler('get_icons', async () => this.icons);

    // "Weigh me now": catches the next weighing for this new person, even one that would
    // otherwise be assigned to someone else. Returns at once; the result is pushed to the view.
    // Starting again ("Weigh again") discards an earlier capture and replaces a running wait.
    session.setHandler('start_weighing', async () => {
      this.log('Pairing person: weigh me now');
      cancelWait();
      captured = null;
      const current = this.homey.app.waitForWeighing(PAIR_WAIT_MS);
      wait = current;
      current
        .then((m) => {
          if (wait !== current) return null; // replaced meanwhile
          wait = null;
          captured = { t: m.t || Date.now(), w: Math.round(m.weight * 100) / 100, imp: m.impedance || null, address: m.address || '' };
          const matches = matchingName(m);
          return session.emit('weighing_found', {
            w: captured.w, imp: captured.imp, t: captured.t, ...(matches ? { matches } : {}),
          });
        })
        .catch((err) => {
          if (wait !== current) return;
          wait = null;
          session.emit('weighing_error', err.message || String(err)).catch(() => {});
        });
      return true;
    });

    session.setHandler('set_profile', async (data) => {
      this.log('Pairing person: set_profile', JSON.stringify({ ...data, name: '…' }));
      const p = cleanProfile(data, __);
      if (p.mode === 'scale' && !captured) throw new Error(__('errors.approx_weight'));
      profile = p;
      return true;
    });

    // A person is a virtual device; each pairing adds a new one.
    // The view creates it itself (Homey.createDevice) – no list_devices step.
    const listDevices = async () => {
      const p = profile || cleanProfile({ height: 175, birthdate: '1985-01-01', approx_weight: 75 }, __);
      const scales = this.homey.app.getScales();
      const store = {};
      if (p.mode === 'unknown') store.pending_claim = p.claimId; // taken in the device's onInit
      if (p.mode === 'manual') store.approx_weight = p.approx;
      if (p.mode === 'scale' && captured) store.history = [{ t: captured.t, w: captured.w, imp: captured.imp }];
      created = true;
      return [{
        name: p.name,
        ...(p.icon ? { icon: `/icons/${p.icon}.svg` } : {}),
        data: { id: crypto.randomUUID() },
        settings: {
          height: p.height,
          birthdate: p.birthdate,
          sex: p.sex,
          activity: p.activity,
          scale_address: (captured && captured.address) || (scales.length === 1 ? scales[0].getAddress() : ''),
        },
        store,
      }];
    };
    session.setHandler('get_device', async () => {
      const d = (await listDevices())[0];
      this.log('Pairing person: create', JSON.stringify({ icon: d.icon, settings: d.settings, store: Object.keys(d.store) }));
      return d;
    });
    session.setHandler('list_devices', listDevices);

    // Guide closed without adding: don't lose a captured weighing – keep it as unknown.
    session.setHandler('showView', async (view) => this.log('Pairing person: view', view));
    session.setHandler('view_error', async (msg) => this.error('Pairing person: VIEW ERROR', msg));
    session.setHandler('disconnect', async () => {
      this.log('Pairing person: closed, created =', created);
      cancelWait(); // the next weighing must not go to a closed guide
      if (captured && !created) {
        await this.homey.app.addUnassigned({
          t: captured.t, weight: captured.w, impedance: captured.imp, address: captured.address,
        }).catch(this.error);
      }
    });
  }

}

module.exports = PersonDriver;
module.exports.cleanProfile = cleanProfile;
