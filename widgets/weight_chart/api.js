'use strict';

const { DAY_MS } = require('../../lib/history');
const { ext } = require('../../lib/capids');

module.exports = {
  /** GET /?device=<id>&days=<n> → data for the weight chart widget. */
  async getData({ homey, query }) {
    const id = query.device;
    const days = Math.max(7, Math.min(3650, Number(query.days) || 30));
    const device = homey.drivers.getDriver('person').getDevices().find((d) => d.getData().id === id);
    if (!device) return { error: homey.__('errors.person_not_found') };

    const now = Date.now();
    const cap = (c) => (device.hasCapability(ext(c)) ? device.getCapabilityValue(ext(c)) : null);
    return {
      name: device.getName(),
      days,
      points: device.getHistory().filter((e) => e.t >= now - days * DAY_MS).map((e) => ({ t: e.t, w: e.w })),
      latest: cap('measure_weight'),
      change: cap('weight_change'),
      avg7: cap('weight_avg_7d'),
      trend: cap('weight_trend'),
      target: cap('target_weight'),
      toGoal: cap('weight_to_goal'),
      bodyFat: cap('body_fat'),
      lastWeighing: cap('last_weighing'),
    };
  },
};
