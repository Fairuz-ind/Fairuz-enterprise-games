// Controls (GDD §9): gyroscope as primary on Android, plus on-screen manual input,
// keyboard + mouse on desktop. All sources are summed into one flight input.
import * as THREE from 'three';
import { S, saveSettings } from './settings.js';
import { clamp } from './util.js';

const DEG = Math.PI / 180;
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
      <div class="t-zone t-zone-aim" id="tAimZone"><div class="t-idle"><span>AIM</span></div></div>
      <div class="t-zone t-zone-rcs" id="tRcsZone"><div class="t-idle"><span>RCS</span></div></div>
      <div class="t-stick" id="tAimBase"><div class="t-knob"></div></div>
      <div class="t-stick rcs" id="tRcsBase"><div class="t-knob"></div></div>
      <button class="t-btn t-small t-stop" id="tStop" aria-label="Zero throttle">STOP</button>
      <div class="t-throttle" id="tThr"><div class="t-thr-rev"></div><div class="t-thr-fill" id="tThrFill"></div><div class="t-thr-lbl" id="tThrLbl">0%</div></div>
      <button class="t-btn t-roll" id="tRollL" aria-label="Roll left">⟲</button>
      <button class="t-btn t-roll" id="tRollR" aria-label="Roll right">⟳</button>
      <button class="t-btn t-fire" id="tFire">FIRE</button>
      <button class="t-btn t-fire2" id="tFire2">MSL</button>
      <button class="t-btn t-boost" id="tBoost">BOOST</button>
      <button class="t-btn t-small" id="tWpn">WPN</button>
      <button class="t-btn t-small" id="tTgt">TGT</button>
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
    this.setFire2Label = (s) => { $('tFire2').textContent = s; };
    this.applyTouchPrefs();
  }
  // labels and sizes that follow the Controls settings
  applyTouchPrefs() {
    const r = this.touchRoot; if (!r) return;
    const C = S.controls, yawBtns = C.stickX === 'roll';
    const L = r.querySelector('#tRollL'), Rb = r.querySelector('#tRollR');
    L.textContent = yawBtns ? '◀' : '⟲'; Rb.textContent = yawBtns ? '▶' : '⟳';
    L.setAttribute('aria-label', yawBtns ? 'Yaw left' : 'Roll left'); Rb.setAttribute('aria-label', yawBtns ? 'Yaw right' : 'Roll right');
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
