// Controls (GDD §9): gyroscope as primary on Android, plus on-screen manual input,
// keyboard + mouse on desktop. All sources are summed into one flight input.
import * as THREE from 'three';
import { S, saveSettings } from './settings.js';
import { clamp } from './util.js';

const DEG = Math.PI / 180;

// small stroke icons for the touch controls (24×24, currentColor)
const svg = d => `<svg class="ti" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  gun: svg('<circle cx="12" cy="12" r="5.5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>'),
  missile: svg('<path d="M5 19l1-4 9-9a2.8 2.8 0 0 1 4 4l-9 9-4 1z"/><path d="M13 8l3 3M6 15l3 3M4 20l2-2"/>'),
  swap: svg('<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>'),
  target: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><circle cx="12" cy="12" r="2.2"/>'),
  boost: svg('<path d="M6 12l6-6 6 6M6 18l6-6 6 6"/>'),
  stop: svg('<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>'),
  rollL: svg('<path d="M5 13a7 7 0 1 0 2.5-5.4"/><path d="M7.5 3.5v4.2h4.2"/>'),
  rollR: svg('<path d="M19 13a7 7 0 1 1-2.5-5.4"/><path d="M16.5 3.5v4.2h-4.2"/>'),
  yawL: svg('<path d="M15 5l-7 7 7 7"/>'),
  yawR: svg('<path d="M9 5l7 7-7 7"/>'),
  aim: svg('<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>'),
  strafe: svg('<rect x="9" y="9" width="6" height="6" rx="1"/><path d="M2 12h5M17 12h5M12 2v5M12 17v5M4 10l-2 2 2 2M20 10l2 2-2 2M10 4l2-2 2 2M10 20l2 2 2-2"/>'),
};
const SEC_NAME = { rocket: 'ROCKET', missile: 'MISSILE' };
const zee = new THREE.Vector3(0, 0, 1);
const qX = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90° about X

export class Input {
  constructor(canvas, layer) {
    this.canvas = canvas;
    this.layer = layer;
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, l: false, r: false };
    this.locked = false;
    this.out = { pitch: 0, yaw: 0, roll: 0, throttle: 0.0, sx: 0, sy: 0, boost: false, fire: false, fire2: false };
    this.throttle = 0;
    this.touch = { fire: false, fire2: false, boost: false, rollL: false, rollR: false, thrPtr: null };
    this.sticks = {}; // aim (pitch + yaw/roll) and rcs (strafe), each a floating thumb stick
    this.gyro = { active: false, q: new THREE.Quaternion(), has: false, pitch: 0, steer: 0, raw: [0, 0] };
    this.handlers = {};
    this.enabled = false;
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.bindKeyboard();
    this.bindMouse();
    this.buildTouch();
    if (S.controls.gyro) this.enableGyro(false);
  }
  on(name, fn) { this.handlers[name] = fn; }
  emit(name, arg) { this.handlers[name]?.(arg); }

  touchVisible() { const m = S.controls.touch; return m === 'on' || (m === 'auto' && this.isTouch); }
  setEnabled(v) {
    this.enabled = v;
    const show = v && this.touchVisible();
    this.touchRoot.style.display = show ? 'block' : 'none';
    document.body.classList.toggle('touchui', show);
    if (show) this.applyTouchPrefs();
    if (!show) this.hideGuide();
    // first flight on a touch device: explain every control once
    clearTimeout(this.guideTimer);
    if (show && !S.controls.touchGuideSeen) this.guideTimer = setTimeout(() => { if (this.enabled && this.touchRoot.style.display !== 'none') this.showGuide(); }, 900);
    if (!v) { this.releaseAll(); if (document.pointerLockElement) document.exitPointerLock?.(); }
  }
  releaseAll() {
    const t = this.touch; t.fire = t.fire2 = t.boost = t.rollL = t.rollR = false; t.thrPtr = null;
    for (const st of Object.values(this.sticks)) st.reset();
    for (const b of this.touchRoot?.querySelectorAll('.t-btn.on:not(#tGyro)') || []) b.classList.remove('on');
    this.mouse.l = this.mouse.r = false; this.keys.clear();
  }

  // ---------------- keyboard ----------------
  bindKeyboard() {
    const tapKeys = { KeyZ: 'cycleWeapon', KeyT: 'cycleTarget', KeyC: 'camera', KeyG: 'assist', Escape: 'pause', KeyP: 'pause', KeyH: 'dock', KeyY: 'calibrate' };
    addEventListener('keydown', e => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
      if (e.code === 'Tab') { e.preventDefault(); this.emit('scoreboard', true); return; }
      if (!this.keys.has(e.code) && tapKeys[e.code]) this.emit(tapKeys[e.code]);
      if (e.code === 'KeyX') this.throttle = 0;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      this.keys.add(e.code);
    });
    addEventListener('keyup', e => {
      if (e.code === 'Tab') { e.preventDefault(); this.emit('scoreboard', false); }
      this.keys.delete(e.code);
    });
    addEventListener('blur', () => this.releaseAll());
  }

  // ---------------- mouse (virtual joystick under pointer lock) ----------------
  bindMouse() {
    const c = this.canvas;
    c.addEventListener('mousedown', e => {
      if (!this.enabled || this.isTouch) return;
      if (!this.locked) { try { const p = c.requestPointerLock?.(); p?.catch?.(() => {}); } catch (er) { /* frame may refuse */ } }
      if (e.button === 0) this.mouse.l = true;
      if (e.button === 2) this.mouse.r = true;
    });
    addEventListener('mouseup', e => { if (e.button === 0) this.mouse.l = false; if (e.button === 2) this.mouse.r = false; });
    c.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === c; if (!this.locked) { this.mouse.x = this.mouse.y = 0; } });
    addEventListener('mousemove', e => {
      if (!this.locked) return;
      const k = 0.0028 * S.controls.mouseSens;
      this.mouse.x = clamp(this.mouse.x + e.movementX * k, -1, 1);
      this.mouse.y = clamp(this.mouse.y + e.movementY * k * (S.controls.invertMouseY ? -1 : 1), -1, 1);
      const l = Math.hypot(this.mouse.x, this.mouse.y);
      if (l > 1) { this.mouse.x /= l; this.mouse.y /= l; }
    });
  }

  // ---------------- touch layout ----------------
  // Full manual control without a keyboard (GDD §9): two thumb sticks (aim + RCS strafe), throttle
  // with reverse and stop, roll (or yaw) buttons, boost, gun, secondary with hold-to-lock, weapon
  // and target cycling; camera, flight assist, gyro on/off and recentre sit in the top bar.
  buildTouch() {
    const root = document.createElement('div');
    root.id = 'touch';
    root.innerHTML = `
      <div class="t-zone t-zone-aim" id="tAimZone"><div class="t-idle">${ICON.aim}<b>AIM</b><small id="tAimSub">pitch · turn</small></div></div>
      <div class="t-zone t-zone-rcs" id="tRcsZone"><div class="t-idle">${ICON.strafe}<b>STRAFE</b><small>RCS slide</small></div></div>
      <div class="t-stick" id="tAimBase"><div class="t-knob"></div></div>
      <div class="t-stick rcs" id="tRcsBase"><div class="t-knob"></div></div>
      <button class="t-btn t-small t-stop" id="tStop" aria-label="Throttle to zero">${ICON.stop}<b>STOP</b></button>
      <div class="t-throttle" id="tThr" role="slider" aria-label="Throttle"><div class="t-thr-cap">THROTTLE</div><div class="t-thr-rev"><span>REV</span></div><div class="t-thr-fill" id="tThrFill"></div><div class="t-thr-lbl" id="tThrLbl">0%</div></div>
      <button class="t-btn t-roll" id="tRollL"><span class="ic"></span><b>ROLL</b></button>
      <button class="t-btn t-roll" id="tRollR"><span class="ic"></span><b>ROLL</b></button>
      <button class="t-btn t-fire t-wpn" id="tFire" aria-label="Gun, hold to fire">${ICON.gun}<b>GUN</b><small id="tFireSub">HOLD</small><i class="t-bar"><i id="tHeat"></i></i></button>
      <button class="t-btn t-fire2 t-wpn" id="tFire2" aria-label="Rocket or missile, tap to launch">${ICON.missile}<b id="tSecName">ROCKET</b><small id="tSecSub">—</small><i class="t-bar lock"><i id="tLock"></i></i></button>
      <button class="t-btn t-boost" id="tBoost" aria-label="Boost, hold">${ICON.boost}<b>BOOST</b><small id="tBoostSub">HOLD</small></button>
      <button class="t-btn t-small t-wpn" id="tWpn" aria-label="Switch rocket or missile">${ICON.swap}<b>SWITCH</b><small id="tWpnSub">—</small></button>
      <button class="t-btn t-small t-wpn" id="tTgt" aria-label="Next target">${ICON.target}<b>TARGET</b><small id="tTgtSub">NONE</small></button>
    `;
    this.layer.appendChild(root);
    this.touchRoot = root;
    root.style.display = 'none';
    const $ = id => root.querySelector('#' + id);
    const t = this.touch;

    // floating thumb stick: appears where the thumb lands, knob travel R px
    const makeStick = (name, zone, base) => {
      const knob = base.firstElementChild, R = 60;
      const st = { ptr: null, x: 0, y: 0, ox: 0, oy: 0 };
      st.reset = () => { st.ptr = null; st.x = st.y = 0; base.style.display = 'none'; zone.classList.remove('held'); };
      zone.addEventListener('pointerdown', e => {
        if (st.ptr !== null) return;
        e.preventDefault();
        st.ptr = e.pointerId; st.ox = e.clientX; st.oy = e.clientY;
        zone.setPointerCapture(e.pointerId);
        zone.classList.add('held');
        base.style.display = 'block'; base.style.left = e.clientX + 'px'; base.style.top = e.clientY + 'px';
        knob.style.transform = 'translate(-50%,-50%)';
      });
      zone.addEventListener('pointermove', e => {
        if (e.pointerId !== st.ptr) return;
        let dx = (e.clientX - st.ox) / R, dy = (e.clientY - st.oy) / R;
        const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
        st.x = dx; st.y = dy;
        knob.style.transform = `translate(calc(-50% + ${dx * R}px), calc(-50% + ${dy * R}px))`;
      });
      const end = e => { if (e.pointerId === st.ptr) st.reset(); };
      zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end); zone.addEventListener('lostpointercapture', end);
      st.reset();
      this.sticks[name] = st;
    };
    makeStick('aim', $('tAimZone'), $('tAimBase'));
    makeStick('rcs', $('tRcsZone'), $('tRcsBase'));

    const thr = $('tThr'), fill = $('tThrFill'), lbl = $('tThrLbl');
    const setThr = e => {
      const r = thr.getBoundingClientRect();
      const f = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
      // bottom 18% of the slider is reverse/retro (negative throttle)
      this.throttle = f < 0.18 ? -(0.18 - f) / 0.18 * 0.25 : (f - 0.18) / 0.82;
      if (Math.abs(this.throttle) < 0.02) this.throttle = 0;
    };
    thr.addEventListener('pointerdown', e => { e.preventDefault(); t.thrPtr = e.pointerId; thr.setPointerCapture(e.pointerId); setThr(e); });
    thr.addEventListener('pointermove', e => { if (e.pointerId === t.thrPtr) setThr(e); });
    const thrEnd = e => { if (e.pointerId === t.thrPtr) t.thrPtr = null; };
    thr.addEventListener('pointerup', thrEnd); thr.addEventListener('pointercancel', thrEnd);
    this.thrUI = (v) => {
      const f = v >= 0 ? 0.18 + v * 0.82 : 0.18 + v / 0.25 * 0.18;
      fill.style.height = (f * 100) + '%';
      fill.classList.toggle('rev', v < 0);
      lbl.textContent = v < 0 ? 'REV' : Math.round(v * 100) + '%';
    };
    const buzz = () => { if (S.controls.touchHaptics) navigator.vibrate?.(8); };
    const hold = (id, key) => {
      const b = $(id);
      b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); t[key] = true; b.classList.add('on'); buzz(); });
      const up = () => { t[key] = false; b.classList.remove('on'); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    };
    hold('tFire', 'fire'); hold('tFire2', 'fire2'); hold('tBoost', 'boost'); hold('tRollL', 'rollL'); hold('tRollR', 'rollR');
    const tap = (id, fn) => $(id).addEventListener('pointerdown', e => { e.preventDefault(); buzz(); fn(); });
    tap('tWpn', () => this.emit('cycleWeapon'));
    tap('tTgt', () => this.emit('cycleTarget'));
    tap('tStop', () => { this.throttle = 0; });
    this.tEls = {
      fire: $('tFire'), fireSub: $('tFireSub'), heat: $('tHeat'),
      sec: $('tFire2'), secName: $('tSecName'), secSub: $('tSecSub'), lock: $('tLock'),
      wpn: $('tWpn'), wpnSub: $('tWpnSub'), tgt: $('tTgt'), tgtSub: $('tTgtSub'),
      boost: $('tBoost'), boostSub: $('tBoostSub'),
    };
    this.tCache = {};
    this.applyTouchPrefs();
  }
  // live state on the buttons, so each one says what it will do right now
  setTouchState(s) {
    if (!this.tEls || this.touchRoot.style.display === 'none') return;
    const E = this.tEls, c = this.tCache;
    const txt = (k, el, v) => { if (c[k] !== v) { c[k] = v; el.textContent = v; } };
    const cls = (k, el, name, on) => { const key = k + name; if (c[key] !== on) { c[key] = on; el.classList.toggle(name, on); } };
    const w = (k, el, f) => { const v = Math.round(clamp(f, 0, 1) * 100) + '%'; if (c[k] !== v) { c[k] = v; el.style.width = v; } };
    cls('root', this.touchRoot, 'nocombat', !s.combat);
    // gun
    const gunOff = s.safe || !s.guns;
    cls('fire', E.fire, 'dis', gunOff);
    cls('fire', E.fire, 'hot', !!s.overheated);
    txt('fireSub', E.fireSub, !s.guns ? 'NO GUN' : s.safe ? 'SAFE ZONE' : s.overheated ? 'OVERHEAT' : 'HOLD');
    w('heat', E.heat, s.heat);
    // rocket / missile
    const n = s.sec ? s.ammo : 0;
    txt('secName', E.secName, s.sec ? SEC_NAME[s.sec] : 'EMPTY');
    cls('sec', E.sec, 'dis', !s.sec || s.safe);
    cls('sec', E.sec, 'locked', s.lockState === 'locked');
    txt('secSub', E.secSub, !s.sec ? 'NO AMMO' : s.safe ? 'SAFE ZONE' : s.lockState === 'locked' ? 'LOCKED' : s.lockState === 'locking' ? `LOCK ${Math.round(s.lockProg * 100)}%` : `${n} LEFT`);
    w('lock', E.lock, s.sec ? s.lockProg : 0);
    // switch / target / boost
    txt('wpnSub', E.wpnSub, s.otherSec ? '→ ' + SEC_NAME[s.otherSec] : 'ONLY ONE');
    cls('wpn', E.wpn, 'dis', !s.otherSec);
    txt('tgtSub', E.tgtSub, s.target || 'NONE');
    txt('boostSub', E.boostSub, s.boostOk ? 'HOLD' : 'NO FUEL');
    cls('boost', E.boost, 'dis', !s.boostOk);
  }
  // ---------------- controls guide ----------------
  // Highlights every on-screen control with a numbered label beside it. Tap anywhere to close.
  showGuide() {
    if (!this.touchRoot || this.touchRoot.style.display === 'none') return false;
    this.hideGuide();
    this.releaseAll();
    const C = S.controls, rollStick = C.stickX === 'roll', combat = !this.touchRoot.classList.contains('nocombat');
    // [selectors (one highlight around all of them), name, what it does]; numbered in reading order
    const items = [
      [['#tAimZone .t-idle'], 'AIM', rollStick ? 'Drag: nose up/down + roll' : 'Drag: nose up/down + turn'],
      C.touchRcs && [['#tRcsZone .t-idle'], 'STRAFE', 'Drag: slide sideways, up or down'],
      [['#tThr'], 'THROTTLE', 'Up = faster · REV = backwards'],
      [['#tStop'], 'STOP', 'Engine power to 0%'],
      [['#tRollL', '#tRollR'], rollStick ? 'YAW' : 'ROLL', rollStick ? 'Turn nose left / right' : 'Spin left / right'],
      [['#tBoost'], 'BOOST', 'Hold: extra thrust, unlimited'],
      combat && [['#tFire'], 'GUN', 'Hold to fire · bar = heat'],
      combat && [['#tFire2'], 'ROCKET / MISSILE', 'Target ahead = lock, tap = launch'],
      combat && [['#tWpn'], 'SWITCH', 'Rocket ↔ missile'],
      combat && [['#tTgt'], 'TARGET', 'Next enemy'],
      [['#hbPause', '#hbCam', '#hbFA', '#hbScore', '#hbGyro', '#hbCal'], 'TOP BAR', 'Menu · camera · flight assist · score · gyro'],
    ].filter(Boolean);
    const g = document.createElement('div');
    g.id = 'tGuide';
    g.setAttribute('role', 'dialog');
    g.setAttribute('aria-label', 'Touch controls guide');
    g.innerHTML = `<svg class="tg-lines" width="100%" height="100%"></svg><div class="tg-title"><b>TOUCH CONTROLS</b><span>Tap anywhere to fly · open again from Menu</span></div>`;
    this.layer.appendChild(g);
    const lines = g.firstElementChild;
    const W = innerWidth, H = innerHeight, pad = 6;
    const visible = el => el && getComputedStyle(el).display !== 'none' && !el.closest('.hide') && el.getBoundingClientRect().width > 4;
    const targets = [];
    items.forEach(([sels, name, desc]) => {
      const els = sels.map(q => document.querySelector(q)).filter(visible);
      if (!els.length) return;
      const r = { l: 1e9, t: 1e9, r: -1e9, b: -1e9 };
      for (const el of els) { const q = el.getBoundingClientRect(); r.l = Math.min(r.l, q.left); r.t = Math.min(r.t, q.top); r.r = Math.max(r.r, q.right); r.b = Math.max(r.b, q.bottom); }
      r.l -= 4; r.t -= 4; r.r += 4; r.b += 4;
      targets.push({ r, name, desc, n: targets.length + 1 });
    });
    const tt = g.querySelector('.tg-title').getBoundingClientRect();
    const placed = [{ l: tt.left, t: tt.top, r: tt.right, b: tt.bottom }];
    const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    for (const tg of targets) {
      const r = tg.r, hl = document.createElement('div');
      hl.className = 'tg-hl';
      Object.assign(hl.style, { left: r.l + 'px', top: r.t + 'px', width: r.r - r.l + 'px', height: r.b - r.t + 'px' });
      hl.innerHTML = `<i>${tg.n}</i>`;
      g.appendChild(hl);
    }
    // place the most crowded controls first, each label where it covers nothing important
    const crowd = tg => targets.filter(o => o !== tg && Math.hypot((o.r.l + o.r.r - tg.r.l - tg.r.r) / 2, (o.r.t + o.r.b - tg.r.t - tg.r.b) / 2) < 170).length;
    for (const tg of [...targets].sort((a, b) => crowd(b) - crowd(a))) {
      const r = tg.r, cx = (r.l + r.r) / 2, cy = (r.t + r.b) / 2;
      const c = document.createElement('div');
      c.className = 'tg-c';
      c.innerHTML = `<b><i>${tg.n}</i>${tg.name}</b><span>${tg.desc}</span>`;
      g.appendChild(c);
      const w = c.offsetWidth, h = c.offsetHeight;
      const xs = [r.l - w - 10, r.l - w - 70, r.l - w - 140, r.r + 10, r.r + 70, cx - w / 2];
      const ys = [cy - h / 2, r.t - h - 8, r.b + 8, cy - h * 1.5, cy + h / 2];
      let best = null, bestScore = Infinity;
      for (const x0 of xs) for (const y0 of ys) {
        const x = Math.min(Math.max(pad, x0), W - w - pad), y = Math.min(Math.max(pad, y0), H - h - pad);
        const bx = { l: x, t: y, r: x + w, b: y + h };
        let score = Math.hypot(x + w / 2 - cx, y + h / 2 - cy) * 0.6;
        for (const o of placed) score += overlap(bx, o) * 25;
        for (const o of targets) score += overlap(bx, o.r) * (o === tg ? 12 : 8);
        if (score < bestScore) { bestScore = score; best = bx; }
      }
      c.style.left = best.l + 'px'; c.style.top = best.t + 'px';
      placed.push(best);
      // connector from the label to its control
      const px = Math.min(Math.max(cx, best.l), best.r), py = Math.min(Math.max(cy, best.t), best.b);
      const qx = Math.min(Math.max(px, r.l), r.r), qy = Math.min(Math.max(py, r.t), r.b);
      if (Math.hypot(px - qx, py - qy) > 6) lines.insertAdjacentHTML('beforeend', `<line x1="${px}" y1="${py}" x2="${qx}" y2="${qy}"/>`);
    }
    const close = e => { e.preventDefault(); this.hideGuide(); };
    g.addEventListener('pointerdown', close);
    this.guideEl = g;
    return true;
  }
  hideGuide() {
    if (!this.guideEl) return;
    this.guideEl.remove(); this.guideEl = null;
    if (!S.controls.touchGuideSeen) { S.controls.touchGuideSeen = true; saveSettings(); }
  }

  // labels and sizes that follow the Controls settings
  applyTouchPrefs() {
    const r = this.touchRoot; if (!r) return;
    const C = S.controls, yawBtns = C.stickX === 'roll';
    const L = r.querySelector('#tRollL'), Rb = r.querySelector('#tRollR');
    L.querySelector('.ic').innerHTML = yawBtns ? ICON.yawL : ICON.rollL; Rb.querySelector('.ic').innerHTML = yawBtns ? ICON.yawR : ICON.rollR;
    L.querySelector('b').textContent = Rb.querySelector('b').textContent = yawBtns ? 'YAW' : 'ROLL';
    L.setAttribute('aria-label', yawBtns ? 'Yaw left' : 'Roll left'); Rb.setAttribute('aria-label', yawBtns ? 'Yaw right' : 'Roll right');
    r.querySelector('#tAimSub').textContent = yawBtns ? 'pitch · roll' : 'pitch · turn';
    r.style.setProperty('--tbs', String(C.touchSize || 1));
    r.classList.toggle('no-rcs', !C.touchRcs);
  }

  // ---------------- gyroscope ----------------
  async enableGyro(fromClick = true) {
    if (typeof DeviceOrientationEvent === 'undefined') return 'unsupported';
    if (fromClick && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try { const r = await DeviceOrientationEvent.requestPermission(); if (r !== 'granted') return 'denied'; } catch (e) { return 'denied'; }
    }
    if (!this._gyroHandler) {
      const euler = new THREE.Euler(), q0 = new THREE.Quaternion();
      this._gyroHandler = e => {
        if (e.alpha == null && e.beta == null) return;
        const orient = (screen.orientation?.angle ?? window.orientation ?? 0) * DEG;
        euler.set((e.beta || 0) * DEG, (e.alpha || 0) * DEG, -(e.gamma || 0) * DEG, 'YXZ');
        this.gyro.q.setFromEuler(euler).multiply(qX).multiply(q0.setFromAxisAngle(zee, -orient));
        this.gyro.has = true;
      };
      addEventListener('deviceorientation', this._gyroHandler);
    }
    this.gyro.active = true;
    return 'ok';
  }
  disableGyro() { this.gyro.active = false; }
  calibrate() {
    if (!this.gyro.has) return false;
    const q = this.gyro.q;
    S.controls.calib = [q.x, q.y, q.z, q.w];
    saveSettings();
    return true;
  }
  readGyro() {
    const g = this.gyro;
    if (!g.active || !g.has || !S.controls.gyro) { g.pitch = g.steer = 0; return; }
    if (!S.controls.calib) this.calibrate();
    const c = S.controls.calib;
    const rel = new THREE.Quaternion(c[0], c[1], c[2], c[3]).invert().multiply(g.q);
    const e = new THREE.Euler().setFromQuaternion(rel, 'YXZ');
    const C = S.controls;
    const shape = deg => { const a = Math.abs(deg) - C.gyroDeadzone; return a <= 0 ? 0 : Math.sign(deg) * clamp(a / C.gyroMaxAngle * C.gyroSens, 0, 1); };
    const pDeg = e.x / DEG, sDeg = -e.z / DEG;
    g.raw = [pDeg, sDeg];
    g.pitch = shape(pDeg) * (C.invertPitch ? -1 : 1);
    g.steer = shape(sDeg) * (C.invertSteer ? -1 : 1);
  }

  // ---------------- combine ----------------
  update(dt) {
    const o = this.out, k = this.keys, t = this.touch;
    this.readGyro();
    const key = c => k.has(c) ? 1 : 0;
    let pitch = key('ArrowDown') - key('ArrowUp');
    let yaw = key('ArrowRight') - key('ArrowLeft');
    let roll = key('KeyD') - key('KeyA');
    let sx = key('KeyE') - key('KeyQ');
    let sy = key('KeyR') - key('KeyF');
    if (k.has('KeyW')) this.throttle = Math.min(1, this.throttle + dt * 0.7);
    if (k.has('KeyS')) this.throttle = Math.max(-0.25, this.throttle - dt * 0.7);
    // mouse stick
    if (this.locked) { yaw += this.mouse.x; pitch += -this.mouse.y; }
    // touch: aim stick (pitch + yaw or roll), RCS stick (strafe), buttons for the remaining rotation axis
    const C = S.controls, aim = this.sticks.aim, rcs = this.sticks.rcs;
    const ss = C.stickSens, curve = v => Math.sign(v) * Math.pow(Math.abs(v), C.stickExpo || 1);
    const ax = curve(aim.x) * ss, ay = curve(aim.y) * ss * (C.invertStick ? -1 : 1);
    pitch += -ay;
    const btn = (t.rollR ? 1 : 0) - (t.rollL ? 1 : 0);
    if (C.stickX === 'roll') { roll += ax; yaw += btn; } else { yaw += ax; roll += btn; }
    sx += rcs.x * (C.rcsSens || 1); sy += -rcs.y * (C.rcsSens || 1);
    // gyro: pitch + steering (roll or yaw)
    pitch += this.gyro.pitch;
    if (S.controls.gyroSteer === 'yaw') yaw += this.gyro.steer; else roll += this.gyro.steer;
    o.pitch = clamp(pitch, -1, 1); o.yaw = clamp(yaw, -1, 1); o.roll = clamp(roll, -1, 1);
    o.sx = clamp(sx, -1, 1); o.sy = clamp(sy, -1, 1);
    o.throttle = this.throttle;
    o.boost = k.has('ShiftLeft') || k.has('ShiftRight') || t.boost;
    o.fire = k.has('Space') || this.mouse.l || t.fire;
    o.fire2 = k.has('KeyV') || this.mouse.r || t.fire2;
    if (this.touchRoot.style.display !== 'none') this.thrUI(this.throttle);
    return o;
  }
}
