// Build: bundles src/ with esbuild into a single self-contained HTML page (dist/index.html),
// plus PWA manifest, icons and a service worker for "install to home screen" on Android.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const out = 'dist';
const VERSION = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
fs.mkdirSync(out, { recursive: true });

const res = await esbuild.build({
  entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: ['es2020'],
  write: false, legalComments: 'eof', logLevel: 'warning', define: { __APP_VERSION__: JSON.stringify(VERSION) }, // keeps three.js's MIT licence notice
});
let js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync('src/style.css', 'utf8');
const tpl = fs.readFileSync('src/index.html', 'utf8');
const CREDIT = `<!--
  Rocket Pilot v${VERSION} · © 2026 Fairuz Enterprise (TikTok @_fyruz1)
  Ide & konsep: Fairuz · Dibuat bersama Claude (AI dari Anthropic)
  three.js © 2010-2024 three.js authors, MIT License · Oxanium font, SIL Open Font License
-->
`;
const page = (served) => tpl
  .replace('<!DOCTYPE html>\n', () => '<!DOCTYPE html>\n' + CREDIT)
  .replace('/*__CSS__*/', () => css)
  .replace('/*__SERVED__*/false', () => String(served))
  .replace('<script type="module">/*__JS__*/</script>', () => `<script>${js}</script>`);
fs.writeFileSync(path.join(out, 'index.html'), page(true));
fs.writeFileSync(path.join(out, 'rocket-pilot-standalone.html'), page(false));

// ---------- icons (tiny PNG encoder) ----------
function crc32(buf) { let c, crc = ~0; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); }
function png(size, px) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; for (let x = 0; x < size; x++) { const [r, g, b, a] = px(x / size, y / size); const o = y * (size * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const icon = (u, v) => {
  const x = u - 0.5, y = v - 0.5;
  const r = Math.hypot(x, y + 0.9);
  let col = [5, 8, 13];
  if (r < 0.78) { const t = Math.max(0, 1 - (0.78 - r) * 6); col = [Math.round(18 + 30 * t), Math.round(70 + 60 * t), Math.round(140 + 60 * t)]; } // earth limb
  // delta fighter silhouette pointing up
  const inTri = (v > 0.18 && v < 0.74) && Math.abs(x) < (v - 0.18) * 0.62 && !(v > 0.62 && Math.abs(x) < (v - 0.62) * 1.4);
  if (inTri) col = Math.abs(x) < 0.035 && v > 0.3 && v < 0.5 ? [79, 195, 255] : [222, 230, 238];
  if (v > 0.7 && v < 0.82 && Math.abs(x) < 0.05) col = [255, 160, 60];
  return [...col, 255];
};
fs.writeFileSync(path.join(out, 'icon-192.png'), png(192, icon));
fs.writeFileSync(path.join(out, 'icon-512.png'), png(512, icon));
fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
  name: 'Rocket Pilot', short_name: 'Rocket Pilot', start_url: './', display: 'fullscreen', orientation: 'landscape',
  version: VERSION, description: 'Game pertarungan pesawat luar angkasa 3D di orbit Bumi oleh Fairuz Enterprise.',
  background_color: '#05080d', theme_color: '#05080d',
  icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
}, null, 2));
fs.writeFileSync(path.join(out, 'sw.js'), `// network-first cache so the game also opens offline once loaded
const C='rocket-pilot-${VERSION}';
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(['./','index.html','manifest.webmanifest','icon-192.png'])).catch(()=>{}));});
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.pathname.startsWith('/api')||u.pathname.startsWith('/ws'))return;
e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r;}).catch(()=>caches.match(e.request)));});
`);
const kb = (fs.statSync(path.join(out, 'index.html')).size / 1024).toFixed(0);
console.log(`built dist/index.html (${kb} KB), standalone page, icons, manifest, sw.js`);
