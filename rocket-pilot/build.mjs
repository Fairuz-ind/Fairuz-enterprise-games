// Build: bundles src/ with esbuild into a single self-contained HTML page (dist/index.html),
// plus PWA manifest, icons and a service worker for "install to home screen" on Android.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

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

// ---------- icons: drawn in src/icon.svg, rendered to PNG in src/icons/ ----------
for (const n of ['icon-192.png', 'icon-512.png']) fs.copyFileSync(path.join('src/icons', n), path.join(out, n));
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
