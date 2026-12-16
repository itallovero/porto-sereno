// Servidor estático mínimo para testar o build em SUBDIRETÓRIO (simula GitHub Pages: /<repo>/).
// Uso: node tools/serve-sub.mjs [porta=4180] [prefixo=/porto-sereno/] [pasta=dist]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const [port = 4180, prefix = '/porto-sereno/', dir = 'dist'] = process.argv.slice(2);
const root = path.resolve(dir);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (!u.startsWith(prefix)) { res.writeHead(404); return res.end('fora do subdiretório'); }
  let f = path.join(root, u.slice(prefix.length));
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(+port, () => console.log(`http://localhost:${port}${prefix}`));
