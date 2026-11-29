'use strict';

/**
 * Translates with {{name}} placeholders. The placeholders are filled in here, so this works
 * whatever placeholder syntax the Homey runtime itself supports.
 */
function fill(text, vars = {}) {
  return String(text).replace(/{{\s*(\w+)\s*}}/g, (m, k) => (vars[k] != null ? vars[k] : m));
}

const t = (homey, key, vars) => fill(homey.__(key), vars);

module.exports = { t, fill };
