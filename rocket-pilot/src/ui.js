// Menus & overlays (GDD §16): Main Menu, Play, Multiplayer (Create/Join/LAN discovery/IP), Lobby,
// Hangar (Fleet Selection, Maintenance, Configuration, Launch Control, Control Room, Observation Deck),
// Spacecraft gallery, Settings, player intro, spectator, pause, scoreboard and results.
import { CFG, MODES, defaultRules, loadoutWeight, loadoutStats } from './config.js';
import { S, saveSettings, HUD_PRESETS, applyHudPreset } from './settings.js';
import { SHIPS } from './ships.js';
import { audio } from './audio.js';
import { esc, fmtTime, clamp } from './util.js';

// set by build.mjs from package.json ("1.0.0" shows as "1.0")
const VERSION = (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev').replace(/\.0$/, '');
const COLORS = ['#3fa9ff', '#ff4a4a', '#ffd23f', '#3ddc84', '#c17bff', '#ff8a3d', '#3de0e0', '#ff5fb0', '#e8edf2', '#9ccc3d'];
const STATUS_LABEL = { lobby: 'In Lobby', in_station: 'In Station', active: 'Active', eliminated: 'Eliminated', respawning: 'Respawning', out: 'Spectating (out)', disconnected: 'Disconnected' };
// server/relay errors in plain words
const NET_ERRORS = {
  'room not found': 'No room with that code. Check the code and try again.',
  'match already in progress': 'That room is already playing. Join when the match ends.',
  'room is full': 'That room is full.',
  'timeout': 'The server did not answer. Check that you are on the same Wi‑Fi.',
  'connect failed': 'Could not reach the server. Check that you are on the same Wi‑Fi.',
  'no wifi': 'Turn on Wi‑Fi or your hotspot first, then tap Create Room again.',
  'phone server failed': 'This phone could not start a room. Close other games using the network and try again.',
};
const netError = e => NET_ERRORS[String(e?.message || e)] || String(e?.message || e);
const sel = (opts, v) => opts.map(([val, lab]) => `<option value="${val}" ${String(val) === String(v) ? 'selected' : ''}>${lab}</option>`).join('');

export class UI {
  constructor(app, root) {
    this.app = app; this.root = root;
    this.screenEl = document.createElement('div'); this.screenEl.id = 'screen';
    this.overlay = document.createElement('div'); this.overlay.id = 'overlay';
    this.toastEl = document.createElement('div'); this.toastEl.id = 'toast';
    this.bannerEl = document.createElement('div'); this.bannerEl.id = 'banner';
    root.append(this.screenEl, this.overlay, this.toastEl, this.bannerEl);
    this.view = null; this.previewShip = null; this.showroomActive = false; this.observation = false;
    this.panels = {};
    this.hangarTab = 'fleet';
    root.addEventListener('click', e => { if (e.target.closest('button')) { audio.init(); audio.ui(e.target.closest('.back') ? 'back' : 'click'); } }, true);
  }

  // ------------------------------------------------------------------ helpers
  screen(name, html, bind) {
    this.view = name;
    this.screenEl.innerHTML = html;
    this.screenEl.className = 'scr-' + name;
    this.screenEl.style.display = html ? 'flex' : 'none';
    this.showroomActive = ['hangarMenu', 'spacecraft'].includes(name);
    if (name !== 'spacecraft') this.previewShip = null;
    bind?.(this.screenEl);
  }
  clearScreen() { this.screen(null, ''); }
  $(id) { return this.root.querySelector('#' + id); }
  panel(id, html, cls = '') {
    let el = this.panels[id];
    if (!el) { el = document.createElement('div'); el.id = 'pn-' + id; this.overlay.appendChild(el); this.panels[id] = el; }
    el.className = 'panel ' + cls;
    el.innerHTML = html;
    el.style.display = '';
    return el;
  }
  hidePanel(id) { if (this.panels[id]) this.panels[id].style.display = 'none'; }
  isOpen(id) { return this.panels[id] && this.panels[id].style.display !== 'none'; }
  toast(t, ms = 1600) { this.toastEl.textContent = t; this.toastEl.className = 'show'; clearTimeout(this._tt); this._tt = setTimeout(() => this.toastEl.className = '', ms); }
  banner(t) { this.bannerEl.textContent = t; this.bannerEl.className = ''; void this.bannerEl.offsetWidth; this.bannerEl.className = 'show'; }

  // ------------------------------------------------------------------ main menu
  mainMenu() {
    this.app.hud.show(false);
    this.screen('main', `
      <div class="menu-left">
        <div class="logo"><span class="l1">ROCKET</span><span class="l2">PILOT</span></div>
        <div class="tagline">Orbital PVP flight combat · 6DOF · LAN</div>
        <nav class="mainnav">
          <button id="mPlay" class="nav primary">Play</button>
          <button id="mMulti" class="nav">Multiplayer</button>
          <button id="mHangar" class="nav">Hangar</button>
          <button id="mShips" class="nav">Spacecraft</button>
          <button id="mSettings" class="nav">Settings</button>
          <button id="mCredits" class="nav">Credits</button>
          <button id="mExit" class="nav back">Exit</button>
        </nav>
        <div class="credit-line"><span>DIKEMBANGKAN OLEH</span><b>FAIRUZ ENTERPRISE</b><small>© 2026 · Rocket Pilot v${VERSION}</small></div>
        <div class="foot">Pilot <b>${esc(S.name)}</b> · ${esc(SHIPS[S.ship].name)}</div>
      </div>`, el => {
      el.querySelector('#mPlay').onclick = () => this.playMenu();
      el.querySelector('#mMulti').onclick = () => this.multiMenu();
      el.querySelector('#mHangar').onclick = () => this.hangarMenu();
      el.querySelector('#mShips').onclick = () => this.spacecraft();
      el.querySelector('#mSettings').onclick = () => this.settings(() => this.mainMenu());
      el.querySelector('#mCredits').onclick = () => this.credits();
      el.querySelector('#mExit').onclick = () => this.exitDialog();
    });
  }
  credits() {
    const rows = [
      ['Ide, konsep & desain game', 'Fairuz'],
      ['Produksi', 'Fairuz Enterprise'],
      ['Pemrograman, model 3D & efek', 'Dibuat bersama Claude (AI dari Anthropic)'],
      ['Musik & efek suara', 'Disintesis langsung dengan Web Audio'],
      ['Huruf', 'Oxanium · Google Fonts, SIL Open Font License'],
      ['Teknologi', 'three.js (© 2010-2024 three.js authors, MIT License) · WebGL · Web Audio · Node.js'],
      ['Ikuti', 'TikTok @_fyruz1'],
    ];
    this.screen('credits', `
      <div class="credits">
        <button id="crBack" class="btn back">‹ Back</button>
        <div class="cr-roll">
          <div class="cr-brand">FAIRUZ ENTERPRISE</div>
          <div class="cr-sub">mempersembahkan</div>
          <div class="logo cr-logo"><span class="l1">ROCKET</span><span class="l2">PILOT</span></div>
          <div class="cr-ver">Versi ${VERSION}</div>
          <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
          <p class="cr-end">Terima kasih telah bermain.<br>Sampai jumpa di orbit, pilot.</p>
          <p class="cr-c">© 2026 FAIRUZ ENTERPRISE</p>
        </div>
      </div>`, el => { el.querySelector('#crBack').onclick = () => this.mainMenu(); });
  }
  exitDialog() {
    const p = this.panel('exit', `<h2>Exit Rocket Pilot?</h2><p>Your settings, pilot name and loadout are saved on this device.</p>
      <div class="btnrow"><button id="exYes" class="btn danger">Exit</button><button id="exNo" class="btn back">Cancel</button></div>`, 'dialog');
    p.querySelector('#exNo').onclick = () => this.hidePanel('exit');
    p.querySelector('#exYes').onclick = () => {
      this.hidePanel('exit');
      try { window.close(); } catch (e) {}
      this.screen('bye', `<div class="center-msg"><h1>See you in orbit, ${esc(S.name)}.</h1><p>You can close this tab now.</p><button id="byeBack" class="btn">Back to menu</button></div>`, el => el.querySelector('#byeBack').onclick = () => this.mainMenu());
    };
  }

  // ------------------------------------------------------------------ play (offline)
  rulesForm(r, prefix, simple = false) {
    const livesOpts = [[1, '1'], [3, '3'], [5, '5'], [0, 'Unlimited']];
    const bots = `<label>AI pilots<select id="${prefix}Bots">${sel([...Array(20).keys()].map(i => [i, i]), r.bots)}</select></label>`;
    const diff = `<label>AI difficulty<select id="${prefix}Diff">${sel([[0, 'Easy'], [1, 'Normal'], [2, 'Hard']], r.difficulty)}</select></label>`;
    const lives = `<label>Lives per pilot<select id="${prefix}Lives">${sel(livesOpts, r.lives)}</select></label>`;
    const dur = `<label>Match length<select id="${prefix}Dur">${sel([[300, '5 min'], [600, '10 min'], [900, '15 min']], r.duration)}</select></label>`;
    return `
      <div class="form-grid">${simple ? bots + dur : bots + diff + lives + dur}</div>
      <details class="adv"><summary>${simple ? 'More rules' : 'Provisional rules (GDD items still TBD)'}</summary>
        <div class="form-grid">${simple ? diff + lives : ''}
          <label>Hull HP<select id="${prefix}Hull">${sel([[60, '60'], [100, '100'], [150, '150'], [200, '200']], r.hullMax)}</select></label>
          <label>Shield overflow to Hull<select id="${prefix}Ovf">${sel([['false', 'No'], ['true', 'Yes']], r.overflow)}</select></label>
          <label>Component damage<select id="${prefix}Comp">${sel([['visual', 'Visual only'], ['gameplay', 'Affects gameplay']], r.componentDamage)}</select></label>
          <label>Gun heat limit<select id="${prefix}Heat">${sel([['true', 'On'], ['false', 'Off']], r.gunHeat)}</select></label>
        </div>
        <p class="note">Shield is fixed at 10 HP: a bullet removes 1, a rocket or missile removes 10. Values above are adjustable placeholders.</p>
      </details>`;
  }
  readRules(el, prefix) {
    const v = id => el.querySelector('#' + prefix + id)?.value;
    return {
      bots: +v('Bots'), difficulty: +v('Diff'), lives: +v('Lives'), duration: +v('Dur'),
      hullMax: +v('Hull'), overflow: v('Ovf') === 'true', componentDamage: v('Comp'), gunHeat: v('Heat') === 'true',
    };
  }
  playMenu() {
    const r = Object.assign(defaultRules(), this.lastRules || {});
    let mode = this.lastMode || 'ffa';
    const cards = [
      ['ffa', 'Free For All', 'Up to 20 pilots. Last pilot standing wins; at time-out, most eliminations.'],
      ['team', 'Team Battle', 'Blue vs Red, up to 10 vs 10. Wipe out the other team’s remaining pilots.'],
      ['practice', 'Practice Arena', 'Target drones near the Station. No pressure, quick respawn.'],
      ['free', 'Free Flight', 'Explore Earth orbit freely: no combat, no timer.'],
    ];
    this.screen('play', `
      <div class="panel wide">
        <div class="ph"><button id="pBack" class="btn back">‹ Back</button><h2>Play — offline</h2></div>
        <div class="modes">${cards.map(([k, n, d]) => `<button class="modecard ${k === mode ? 'on' : ''}" data-m="${k}"><b>${n}</b><span>${d}</span></button>`).join('')}</div>
        <div id="pRules">${this.rulesForm(r, 'p')}</div>
        <div class="btnrow"><button id="pStart" class="btn primary big">Start</button></div>
      </div>`, el => {
      const upd = () => { el.querySelectorAll('.modecard').forEach(b => b.classList.toggle('on', b.dataset.m === mode)); el.querySelector('#pRules').style.display = (mode === 'ffa' || mode === 'team') ? '' : 'none'; };
      el.querySelectorAll('.modecard').forEach(b => b.onclick = () => { mode = b.dataset.m; upd(); });
      upd();
      el.querySelector('#pBack').onclick = () => this.mainMenu();
      el.querySelector('#pStart').onclick = () => {
        const rules = this.readRules(el, 'p');
        this.lastRules = rules; this.lastMode = mode;
        this.clearScreen();
        this.app.startOffline(mode, rules);
      };
    });
  }

  // ------------------------------------------------------------------ multiplayer (LAN)
  // One screen: find the Wi-Fi server, then either tap a friend's room / type its code, or create a room.
  async multiMenu() {
    clearInterval(this.roomPoll);
    this.screen('multi', `
      <div class="panel wide mp">
        <div class="ph"><button id="nBack" class="btn back">‹ Back</button><h2>Multiplayer · same Wi‑Fi</h2>
          <label class="row mp-name">Your name <input id="nName" maxlength="16" value="${esc(S.name)}"></label></div>
        <div id="nBody"><div class="muted mp-wait">Looking for the game server on this Wi‑Fi…</div></div>
      </div>`, el => {
      el.querySelector('#nBack').onclick = () => { clearInterval(this.roomPoll); this.mainMenu(); };
      el.querySelector('#nName').onchange = () => this.mpName();
    });
    const found = await this.app.findServer();
    if (this.view !== 'multi') return;
    if (found || this.app.native) this.mpConnected(); else this.mpNoServer();
  }
  mpName() {
    const i = this.$('nName');
    if (i) { S.name = (i.value || 'PILOT').trim().slice(0, 16) || 'PILOT'; saveSettings(); }
    return S.name;
  }
  mpNoServer(msg) {
    const body = this.$('nBody'); if (!body) return;
    const httpsPage = location.protocol === 'https:';
    body.innerHTML = `
      <div class="mp-setup">
        <h3>${this.app.native ? 'Join by address' : 'Connect to the game server'}</h3>
        ${this.app.native ? `<p>Type the address shown in the host's room (for example <code>192.168.43.1</code>), or a computer server's address, then tap <b>Connect</b>.</p>
        <p class="note">Phones don't need this to host: go back and tap <b>Create Room</b>.</p>` : `<p>Multiplayer needs <b>one computer</b> on the same Wi‑Fi running the free Rocket Pilot server, or a phone with the Rocket Pilot app hosting a room. Everyone connects to it.</p>
        <ol class="steps">
          <li>Easiest: a friend with the Rocket Pilot app taps <b>Create Room</b> and reads you the address on their screen.</li>
          <li>Or on a computer, in the <code>rocket-pilot</code> folder, run <code>npm start</code> (first time: <code>npm install</code>).</li>
          <li>Type that address here and tap <b>Connect</b>.</li>
        </ol>`}
        <div class="row"><input id="nIp" class="ipin" placeholder="192.168.1.20" inputmode="decimal" value="${esc(S.lastIp ? S.lastIp.replace(/:8080$/, '') : '')}"><button id="nIpGo" class="btn primary">Connect</button>${this.app.native ? '<button id="nPhone" class="btn back">Back</button>' : ''}</div>
        <div id="nIpMsg" class="mp-msg">${msg ? esc(msg) : ''}</div>
        ${httpsPage ? `<p class="note">This page was opened over https, which cannot reach a Wi‑Fi server. Use the Rocket Pilot APK, or open the <b>http://</b> address the server shows.</p>` : ''}
      </div>`;
    const go = async () => {
      const ip = this.$('nIp').value.trim(); if (!ip) return;
      const m = this.$('nIpMsg'); m.className = 'mp-msg'; m.textContent = 'Connecting…';
      const ok = await this.app.connectServer(ip);
      if (this.view !== 'multi') return;
      if (ok) this.mpConnected();
      else { m.className = 'mp-msg bad'; m.textContent = `No server answered at ${ip}. Check the address and that this device is on the same Wi‑Fi.`; }
    };
    this.$('nIpGo').onclick = go;
    if (this.$('nPhone')) this.$('nPhone').onclick = () => { this.app.server = undefined; this.app.serverAddr = ''; S.lastIp = ''; saveSettings(); this.mpConnected(); };
    this.$('nIp').onkeydown = e => { if (e.key === 'Enter') go(); };
  }
  mpConnected() {
    const body = this.$('nBody'); if (!body) return;
    const r = Object.assign(defaultRules(), this.lastNetRules || {});
    r.bots = this.lastNetRules?.bots ?? 0;
    let mode = this.lastNetMode || 'ffa';
    const phone = this.app.phoneMode();
    const typed = this.app.server != null || phone;
    body.innerHTML = `
      <div class="srvbar"><i class="dot on"></i><span>${phone ? 'Phone play · everyone on the <b>same Wi‑Fi or hotspot</b>' : `Connected to server <b>${esc(this.app.serverAddr)}</b>`}</span>${typed ? `<button id="nChange" class="btn small">${phone ? 'Room not showing? Type address' : 'Change'}</button>` : ''}</div>
      <div class="mp-grid">
        <section>
          <h3>Join a friend</h3>
          <div id="nRooms" class="roomlist"><div class="muted">Searching for rooms…</div></div>
          <div class="row"><input id="nCode" class="codein" placeholder="CODE" maxlength="4" autocapitalize="characters" autocomplete="off"><button id="nJoin" class="btn">Join with code</button></div>
        </section>
        <section>
          <h3>Or host a room</h3>
          <div class="modes small">${[['ffa', 'Free For All', 'Everyone for themselves'], ['team', 'Team Battle', 'Blue vs Red']].map(([k, n, d]) => `<button class="modecard ${k === mode ? 'on' : ''}" data-m="${k}"><b>${n}</b><span>${d}</span></button>`).join('')}</div>
          ${this.rulesForm(r, 'n', true)}
          <button id="nCreate" class="btn primary big">Create Room</button>
        </section>
      </div>`;
    const q = s => body.querySelector(s);
    if (typed) q('#nChange').onclick = () => { clearInterval(this.roomPoll); this.mpNoServer(); };
    body.querySelectorAll('.modecard').forEach(b => b.onclick = () => { mode = b.dataset.m; body.querySelectorAll('.modecard').forEach(x => x.classList.toggle('on', x === b)); });
    const busy = on => body.querySelectorAll('button').forEach(b => b.disabled = on);
    q('#nCreate').onclick = () => {
      this.mpName();
      const rules = this.readRules(body, 'n');
      this.lastNetRules = rules; this.lastNetMode = mode;
      clearInterval(this.roomPoll); busy(true);
      this.app.hostRoom(mode, rules).catch(e => { busy(false); this.toast('Could not create the room: ' + netError(e), 3500); this.mpPoll(); });
    };
    const join = (code, server) => {
      this.mpName(); clearInterval(this.roomPoll); busy(true);
      this.app.joinRoom(code, server).catch(e => { busy(false); this.toast(netError(e), 3500); this.mpPoll(); });
    };
    this.mpJoin = join;
    const code = q('#nCode');
    code.oninput = () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    q('#nJoin').onclick = () => {
      const c = code.value.trim();
      if (c.length !== 4) return this.toast('Room codes have 4 letters, e.g. K7PX');
      if (!phone) return join(c, null);
      const rm = (this.mpRooms || []).find(r => r.code === c);
      if (rm) join(c, rm.server); else this.toast('No room ' + c + ' on this Wi‑Fi yet. Make sure you are on the same Wi‑Fi or hotspot as the host.', 3500);
    };
    code.onkeydown = e => { if (e.key === 'Enter') q('#nJoin').click(); };
    this.mpPoll();
  }
  mpPoll() {
    const poll = async () => {
      const box = this.$('nRooms'); if (!box || this.view !== 'multi') return clearInterval(this.roomPoll);
      const rooms = await this.app.discoverRooms();
      if (!this.$('nRooms')) return;
      this.mpRooms = rooms;
      box.innerHTML = rooms.length ? rooms.map(rm => {
        const open = rm.phase === 'lobby' && rm.players < rm.max;
        return `<button class="roomcard" data-code="${esc(rm.code)}" data-srv="${esc(rm.server || '')}" ${open ? '' : 'disabled'}>
          <b>${esc(rm.name)}</b><span>${esc(MODES[rm.mode]?.name || rm.mode)} · ${rm.players}/${rm.max} pilots</span>
          <em>${open ? 'JOIN' : rm.phase !== 'lobby' ? 'PLAYING' : 'FULL'}</em></button>`;
      }).join('') : `<div class="muted">No rooms yet. Ask a friend to tap <b>Create Room</b>, or host one yourself.${this.app.phoneMode() ? ' Rooms on your Wi‑Fi or hotspot appear here by themselves.' : ''}</div>`;
      box.querySelectorAll('.roomcard').forEach(b => b.onclick = () => this.mpJoin(b.dataset.code, b.dataset.srv || null));
    };
    clearInterval(this.roomPoll);
    poll(); this.roomPoll = setInterval(poll, 2000);
  }

  lobby(client) {
    this.lobbyClient = client;
    const isHost = client.isHost;
    const code = esc(this.app.roomCode || '');
    const addr = esc(this.app.serverAddr || '');
    this.screen('lobby', `
      <div class="panel wide">
        <div class="ph"><button id="lLeave" class="btn back">‹ Leave</button><h2>${isHost ? 'Your room' : 'Lobby'}</h2></div>
        <div class="cols">
          <section>
            <div class="bigcode"><span>ROOM CODE</span><b>${code}</b></div>
            ${isHost && this.app.session?.phoneServer ? `<ol class="steps small">
              <li>Friends join <b>your Wi‑Fi or your hotspot</b>.</li>
              <li>They open Rocket Pilot → <b>Multiplayer</b> and tap your room (or type <b>${code}</b>).</li>
              <li>No app? In Chrome they open <b>http://${addr}${addr.includes(':') ? '' : ':8080'}</b>.</li></ol>
              <p class="note">Keep Rocket Pilot open on this phone: it runs the match.</p>` : isHost ? `<ol class="steps small">
              <li>Friends connect to the <b>same Wi‑Fi</b>.</li>
              <li>They open Multiplayer${addr ? ` (server <b>${addr}</b>)` : ''}.</li>
              <li>They tap your room, or type the code <b>${code}</b>.</li></ol>` : ''}
            <h3>Pilots</h3><div id="lPlayers" class="plist"></div>
          </section>
          <section>
            <h3>Match</h3>
            <div id="lInfo"></div>
            ${isHost ? `<button id="lStart" class="btn primary big">Start Match</button><p class="note">Start when everyone is in. Pilots can still change ship and loadout in the Station before launch.</p>`
              : `<div class="waitbox">Waiting for the host to start the match…</div>`}
            <button id="lHangar" class="btn">Change ship & loadout</button>
          </section>
        </div>
      </div>`, el => {
      el.querySelector('#lLeave').onclick = () => this.app.leaveSession();
      el.querySelector('#lHangar').onclick = () => this.hangarMenu(() => { client.sendConfig(); this.lobby(client); });
      if (isHost) el.querySelector('#lStart').onclick = () => this.app.startHostedMatch();
      this.renderLobby(client);
    });
  }
  renderLobby(client) {
    if (this.view !== 'lobby') return;
    const box = this.$('lPlayers'); if (!box) return;
    const ps = [...client.roster.values()].sort((a, b) => a.seq - b.seq);
    box.innerHTML = ps.map((p, i) => `<div class="prow ${p.id === client.localId ? 'me' : ''}"><i class="dot" style="background:${esc(p.color)}"></i><b>${esc(p.name)}</b>
      <span>${esc(SHIPS[p.shipType]?.name || '')}</span>${p.id === client.localId ? '<em class="badge">YOU</em>' : ''}
      <span class="rd on">${i === 0 ? 'HOST' : p.isBot ? 'AI' : 'IN'}</span></div>`).join('') || '<div class="muted">Connecting…</div>';
    const r = client.rules || {};
    const humans = ps.filter(p => !p.isBot).length;
    const info = this.$('lInfo');
    if (info) info.innerHTML = `<div class="kv"><span>Mode</span><b>${esc(MODES[client.mode]?.name || '')}</b></div>
      <div class="kv"><span>Players</span><b>${humans} / ${CFG.match.maxPlayers}</b></div>
      <div class="kv"><span>AI pilots</span><b>${r.bots ?? 0}</b></div>
      <div class="kv"><span>Lives</span><b>${r.lives ? r.lives : 'Unlimited'}</b></div>
      <div class="kv"><span>Length</span><b>${fmtTime(r.duration || 0)}</b></div>`;
    const st = this.$('lStart');
    if (st) st.textContent = humans > 1 ? `Start Match · ${humans} players` : 'Start Match';
  }
  rosterChanged(client) {
    if (this.view === 'lobby') this.renderLobby(client);
    if (this.isOpen('score')) this.scoreboard(client, true);
    if (this.isOpen('hangar') && this.hangarTab === 'control') this.renderHangarTab(client);
  }

  // ------------------------------------------------------------------ hangar (menu + station)
  hangarMenu(onBack) {
    this.screen('hangarMenu', `<div id="hangarHost" class="hangar-wrap"></div>`, el => {
      this.renderHangar(el.querySelector('#hangarHost'), null, onBack || (() => this.mainMenu()));
    });
  }
  showHangar(client) {
    this.observation = false;
    this.clearScreen();
    const p = this.panel('hangar', `<div id="hangarHost2" class="hangar-wrap"></div>`, 'hangar-panel');
    this.renderHangar(p.querySelector('#hangarHost2'), client);
  }
  hideHangar() { this.hidePanel('hangar'); this.hidePanel('obs'); this.observation = false; this.app.session?.client?.hideShowroom?.(); }
  hangarRefresh() { if (this.isOpen('hangar')) this.renderHangarTab(this.hangarClient); }
  onPrep(client) { if (client.status === 'in_station') this.showHangar(client); }

  renderHangar(host, client, onBack) {
    this.hangarClient = client; this.hangarHost = host; this.hangarBack = onBack;
    const tabs = [['fleet', 'Fleet Selection'], ['config', 'Configuration'], ['maint', 'Maintenance'], ['launch', 'Launch Control']];
    if (client) tabs.push(['control', 'Control Room'], ['obs', 'Observation Deck']);
    if (!client && this.hangarTab === 'control') this.hangarTab = 'fleet';
    host.innerHTML = `
      <div class="hangar-top">
        ${onBack ? '<button id="hgBack" class="btn back">‹ Back</button>' : ''}
        <h2>${client ? 'Station · Central Hangar' : 'Hangar'}</h2>
        <div id="hgTimer" class="timer"></div>
      </div>
      <div class="tabs">${tabs.map(([k, n]) => `<button class="tab ${k === this.hangarTab ? 'on' : ''}" data-t="${k}">${n}</button>`).join('')}</div>
      <div id="hgBody" class="hg-body"></div>`;
    if (onBack) host.querySelector('#hgBack').onclick = () => { saveSettings(); onBack(); };
    host.querySelectorAll('.tab').forEach(b => b.onclick = () => {
      if (b.dataset.t === 'obs') { this.observationDeck(client); return; }
      this.hangarTab = b.dataset.t; host.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === b)); this.renderHangarTab(client);
    });
    this.renderHangarTab(client);
  }
  renderHangarTab(client) {
    const body = this.hangarHost?.querySelector('#hgBody'); if (!body) return;
    const t = this.hangarTab;
    const team = client && client.mode === 'team';
    if (t === 'fleet') {
      body.innerHTML = `<div class="fleet">${SHIPS.map((s, i) => `<button class="shipcard ${i === S.ship ? 'on' : ''}" data-i="${i}"><b>${s.name}</b><span>${s.label}</span></button>`).join('')}</div>
        <div class="shipinfo"><b>${SHIPS[S.ship].name}</b> · ${SHIPS[S.ship].label}<br><span class="muted">${SHIPS[S.ship].desc}</span>
        <div class="equal">All ships share identical speed, agility, Shield/Hull, energy, fuel and loadout capacity. Only the silhouette differs.</div></div>`;
      body.querySelectorAll('.shipcard').forEach(b => b.onclick = () => { S.ship = +b.dataset.i; saveSettings(); client?.sendConfig(); this.renderHangarTab(client); });
    } else if (t === 'config') {
      const lo = S.loadout;
      const w = loadoutWeight(lo), cap = CFG.loadout.capacity, st = loadoutStats(lo);
      const items = Object.entries(CFG.loadout.items);
      body.innerHTML = `
        <div class="cfg-grid">
          <section>
            <h3>Colour ${team ? '<span class="muted">(team colour applies in Team Battle)</span>' : ''}</h3>
            <div class="swatches">${COLORS.map(c => `<button class="sw ${c === S.color ? 'on' : ''}" data-c="${c}" style="background:${c}" aria-label="colour ${c}"></button>`).join('')}<input type="color" id="cfCustom" value="${S.color}"></div>
            <h3>Gyroscope</h3>
            <div class="row"><button id="cfGyro" class="btn ${S.controls.gyro ? 'on' : ''}">${S.controls.gyro ? 'Gyro ON' : 'Gyro OFF'}</button><button id="cfCal" class="btn">Calibrate centre</button></div>
            <label>Sensitivity <input id="cfSens" type="range" min="0.4" max="2.5" step="0.05" value="${S.controls.gyroSens}"></label>
          </section>
          <section>
            <h3>Loadout <span class="muted">· free combination, shared weight limit</span></h3>
            ${lo.map((k, i) => `<label class="slot">Hardpoint ${i + 1}<select data-s="${i}">${items.map(([key, it]) => {
              const tryLo = lo.slice(); tryLo[i] = key; const ok = loadoutWeight(tryLo) <= cap;
              return `<option value="${key}" ${key === k ? 'selected' : ''} ${ok ? '' : 'disabled'}>${it.name}${it.weight ? ` · ${it.weight}` : ''}${ok ? '' : ' (too heavy)'}</option>`;
            }).join('')}</select></label>`).join('')}
            <div class="weight"><div class="track"><i style="width:${w / cap * 100}%" class="${w > cap * 0.85 ? 'warn' : ''}"></i></div><span>${w} / ${cap}</span></div>
            <div class="impact">
              <div class="kv"><span>Acceleration</span><b>${Math.round(st.accel * 100)}%</b></div>
              <div class="kv"><span>Rotation response</span><b>${Math.round(st.rotation * 100)}%</b></div>
              <div class="kv"><span>Fuel consumption</span><b>${Math.round(st.fuel * 100)}%</b></div>
              <div class="kv"><span>Ammo</span><b>Gun ×${st.guns} · Rockets ${st.rockets} · Missiles ${st.missiles}</b></div>
            </div>
          </section>
        </div>`;
      body.querySelectorAll('.sw').forEach(b => b.onclick = () => { S.color = b.dataset.c; saveSettings(); client?.sendConfig(); this.renderHangarTab(client); });
      body.querySelector('#cfCustom').onchange = e => { S.color = e.target.value; saveSettings(); client?.sendConfig(); this.renderHangarTab(client); };
      body.querySelectorAll('select[data-s]').forEach(s => s.onchange = () => {
        const nl = S.loadout.slice(); nl[+s.dataset.s] = s.value;
        if (loadoutWeight(nl) <= cap) { S.loadout = nl; saveSettings(); client?.sendConfig(); }
        else this.toast('Over weight limit — item cannot be equipped');
        this.renderHangarTab(client);
      });
      body.querySelector('#cfGyro').onclick = async () => {
        if (!S.controls.gyro) { const r = await this.app.input.enableGyro(true); if (r !== 'ok') { this.toast(r === 'unsupported' ? 'Gyroscope not available on this device/browser' : 'Gyroscope permission denied'); return; } S.controls.gyro = true; }
        else { S.controls.gyro = false; this.app.input.disableGyro(); }
        saveSettings(); this.renderHangarTab(client);
      };
      body.querySelector('#cfCal').onclick = () => this.toast(this.app.input.calibrate() ? 'Gyro centre calibrated' : 'No gyroscope data yet');
      body.querySelector('#cfSens').oninput = e => { S.controls.gyroSens = +e.target.value; saveSettings(); };
    } else if (t === 'maint') {
      const c = client;
      const hull = c ? c.hull : CFG.defense.hullMax, hm = c ? c.rules.hullMax : CFG.defense.hullMax;
      const sh = c ? c.shield : CFG.defense.shieldMax;
      const comp = c ? c.comp : { engine: 1, rcs: 1, weapons: 1 };
      const fuel = c ? c.st.fuel : 100, en = c ? c.st.energy : 100;
      const bar = (n, v, max = 100) => `<div class="kv bar"><span>${n}</span><div class="track"><i style="width:${clamp(v / max, 0, 1) * 100}%" class="${v / max < 0.35 ? 'crit' : v / max < 0.7 ? 'warn' : ''}"></i></div><b>${Math.round(v / max * 100)}%</b></div>`;
      body.innerHTML = `<div class="maint">
        ${bar('Shield', sh, CFG.defense.shieldMax)}${bar('Hull', hull, hm)}${bar('Engine', comp.engine, 1)}${bar('RCS', comp.rcs, 1)}${bar('Weapon system', comp.weapons, 1)}${bar('Fuel', fuel)}${bar('Energy', en)}
        <button id="mtRepair" class="btn primary big" ${c ? '' : 'disabled'}>Repair All · free</button>
        <p class="note">Repair All restores Shield and Hull to 100%, engine, RCS and weapon systems to normal, refuels, recharges and rearms.</p></div>`;
      if (c) body.querySelector('#mtRepair').onclick = () => c.requestRepair();
    } else if (t === 'launch') {
      if (!client) {
        body.innerHTML = `<div class="launch"><p>Ship, colour and loadout are saved for your next sortie.</p><button id="lcDone" class="btn primary big">Save</button></div>`;
        body.querySelector('#lcDone').onclick = () => { saveSettings(); (this.hangarBack || (() => this.mainMenu()))(); };
      } else {
        const prep = client.phase === 'prep';
        const live = client.phase === 'live';
        body.innerHTML = `<div class="launch">
          <div class="shipline"><b>${esc(SHIPS[S.ship].name)}</b> · ${esc(SHIPS[S.ship].label)} · ${S.loadout.map(k => CFG.loadout.items[k].short || '—').join(' / ')}</div>
          ${prep ? `<button id="lcReady" class="btn primary big">${this.readyLocal ? 'Ready ✓ (tap to cancel)' : 'Ready'}</button><p class="note">The match starts when every pilot is ready or the timer runs out.</p>` : ''}
          ${live ? `<button id="lcLaunch" class="btn primary big">Launch</button><p class="note">You get ${CFG.match.protectionSec}s of protection after leaving the Station safe zone. Firing ends it early.</p>` : ''}
          ${!prep && !live ? `<p class="note">Waiting for the match…</p>` : ''}
          <button id="lcScore" class="btn">Scoreboard</button>
          <button id="lcMenu" class="btn back">Menu</button></div>`;
        body.querySelector('#lcReady') && (body.querySelector('#lcReady').onclick = () => { this.readyLocal = !this.readyLocal; client.sendConfig(); client.setReady(this.readyLocal); this.renderHangarTab(client); });
        body.querySelector('#lcLaunch') && (body.querySelector('#lcLaunch').onclick = () => { client.sendConfig(); client.requestLaunch(); });
        body.querySelector('#lcScore').onclick = () => this.scoreboard(client);
        body.querySelector('#lcMenu').onclick = () => this.pause(client);
      }
    } else if (t === 'control') {
      body.innerHTML = this.scoreTable(client) + `<p class="note">${esc(MODES[client.mode].name)} · ${client.remain >= 0 ? fmtTime(client.remain) + ' left' : 'no time limit'}</p>`;
    }
  }
  observationDeck(client) {
    this.observation = true;
    this.hidePanel('hangar');
    const p = this.panel('obs', `<div class="obsbar"><b>Observation Deck</b><span class="muted">Live view from the Station</span><button id="obBack" class="btn">Back to hangar</button></div>`, 'obs-panel');
    p.querySelector('#obBack').onclick = () => { this.observation = false; this.hidePanel('obs'); this.showHangar(client); };
  }

  // ------------------------------------------------------------------ spacecraft gallery
  spacecraft() {
    let i = S.ship;
    this.screen('spacecraft', `
      <div class="gallery">
        <div class="ph"><button id="gBack" class="btn back">‹ Back</button><h2>Spacecraft</h2></div>
        <div class="gal-nav"><button id="gPrev" class="btn" aria-label="Previous">‹</button><div id="gInfo"></div><button id="gNext" class="btn" aria-label="Next">›</button></div>
        <div class="gal-list">${SHIPS.map((s, k) => `<button class="chip" data-i="${k}">${s.name}</button>`).join('')}</div>
        <button id="gSelect" class="btn primary">Fly this ship</button>
      </div>`, el => {
      const upd = () => {
        this.previewShip = i;
        const s = SHIPS[i];
        el.querySelector('#gInfo').innerHTML = `<b>${s.name}</b><span>${s.label}</span><p>${s.desc}</p><div class="equal">Performance identical to every other ship · same hitbox size</div>`;
        el.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', +c.dataset.i === i));
        el.querySelector('#gSelect').textContent = i === S.ship ? 'Selected ✓' : 'Fly this ship';
      };
      el.querySelector('#gPrev').onclick = () => { i = (i + SHIPS.length - 1) % SHIPS.length; upd(); };
      el.querySelector('#gNext').onclick = () => { i = (i + 1) % SHIPS.length; upd(); };
      el.querySelectorAll('.chip').forEach(c => c.onclick = () => { i = +c.dataset.i; upd(); });
      el.querySelector('#gSelect').onclick = () => { S.ship = i; saveSettings(); upd(); };
      el.querySelector('#gBack').onclick = () => this.mainMenu();
      this.galleryKeys = e => { if (this.view !== 'spacecraft') return removeEventListener('keydown', this.galleryKeys); if (e.key === 'ArrowLeft') el.querySelector('#gPrev').click(); if (e.key === 'ArrowRight') el.querySelector('#gNext').click(); };
      addEventListener('keydown', this.galleryKeys);
      upd();
    });
  }

  // ------------------------------------------------------------------ settings
  settings(onBack, inMatch = false) {
    let tab = this.settingsTab || 'controls';
    const render = (host) => {
      const C = S.controls, A = S.assist, Au = S.audio;
      const tabs = [['controls', 'Controls'], ['assist', 'Flight Assist'], ['graphics', 'Graphics'], ['audio', 'Audio'], ['hud', 'HUD'], ['pilot', 'Pilot']];
      let body = '';
      if (tab === 'controls') body = `
        <div class="form-grid">
          <h4 class="fg-h">Gyroscope</h4>
          <label>Gyroscope<button id="sGyro" class="btn ${C.gyro ? 'on' : ''}">${C.gyro ? 'ON' : 'OFF'}</button></label>
          <label>Centre<button id="sCal" class="btn">Calibrate now</button></label>
          <label>Gyro sensitivity <output>${C.gyroSens.toFixed(2)}</output><input id="sGSens" type="range" min="0.4" max="2.5" step="0.05" value="${C.gyroSens}"></label>
          <label>Deadzone <output>${C.gyroDeadzone.toFixed(1)}°</output><input id="sGDz" type="range" min="0" max="10" step="0.5" value="${C.gyroDeadzone}"></label>
          <label>Full tilt angle <output>${C.gyroMaxAngle}°</output><input id="sGMax" type="range" min="10" max="60" step="1" value="${C.gyroMaxAngle}"></label>
          <label>Tilt left/right controls<select id="sGSteer">${sel([['roll', 'Roll'], ['yaw', 'Yaw']], C.gyroSteer)}</select></label>
          <label class="chk"><input id="sInvP" type="checkbox" ${C.invertPitch ? 'checked' : ''}> Invert gyro pitch</label>
          <label class="chk"><input id="sInvS" type="checkbox" ${C.invertSteer ? 'checked' : ''}> Invert gyro steering</label>
          <h4 class="fg-h">Touch controls</h4>
          <label>On-screen controls<select id="sTouch">${sel([['auto', 'Auto'], ['on', 'Always'], ['off', 'Off']], C.touch)}</select></label>
          <label>Aim stick left/right<select id="sStickX">${sel([['yaw', 'Yaw (buttons roll)'], ['roll', 'Roll (buttons yaw)']], C.stickX)}</select></label>
          <label>Aim stick sensitivity <output>${C.stickSens.toFixed(2)}</output><input id="sStick" type="range" min="0.4" max="2" step="0.05" value="${C.stickSens}"></label>
          <label>Aim response curve <output>${C.stickExpo.toFixed(2)}</output><input id="sExpo" type="range" min="1" max="2.5" step="0.05" value="${C.stickExpo}"></label>
          <label class="chk"><input id="sInvSt" type="checkbox" ${C.invertStick ? 'checked' : ''}> Invert aim stick up/down</label>
          <label class="chk"><input id="sRcsOn" type="checkbox" ${C.touchRcs ? 'checked' : ''}> RCS strafe stick (right thumb)</label>
          <label>RCS stick strength <output>${C.rcsSens.toFixed(2)}</output><input id="sRcs" type="range" min="0.3" max="1" step="0.05" value="${C.rcsSens}"></label>
          <label>Button size <output>${C.touchSize.toFixed(2)}</output><input id="sTSize" type="range" min="0.75" max="1.4" step="0.05" value="${C.touchSize}"></label>
          <label class="chk"><input id="sHap" type="checkbox" ${C.touchHaptics ? 'checked' : ''}> Vibrate on button press</label>
          <label>Controls guide<button id="sGuide" class="btn">Show again next flight</button></label>
          <h4 class="fg-h">Mouse</h4>
          <label>Mouse sensitivity <output>${C.mouseSens.toFixed(2)}</output><input id="sMouse" type="range" min="0.3" max="3" step="0.05" value="${C.mouseSens}"></label>
          <label class="chk"><input id="sInvM" type="checkbox" ${C.invertMouseY ? 'checked' : ''}> Invert mouse Y</label>
        </div>
        <div id="sGyroLive" class="muted"></div>
        <details class="help"><summary>Control reference</summary>${CONTROLS_HELP}</details>`;
      else if (tab === 'assist') body = `
        <p>Flight Assist stabilises the ship using its real thrusters. It never limits rotation, so any manoeuvre stays possible; momentum, mass, thrust, energy and fuel always apply.</p>
        <div class="modes small">${[['full', 'Full Assist', 'Throttle sets target speed; RCS cancels drift; rotation is damped.'], ['partial', 'Partial Assist', 'Rotation damped; translation is pure Newtonian.'], ['manual', 'Manual', 'No stabilisation: inputs drive thrust and torque directly.'], ['custom', 'Custom', 'Choose stabilisation per axis.']].map(([k, n, d]) => `<button class="modecard ${A.mode === k ? 'on' : ''}" data-a="${k}"><b>${n}</b><span>${d}</span></button>`).join('')}</div>
        <div class="form-grid ${A.mode === 'custom' ? '' : 'dim'}">
          <label class="chk"><input id="aP" type="checkbox" ${A.rotPitch ? 'checked' : ''}> Pitch stabilisation</label>
          <label class="chk"><input id="aY" type="checkbox" ${A.rotYaw ? 'checked' : ''}> Yaw stabilisation</label>
          <label class="chk"><input id="aR" type="checkbox" ${A.rotRoll ? 'checked' : ''}> Roll stabilisation</label>
          <label class="chk"><input id="aT" type="checkbox" ${A.trans ? 'checked' : ''}> Velocity / drift assist</label>
        </div>`;
      else if (tab === 'graphics') body = `
        <div class="modes small">${[['low', 'Low', 'Aggressive LOD, fewer particles, lower render resolution.'], ['medium', 'Medium', 'Balanced quality and effects.'], ['high', 'High', 'Sharper rendering, more particles, shadows.']].map(([k, n, d]) => `<button class="modecard ${S.graphics === k ? 'on' : ''}" data-g="${k}"><b>${n}</b><span>${d}</span></button>`).join('')}</div>
        <p class="note">Resolution and effect limits apply immediately. Earth/asteroid geometry detail and shadows apply after reloading.</p>
        <button id="gReload" class="btn">Reload now</button>
        <div class="muted" id="gFps"></div>`;
      else if (tab === 'audio') body = `<div class="form-grid">${[['music', 'Music'], ['sfx', 'Effects'], ['engine', 'Engine'], ['alerts', 'Warnings']].map(([k, n]) => `<label>${n} <output>${Math.round(Au[k] * 100)}%</output><input data-au="${k}" type="range" min="0" max="1" step="0.05" value="${Au[k]}"></label>`).join('')}</div>`;
      else if (tab === 'hud') body = `
        <p>Move, resize, fade or hide each HUD block. First-person and third-person cameras keep separate layouts.</p>
        <div class="row"><button id="hEditFp" class="btn">Edit first-person layout</button><button id="hEditTp" class="btn">Edit third-person layout</button></div>
        <div class="form-grid">
          <label>First-person preset<select id="hPfp"><option value="">—</option>${Object.keys(HUD_PRESETS).map(k => `<option value="${k}">${k}</option>`).join('')}</select></label>
          <label>Third-person preset<select id="hPtp"><option value="">—</option>${Object.keys(HUD_PRESETS).map(k => `<option value="${k}">${k}</option>`).join('')}</select></label>
          <label>HUD opacity <output>${Math.round(S.hud.opacity * 100)}%</output><input id="hOp" type="range" min="0.3" max="1" step="0.05" value="${S.hud.opacity}"></label>
          <label>Camera<select id="hCam">${sel([['tp', 'Third person'], ['fp', 'First person (cockpit)']], S.camera)}</select></label>
        </div>`;
      else if (tab === 'pilot') body = `<div class="form-grid"><label>Pilot name <input id="pName" maxlength="16" value="${esc(S.name)}"></label></div>
        <p class="note">Identity format in matches: BLU-001 / RED-001 in Team Battle, P-001 in Free For All (provisional).</p>`;
      host.innerHTML = `<div class="panel wide settings">
        <div class="ph"><button id="sBack" class="btn back">‹ Back</button><h2>Settings</h2></div>
        <div class="tabs">${tabs.map(([k, n]) => `<button class="tab ${k === tab ? 'on' : ''}" data-t="${k}">${n}</button>`).join('')}</div>
        <div class="sbody">${body}</div></div>`;
      const q = s => host.querySelector(s);
      q('#sBack').onclick = () => { saveSettings(); clearInterval(this.gyroLive); this.app.applyGraphics(); onBack(); };
      host.querySelectorAll('.tab').forEach(b => b.onclick = () => { tab = this.settingsTab = b.dataset.t; render(host); });
      const range = (id, fn) => { const e = q(id); if (e) e.oninput = () => { fn(+e.value); const o = e.parentElement.querySelector('output'); if (o) o.textContent = e.id === 'sGDz' ? (+e.value).toFixed(1) + '°' : e.id === 'sGMax' ? e.value + '°' : (+e.value).toFixed(2); saveSettings(); }; };
      if (tab === 'controls') {
        q('#sGyro').onclick = async () => {
          if (!C.gyro) { const r = await this.app.input.enableGyro(true); if (r !== 'ok') { this.toast(r === 'unsupported' ? 'Gyroscope not available here' : 'Permission denied'); return; } C.gyro = true; }
          else { C.gyro = false; this.app.input.disableGyro(); }
          saveSettings(); this.app.syncTouchTop?.(); render(host);
        };
        q('#sCal').onclick = () => this.toast(this.app.input.calibrate() ? 'Centre calibrated' : 'No gyroscope data yet');
        range('#sGSens', v => C.gyroSens = v); range('#sGDz', v => C.gyroDeadzone = v); range('#sGMax', v => C.gyroMaxAngle = v);
        range('#sStick', v => C.stickSens = v); range('#sMouse', v => C.mouseSens = v);
        range('#sExpo', v => C.stickExpo = v); range('#sRcs', v => C.rcsSens = v);
        range('#sTSize', v => { C.touchSize = v; this.app.input.applyTouchPrefs(); });
        q('#sStickX').onchange = e => { C.stickX = e.target.value; saveSettings(); this.app.input.applyTouchPrefs(); };
        q('#sInvSt').onchange = e => { C.invertStick = e.target.checked; saveSettings(); };
        q('#sRcsOn').onchange = e => { C.touchRcs = e.target.checked; saveSettings(); this.app.input.applyTouchPrefs(); };
        q('#sHap').onchange = e => { C.touchHaptics = e.target.checked; saveSettings(); };
        q('#sGuide').onclick = () => { C.touchGuideSeen = false; saveSettings(); this.toast('The controls guide will show when you next fly'); };
        q('#sGSteer').onchange = e => { C.gyroSteer = e.target.value; saveSettings(); };
        q('#sInvP').onchange = e => { C.invertPitch = e.target.checked; saveSettings(); };
        q('#sInvS').onchange = e => { C.invertSteer = e.target.checked; saveSettings(); };
        q('#sInvM').onchange = e => { C.invertMouseY = e.target.checked; saveSettings(); };
        q('#sTouch').onchange = e => { C.touch = e.target.value; saveSettings(); this.app.input.setEnabled(this.app.input.enabled); };
        clearInterval(this.gyroLive);
        this.gyroLive = setInterval(() => {
          const g = this.app.input.gyro, el = q('#sGyroLive'); if (!el) return clearInterval(this.gyroLive);
          this.app.input.readGyro();
          el.textContent = C.gyro ? (g.has ? `Gyro live — pitch ${g.raw[0].toFixed(1)}° → ${g.pitch.toFixed(2)}, steer ${g.raw[1].toFixed(1)}° → ${g.steer.toFixed(2)}` : 'Gyro on — waiting for sensor data (needs HTTPS or localhost on Android Chrome)') : 'Gyro off';
        }, 120);
      } else if (tab === 'assist') {
        host.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { A.mode = b.dataset.a; saveSettings(); render(host); });
        [['#aP', 'rotPitch'], ['#aY', 'rotYaw'], ['#aR', 'rotRoll'], ['#aT', 'trans']].forEach(([id, k]) => q(id).onchange = e => { A[k] = e.target.checked; A.mode = 'custom'; saveSettings(); render(host); });
      } else if (tab === 'graphics') {
        host.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { S.graphics = b.dataset.g; saveSettings(); this.app.applyGraphics(); render(host); });
        q('#gReload').onclick = () => { saveSettings(); location.reload(); };
        q('#gFps').textContent = `Current: ${this.app.fps.toFixed(0)} FPS · render scale ${this.app.renderer.getPixelRatio().toFixed(2)}`;
      } else if (tab === 'audio') {
        host.querySelectorAll('[data-au]').forEach(e => e.oninput = () => { Au[e.dataset.au] = +e.value; e.parentElement.querySelector('output').textContent = Math.round(e.value * 100) + '%'; audio.applyVolumes(); saveSettings(); });
      } else if (tab === 'hud') {
        const edit = m => { host.style.display = 'none'; this.app.hud.openEditor(m, () => { host.style.display = ''; }); };
        q('#hEditFp').onclick = () => edit('fp'); q('#hEditTp').onclick = () => edit('tp');
        q('#hPfp').onchange = e => { if (e.target.value) { applyHudPreset('fp', e.target.value); this.toast('First-person HUD: ' + e.target.value); } };
        q('#hPtp').onchange = e => { if (e.target.value) { applyHudPreset('tp', e.target.value); this.toast('Third-person HUD: ' + e.target.value); } };
        q('#hOp').oninput = e => { S.hud.opacity = +e.target.value; e.target.parentElement.querySelector('output').textContent = Math.round(e.target.value * 100) + '%'; saveSettings(); };
        q('#hCam').onchange = e => { S.camera = e.target.value; if (this.app.session?.client) this.app.session.client.camMode = S.camera; saveSettings(); };
      } else if (tab === 'pilot') {
        q('#pName').onchange = e => { S.name = (e.target.value || 'PILOT').trim().slice(0, 16) || 'PILOT'; saveSettings(); };
      }
    };
    if (inMatch) { const p = this.panel('settings', '', 'settings-panel'); render(p); }
    else this.screen('settings', '<div id="setHost" class="set-wrap"></div>', el => render(el.querySelector('#setHost')));
  }

  // ------------------------------------------------------------------ match overlays
  showIntro(client) {
    this.hideHangar();
    this.panel('intro', `<div class="intro-card"><div class="intro-top">${esc(MODES[client.mode].name)} · Pilot introductions</div><div id="inBody"></div><button id="inSkip" class="btn small">Hide</button></div>`, 'intro-panel');
    this.$('inSkip').onclick = () => this.hidePanel('intro');
  }
  introPlayer(r, i, n) {
    const b = this.$('inBody'); if (!b) return;
    const team = r.team >= 0 ? CFG.teams[r.team] : null;
    b.innerHTML = `<div class="intro-tag" style="border-color:${esc(r.color)}"><span class="emb ${team ? team.emblem : 'ffa'}" style="background:${esc(r.color)}"></span><div><b>${esc(r.name)}</b><span>${esc(r.tag)} · ${esc(SHIPS[r.shipType].name)} · ${esc(SHIPS[r.shipType].label)}</span></div><em>${i + 1} / ${n}</em></div>`;
  }
  introArena() { const b = this.$('inBody'); if (b) b.innerHTML = `<div class="intro-arena">EARTH ORBIT ARENA<br><span>Pilots launching…</span></div>`; }
  hideIntro() { this.hidePanel('intro'); }

  showEliminated(client, killer, cause) { this.showSpectator(client, killer, cause); }
  showSpectator(client, killer, cause) {
    if (killer !== undefined || !this.isOpen('spec')) this.specKiller = killer === undefined ? this.specKiller : killer;
    if (killer !== undefined) this.specCause = cause;
    const k = this.specKiller;
    this.panel('spec', `
      <div class="spec-top"><h2>${client.status === 'out' ? 'ELIMINATED — OUT' : 'SHIP DESTROYED'}</h2>
        ${k ? `<div class="killer">Eliminated by <b style="color:${esc(k.color)}">${esc(k.name)}</b> <span>${esc(k.tag)} · ${esc(SHIPS[k.shipType]?.name || '')}</span></div>` : `<div class="killer">${esc(this.specCause || 'Destroyed')}</div>`}
      </div>
      <div class="spec-bot">
        <button id="spPrev" class="btn" aria-label="Previous pilot">‹</button>
        <div id="spWatch" class="watch">Spectator mode</div>
        <button id="spNext" class="btn" aria-label="Next pilot">›</button>
        <div id="spCount" class="count"></div>
        <button id="spRevive" class="btn primary big" disabled>Revive</button>
        <button id="spScore" class="btn">Scoreboard</button>
        <button id="spMenu" class="btn back">Menu</button>
      </div>`, 'spec-panel');
    this.$('spPrev').onclick = () => { client.pickSpectate(-1); client.specT = 3; };
    this.$('spNext').onclick = () => { client.pickSpectate(1); client.specT = 3; };
    this.$('spRevive').onclick = () => client.requestRevive();
    this.$('spScore').onclick = () => this.scoreboard(client);
    this.$('spMenu').onclick = () => this.pause(client);
  }
  hideSpectator() { this.hidePanel('spec'); }

  tick(client, dt) {
    if (this.isOpen('spec')) {
      const cd = client.mode === 'practice' || client.mode === 'demo' ? CFG.match.practiceRespawn : CFG.match.respawnCountdown;
      const left = Math.max(0, cd - client.deathT);
      const c = this.$('spCount'), rv = this.$('spRevive'), w = this.$('spWatch');
      if (c) c.textContent = client.status === 'out' ? 'No respawns left' : client.status === 'respawning' ? 'Ready to revive' : `Respawn in ${Math.ceil(left)}s`;
      if (rv) { rv.disabled = client.status !== 'respawning'; rv.style.display = client.status === 'out' ? 'none' : ''; }
      const sv = client.specId ? client.roster.get(client.specId) : null;
      if (w) w.innerHTML = sv ? `Watching <b style="color:${esc(sv.color)}">${esc(sv.name)}</b>` : 'Spectator mode';
    }
    if (this.isOpen('hangar')) {
      const tEl = this.hangarHost?.querySelector('#hgTimer');
      if (tEl) {
        const txt = client.phase === 'prep' ? `Match starts in ${Math.max(0, Math.ceil((client.phaseInfo.dur || CFG.match.prepSec) - client.phaseT))}s` : client.remain >= 0 ? `${fmtTime(client.remain)} left` : '';
        if (tEl.textContent !== txt) tEl.textContent = txt;
      }
      this._hgAcc = (this._hgAcc || 0) + dt;
      if (this.hangarTab === 'maint' && this._hgAcc > 0.5) { this._hgAcc = 0; }
      if (this.hangarTab === 'launch' && client.phase !== this._lastPhase) { this._lastPhase = client.phase; this.renderHangarTab(client); }
    }
  }

  pause(client) {
    const offline = this.app.session && !this.app.session.relay;
    if (offline) this.app.paused = true;
    const p = this.panel('pause', `<h2>${offline ? 'Paused' : 'Menu'}</h2>
      <div class="col">
        <button id="paResume" class="btn primary">Resume</button>
        <button id="paCam" class="btn">Camera: ${client.camMode === 'fp' ? 'First person' : 'Third person'}</button>
        <button id="paFA" class="btn">Flight Assist: ${S.assist.mode}</button>
        <button id="paScore" class="btn">Scoreboard</button>
        ${this.app.input.touchVisible() && this.app.input.enabled ? '<button id="paGuide" class="btn">Touch controls guide</button>' : ''}
        <button id="paSet" class="btn">Settings</button>
        <button id="paLeave" class="btn danger">Leave match</button>
      </div>${offline ? '' : '<p class="note">LAN match keeps running while this menu is open.</p>'}`, 'dialog');
    const close = () => { this.hidePanel('pause'); this.app.paused = false; };
    p.querySelector('#paResume').onclick = close;
    p.querySelector('#paCam').onclick = () => { client.toggleCamera(); this.pause(client); };
    p.querySelector('#paFA').onclick = () => { this.app.cycleAssist(); this.pause(client); };
    p.querySelector('#paScore').onclick = () => this.scoreboard(client);
    p.querySelector('#paGuide') && (p.querySelector('#paGuide').onclick = () => { p.querySelector('#paResume').click(); this.app.input.showGuide(); });
    p.querySelector('#paSet').onclick = () => { this.hidePanel('pause'); this.settings(() => { this.hidePanel('settings'); this.pause(client); }, true); };
    p.querySelector('#paLeave').onclick = () => { close(); this.app.leaveSession(); };
  }

  scoreTable(client) {
    const ps = [...client.roster.values()].filter(p => !p.drone).sort((a, b) => (a.team - b.team) || (b.stats.kills - a.stats.kills) || (a.stats.deaths - b.stats.deaths));
    const row = p => `<tr class="${p.id === client.localId ? 'me' : ''}"><td><i class="dot" style="background:${esc(p.color)}"></i>${esc(p.tag)}</td><td>${esc(p.name)}${p.isBot ? ' <em class="badge">AI</em>' : ''}</td>
      <td>${esc(SHIPS[p.shipType]?.name || '')}</td><td class="n">${p.stats.kills}</td><td class="n">${p.stats.deaths}</td><td class="n">${p.stats.assists}</td><td class="n">${p.lives < 0 ? '∞' : p.lives}</td><td>${STATUS_LABEL[p.status] || p.status}</td></tr>`;
    return `<div class="scroll"><table class="score"><thead><tr><th>ID</th><th>Pilot</th><th>Ship</th><th>Elim</th><th>Deaths</th><th>Assists</th><th>Lives</th><th>Status</th></tr></thead><tbody>${ps.map(row).join('')}</tbody></table></div>`;
  }
  scoreboard(client, refresh = false) {
    if (refresh && !this.isOpen('score')) return;
    const p = this.panel('score', `<div class="ph"><h2>Scoreboard</h2><button id="scClose" class="btn back">Close</button></div>${this.scoreTable(client)}`, 'dialog wide');
    p.querySelector('#scClose').onclick = () => this.hidePanel('score');
  }

  results(client, res) {
    this.hideHangar(); this.hideSpectator(); this.hidePanel('pause'); this.hidePanel('score'); this.hidePanel('intro');
    const me = client.localId;
    let title = 'MATCH OVER', sub = '';
    if (res.mode === 'team') {
      if (res.draw) title = 'DRAW';
      else { const t = CFG.teams[res.winTeam]; title = `${t.name.toUpperCase()} TEAM WINS`; const my = client.me?.team; sub = my === res.winTeam ? 'Victory' : my != null && my >= 0 ? 'Defeat' : ''; }
    } else {
      if (res.draw || !res.winner) title = 'DRAW';
      else { const w = res.table.find(r => r.id === res.winner); title = w ? `${w.name} WINS` : 'MATCH OVER'; sub = res.winner === me ? 'Victory — last pilot standing' : ''; }
    }
    const why = res.reason === 'time' ? 'Time limit reached' : 'Elimination';
    const host = client.isHost && this.app.session?.relay;
    const p = this.panel('results', `
      <div class="res-head"><h1>${esc(title)}</h1><div class="sub">${esc(sub)} · ${why} · ${fmtTime(res.duration)}</div>
      ${res.mode === 'team' ? `<div class="teams"><span style="color:${CFG.teams[0].color}">BLUE ${res.teamKills[0]} elims</span><span style="color:${CFG.teams[1].color}">RED ${res.teamKills[1]} elims</span></div>` : ''}</div>
      <div class="scroll"><table class="score"><thead><tr><th>#</th><th>Pilot</th><th>Ship</th><th>Elim</th><th>Deaths</th><th>Assists</th><th>Dmg dealt</th><th>Dmg recv</th><th>Survival</th></tr></thead>
      <tbody>${res.table.map(r => `<tr class="${r.id === me ? 'me' : ''}"><td class="n">${r.rank}</td><td>${esc(r.tag)} <b>${esc(r.name)}</b>${r.isBot ? ' <em class="badge">AI</em>' : ''}</td><td>${esc(SHIPS[r.shipType]?.name || '')}</td>
        <td class="n">${r.kills}</td><td class="n">${r.deaths}</td><td class="n">${r.assists}</td><td class="n">${r.dmgDealt}</td><td class="n">${r.dmgRecv}</td><td class="n">${fmtTime(r.survival)}</td></tr>`).join('')}</tbody></table></div>
      <div class="btnrow">${host ? '<button id="reLobby" class="btn primary">Back to lobby</button>' : ''}${!this.app.session?.relay ? '<button id="reAgain" class="btn primary">Play again</button>' : ''}<button id="reMenu" class="btn back">Main menu</button></div>
      ${this.app.session?.relay && !client.isHost ? '<p class="note">Waiting for the host…</p>' : ''}
      <p class="res-credit">Rocket Pilot v${VERSION} · © 2026 Fairuz Enterprise</p>`, 'dialog wide results');
    p.querySelector('#reMenu').onclick = () => { this.hidePanel('results'); this.app.leaveSession(); };
    p.querySelector('#reLobby') && (p.querySelector('#reLobby').onclick = () => { this.hidePanel('results'); this.app.hostBackToLobby(); });
    p.querySelector('#reAgain') && (p.querySelector('#reAgain').onclick = () => { this.hidePanel('results'); this.app.restartOffline(); });
  }

  hideAllOverlays() { for (const id of Object.keys(this.panels)) this.hidePanel(id); this.observation = false; }
}

const CONTROLS_HELP = `
<div class="help-grid">
<div><h4>Touch (Android)</h4><ul>
<li>Gyroscope: tilt forward/back = pitch, turn like a wheel = roll (or yaw)</li>
<li>Left thumb, AIM area: stick = pitch + yaw (or roll, see settings)</li>
<li>Right thumb, RCS area: stick = strafe left/right/up/down, at the same time as aiming</li>
<li>ROLL buttons spin the ship (they become YAW when the stick rolls) · THROTTLE slider: up = faster, REV = backwards · STOP = engine 0%</li>
<li>GUN = hold to fire · ROCKET/MISSILE = keep the target ahead to lock, tap to launch · BOOST = hold (unlimited) · SWITCH = rocket ↔ missile · TARGET = next enemy</li>
<li>Top bar: MENU · CAMERA · ASSIST · SCORE · GYRO on/off · GYRO CENTER</li>
<li>Menu → Touch controls guide shows a numbered map of every control</li></ul></div>
<div><h4>Keyboard + mouse</h4><ul>
<li>Mouse (click to capture) or arrows = pitch/yaw · A/D = roll</li>
<li>W/S = throttle · X = zero throttle · Shift = boost (unlimited)</li>
<li>Q/E = RCS left/right · R/F = RCS up/down</li>
<li>LMB / Space = gun · RMB / V = rocket/missile · Z = switch · T = target</li>
<li>C = camera · G = flight assist · Tab = scoreboard · Esc = menu · Y = recentre gyro</li></ul></div>
</div>`;
