'use strict';

const Homey = require('homey');
const {
  findCandidates, confirmCandidates, chooseRecipe, toKg,
} = require('../../lib/learn');

const BUFFER_MS = 120 * 1000;
const BUFFER_MAX = 5000;
const MIN_KG = 5;
const MAX_KG = 300;
const MIN_DIFF_KG = 0.5;

/** { kg | value, unit: 'kg'|'lb' } (or a bare number in kg) → { kg, value, unit } or null (5–300 kg after conversion). */
function parseWeight(input) {
  const obj = input && typeof input === 'object' ? input : { kg: input };
  const unit = String(obj.unit || 'kg').toLowerCase() === 'lb' ? 'lb' : 'kg';
  const value = obj.value != null ? obj.value : obj.kg;
  const kg = toKg(value, unit);
  if (kg == null || kg < MIN_KG || kg > MAX_KG) return null;
  return { kg: Math.round(kg * 100) / 100, value: Number(String(value).trim().replace(',', '.')), unit };
}

const formatWeight = (w) => (w.unit === 'lb' ? `${w.value} lb (${w.kg.toFixed(1)} kg)` : `${w.value} kg`);

/** "byte 3–4, big-endian, ÷100 kg" */
function describeRecipe(r, __) {
  const from = Number(r.offset);
  const bytes = `${from}–${from + 1}`; // uint16 field (r.length is the payload length)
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
    let first = null; // { kg, t } – the last weighing the candidates matched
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
      const w = parseWeight(input);
      if (w === null) throw new Error(__('generic_pair.err_weight'));
      const { kg } = w;
      chosen = null;
      const found = findCandidates(buffer.slice(), kg) || [];
      this.log(`Pairing generic scale: ${found.length} candidate(s) for ${formatWeight(w)} among ${buffer.length} advertisements`);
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
      const w = parseWeight(input);
      if (w === null) throw new Error(__('generic_pair.err_weight'));
      const { kg } = w;
      if (Math.abs(kg - first.kg) < MIN_DIFF_KG) throw new Error(__('generic_pair.err_same'));
      chosen = null;
      const after = buffer.filter((s) => s.t > first.t);
      const confirmed = confirmCandidates(candidates, after, kg) || [];
      const pick = chooseRecipe(confirmed, after);
      this.log(`Pairing generic scale: ${confirmed.length} confirmed for ${formatWeight(w)} among ${after.length} new advertisements`
        + ` (${new Set(confirmed.map((c) => c.address)).size} address(es))${pick.error ? `: ${pick.error}` : ''}`);
      if (pick.error === 'none') throw new Error(__('generic_pair.err_none_second'));
      if (pick.error) {
        // Keep the buffer and the narrowed candidates: one more weighing (learn_second again) decides.
        candidates = confirmed;
        first = { kg, t: Date.now() };
        throw new Error(__(pick.error === 'addresses' ? 'generic_pair.err_addresses' : 'generic_pair.err_ambiguous'));
      }
      const r = pick.recipe;
      const recipe = { ...r };
      delete recipe.hits; delete recipe.confirmHits; delete recipe.rssi; delete recipe.localName;
      chosen = { address: String(r.address).toLowerCase(), localName: r.localName || null, recipe };
      const already = this.getDevices().some((d) => d.matchesAddress(chosen.address));
      return {
        address: chosen.address,
        localName: chosen.localName,
        recipe: describeRecipe(r, __),
        weight: formatWeight(w),
        kg,
        unit: w.unit,
        already,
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
