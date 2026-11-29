'use strict';

const Homey = require('homey');
const { findCandidates, confirmCandidates } = require('../../lib/learn');

const BUFFER_MS = 120 * 1000;
const BUFFER_MAX = 5000;
const MIN_KG = 5;
const MAX_KG = 300;
const MIN_DIFF_KG = 0.5;

function parseKg(input) {
  const raw = input && typeof input === 'object' ? input.kg : input;
  const kg = Number(String(raw == null ? '' : raw).trim().replace(',', '.'));
  return Number.isFinite(kg) && kg >= MIN_KG && kg <= MAX_KG ? kg : null;
}

/** "byte 3–4, big-endian, ÷100 kg" */
function describeRecipe(r, __) {
  const len = r.length || r.bytes || 2;
  const from = Number(r.offset);
  const bytes = len > 1 ? `${from}–${from + len - 1}` : `${from}`;
  const endian = /^b/i.test(String(r.endian || '')) ? __('generic_pair.big_endian') : __('generic_pair.little_endian');
  const f = Number(r.factor);
  let scale = '';
  if (Number.isFinite(f) && f > 0 && f !== 1) {
    scale = f < 1 ? `÷${Math.round(1 / f)} ` : `÷${f} `;
  }
  const src = r.source ? ` (${r.source})` : '';
  return `${__('generic_pair.byte')} ${bytes}, ${endian}, ${scale}${r.unit || 'kg'}${src}`;
}

class GenericScaleDriver extends Homey.Driver {

  async onPair(session) {
    const __ = this.homey.__.bind(this.homey);
    let buffer = [];
    let candidates = null;
    let first = null; // { kg, t }
    let chosen = null; // { address, localName, recipe }

    const unsubscribe = this.homey.app.onAdvertisement((ad) => {
      const t = Date.now();
      buffer.push({ t, ad });
      const cutoff = t - BUFFER_MS;
      let drop = 0;
      while (drop < buffer.length && buffer[drop].t < cutoff) drop++;
      if (buffer.length - drop > BUFFER_MAX) drop = buffer.length - BUFFER_MAX;
      if (drop) buffer = buffer.slice(drop);
    });
    this.log('Pairing generic scale: listening to advertisements');

    session.setHandler('learn_first', async (input) => {
      const kg = parseKg(input);
      if (kg === null) throw new Error(__('generic_pair.err_weight'));
      chosen = null;
      const found = findCandidates(buffer.slice(), kg) || [];
      this.log(`Pairing generic scale: ${found.length} candidate(s) for ${kg} kg among ${buffer.length} advertisements`);
      if (!found.length) {
        candidates = null; first = null;
        throw new Error(__('generic_pair.err_none_first'));
      }
      candidates = found;
      first = { kg, t: Date.now() };
      const best = found[0];
      return {
        addresses: new Set(found.map((c) => c.address)).size,
        best: { localName: best.localName || null, rssi: best.rssi == null ? null : best.rssi },
      };
    });

    session.setHandler('learn_second', async (input) => {
      if (!candidates || !first) throw new Error(__('generic_pair.err_order'));
      const kg = parseKg(input);
      if (kg === null) throw new Error(__('generic_pair.err_weight'));
      if (Math.abs(kg - first.kg) < MIN_DIFF_KG) throw new Error(__('generic_pair.err_same'));
      const after = buffer.filter((s) => s.t > first.t);
      const confirmed = confirmCandidates(candidates, after, kg) || [];
      this.log(`Pairing generic scale: ${confirmed.length} confirmed for ${kg} kg among ${after.length} new advertisements`);
      if (!confirmed.length) throw new Error(__('generic_pair.err_none_second'));
      const r = confirmed[0];
      const recipe = { ...r };
      delete recipe.hits; delete recipe.rssi; delete recipe.localName;
      chosen = { address: String(r.address).toLowerCase(), localName: r.localName || null, recipe };
      const already = this.getDevices().some((d) => d.matchesAddress(chosen.address));
      return {
        address: chosen.address, localName: chosen.localName, recipe: describeRecipe(r, __), already,
      };
    });

    const deviceDef = () => (chosen ? {
      name: chosen.localName || 'Bluetooth scale',
      data: { id: chosen.address },
      store: { address: chosen.address, recipe: chosen.recipe },
    } : null);

    // The view creates the device itself (Homey.createDevice), like the scale driver.
    session.setHandler('get_device', async () => {
      this.log('Pairing generic scale: creating', chosen ? chosen.address : null, chosen ? JSON.stringify(chosen.recipe) : '');
      return deviceDef();
    });
    session.setHandler('list_devices', async () => (chosen ? [deviceDef()] : []));

    session.setHandler('view_error', async (msg) => this.error('Pairing generic scale: VIEW ERROR', msg));
    session.setHandler('showView', async (view) => this.log('Pairing generic scale: showing view', view));
    session.setHandler('disconnect', async () => {
      this.log('Pairing generic scale: session closed');
      try { if (typeof unsubscribe === 'function') unsubscribe(); } catch (err) { this.error(err); }
      buffer = [];
    });
  }

}

module.exports = GenericScaleDriver;
