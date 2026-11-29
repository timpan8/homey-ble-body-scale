'use strict';

/** "72.3 kg · 01:16" for today, "72.3 kg · 28/11 23:05" for older weighings. */
function weighingLabel(u, locale, timeZone, now = Date.now()) {
  const day = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone });
  const time = new Date(u.t).toLocaleTimeString(locale, { timeZone, hour: '2-digit', minute: '2-digit' });
  const when = day(u.t) === day(now)
    ? time
    : `${new Date(u.t).toLocaleDateString(locale, { timeZone, day: 'numeric', month: 'numeric' })} ${time}`;
  return `${u.w.toFixed(1)} kg · ${when}`;
}

module.exports = { weighingLabel };
