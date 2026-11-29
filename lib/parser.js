'use strict';

/**
 * Parses the 13-byte service data (UUID 0x181B, Body Composition) that the
 * Xiaomi Mi Body Composition Scale (XMTZC02HM) and Scale 2 (XMTZC05HM) broadcast.
 *
 * Byte layout:
 *  0     control byte 0 (bit 0 = lbs unit)
 *  1     control byte 1 (bit 1 = has impedance, bit 5 = stabilized,
 *                        bit 6 = date invalid, bit 7 = weight removed)
 *  2-3   year (LE), 4 month, 5 day, 6 hour, 7 minute, 8 second
 *  9-10  impedance (LE, ohm)
 *  11-12 weight (LE, kg * 200 or lbs * 100)
 */
const LBS_TO_KG = 0.45359237;

function parseBodyScale(buf) {
  if (!buf || buf.length < 13) return null;
  const ctrl0 = buf[0];
  const ctrl1 = buf[1];

  const isLbs = (ctrl0 & 0x01) !== 0;
  const hasImpedance = (ctrl1 & 0x02) !== 0;
  const isStabilized = (ctrl1 & 0x20) !== 0;
  const isDateInvalid = (ctrl1 & 0x40) !== 0;
  const isRemoved = (ctrl1 & 0x80) !== 0;

  const year = buf.readUInt16LE(2);
  const date = { year, month: buf[4], day: buf[5], hour: buf[6], minute: buf[7], second: buf[8] };

  const impedanceRaw = buf.readUInt16LE(9);
  const weightRaw = buf.readUInt16LE(11);

  const weight = isLbs ? (weightRaw / 100) * LBS_TO_KG : weightRaw / 200;
  const impedance = hasImpedance && impedanceRaw > 0 && impedanceRaw < 3000 ? impedanceRaw : null;

  return {
    weight: Math.round(weight * 100) / 100,
    impedance,
    isStabilized,
    isRemoved,
    isDateInvalid,
    date,
    weightRaw,
  };
}

module.exports = { parseBodyScale };
