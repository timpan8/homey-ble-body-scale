// Local helper: serves the artwork SVGs and saves PNGs POSTed by the browser into the app repo.
const http = require('http'); const fs = require('fs'); const path = require('path');
const art = require('./art');
const OUT = process.argv[2];
const JOBS = [
  ['app', 'assets/images', [['small', 250, 175], ['large', 500, 350], ['xlarge', 1000, 700]]],
  ...['scale', 'generic_scale', 'person'].map((d) => [d, `drivers/${d}/assets/images`, [['small', 75, 75], ['large', 500, 500], ['xlarge', 1000, 1000]]]),
];
const page = `<!doctype html><html><body><pre id="log"></pre><script>
const JOBS = ${JSON.stringify(JOBS)};
async function run() {
  const log = (t) => { document.getElementById('log').textContent += t + String.fromCharCode(10); };
  for (const [name, dir, sizes] of JOBS) {
    const img = new Image(); img.src = '/svg/' + name + '.svg'; await img.decode();
    for (const [size, w, h] of sizes) {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      const res = await fetch('/save?path=' + encodeURIComponent(dir + '/' + size + '.png'), { method: 'POST', body: blob });
      log(dir + '/' + size + '.png ' + w + 'x' + h + ' ' + (await res.text()));
    }
  }
  return document.getElementById('log').textContent;
}
window.run = run;
</script></body></html>`;
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(page); }
  if (u.pathname.startsWith('/svg/')) { const n = path.basename(u.pathname, '.svg'); res.writeHead(200, { 'content-type': 'image/svg+xml' }); return res.end(art[n]()); }
  if (u.pathname === '/save' && req.method === 'POST') {
    const rel = u.searchParams.get('path');
    if (!/^(assets|drivers\/[a-z_]+\/assets)\/images\/(small|large|xlarge)\.png$/.test(rel)) { res.writeHead(400); return res.end('bad path'); }
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const file = path.join(OUT, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat(chunks));
      res.end('saved ' + Buffer.concat(chunks).length + ' B');
    }); return;
  }
  res.writeHead(404); res.end();
}).listen(8767, '127.0.0.1', () => console.log('ready'));
