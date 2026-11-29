'use strict';

/** App API used by the settings page (backup and import). */

const MAX_IMPORT_CHARS = 5 * 1024 * 1024;

function findPerson(homey, id) {
  const device = homey.drivers.getDriver('person').getDevices().find((d) => d.getData().id === id);
  if (!device) throw new Error(homey.__('errors.person_not_found'));
  return device;
}

module.exports = {
  async listPersons({ homey }) {
    return homey.drivers.getDriver('person').getDevices().map((d) => ({
      id: d.getData().id, name: d.getName(), count: d.getHistory().length,
    }));
  },

  async exportHistory({ homey, query }) {
    const device = findPerson(homey, query.device);
    const format = query.format === 'csv' ? 'csv' : 'json';
    return { name: device.getName(), format, data: device.exportHistory(format) };
  },

  async listUnassigned({ homey }) {
    return homey.app.getUnassigned().slice().reverse();
  },

  async assignWeighing({ homey, body }) {
    const device = findPerson(homey, body && body.device);
    return homey.app.assignWeighing(device, body.id);
  },

  async discardWeighing({ homey, body }) {
    await homey.app.discardWeighing(body && body.id);
    return true;
  },

  async importHistory({ homey, body }) {
    const device = findPerson(homey, body && body.device);
    const text = String((body && body.text) || '');
    if (text.length > MAX_IMPORT_CHARS) throw new Error('File too large (max 5 MB)');
    return device.importHistory(text, body.mode === 'replace' ? 'replace' : 'merge');
  },
};
