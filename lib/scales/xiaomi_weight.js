'use strict';

/**
 * Xiaomi Mi Smart Scale (XMTZC01HM) and Mi Smart Scale 2 (XMTZC04HM).
 * Service data UUID 0x181D (Weight Scale), 10 bytes
 * (openScale "MiScale v1/v2 advertisement").
 *
 * Byte layout:
 *  0     control byte (bit 0 = lbs, bit 4 = catty/jin,
 *                      bit 5 = stabilized, bit 7 = weight removed)
 *  1-2   weight (LE): kg * 200, or lbs * 100, or jin * 100
 *  3-4   year (LE), 5 month, 6 day, 7 hour, 8 minute, 9 second
 *
 * No impedance is available on these models.
 */
const { findServiceData } = require('./uuid');

const UUID = '181d';
const LBS_TO_KG = 0.45359237;
const JIN_TO_KG = 0.5;

function parseWeightScale(buf) {
  if (!buf || buf.length < 10) return null;
  const ctrl = buf[0];
  const isLbs = (ctrl & 0x01) !== 0;
  const isJin = (ctrl & 0x10) !== 0;
  const isStabilized = (ctrl & 0x20) !== 0;
  const isRemoved = (ctrl & 0x80) !== 0;

  const weightRaw = buf.readUInt16LE(1);
  let weight;
  if (isLbs) weight = (weightRaw / 100) * LBS_TO_KG;
  else if (isJin) weight = (weightRaw / 100) * JIN_TO_KG;
  else weight = weightRaw / 200;

  const year = buf.readUInt16LE(3);
  const date = { year, month: buf[5], day: buf[6], hour: buf[7], minute: buf[8], second: buf[9] };
  const isDateInvalid = year < 2000 || date.month === 0;

  return {
    weight: Math.round(weight * 100) / 100,
    impedance: null,
    isStabilized,
    isRemoved,
    isDateInvalid,
    date,
    weightRaw,
  };
}

module.exports = {
  id: 'xiaomi_weight',
  name: 'Mi Smart Scale (XMTZC01HM / XMTZC04HM)',
  hasImpedance: false,
  matches(ad) {
    const buf = findServiceData(ad, UUID);
    return !!buf && buf.length >= 10;
  },
  parse(ad) {
    const buf = findServiceData(ad, UUID);
    return buf ? parseWeightScale(buf) : null;
  },
  parseWeightScale,
};
