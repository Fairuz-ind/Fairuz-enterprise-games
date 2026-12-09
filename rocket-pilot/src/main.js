// Rocket Pilot — app bootstrap, render loop and session management (offline, LAN host, LAN client, menu demo).
import * as THREE from 'three';
import { CFG, MODES, defaultRules } from './config.js';
import { S, saveSettings } from './settings.js';
import { World } from './world.js';
import { FX } from './fx.js';
import { HUD } from './hud.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { MatchHost } from './host.js';
import { GameClient } from './client.js';
import { Relay, HostLink, ClientLink, relayUrlFor, normServer, serverBase } from './net.js';
import { audio } from './audio.js';

class App {
  constructor() {
    this.canvas = document.getElementById('c');
    const q = CFG.quality[S.graphics] || CFG.quality.medium;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: S.graphics === 'high', powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    if (q.shadows) { this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap; }
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#02040a');
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.5, CFG.world.renderFar);
    this.camera.position.set(900, 200, 900);
    this.world = new World(this.scene, S.graphics);
    this.fx = new FX(this.scene, q);
    const layer = document.getElementById('layer');
    this.hud = new HUD(layer);
    this.input = new Input(this.canvas, layer);
    this.ui = new UI(this, layer);
    this.session = null; this.paused = false; this.fps = 60; this.last = performance.now() / 1000;
    this.bindActions();
    this.applyGraphics();
    addEventListener('resize', () => this.resize());
    this.resize();
    const unlock = () => { audio.init(); };
    addEventListener('pointerdown', unlock, { capture: true });
    addEventListener('keydown', unlock, { capture: true });
    this.startDemo();
    this.ui.mainMenu();
    this.hideBoot();
    requestAnimationFrame(t => this.frame(t));
    this.registerSW();
  }

  // the studio credit stays up for a moment (tap to skip), then fades into the menu
  hideBoot() {
    const b = document.getElementById('boot');
    if (!b) return;
    const out = () => { if (b.classList.contains('out')) return; b.classList.add('out'); setTimeout(() => b.remove(), 600); };
    b.addEventListener('pointerdown', out);
    setTimeout(out, Math.max(0, 1600 - performance.now()));
  }
  registerSW() {
    try {
      if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && window.top === window && window.RP_SERVED) navigator.serviceWorker.register('sw.js').catch(() => {});
    } catch (e) { /* not allowed here */ }
  }

  applyGraphics() {
    const q = CFG.quality[S.graphics] || CFG.quality.medium;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.fx.setBudget(q);
    this.resize();
  }
  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.fx.setScale(innerHeight, this.camera.fov);
  }

  bindActions() {
    const I = this.input, c = () => this.session && !this.session.demo ? this.session.client : null;
    I.on('camera', () => c()?.toggleCamera());
    I.on('assist', () => this.cycleAssist());
    I.on('cycleWeapon', () => c()?.cycleWeapon());
    I.on('cycleTarget', () => c()?.cycleTarget());
    I.on('calibrate', () => this.ui.toast(I.calibrate() ? 'Gyro centre calibrated' : 'No gyroscope data'));
    I.on('dock', () => c()?.sendHost({ k: 'dock' }));
    I.on('pause', () => {
      const cl = c(); if (!cl) return;
      if (this.ui.isOpen('pause')) { this.ui.hidePanel('pause'); this.paused = false; }
      else if (this.ui.isOpen('score')) this.ui.hidePanel('score');
      else this.ui.pause(cl);
    });
    I.on('scoreboard', down => { const cl = c(); if (!cl) return; if (down) this.ui.scoreboard(cl); else this.ui.hidePanel('score'); });
    const $ = id => document.getElementById(id);
    $('hbPause').onclick = () => { const cl = c(); if (cl) this.ui.pause(cl); };
    $('hbCam').onclick = () => c()?.toggleCamera();
    $('hbFA').onclick = () => this.cycleAssist();
    $('hbScore').onclick = () => { const cl = c(); if (!cl) return; if (this.ui.isOpen('score')) this.ui.hidePanel('score'); else this.ui.scoreboard(cl); };
    $('hbGyro').onclick = async () => {
      if (S.controls.gyro) { S.controls.gyro = false; I.disableGyro(); this.ui.toast('Gyroscope OFF'); }
      else {
        const r = await I.enableGyro(true);
        if (r !== 'ok') { this.ui.toast(r === 'unsupported' ? 'Gyroscope not available here' : 'Gyroscope permission denied'); return; }
        S.controls.gyro = true; S.controls.calib = null; // recentre on the current hold
        this.ui.toast(location.protocol === 'https:' || location.hostname === 'localhost' ? 'Gyroscope ON · centred' : 'Gyroscope ON · Android needs the https:// address');
      }
      saveSettings(); this.syncTouchTop();
    };
    $('hbCal').onclick = () => this.ui.toast(I.calibrate() ? 'Gyro centre calibrated' : 'No gyroscope data');
    this.syncTouchTop();
  }
  syncTouchTop() {
    const g = document.getElementById('hbGyro'), cal = document.getElementById('hbCal');
    if (!g) return;
    g.classList.toggle('on', !!S.controls.gyro);
    document.getElementById('hbGyroV').textContent = S.controls.gyro ? 'ON' : 'OFF';
    cal.classList.toggle('hide', !S.controls.gyro);
  }
  cycleAssist() {
    const order = ['full', 'partial', 'manual'];
    S.assist.mode = order[(order.indexOf(S.assist.mode) + 1) % order.length];
    saveSettings();
    this.ui.toast('Flight Assist: ' + S.assist.mode.toUpperCase());
  }
  requestFullscreen() {
    if (!this.input.isTouch) return;
    try {
      const el = document.documentElement;
      const p = el.requestFullscreen?.({ navigationUI: 'hide' });
      p?.then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
    } catch (e) { /* not allowed */ }
  }

  // ------------------------------------------------------------------ sessions
  endSession() {
    const s = this.session;
    if (!s) return;
    clearInterval(s.infoTimer);
    s.client?.dispose();
    this.session = null;
    this.paused = false;
    this.hud.show(false);
    this.input.setEnabled(false);
    this.ui.hideAllOverlays();
  }
  startDemo() {
    this.endSession();
    const link = new HostLink(null, 'spec');
    const host = new MatchHost({ link, world: this.world, mode: 'demo', rules: { bots: 8, difficulty: 1 } });
    const client = new GameClient(this, { link: new ClientLink(null, host, 'spec'), localId: 'spec', isHost: true, mode: 'demo', rules: host.rules, spectatorOnly: true });
    this.session = { host, hostLink: link, client, demo: true };
    host.clock = 400 + Math.random() * 400;
    host.startMatch();
    audio.music('menu');
  }
  startOffline(mode, rules) {
    this.requestFullscreen();
    this.endSession();
    this.lastOffline = { mode, rules };
    const link = new HostLink(null, 'local');
    const host = new MatchHost({ link, world: this.world, mode, rules });
    host.clock = this.world.time || 0;
    host.addPlayer({ id: 'local', name: S.name, shipType: S.ship, color: S.color, loadout: S.loadout });
    const client = new GameClient(this, { link: new ClientLink(null, host, 'local'), localId: 'local', isHost: true, mode, rules: host.rules });
    this.session = { host, hostLink: link, client, offline: true };
    this.ui.readyLocal = false;
    host.startMatch();
    audio.music('menu');
  }
  restartOffline() { if (this.lastOffline) this.startOffline(this.lastOffline.mode, this.lastOffline.rules); }

  // ---- game server on the Wi-Fi. this.server: null = the page itself came from the server,
  // "ip:port" = a server typed by the player (APK, standalone page), undefined = none found.
  async ping(hostPort) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const to = setTimeout(() => ctl?.abort(), 2500);
    try {
      const r = await fetch(serverBase(hostPort) + 'api/ping', { cache: 'no-store', signal: ctl?.signal });
      const j = r.ok ? await r.json() : null;
      return j && j.app === 'rocket-pilot' ? j : null;
    } catch (e) { return null; } finally { clearTimeout(to); }
  }
  async findServer() {
    if (/^https?:$/.test(location.protocol)) {
      const j = await this.ping(null);
      if (j) { this.server = null; this.serverAddr = j.addr || location.host; return true; }
    }
    if (S.lastIp) {
      const hp = normServer(S.lastIp), j = hp && await this.ping(hp);
      if (j) { this.server = hp; this.serverAddr = hp; return true; }
    }
    this.server = undefined; this.serverAddr = '';
    return false;
  }
  async connectServer(addr) {
    const hp = normServer(addr);
    if (!hp) return false;
    const j = await this.ping(hp);
    if (!j) return false;
    this.server = hp; this.serverAddr = hp;
    S.lastIp = hp; saveSettings();
    return true;
  }
  // Rocket Pilot APK: the phone itself can run the server (LanServer.java) and find rooms on the Wi-Fi/hotspot.
  get native() { return typeof window.FEAndroid !== 'undefined' && typeof window.FEAndroid.lanRooms === 'function'; }
  nativeCall(fn) { try { return JSON.parse(window.FEAndroid[fn]()); } catch (e) { return null; } }
  phoneMode() { return this.server === undefined && this.native; }
  async discoverRooms() {
    if (this.phoneMode()) return this.nativeCall('lanRooms') || [];
    try { const r = await fetch(serverBase(this.server) + 'api/rooms', { cache: 'no-store' }); return (await r.json()).rooms || []; } catch (e) { return []; }
  }
  // starts the server inside this phone; returns "127.0.0.1:port" for our own connection
  startPhoneServer() {
    const st = this.nativeCall('lanHost');
    if (!st || !st.ok) throw new Error('phone server failed');
    if (!st.ips?.length) { this.nativeCall('lanStop'); throw new Error('no wifi'); }
    this.serverAddr = st.ips[0] + (st.port !== 8080 ? ':' + st.port : '');
    return '127.0.0.1:' + st.port;
  }

  async hostRoom(mode, rules) {
    let server = this.server, phoneServer = false;
    if (this.phoneMode()) { server = this.startPhoneServer(); phoneServer = true; }
    const relay = new Relay(relayUrlFor(server));
    try { await relay.connect(); } catch (e) { if (phoneServer) this.nativeCall('lanStop'); throw e; }
    const res = await relay.request({ t: 'create', name: `${S.name}'s room`, info: { mode, max: CFG.match.maxPlayers } }, ['created', 'error']).catch(e => { relay.close(); if (phoneServer) this.nativeCall('lanStop'); throw e; });
    this.requestFullscreen();
    this.endSession();
    this.roomCode = res.code;
    const myId = res.id;
    const link = new HostLink(relay, myId);
    const host = new MatchHost({ link, world: this.world, mode, rules, roomName: `${S.name}'s room` });
    host.clock = this.world.time || 0;
    host.addPlayer({ id: myId, name: S.name, shipType: S.ship, color: S.color, loadout: S.loadout });
    host.players.get(myId).ready = true;
    const client = new GameClient(this, { link: new ClientLink(relay, host, myId), localId: myId, isHost: true, mode, rules: host.rules });
    relay.on('p', m => this.session?.host?.inbox.push([m.from, m.d]));
    relay.on('leave', m => this.session?.host?.removePlayer(m.id));
    relay.on('close', () => this.connectionLost());
    this.session = { host, hostLink: link, client, relay, myId, online: true, phoneServer };
    this.session.infoTimer = setInterval(() => { const h = this.session?.host; if (h) relay.send({ t: 'info', info: { mode: h.mode, phase: h.phase, players: [...h.players.values()].filter(p => !p.isBot).length, max: CFG.match.maxPlayers } }); }, 1500);
    this.ui.lobby(client);
    audio.music('menu');
  }
  startHostedMatch() {
    const s = this.session; if (!s?.host) return;
    this.ui.clearScreen();
    this.ui.readyLocal = false;
    s.host.startMatch();
  }
  hostBackToLobby() {
    const s = this.session; if (!s?.host || !s.relay) return;
    const old = s.host;
    const host = new MatchHost({ link: s.hostLink, world: this.world, mode: old.mode, rules: old.rules, roomName: old.roomName });
    host.clock = old.clock;
    for (const p of [...old.players.values()].filter(p => !p.isBot && p.status !== 'disconnected').sort((a, b) => a.seq - b.seq)) {
      const np = host.addPlayer({ id: p.id, name: p.name, shipType: p.shipType, color: p.chosenColor, loadout: p.loadout });
      if (np && p.id === s.myId) np.ready = true;
    }
    s.hostLink.localQ = [];
    s.hostLink.sendRemote({ k: 'phase', ph: 'lobby', mode: host.mode, rules: host.rules });
    s.client.dispose();
    s.host = host;
    s.client = new GameClient(this, { link: new ClientLink(s.relay, host, s.myId), localId: s.myId, isHost: true, mode: host.mode, rules: host.rules });
    this.hud.show(false); this.input.setEnabled(false);
    this.ui.hideAllOverlays();
    this.ui.lobby(s.client);
  }
  async joinRoom(code, server) {
    const relay = new Relay(relayUrlFor(server || this.server));
    await relay.connect();
    const res = await relay.request({ t: 'join', code, name: S.name }, ['joined', 'error']).catch(e => { relay.close(); throw e; });
    this.requestFullscreen();
    this.endSession();
    this.roomCode = code;
    const myId = res.id;
    const client = new GameClient(this, { link: new ClientLink(relay, null, myId), localId: myId, isHost: false, mode: res.mode || 'ffa', rules: defaultRules() });
    relay.on('m', m => this.session?.client?.inbox.push(m.d));
    relay.on('hostleft', () => this.hostLeft());
    relay.on('close', () => this.connectionLost());
    this.session = { client, relay, myId, online: true };
    client.sendHost({ k: 'hello', name: S.name, shipType: S.ship, color: S.color, loadout: S.loadout });
    this.ui.lobby(client);
    audio.music('menu');
  }
  backToLobby() {
    const s = this.session; if (!s || s.host || !s.relay) return;
    s.client.dispose();
    s.client = new GameClient(this, { link: new ClientLink(s.relay, null, s.myId), localId: s.myId, isHost: false, mode: s.client.mode, rules: s.client.rules });
    this.hud.show(false); this.input.setEnabled(false);
    this.ui.hideAllOverlays();
    this.ui.lobby(s.client);
  }
  leaveSession() {
    const s = this.session;
    if (s?.relay) { if (!s.host) s.client.sendHost({ k: 'leave' }); s.relay.close(); }
    if (s?.phoneServer) this.nativeCall('lanStop');
    this.endSession();
    this.startDemo();
    this.ui.mainMenu();
  }
  connectionLost() { if (!this.session?.relay) return; this.ui.toast('Connection to the LAN host was lost', 3500); this.leaveSession(); }
  hostLeft() { this.ui.toast('Host left — match ended', 3500); this.leaveSession(); }
  onRejected(reason) { this.ui.toast('Cannot join: ' + reason, 3500); this.leaveSession(); }
  onMatchEnd(client, res) {
    this.hud.show(false); this.input.setEnabled(false);
    audio.music('menu'); audio.silenceTones(); audio.engine(false);
    this.ui.results(client, res);
  }

  // ------------------------------------------------------------------ loop
  frame(t) {
    requestAnimationFrame(tt => this.frame(tt));
    const now = t / 1000;
    let dt = now - this.last; this.last = now;
    if (!(dt > 0)) dt = 1 / 60;
    this.fps += ((1 / dt) - this.fps) * 0.05;
    dt = Math.min(dt, 0.05);
    const s = this.session;
    if (s && !this.paused) {
      try {
        s.client.update(dt);
        if (s.host) {
          s.host.update(dt);
          const q = s.hostLink.localQ;
          if (q.length) { for (const m of q) s.client.inbox.push(m); s.hostLink.localQ = []; }
        }
      } catch (e) { console.error(e); }
    }
    document.body.classList.toggle('inflight', !!(s && !s.demo && s.client.status === 'active'));
    this.renderer.render(this.scene, this.camera);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  try { window.app = new App(); }
  catch (e) {
    console.error(e);
    const b = document.getElementById('boot');
    if (b) b.innerHTML = `<div class="boot-err">Rocket Pilot could not start: ${String(e.message || e)}<br>WebGL is required.</div>`;
  }
});
