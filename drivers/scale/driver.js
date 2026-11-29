'use strict';

const Homey = require('homey');
const { getModel } = require('../../lib/scales');

const PAIR_WAIT_MS = 2 * 60 * 1000;

class ScaleDriver extends Homey.Driver {

  async onPair(session) {
    let found = null;
    let wait = null; // the current search, cancelled when replaced or closed

    const cancelWait = () => {
      if (wait) wait.cancel();
      wait = null;
    };

    // Returns at once; the result is pushed to the view with session.emit.
    const startSearch = () => {
      cancelWait();
      found = null;
      // consume: false – the weighing is still assigned to a person (or saved as unknown).
      const current = this.homey.app.waitForWeighing(PAIR_WAIT_MS, { consume: false });
      wait = current;
      current
        .then((m) => {
          if (wait !== current) return null; // replaced meanwhile
          wait = null;
          // A learned (generic) scale is not a known model – keep looking.
          if (m.model === 'learned') return startSearch();
          found = m;
          const already = this.getDevices().some((d) => d.matchesAddress(m.address));
          return session.emit('scale_found', {
            address: m.address, weight: m.weight, impedance: m.impedance, already, model: (getModel(m.model) || {}).name || '',
          });
        })
        .catch((err) => {
          if (wait !== current) return;
          wait = null;
          session.emit('search_error', err.message || String(err)).catch(() => {});
        });
    };
    session.setHandler('start_search', async () => {
      this.log('Pairing: searching for the scale');
      startSearch();
      return true;
    });

    const deviceDef = () => (found ? {
      // Short model name, e.g. "Mi Body Composition Scale" (without the model numbers).
      name: (getModel(found.model) || { name: 'Mi Body Composition Scale' }).name.replace(/\s*\(.*\)$/, ''),
      data: { id: found.address },
      store: { address: found.address, model: found.model },
    } : null);

    // The view creates the device itself (Homey.createDevice) – no list_devices step.
    session.setHandler('get_device', async () => {
      this.log('Pairing: creating scale', found ? found.address : null);
      return deviceDef();
    });
    session.setHandler('list_devices', async () => (found ? [deviceDef()] : []));

    session.setHandler('showView', async (view) => this.log('Pairing: showing view', view));
    session.setHandler('disconnect', async () => {
      this.log('Pairing: session closed');
      cancelWait();
    });
  }

}

module.exports = ScaleDriver;
