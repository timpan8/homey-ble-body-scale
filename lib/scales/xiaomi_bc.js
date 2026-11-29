'use strict';

/**
 * Xiaomi Mi Body Composition Scale (XMTZC02HM) and Scale 2 (XMTZC05HM).
 * Service data UUID 0x181B, 13 bytes; layout documented in lib/parser.js.
 */
const { parseBodyScale } = require('../parser');
const { findServiceData } = require('./uuid');

const UUID = '181b';

module.exports = {
  id: 'xiaomi_bc',
  name: 'Mi Body Composition Scale (XMTZC02HM / XMTZC05HM)',
  hasImpedance: true,
  matches(ad) {
    const buf = findServiceData(ad, UUID);
    return !!buf && buf.length >= 13;
  },
  parse(ad) {
    const buf = findServiceData(ad, UUID);
    return buf ? parseBodyScale(buf) : null;
  },
};
