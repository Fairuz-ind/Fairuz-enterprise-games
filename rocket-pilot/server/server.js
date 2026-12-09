// Rocket Pilot LAN server (zero dependencies).
// - Serves the game to phones/PCs on the same Wi-Fi (http :8080, https :8443 when a cert can be made).
// - WebSocket relay at /ws: rooms with codes; the HOST player's device is the match authority,
//   this server only forwards messages (GDD §6). No internet connection is needed.
// - LAN discovery: servers announce their rooms to each other over UDP broadcast.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dir, '..', 'dist');
const PORT = +(process.env.PORT || 8080);
const HTTPS_PORT = +(process.env.HTTPS_PORT || 8443);
const DISCOVERY_PORT = +(process.env.DISCOVERY_PORT || 47777);
const NO_HTTPS = process.argv.includes('--no-https') || process.env.NO_HTTPS === '1';
const MAX_ROOM = 20;

// ------------------------------------------------------------ network info
function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family === 'IPv4' && !a.internal) out.push({ ip: a.address, mask: a.netmask });
  }
  return out;
}
function broadcastAddr({ ip, mask }) {
  const i = ip.split('.').map(Number), m = mask.split('.').map(Number);
  return i.map((v, k) => (v & m[k]) | (~m[k] & 255)).join('.');
}
const IPS = lanIPs();
const MAIN_IP = IPS[0]?.ip || '127.0.0.1';

// ------------------------------------------------------------ static files
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(req, res) {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.resolve(ROOT, '.' + p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found — run "npm run build" first'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}
function json(res, obj) {
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function handler(secure) {
  return (req, res) => {
    const url = req.url || '/';
    if (url.startsWith('/api/ping')) return json(res, { app: 'rocket-pilot', addr: `${MAIN_IP}:${secure ? HTTPS_PORT : PORT}` });
    if (url.startsWith('/api/rooms')) {
      const local = [...rooms.values()].map(r => roomInfo(r, null));
      if (url.includes('local=1')) return json(res, { rooms: local });
      const remote = [];
      for (const [ip, peer] of peers) for (const r of peer.rooms) remote.push({ ...r, server: `${ip}:${secure ? peer.https || peer.port : peer.port}` });
      return json(res, { rooms: [...local, ...remote] });
    }
    serveStatic(req, res);
  };
}

// ------------------------------------------------------------ minimal WebSocket
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function wsAccept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.url || '').split('?')[0] !== '/ws') { socket.destroy(); return null; }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const ws = { socket, buf: Buffer.alloc(0), frag: [], open: true, onmessage: null, onclose: null };
  ws.send = (str) => {
    if (!ws.open) return;
    const data = Buffer.from(str);
    const len = data.length;
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
    head[0] = 0x81;
    socket.write(Buffer.concat([head, data]));
  };
  ws.sendRaw = (opcode, data = Buffer.alloc(0)) => { if (!ws.open) return; const h = Buffer.from([0x80 | opcode, data.length]); socket.write(Buffer.concat([h, data])); };
  const close = () => { if (!ws.open) return; ws.open = false; try { socket.end(); } catch (e) {} ws.onclose?.(); };
  ws.close = close;
  ws.kill = () => { try { socket.destroy(); } catch (e) {} close(); };
  socket.on('data', chunk => {
    ws.buf = Buffer.concat([ws.buf, chunk]);
    while (ws.buf.length >= 2) {
      const b0 = ws.buf[0], b1 = ws.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (ws.buf.length < 4) return; len = ws.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (ws.buf.length < 10) return; len = Number(ws.buf.readBigUInt64BE(2)); off = 10; }
      if (len > 4 * 1024 * 1024) return close();
      const need = off + (masked ? 4 : 0) + len;
      if (ws.buf.length < need) return;
      let payload = ws.buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) { const m = ws.buf.subarray(off, off + 4); payload = Buffer.from(payload); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3]; }
      ws.buf = ws.buf.subarray(need);
      if (op === 8) { ws.sendRaw(8); return close(); }
      if (op === 9) { ws.sendRaw(10, payload); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 2 || op === 0) {
        ws.frag.push(Buffer.from(payload));
        if (fin) { const msg = Buffer.concat(ws.frag).toString('utf8'); ws.frag = []; try { ws.onmessage?.(msg); } catch (e) { console.warn('ws handler error', e); } }
      }
    }
  });
  socket.on('close', close);
  socket.on('error', close);
  return ws;
}

