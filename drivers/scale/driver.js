'use strict';

const Homey = require('homey');

const PAIR_WAIT_MS = 2 * 60 * 1000;

class ScaleDriver extends Homey.Driver {

  async onPair(session) {
    let found = null;

    // Returns at once; the result is pushed to the view with session.emit.
    session.setHandler('start_search', async () => {
      this.log('Pairing: searching for the scale');
      found = null;
      // consume: false – the weighing is still assigned to a person (or saved as unknown).
      this.homey.app.waitForWeighing(PAIR_WAIT_MS, { consume: false })
        .then((m) => {
          found = m;
          const already = this.getDevices().some((d) => d.matchesAddress(m.address));
          return session.emit('scale_found', { address: m.address, weight: m.weight, impedance: m.impedance, already });
        })
        .catch((err) => session.emit('search_error', err.message || String(err)).catch(() => {}));
      return true;
    });

    const deviceDef = () => (found ? {
      name: 'Mi Body Composition Scale',
      data: { id: found.address },
      store: { address: found.address },
    } : null);

    // The view creates the device itself (Homey.createDevice) – no list_devices step.
    session.setHandler('get_device', async () => {
      this.log('Pairing: creating scale', found ? found.address : null);
      return deviceDef();
    });
    session.setHandler('list_devices', async () => (found ? [deviceDef()] : []));

    session.setHandler('showView', async (view) => this.log('Pairing: showing view', view));
    session.setHandler('disconnect', async () => this.log('Pairing: session closed'));
  }

}

module.exports = ScaleDriver;
