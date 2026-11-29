'use strict';

/**
 * UUID helpers shared by the scale model modules.
 * Bluetooth SIG 16-bit UUIDs may be reported as '181b' or as the full
 * 128-bit base form '0000181b-0000-1000-8000-00805f9b34fb'.
 */
const BASE_SUFFIX = '-0000-1000-8000-00805f9b34fb';

/** Returns the lowercase 4-hex short form for SIG base UUIDs, else the lowercase full UUID (or '' when invalid). */
function normaliseUuid(uuid) {
  if (uuid == null) return '';
  const u = String(uuid).trim().toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{4}$/.test(u)) return u;
  const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/.exec(u);
  if (m) return m[1];
  return u;
}

const SCALE_UUIDS = ['181b', '181d'];

/**
 * True when `uuid` is a known scale service UUID. With `short` (e.g. '181d'),
 * checks only that one; without it, checks Body Composition (181b) and Weight Scale (181d).
 */
function isScaleUuid(uuid, short) {
  const n = normaliseUuid(uuid);
  if (short) return n === normaliseUuid(short);
  return SCALE_UUIDS.includes(n);
}

/** Finds the service data Buffer for a short UUID in an advertisement, or null. */
function findServiceData(ad, short) {
  const list = ad && Array.isArray(ad.serviceData) ? ad.serviceData : [];
  for (const sd of list) {
    if (sd && isScaleUuid(sd.uuid, short) && sd.data != null) {
      try { return Buffer.from(sd.data); } catch (e) { return null; }
    }
  }
  return null;
}

module.exports = { normaliseUuid, isScaleUuid, findServiceData, BASE_SUFFIX };