// ------------------------------------------------------------ rooms / relay
const rooms = new Map();
let nextClient = 1;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() { let c; do { c = Array.from({ length: 4 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join(''); } while (rooms.has(c)); return c; }
function roomInfo(r) { return { code: r.code, name: r.name, mode: r.info.mode || 'ffa', phase: r.info.phase || 'lobby', players: r.info.players || (1 + r.peers.size), max: r.info.max || MAX_ROOM }; }

// Browsers ping every 2 s; a connection that goes silent (crashed tab, phone off Wi-Fi) is dropped
// so its room or seat does not linger.
const IDLE_MS = 20000;
const conns = new Set();
setInterval(() => {
  const now = Date.now();
  for (const c of conns) if (now - c.last > IDLE_MS) { log(`${c.id} timed out`); c.ws.kill(); }
}, 4000).unref();

function onConnection(ws) {
  const me = { id: 'c' + (nextClient++), ws, room: null, host: false, name: '', last: Date.now() };
  conns.add(me);
  const send = o => ws.send(JSON.stringify(o));
  ws.onmessage = raw => {
    me.last = Date.now();
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    const r = me.room;
    switch (m.t) {
      case 'ping': return send({ t: 'pong', ts: m.ts });
      case 'list': return send({ t: 'rooms', rooms: [...rooms.values()].map(roomInfo) });
      case 'create': {
        if (me.room) return send({ t: 'error', msg: 'already in a room' });
        const code = newCode();
        const room = { code, name: String(m.name || 'Room').slice(0, 32), host: me, peers: new Map(), info: Object.assign({ phase: 'lobby' }, m.info || {}) };
        rooms.set(code, room); me.room = room; me.host = true;
        log(`room ${code} created by ${me.id}`);
        return send({ t: 'created', code, id: me.id });
      }
      case 'join': {
        const room = rooms.get(String(m.code || '').toUpperCase());
        if (!room) return send({ t: 'error', msg: 'room not found' });
        if (room.info.phase && room.info.phase !== 'lobby') return send({ t: 'error', msg: 'match already in progress' });
        if (room.peers.size + 1 >= (room.info.max || MAX_ROOM)) return send({ t: 'error', msg: 'room is full' });
        me.room = room; me.name = String(m.name || '').slice(0, 16);
        room.peers.set(me.id, me);
        room.host.ws.send(JSON.stringify({ t: 'join', id: me.id, name: me.name }));
        log(`${me.id} (${me.name}) joined ${room.code}`);
        return send({ t: 'joined', code: room.code, id: me.id, mode: room.info.mode, host: room.host.id });
      }
      case 'info': if (r && me.host) Object.assign(r.info, m.info || {}); return;
      case 'h': // client -> host
        if (r && !me.host) r.host.ws.send(JSON.stringify({ t: 'p', from: me.id, d: m.d }));
        return;
      case 'b': { // host -> clients
        if (!r || !me.host) return;
        const out = JSON.stringify({ t: 'm', d: m.d });
        if (m.to) { r.peers.get(m.to)?.ws.send(out); return; }
        for (const p of r.peers.values()) if (p.id !== m.ex) p.ws.send(out);
        return;
      }
    }
  };
  ws.onclose = () => {
    conns.delete(me);
    const r = me.room;
    if (!r) return;
    if (me.host) {
      for (const p of r.peers.values()) { p.ws.send(JSON.stringify({ t: 'hostleft' })); p.room = null; }
      rooms.delete(r.code);
      log(`room ${r.code} closed (host left)`);
    } else {
      r.peers.delete(me.id);
      r.host.ws.send(JSON.stringify({ t: 'leave', id: me.id }));
      log(`${me.id} left ${r.code}`);
    }
  };
}

// ------------------------------------------------------------ LAN discovery (UDP broadcast)
const peers = new Map();
function startDiscovery(httpsOn) {
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('error', e => { log('discovery disabled: ' + e.message); try { sock.close(); } catch (er) {} });
  sock.on('message', (buf, rinfo) => {
    if (IPS.some(a => a.ip === rinfo.address)) return;
    try {
      const m = JSON.parse(buf.toString());
      if (m.app !== 'rocket-pilot') return;
      peers.set(rinfo.address, { port: m.port, https: m.https, rooms: Array.isArray(m.rooms) ? m.rooms.slice(0, 50) : [], at: Date.now() });
    } catch (e) { /* ignore */ }
  });
  sock.bind(DISCOVERY_PORT, () => {
    try { sock.setBroadcast(true); } catch (e) {}
    setInterval(() => {
      const msg = Buffer.from(JSON.stringify({ app: 'rocket-pilot', port: PORT, https: httpsOn ? HTTPS_PORT : null, rooms: [...rooms.values()].map(roomInfo) }));
      const targets = new Set(['255.255.255.255', ...IPS.map(broadcastAddr)]);
      for (const t of targets) sock.send(msg, DISCOVERY_PORT, t, () => {});
      const now = Date.now();
      for (const [ip, p] of peers) if (now - p.at > 7000) peers.delete(ip);
    }, 2000);
  });
}

// ------------------------------------------------------------ HTTPS certificate (needed for gyroscope on Android Chrome over LAN)
function ensureCert() {
  const dir = path.join(__dir, 'cert');
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  if (fs.existsSync(key) && fs.existsSync(cert)) return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const san = ['DNS:localhost', 'IP:127.0.0.1', ...IPS.map(a => 'IP:' + a.ip)].join(',');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '825', '-subj', '/CN=Rocket Pilot LAN', '-addext', 'subjectAltName=' + san], { stdio: 'ignore' });
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  } catch (e) { return null; }
}

