'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// app.js requires the Homey SDK, which only exists on Homey: stub it.
const origLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === 'homey') return { App: class {} };
  return origLoad.call(this, request, ...rest);
};
const MiBodyScaleApp = require('../app');

Module._load = origLoad;

/** An app instance with a minimal fake Homey (no onInit, no scan loop). */
function makeApp(settings = {}) {
  const app = new MiBodyScaleApp();
  const store = { ...settings };
  const timers = [];
  app.homey = {
    settings: { get: (k) => store[k], set: (k, v) => { store[k] = v; } },
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimeout: () => {},
    drivers: { getDriver: () => ({ getDevices: () => [] }) },
    __: (k) => k,
  };
  app.log = () => {};
  app.error = () => {};
  app.pending = new Map();
  app.handled = store.handledKeys || [];
  app.lastFinal = null;
  app.pairingListeners = new Set();
  app.adListeners = new Set();
  app.lastByAddress = new Map();
  app.learnedLastEmit = store.learnedLastEmit || {};
  app.weighings = [];
  app.dispatch = async (m) => { app.weighings.push(m); };
  return { app, store, timers };
}

function weightOnly(weight, extra = {}) {
  return {
    model: 'xiaomi_weight', weight, weightRaw: Math.round(weight * 200), impedance: null,
    isStabilized: true, isRemoved: false, isDateInvalid: true, date: null, ...extra,
  };
}

test('weight-only model: a stabilized "removed" packet is a weighing', () => {
  const { app } = makeApp();
  app.handleKnown(weightOnly(72.4, { isRemoved: true }), 'aa:bb');
  assert.strictEqual(app.weighings.length, 1);
  assert.strictEqual(app.weighings[0].weight, 72.4);
});

test('same weight from the same scale within 3 minutes is a repeat, even with another key', () => {
  const { app } = makeApp();
  app.finalize('k1', { ...weightOnly(72.4), address: 'aa:bb' });
  app.finalize('k2', { ...weightOnly(72.5), address: 'aa:bb' });
  app.finalize('k3', { ...weightOnly(72.4), address: 'cc:dd' }); // other scale
  app.finalize('k4', { ...weightOnly(75), address: 'aa:bb' }); // other weight
  assert.deepStrictEqual(app.weighings.map((m) => m.weight), [72.4, 72.4, 75]);
});

test('repeat window expires', () => {
  const { app } = makeApp();
  app.finalize('k1', { ...weightOnly(72.4), address: 'aa:bb' });
  app.lastByAddress.get('aa:bb').t -= 4 * 60 * 1000;
  app.finalize('k2', { ...weightOnly(72.4), address: 'aa:bb' });
  assert.strictEqual(app.weighings.length, 2);
});

test('learned scale: last weighing is persisted and suppresses the same weight after restart', () => {
  const first = makeApp();
  first.app.finalize('learned|aa:bb|1', { weight: 80.1, impedance: null, address: 'aa:bb', model: 'learned' });
  assert.strictEqual(first.app.weighings.length, 1);
  assert.ok(first.store.learnedLastEmit['aa:bb']);

  // "Restart": new app with the persisted settings; 5 minutes later the scale still shows 80.3.
  const { app } = makeApp({ learnedLastEmit: { 'aa:bb': { ...first.store.learnedLastEmit['aa:bb'] } } });
  app.learnedLastEmit['aa:bb'].t -= 5 * 60 * 1000;
  app.finalize('learned|aa:bb|2', { weight: 80.3, impedance: null, address: 'aa:bb', model: 'learned' });
  assert.strictEqual(app.weighings.length, 0);

  // After 10 minutes of silence the same weight counts again.
  app.lastByAddress.clear();
  app.learnedLastEmit['aa:bb'].t -= 11 * 60 * 1000;
  app.finalize('learned|aa:bb|3', { weight: 80.3, impedance: null, address: 'aa:bb', model: 'learned' });
  assert.strictEqual(app.weighings.length, 1);
});

test('a waiting pairing guide keeps the scanner awake', () => {
  const { app } = makeApp();
  let woken = false;
  app.wake = () => { woken = true; };
  assert.strictEqual(app.hasScanListeners(), false);
  const p = app.waitForWeighing(1000);
  assert.strictEqual(app.hasScanListeners(), true);
  assert.ok(woken);
  p.cancel();
  assert.strictEqual(app.hasScanListeners(), false);
});

test('unassigned weighings keep their model for the person', async () => {
  const { app, store } = makeApp();
  app.saveUnassigned = async (list) => { store.unassigned = list; };
  app.homey.notifications = { createNotification: async () => {} };
  app.homey.api = { realtime: () => {} };
  await app.addUnassigned({ weight: 70, impedance: null, address: 'aa:bb', model: 'xiaomi_weight', t: Date.now() });
  assert.strictEqual(store.unassigned[0].model, 'xiaomi_weight');

  let claimed;
  const person = {
    claimWeighing: async (m) => { claimed = m; }, getData: () => ({ id: 'p' }), getName: () => 'P',
  };
  await app.assignWeighing(person);
  assert.strictEqual(claimed.model, 'xiaomi_weight');
  assert.strictEqual(app.estimatesFat(claimed), true);
});
