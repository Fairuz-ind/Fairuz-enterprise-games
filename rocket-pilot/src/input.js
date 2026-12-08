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
    this.touch = { stick: null, stickX: 0, stickY: 0, rcsMode: false, fire: false, fire2: false, boost: false, rollL: false, rollR: false, thrPtr: null };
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
    this.touchRoot.style.display = v && this.touchVisible() ? 'block' : 'none';
    if (!v) { this.releaseAll(); if (document.pointerLockElement) document.exitPointerLock?.(); }
  }
  releaseAll() {
    const t = this.touch; t.stick = null; t.stickX = t.stickY = 0; t.fire = t.fire2 = t.boost = t.rollL = t.rollR = false;
    this.mouse.l = this.mouse.r = false; this.keys.clear();
    this.stickKnob && (this.stickBase.style.display = 'none');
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
  buildTouch() {
    const root = document.createElement('div');
    root.id = 'touch';
    root.innerHTML = `
      <div class="t-zone" id="tStickZone"></div>
      <div class="t-stick" id="tStickBase"><div class="t-knob" id="tKnob"></div></div>
      <div class="t-throttle" id="tThr"><div class="t-thr-rev"></div><div class="t-thr-fill" id="tThrFill"></div><div class="t-thr-lbl" id="tThrLbl">0%</div></div>
      <button class="t-btn t-roll" id="tRollL" aria-label="Roll left">⟲</button>
      <button class="t-btn t-roll" id="tRollR" aria-label="Roll right">⟳</button>
      <button class="t-btn t-small" id="tRcs">RCS</button>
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
    this.stickBase = $('tStickBase'); this.stickKnob = $('tKnob');
    const zone = $('tStickZone');
    const t = this.touch;
    zone.addEventListener('pointerdown', e => {
      if (t.stick !== null) return;
      t.stick = e.pointerId; t.ox = e.clientX; t.oy = e.clientY;
      zone.setPointerCapture(e.pointerId);
      this.stickBase.style.display = 'block';
      this.stickBase.style.left = e.clientX + 'px'; this.stickBase.style.top = e.clientY + 'px';
      this.stickKnob.style.transform = 'translate(-50%,-50%)';
    });
    zone.addEventListener('pointermove', e => {
      if (e.pointerId !== t.stick) return;
      const R = 60;
      let dx = (e.clientX - t.ox) / R, dy = (e.clientY - t.oy) / R;
      const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
      t.stickX = dx; t.stickY = dy;
      this.stickKnob.style.transform = `translate(calc(-50% + ${dx * R}px), calc(-50% + ${dy * R}px))`;
    });
    const endStick = e => { if (e.pointerId !== t.stick) return; t.stick = null; t.stickX = t.stickY = 0; this.stickBase.style.display = 'none'; };
    zone.addEventListener('pointerup', endStick); zone.addEventListener('pointercancel', endStick);

    const thr = $('tThr'), fill = $('tThrFill'), lbl = $('tThrLbl');
    const setThr = e => {
      const r = thr.getBoundingClientRect();
      const f = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
      // bottom 18% of the slider is reverse/retro (negative throttle)
      this.throttle = f < 0.18 ? -(0.18 - f) / 0.18 * 0.25 : (f - 0.18) / 0.82;
      if (Math.abs(this.throttle) < 0.02) this.throttle = 0;
    };
    thr.addEventListener('pointerdown', e => { t.thrPtr = e.pointerId; thr.setPointerCapture(e.pointerId); setThr(e); });
    thr.addEventListener('pointermove', e => { if (e.pointerId === t.thrPtr) setThr(e); });
    thr.addEventListener('pointerup', e => { if (e.pointerId === t.thrPtr) t.thrPtr = null; });
    this.thrUI = (v) => {
      const f = v >= 0 ? 0.18 + v * 0.82 : 0.18 + v / 0.25 * 0.18;
      fill.style.height = (f * 100) + '%';
      fill.classList.toggle('rev', v < 0);
      lbl.textContent = v < 0 ? 'REV' : Math.round(v * 100) + '%';
    };
    const hold = (id, key) => {
      const b = $(id);
      b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); t[key] = true; b.classList.add('on'); });
      const up = () => { t[key] = false; b.classList.remove('on'); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    };
    hold('tFire', 'fire'); hold('tFire2', 'fire2'); hold('tBoost', 'boost'); hold('tRollL', 'rollL'); hold('tRollR', 'rollR');
    const tap = (id, fn) => $(id).addEventListener('pointerdown', e => { e.preventDefault(); fn(); });
    tap('tWpn', () => this.emit('cycleWeapon'));
    tap('tTgt', () => this.emit('cycleTarget'));
    tap('tRcs', () => { t.rcsMode = !t.rcsMode; $('tRcs').classList.toggle('on', t.rcsMode); });
    this.setFire2Label = (s) => { $('tFire2').textContent = s; };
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
    // touch stick
    const ss = S.controls.stickSens;
    if (t.rcsMode) { sx += t.stickX; sy += -t.stickY; }
    else { yaw += t.stickX * ss; pitch += -t.stickY * ss; }
    roll += (t.rollR ? 1 : 0) - (t.rollL ? 1 : 0);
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