function log(s) { console.log(new Date().toLocaleTimeString(), s); }

// ------------------------------------------------------------ start
const httpServer = http.createServer(handler(false));
httpServer.on('upgrade', (req, socket) => { const ws = wsAccept(req, socket); if (ws) onConnection(ws); });
httpServer.listen(PORT, '0.0.0.0', () => {
  let httpsOn = false;
  if (!NO_HTTPS) {
    const c = ensureCert();
    if (c) {
      const s = https.createServer(c, handler(true));
      s.on('upgrade', (req, socket) => { const ws = wsAccept(req, socket); if (ws) onConnection(ws); });
      s.listen(HTTPS_PORT, '0.0.0.0');
      httpsOn = true;
    }
  }
  startDiscovery(httpsOn);
  console.log('\n  ROCKET PILOT — server Wi-Fi siap / Wi-Fi server ready\n');
  console.log(`  Di komputer ini:        http://localhost:${PORT}`);
  for (const a of IPS) {
    console.log(`  HP/PC lain (Wi-Fi sama): http://${a.ip}:${PORT}`);
    console.log(`  Di APK Rocket Pilot:     Multiplayer → ketik ${a.ip} → Connect`);
    if (httpsOn) console.log(`  (gyroscope di Chrome Android: https://${a.ip}:${HTTPS_PORT}, terima peringatan sertifikat sekali)`);
  }
  if (!fs.existsSync(path.join(ROOT, 'index.html'))) console.log('\n  dist/ masih kosong — jalankan "npm run build" dulu.');
  console.log('\n  Satu pemain menekan Create Room, yang lain memilih room itu (atau mengetik kodenya). Biarkan jendela ini terbuka.\n');
});
