// EMPIRE CITY server: static files + WebSocket game server. Render-ready (uses $PORT).
import http from 'http';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import { createStorage } from './server/storage.js';
import { Game, send } from './server/game.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

const MOUNTS = [
  ['/vendor/three/', path.join(__dirname, 'node_modules/three/')],
  ['/shared/', path.join(__dirname, 'shared/')],
  ['/', path.join(__dirname, 'public/')],
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const cache = new Map();

function resolveFile(urlPath) {
  for (const [prefix, dir] of MOUNTS) {
    if (!urlPath.startsWith(prefix)) continue;
    let rel = urlPath.slice(prefix.length) || 'index.html';
    const full = path.normalize(path.join(dir, rel));
    if (!full.startsWith(dir)) return null;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  }
  return null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (url.pathname === '/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ players: game ? game.players.size : 0, max: 8, storage: storage?.kind }));
  }
  let p = decodeURIComponent(url.pathname);
  const file = resolveFile(p);
  if (!file) { res.writeHead(404); return res.end('not found'); }
  const ext = path.extname(file);
  const type = TYPES[ext] || 'application/octet-stream';
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && /text|javascript|json|svg/.test(type);
  const key = file + (gz ? ':gz' : '');
  let entry = cache.get(key);
  const mtime = fs.statSync(file).mtimeMs;
  if (!entry || entry.mtime !== mtime) {
    let buf = fs.readFileSync(file);
    if (gz) buf = zlib.gzipSync(buf, { level: 7 });
    entry = { buf, mtime };
    cache.set(key, entry);
  }
  const headers = { 'content-type': type, 'cache-control': file.includes('node_modules') ? 'public, max-age=86400' : 'no-cache' };
  if (gz) headers['content-encoding'] = 'gzip';
  res.writeHead(200, headers);
  res.end(entry.buf);
});

let storage, game;
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

wss.on('connection', (ws) => {
  let player = null, joining = false;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', async (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (!player) {
      if (msg.t === 'join' && !joining) {
        joining = true;
        player = await game.join(ws, msg);
        joining = false;
      }
      return;
    }
    try { game.handle(player, msg); } catch (e) { console.error('[handle]', msg.t, e); }
  });
  ws.on('close', () => { if (player) game.leave(player); });
  ws.on('error', () => {});
});

// keep connections alive through proxies
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; try { ws.ping(); } catch {}
  }
}, 20000).unref();

async function main() {
  storage = await createStorage();
  game = new Game(storage);
  let last = performance.now();
  setInterval(() => {
    const t = performance.now();
    const dt = Math.min(0.1, (t - last) / 1000); last = t;
    try { game.tick(dt); } catch (e) { console.error('[tick]', e); }
  }, 1000 / 30);
  server.listen(PORT, () => console.log(`EMPIRE CITY running on http://localhost:${PORT}`));
}

const shutdown = async () => { try { await game?.shutdown(); } catch {} process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
main();
export { send };
