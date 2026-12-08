// In-flight HUD (GDD §10.2-10.3, §15.2): flight data, Shield/Hull/Fuel/Energy, radar, target,
// weapon status, friend/foe/station markers, alerts. Every block is movable, scalable,
// can be faded or hidden, with separate layouts for first- and third-person cameras.
import { S, saveSettings, HUD_ELEMENTS, HUD_PRESETS, applyHudPreset } from './settings.js';
import { CFG } from './config.js';
import { clamp, fmtDist, fmtTime, esc } from './util.js';

const LABELS = { flight: 'Flight data', status: 'Shield / Hull / Fuel', weapons: 'Weapons', radar: 'Radar', target: 'Target', match: 'Match info', feed: 'Kill feed' };

export class HUD {
  constructor(layer) {
    const el = document.createElement('div');
    el.id = 'hud';
    el.innerHTML = `
      <div id="hMarkers"></div>
      <svg id="hCenter" width="100%" height="100%">
        <g id="hCross"><circle r="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M-18 0h9M9 0h9M0 -18v9M0 9v9" stroke="currentColor" stroke-width="1.5"/></g>
        <g id="hMouse"><circle r="4" fill="currentColor" opacity="0.7"/></g>
        <g id="hVel"><circle r="7" fill="none" stroke="#7dffb0" stroke-width="1.5"/><path d="M-15 0h8M7 0h8M0 -7v-7" stroke="#7dffb0" stroke-width="1.5"/></g>
        <g id="hRetro"><circle r="7" fill="none" stroke="#ffb35c" stroke-width="1.5"/><path d="M-5 -5l10 10M5 -5l-10 10" stroke="#ffb35c" stroke-width="1.5"/></g>
        <g id="hLead"><path d="M0 -8l8 8l-8 8l-8 -8z" fill="none" stroke="#ff5a5a" stroke-width="1.8"/><circle r="1.6" fill="#ff5a5a"/></g>
        <g id="hLock"><circle id="hLockC" r="40" fill="none" stroke="#ffcf3f" stroke-width="2" stroke-dasharray="6 5"/></g>
      </svg>
      <div class="hud-el" data-el="flight">
        <div class="hrow big"><b id="hSpd">0</b><small>m/s</small></div>
        <div class="hrow"><label>ACC</label><span id="hAcc">0.0 g</span></div>
        <div class="hrow"><label>ALT</label><span id="hAlt">0</span></div>
        <div class="hrow"><label>HDG</label><span id="hHdg">000°</span></div>
        <div class="hrow"><label>THR</label><span id="hThr">0%</span></div>
        <div class="hrow"><label>FA</label><span id="hFA">FULL</span></div>
        <div class="hzone" id="hZone">STATION AREA</div>
      </div>
      <div class="hud-el" data-el="status">
        <div class="bar shield"><label>SHIELD</label><div class="segs" id="hShieldSegs"></div><span id="hShield">10</span></div>
        <div class="bar hull"><label>HULL</label><div class="track"><i id="hHullBar"></i></div><span id="hHull">100</span></div>
        <div class="bar fuel"><label>FUEL</label><div class="track"><i id="hFuelBar"></i></div><span id="hFuel">100</span></div>
        <div class="bar energy"><label>ENERGY</label><div class="track"><i id="hEnBar"></i></div><span id="hEn">100</span></div>
        <div class="comps"><span id="hcEng">ENG</span><span id="hcRcs">RCS</span><span id="hcWpn">WPN</span></div>
      </div>
      <div class="hud-el" data-el="weapons">
        <div class="wrow"><label>GUN</label><span id="hGuns">x2</span><div class="track heat"><i id="hHeat"></i></div></div>
        <div class="wrow sel" id="hSecRow"><label id="hSecName">HRK</label><span id="hSecAmmo">4</span><span id="hSecState" class="lockstate">—</span></div>
        <div class="wrow small" id="hOtherSec"></div>
      </div>
      <div class="hud-el" data-el="radar"><canvas id="hRadar" width="200" height="200"></canvas></div>
      <div class="hud-el" data-el="target"><div id="hTarget" class="tgtbox"></div></div>
      <div class="hud-el" data-el="match"><div id="hMatch" class="matchbox"></div></div>
      <div class="hud-el" data-el="feed"><div id="hFeed"></div></div>
      <div id="hAlerts"></div>
      <div id="hHint"></div>
      <div id="hDamage"></div>
      <div id="hTopBtns">
        <button id="hbPause" aria-label="Menu"><small>MENU</small><b>❚❚</b></button>
        <button id="hbCam" aria-label="Switch camera"><small>CAMERA</small><b id="hbCamV">3RD</b></button>
        <button id="hbFA" aria-label="Change flight assist"><small>ASSIST</small><b id="hbFAV">FULL</b></button>
        <button id="hbScore" aria-label="Scoreboard"><small>SCORE</small><b>≡</b></button>
        <button id="hbGyro" class="touch-only" aria-label="Gyroscope on or off"><small>GYRO</small><b id="hbGyroV">OFF</b></button>
        <button id="hbCal" class="touch-only" aria-label="Recentre gyroscope"><small>GYRO</small><b>CENTER</b></button>
        <button id="hbDock" class="hide">DOCK</button>
      </div>`;
    layer.appendChild(el);
    this.el = el;
    this.$ = id => el.querySelector('#' + id);
    this.els = {};
    for (const k of HUD_ELEMENTS) this.els[k] = el.querySelector(`[data-el="${k}"]`);
    const segs = this.$('hShieldSegs');
    for (let i = 0; i < CFG.defense.shieldMax; i++) segs.appendChild(document.createElement('i'));
    this.segs = [...segs.children];
    this.radar = this.$('hRadar').getContext('2d');
    this.markers = [];
    this.markerLayer = this.$('hMarkers');
    this.feed = [];
    this.mode = 'tp';
    this.visible = false;
    this.cache = {};
    this.applyLayout('tp');
    for (const id of ['hMouse', 'hVel', 'hRetro', 'hLead', 'hLock']) this.$(id).style.display = 'none';
    el.style.display = 'none';
  }

