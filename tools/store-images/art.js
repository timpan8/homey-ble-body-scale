// Artwork for the Homey App Store images (SVG). Rendered to PNG by render.js.
const BT = (x, y, s, color, w) => `<path transform="translate(${x} ${y}) scale(${s})" d="M-12 -11 L12 11 L0 22 L0 -22 L12 -11 L-12 11" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const waves = (x, y, color, w, n = 3, gap = 34, r0 = 40) => Array.from({ length: n }, (_, i) => {
  const r = r0 + i * gap;
  const a = Math.PI / 4;
  return `<path d="M${x + r * Math.cos(-a)} ${y + r * Math.sin(-a)} A${r} ${r} 0 0 1 ${x + r * Math.cos(a)} ${y + r * Math.sin(a)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" opacity="${1 - i * 0.25}"/>`;
}).join('');

const defs = `
<defs>
  <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e9edf2"/></linearGradient>
  <radialGradient id="metal" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#ffffff"/><stop offset="0.6" stop-color="#c9d1da"/><stop offset="1" stop-color="#9aa6b2"/></radialGradient>
  <linearGradient id="dark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a4554"/><stop offset="1" stop-color="#151a21"/></linearGradient>
  <linearGradient id="teal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0e7c86"/><stop offset="1" stop-color="#22b8a7"/></linearGradient>
  <linearGradient id="person" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22b8a7"/><stop offset="1" stop-color="#0e7c86"/></linearGradient>
  <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#0b1a2a" flood-opacity="0.22"/></filter>
  <filter id="soft" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.25"/></filter>
</defs>`;

const FONT = "font-family=\"Segoe UI, Arial, sans-serif\"";

/** White square body composition scale, top view, centred in a 1000×1000 box. */
const squareScale = (digits = '72.4') => `
<g filter="url(#shadow)">
  <rect x="160" y="160" width="680" height="680" rx="96" fill="url(#glass)" stroke="#d3dae2" stroke-width="5"/>
</g>
<rect x="190" y="190" width="620" height="620" rx="74" fill="none" stroke="#ffffff" stroke-width="6" opacity="0.9"/>
${[[275, 275], [725, 275], [275, 725], [725, 725]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="46" fill="url(#metal)" stroke="#aab4bf" stroke-width="3"/>`).join('')}
<text x="500" y="535" text-anchor="middle" ${FONT} font-size="132" font-weight="600" fill="#6b7c8f" letter-spacing="4">${digits}</text>
<text x="500" y="600" text-anchor="middle" ${FONT} font-size="44" fill="#97a5b4">kg</text>`;

/** Dark round glass scale with Bluetooth badge. */
const roundScale = () => `
<g filter="url(#shadow)"><circle cx="500" cy="520" r="350" fill="url(#dark)"/></g>
<circle cx="500" cy="520" r="322" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="6"/>
<path d="M260 330 A340 340 0 0 1 560 190" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="22" stroke-linecap="round"/>
<rect x="355" y="430" width="290" height="140" rx="26" fill="#0b0f14" stroke="#2c3644" stroke-width="4"/>
<text x="500" y="535" text-anchor="middle" ${FONT} font-size="92" font-weight="600" fill="#5fd4ff" letter-spacing="3">72.4</text>
<g transform="translate(740 250)">
  <circle r="92" fill="#1e88e5" filter="url(#soft)"/>
  ${BT(0, 0, 2.2, '#ffffff', 7)}
</g>`;

/** Person standing on a scale (side-ish view). */
const personOnScale = () => `
<g filter="url(#shadow)">
  <rect x="220" y="752" width="560" height="76" rx="30" fill="url(#glass)" stroke="#d3dae2" stroke-width="5"/>
</g>
<rect x="622" y="770" width="118" height="40" rx="10" fill="#e3e9ef"/>
<text x="681" y="800" text-anchor="middle" ${FONT} font-size="28" font-weight="600" fill="#6b7c8f">72.4</text>
<g fill="url(#person)">
  <circle cx="500" cy="200" r="74"/>
  <rect x="380" y="292" width="240" height="250" rx="100"/>
  <rect x="414" y="470" width="80" height="284" rx="38"/>
  <rect x="506" y="470" width="80" height="284" rx="38"/>
</g>`;

const driver = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">${defs}<rect width="1000" height="1000" fill="#ffffff"/>${inner}</svg>`;

/** App image 1000×700: teal background, scale with Bluetooth waves and a trend card. */
const app = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 700">${defs}
<rect width="1000" height="700" fill="url(#teal)"/>
<circle cx="880" cy="90" r="260" fill="#ffffff" opacity="0.06"/>
<circle cx="90" cy="660" r="220" fill="#ffffff" opacity="0.06"/>
<g transform="translate(70 95) scale(0.56)">${squareScale()}</g>
<g transform="translate(600 175)">${waves(0, 0, '#ffffff', 12, 3, 44, 58)}</g>
<g transform="translate(600 175)"><circle r="40" fill="#ffffff"/>${BT(0, 0, 1.3, '#0e7c86', 6)}</g>
<g filter="url(#soft)"><rect x="600" y="330" width="330" height="250" rx="34" fill="#ffffff"/></g>
<line x1="635" y1="530" x2="895" y2="530" stroke="#e3e9ef" stroke-width="4"/>
<line x1="635" y1="450" x2="895" y2="450" stroke="#e3e9ef" stroke-width="4" stroke-dasharray="10 10"/>
<polyline points="640,390 690,415 735,402 780,450 825,468 890,500" fill="none" stroke="#0e9f93" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="890" cy="500" r="15" fill="#0e9f93"/>
</svg>`;

module.exports = {
  app,
  scale: () => driver(squareScale()),
  generic_scale: () => driver(roundScale()),
  person: () => driver(personOnScale()),
};
