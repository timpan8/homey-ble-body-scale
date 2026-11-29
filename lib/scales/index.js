'use strict';

/**
 * Registry of known scale models. To add a model: create a module in this
 * directory exporting { id, name, hasImpedance, matches(ad), parse(ad) } and
 * list it in MODELS below.
 */
const { isScaleUuid, normaliseUuid } = require('./uuid');

const MODELS = [
  require('./xiaomi_bc'),
  require('./xiaomi_weight'),
];

/** Parses an advertisement with the first matching model: { model, ...measurement } or null. */
function parseKnown(ad) {
  if (!ad) return null;
  for (const model of MODELS) {
    let m = null;
    try {
      if (!model.matches(ad)) continue;
      m = model.parse(ad);
    } catch (e) {
      m = null;
    }
    if (m) return { model: model.id, ...m };
  }
  return null;
}

function getModel(id) {
  return MODELS.find((m) => m.id === id) || null;
}

module.exports = { MODELS, parseKnown, getModel, isScaleUuid, normaliseUuid };