  set(id, v) { if (this.cache[id] !== v) { this.cache[id] = v; this.$(id).textContent = v; } }
  show(v) { this.visible = v; this.el.style.display = v ? 'block' : 'none'; }

  applyLayout(mode) {
    this.mode = mode;
    const L = S.hud[mode];
    for (const k of HUD_ELEMENTS) {
      const e = this.els[k], c = L[k];
      e.style.left = (c.x * 100) + '%'; e.style.top = (c.y * 100) + '%';
      e.style.transformOrigin = `${c.ax * 100}% ${c.ay * 100}%`;
      e.style.transform = `translate(${-c.ax * 100}%, ${-c.ay * 100}%) scale(${c.s})`;
      e.style.opacity = c.o * S.hud.opacity;
      e.style.display = c.v ? '' : 'none';
    }
  }

  // ---------------- markers ----------------
  marker(i) {
    if (!this.markers[i]) {
      const m = document.createElement('div');
      m.className = 'mk';
      m.innerHTML = '<i class="mk-ico"></i><span class="mk-l"></span><span class="mk-d"></span>';
      this.markerLayer.appendChild(m);
      this.markers[i] = { el: m, ico: m.children[0], l: m.children[1], d: m.children[2], key: '' };
    }
    return this.markers[i];
  }
  drawMarkers(list, W, H) {
    let i = 0;
    for (const m of list) {
      const mk = this.marker(i++);
      const key = m.type + (m.off ? 'o' : '') + (m.locked ? 'L' : '') + (m.prot ? 'P' : '');
      if (mk.key !== key) { mk.el.className = 'mk ' + m.type + (m.off ? ' off' : '') + (m.locked ? ' locked' : '') + (m.prot ? ' prot' : ''); mk.key = key; }
      mk.el.style.display = '';
      mk.el.style.transform = `translate(${m.x.toFixed(1)}px, ${m.y.toFixed(1)}px)`;
      if (m.off) mk.ico.style.transform = `rotate(${m.ang.toFixed(2)}rad)`; else if (mk.ico.style.transform) mk.ico.style.transform = '';
      if (mk.lt !== m.label) { mk.lt = m.label; mk.l.textContent = m.label; }
      const ds = fmtDist(m.dist);
      if (mk.dt !== ds) { mk.dt = ds; mk.d.textContent = ds; }
    }
    for (; i < this.markers.length; i++) this.markers[i].el.style.display = 'none';
  }

