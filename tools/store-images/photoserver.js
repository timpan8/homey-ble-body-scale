// Local helper for the ChatGPT photos: serves tools/store-images/photos/*.png to a browser page
// that cleans, crops and scales them on a canvas, and saves the results into the app.
//   node tools/store-images/photoserver.js .   → open http://127.0.0.1:8768/ and run  await run()
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(process.argv[2] || '.');
const PHOTOS = path.join(ROOT, 'tools/store-images/photos');
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(fs.readFileSync(path.join(__dirname, 'photos.html')));
  }
  if (u.pathname.startsWith('/photos/')) {
    const f = path.join(PHOTOS, path.basename(u.pathname));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'image/png' }); return res.end(fs.readFileSync(f));
  }
  if (u.pathname === '/file') { // read back a saved image (for checking)
    const rel = u.searchParams.get('path');
    if (!/^(assets|drivers\/[a-z_]+\/assets)\/images\/(small|large|xlarge)\.(png|jpg)$/.test(rel)) { res.writeHead(400); return res.end(); }
    res.writeHead(200, { 'content-type': rel.endsWith('.jpg') ? 'image/jpeg' : 'image/png' });
    return res.end(fs.readFileSync(path.join(ROOT, rel)));
  }
  if (u.pathname === '/save' && req.method === 'POST') {
    const rel = u.searchParams.get('path');
    if (!/^(assets|drivers\/[a-z_]+\/assets)\/images\/(small|large|xlarge)\.(png|jpg)$/.test(rel)) { res.writeHead(400); return res.end('bad path'); }
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const file = path.join(ROOT, rel); fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.concat(chunks)); res.end(`saved ${Buffer.concat(chunks).length} B`);
    }); return;
  }
  res.writeHead(404); res.end();
}).listen(8768, '127.0.0.1', () => console.log('ready on http://127.0.0.1:8768/'));