  // ---------------- radar ----------------
  drawRadar(blips, range = 3000) {
    const g = this.radar, W = 200, R = 92, c = 100;
    g.clearRect(0, 0, W, W);
    g.fillStyle = 'rgba(6,16,28,0.55)'; g.beginPath(); g.arc(c, c, R, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(120,200,255,0.35)'; g.lineWidth = 1;
    for (const f of [1, 0.66, 0.33]) { g.beginPath(); g.arc(c, c, R * f, 0, Math.PI * 2); g.stroke(); }
    g.beginPath(); g.moveTo(c, c - R); g.lineTo(c, c + R); g.moveTo(c - R, c); g.lineTo(c + R, c); g.stroke();
    g.fillStyle = 'rgba(120,200,255,0.18)'; g.beginPath(); g.moveTo(c, c); g.arc(c, c, R, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); g.fill();
    for (const b of blips) {
      let x = b.x / range, y = -b.z / range;
      const l = Math.hypot(x, y);
      const edge = l > 1;
      if (edge) { x /= l; y /= l; }
      const px = c + x * R, py = c - y * R;
      const col = b.type === 'foe' ? '#ff5050' : b.type === 'friend' ? '#4da3ff' : b.type === 'station' ? '#ffffff' : b.type === 'missile' ? '#ffcf3f' : '#bbbbbb';
      g.globalAlpha = edge ? 0.45 : 1;
      if (!edge && b.type !== 'station') {
        const ey = clamp(b.y / range, -0.5, 0.5) * R;
        g.strokeStyle = col; g.beginPath(); g.moveTo(px, py); g.lineTo(px, py - ey); g.stroke();
      }
      g.fillStyle = col;
      if (b.type === 'station') { g.fillRect(px - 4, py - 4, 8, 8); }
      else if (b.type === 'missile') { g.beginPath(); g.arc(px, py, 2.2, 0, Math.PI * 2); g.fill(); }
      else { g.beginPath(); g.moveTo(px, py - 5); g.lineTo(px + 4, py + 4); g.lineTo(px - 4, py + 4); g.closePath(); g.fill(); if (b.target) { g.strokeStyle = '#ffcf3f'; g.strokeRect(px - 7, py - 7, 14, 14); } }
      g.globalAlpha = 1;
    }
    g.fillStyle = '#9fe1ff'; g.beginPath(); g.moveTo(c, c - 6); g.lineTo(c + 5, c + 5); g.lineTo(c - 5, c + 5); g.closePath(); g.fill();
    g.fillStyle = 'rgba(160,220,255,0.7)'; g.font = '11px sans-serif'; g.fillText(fmtDist(range), c + 6, c - R + 12);
  }

  addFeed(html) {
    this.feed.unshift({ html, t: 6 });
    if (this.feed.length > 5) this.feed.pop();
    this.renderFeed();
  }
  renderFeed() { this.$('hFeed').innerHTML = this.feed.map(f => `<div class="feed-row">${f.html}</div>`).join(''); }
  tickFeed(dt) { let ch = false; for (const f of this.feed) { f.t -= dt; } const n = this.feed.length; this.feed = this.feed.filter(f => f.t > 0); if (this.feed.length !== n) ch = true; if (ch) this.renderFeed(); }

  damageFlash(kind) {
    const d = this.$('hDamage');
    d.className = ''; void d.offsetWidth; d.className = kind;
  }

  // ---------------- per-frame update ----------------
  update(h) {
    if (!this.visible) return;
    if (h.camMode !== this.mode) this.applyLayout(h.camMode);
    if (this.cache.nc !== !h.combat) { this.cache.nc = !h.combat; this.el.classList.toggle('nocombat', !h.combat); }
    this.set('hbCamV', h.camMode === 'fp' ? '1ST' : '3RD');
    this.set('hbFAV', { FULL: 'FULL', PARTIAL: 'PART', MANUAL: 'OFF', CUSTOM: 'CUST' }[h.assist] || h.assist);
    this.set('hSpd', String(Math.round(h.speed)));
    this.set('hAcc', h.accelG.toFixed(1) + ' g');
    this.set('hAlt', fmtDist(h.alt));
    this.set('hHdg', String(Math.round(h.heading)).padStart(3, '0') + '°');
    this.set('hThr', h.throttle < 0 ? 'REV' : Math.round(h.throttle * 100) + '%');
    this.set('hFA', h.assist);
    this.set('hZone', h.zone);
    const sh = h.shield;
    if (this.cache.sh !== sh) { this.cache.sh = sh; this.segs.forEach((s, i) => s.className = i < sh ? 'on' : ''); this.$('hShield').textContent = sh; this.els.status.classList.toggle('shield-low', sh <= 3); }
    const hullF = clamp(h.hull / h.hullMax, 0, 1);
    this.$('hHullBar').style.width = (hullF * 100) + '%';
    this.$('hHullBar').className = hullF < 0.3 ? 'crit' : hullF < 0.6 ? 'warn' : '';
    this.set('hHull', String(Math.ceil(h.hull)));
    this.$('hFuelBar').style.width = h.fuel + '%'; this.set('hFuel', String(Math.round(h.fuel)));
    this.$('hEnBar').style.width = h.energy + '%'; this.set('hEn', String(Math.round(h.energy)));
    const cc = (id, v) => { const e = this.$(id); const c = v > 0.7 ? '' : v > 0.35 ? 'warn' : 'crit'; if (e.className !== c) e.className = c; };
    cc('hcEng', h.comp.engine); cc('hcRcs', h.comp.rcs); cc('hcWpn', h.comp.weapons);
    // weapons
    this.set('hGuns', h.guns > 0 ? 'x' + h.guns : '—');
    const heat = this.$('hHeat'); heat.style.width = clamp(h.heat, 0, 100) + '%'; heat.className = h.overheated ? 'crit' : h.heat > 70 ? 'warn' : '';
    this.set('hSecName', h.sec ? (h.sec === 'rocket' ? 'HOMING RKT' : 'GUIDED MSL') : 'NO SEC');
    this.set('hSecAmmo', h.sec ? String(h.ammo[h.sec]) : '');
    const ls = h.lockState === 'locked' ? 'LOCKED' : h.lockState === 'locking' ? 'LOCK ' + Math.round(h.lockProg * 100) + '%' : h.secReady ? 'READY' : '—';
    this.set('hSecState', ls);
    this.$('hSecState').className = 'lockstate ' + (h.lockState || '');
    const other = h.sec === 'rocket' ? (h.ammo.missile > 0 ? `GUIDED MSL ${h.ammo.missile}` : '') : (h.ammo.rocket > 0 ? `HOMING RKT ${h.ammo.rocket}` : '');
    this.set('hOtherSec', other);
    // target
    if (h.target) {
      const t = h.target;
      const html = `<div class="tg-h ${t.friend ? 'friend' : 'foe'}">${esc(t.tag)} <b>${esc(t.name)}</b></div><div class="tg-r">${esc(t.ship)}</div>
        <div class="tg-r"><span>${fmtDist(t.dist)}</span><span>${t.closing >= 0 ? '▼' : '▲'} ${Math.abs(Math.round(t.closing))} m/s</span></div>
        <div class="tg-bars"><div class="tb sh"><i style="width:${t.shield * 10}%"></i></div><div class="tb hu"><i style="width:${clamp(t.hull / h.hullMax, 0, 1) * 100}%"></i></div></div>`;
      if (this.cache.tg !== html) { this.cache.tg = html; this.$('hTarget').innerHTML = html; }
      this.els.target.classList.remove('empty');
    } else if (this.cache.tg !== '') { this.cache.tg = ''; this.$('hTarget').innerHTML = '<div class="tg-r">NO TARGET</div>'; this.els.target.classList.add('empty'); }
    // match
    const mh = h.matchHtml;
    if (this.cache.mh !== mh) { this.cache.mh = mh; this.$('hMatch').innerHTML = mh; }
    // center symbology
    const W = h.W, H = h.H;
    const pos = (id, p, vis = true) => { const e = this.$(id); if (!p || !vis) { e.style.display = 'none'; return; } e.style.display = ''; e.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`); };
    pos('hCross', h.cross);
    pos('hMouse', h.mouse, !!h.mouse);
    pos('hVel', h.vel, !!h.vel);
    pos('hRetro', h.retro, !!h.retro);
    pos('hLead', h.lead, !!h.lead);
    if (h.lockRing) { pos('hLock', h.lockRing); const r = h.lockState === 'locked' ? 18 : 18 + (1 - h.lockProg) * 40; this.$('hLockC').setAttribute('r', r.toFixed(1)); this.$('hLockC').setAttribute('stroke', h.lockState === 'locked' ? '#ff4040' : '#ffcf3f'); }
    else pos('hLock', null);
    this.drawMarkers(h.markers, W, H);
    if (h.radar) this.drawRadar(h.radar);
    // alerts
    const al = h.alerts.join('|');
    if (this.cache.al !== al) { this.cache.al = al; this.$('hAlerts').innerHTML = h.alerts.map(a => `<div class="alert ${a.startsWith('!') ? 'red' : ''}">${esc(a.replace(/^!/, ''))}</div>`).join(''); }
    this.set('hHint', h.hint || '');
    this.$('hbDock').classList.toggle('hide', !h.dockBtn);
  }

  // ---------------- layout editor ----------------
  openEditor(mode, onClose) {
    const prevVisible = this.visible;
    this.show(true);
    this.applyLayout(mode);
    this.el.classList.add('editing');
    const bar = document.createElement('div');
    bar.id = 'hudEditBar';
    bar.innerHTML = `
      <div class="eb-row"><b>HUD layout — ${mode === 'fp' ? 'First Person' : 'Third Person'}</b>
        <select id="ebPreset"><option value="">Preset…</option>${Object.keys(HUD_PRESETS).map(k => `<option value="${k}">${k[0].toUpperCase() + k.slice(1)}</option>`).join('')}</select>
        <button id="ebDone" class="btn primary">Done</button></div>
      <div class="eb-row" id="ebSel">Drag any block to move it. Tap a block to adjust it.</div>
      <div class="eb-row"><label>Size <input id="ebScale" type="range" min="0.5" max="1.6" step="0.05"></label>
        <label>Opacity <input id="ebOp" type="range" min="0.15" max="1" step="0.05"></label>
        <label class="chk"><input id="ebVis" type="checkbox"> Visible</label>
        <label>All HUD opacity <input id="ebAll" type="range" min="0.3" max="1" step="0.05"></label></div>`;
    this.el.appendChild(bar);
    const L = () => S.hud[mode];
    let sel = 'flight';
    const selUI = () => {
      const c = L()[sel];
      bar.querySelector('#ebSel').textContent = 'Selected: ' + LABELS[sel];
      bar.querySelector('#ebScale').value = c.s; bar.querySelector('#ebOp').value = c.o; bar.querySelector('#ebVis').checked = c.v;
      for (const k of HUD_ELEMENTS) this.els[k].classList.toggle('sel', k === sel);
    };
    bar.querySelector('#ebAll').value = S.hud.opacity;
    const refresh = () => { this.applyLayout(mode); for (const k of HUD_ELEMENTS) if (!L()[k].v) { this.els[k].style.display = ''; this.els[k].style.opacity = 0.25; } };
    bar.querySelector('#ebScale').oninput = e => { L()[sel].s = +e.target.value; refresh(); };
    bar.querySelector('#ebOp').oninput = e => { L()[sel].o = +e.target.value; refresh(); };
    bar.querySelector('#ebVis').onchange = e => { L()[sel].v = e.target.checked; refresh(); };
    bar.querySelector('#ebAll').oninput = e => { S.hud.opacity = +e.target.value; refresh(); };
    bar.querySelector('#ebPreset').onchange = e => { if (e.target.value) { applyHudPreset(mode, e.target.value); refresh(); selUI(); } e.target.value = ''; };
    const downs = [];
    for (const k of HUD_ELEMENTS) {
      const e = this.els[k];
      const down = ev => {
        ev.preventDefault(); ev.stopPropagation();
        sel = k; selUI();
        const c = L()[k];
        const sx = ev.clientX, sy = ev.clientY, ox = c.x, oy = c.y;
        e.setPointerCapture(ev.pointerId);
        const mv = m => { c.x = clamp(ox + (m.clientX - sx) / innerWidth, 0, 1); c.y = clamp(oy + (m.clientY - sy) / innerHeight, 0, 1); refresh(); };
        const up = () => { e.removeEventListener('pointermove', mv); e.removeEventListener('pointerup', up); };
        e.addEventListener('pointermove', mv); e.addEventListener('pointerup', up);
      };
      e.addEventListener('pointerdown', down);
      downs.push([e, down]);
    }
    refresh(); selUI();
    bar.querySelector('#ebDone').onclick = () => {
      for (const [e, d] of downs) e.removeEventListener('pointerdown', d);
      for (const k of HUD_ELEMENTS) this.els[k].classList.remove('sel');
      bar.remove();
      this.el.classList.remove('editing');
      saveSettings();
      this.applyLayout(this.mode);
      this.show(prevVisible);
      onClose?.();
    };
  }
}
