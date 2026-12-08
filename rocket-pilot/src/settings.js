// Persistent player settings (localStorage, guarded — storage may be unavailable).
import { CFG } from './config.js';

const KEY = 'rocketpilot.settings.v1';

export const HUD_ELEMENTS = ['flight', 'status', 'weapons', 'radar', 'target', 'match', 'feed'];

// Positions are anchors in screen fractions (0..1). Each element is placed with its own
// anchor point (ax, ay) at (x, y) so layouts survive any Android aspect ratio.
export const HUD_PRESETS = {
  default: {
    flight:  { x: 0.015, y: 0.30, ax: 0, ay: 0, s: 1, o: 1, v: true },
    status:  { x: 0.015, y: 0.60, ax: 0, ay: 0, s: 1, o: 1, v: true },
    weapons: { x: 0.985, y: 0.30, ax: 1, ay: 0, s: 1, o: 1, v: true },
    radar:   { x: 0.985, y: 0.015, ax: 1, ay: 0, s: 1, o: 1, v: true },
    target:  { x: 0.75, y: 0.015, ax: 1, ay: 0, s: 1, o: 1, v: true },
    match:   { x: 0.5, y: 0.012, ax: 0.5, ay: 0, s: 1, o: 1, v: true },
    feed:    { x: 0.015, y: 0.11, ax: 0, ay: 0, s: 1, o: 1, v: true },
  },
  compact: {
    flight:  { x: 0.30, y: 0.80, ax: 0.5, ay: 0.5, s: 0.85, o: 0.9, v: true },
    status:  { x: 0.70, y: 0.80, ax: 0.5, ay: 0.5, s: 0.85, o: 0.9, v: true },
    weapons: { x: 0.985, y: 0.22, ax: 1, ay: 0, s: 0.85, o: 0.9, v: true },
    radar:   { x: 0.985, y: 0.015, ax: 1, ay: 0, s: 0.8, o: 0.9, v: true },
    target:  { x: 0.5, y: 0.13, ax: 0.5, ay: 0, s: 0.85, o: 0.9, v: true },
    match:   { x: 0.5, y: 0.012, ax: 0.5, ay: 0, s: 0.85, o: 0.9, v: true },
    feed:    { x: 0.015, y: 0.11, ax: 0, ay: 0, s: 0.8, o: 0.8, v: true },
  },
  minimal: {
    flight:  { x: 0.015, y: 0.35, ax: 0, ay: 0, s: 0.8, o: 0.75, v: true },
    status:  { x: 0.015, y: 0.62, ax: 0, ay: 0, s: 0.8, o: 0.75, v: true },
    weapons: { x: 0.985, y: 0.32, ax: 1, ay: 0, s: 0.8, o: 0.75, v: true },
    radar:   { x: 0.985, y: 0.015, ax: 1, ay: 0, s: 0.75, o: 0.75, v: true },
    target:  { x: 0.75, y: 0.015, ax: 1, ay: 0, s: 0.8, o: 0.75, v: false },
    match:   { x: 0.5, y: 0.012, ax: 0.5, ay: 0, s: 0.8, o: 0.75, v: true },
    feed:    { x: 0.015, y: 0.11, ax: 0, ay: 0, s: 0.8, o: 0.7, v: false },
  },
  // phones/tablets: keeps the panels clear of the on-screen stick, throttle and buttons
  touch: {
    flight:  { x: 0.085, y: 0.135, ax: 0, ay: 0, s: 0.62, o: 0.95, v: true },
    status:  { x: 0.255, y: 0.135, ax: 0, ay: 0, s: 0.62, o: 0.95, v: true },
    weapons: { x: 0.745, y: 0.255, ax: 1, ay: 0, s: 0.62, o: 0.95, v: true },
    radar:   { x: 0.985, y: 0.015, ax: 1, ay: 0, s: 0.62, o: 0.95, v: true },
    target:  { x: 0.75, y: 0.015, ax: 1, ay: 0, s: 0.7, o: 0.95, v: true },
    match:   { x: 0.5, y: 0.012, ax: 0.5, ay: 0, s: 0.7, o: 0.95, v: true },
    feed:    { x: 0.5, y: 0.965, ax: 0.5, ay: 1, s: 0.7, o: 0.85, v: true },
  },
};

export const COARSE_POINTER = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const HUD_DEFAULT = COARSE_POINTER ? 'touch' : 'default';

function clone(o) { return JSON.parse(JSON.stringify(o)); }

export const DEFAULTS = {
  name: 'PILOT-' + Math.floor(100 + Math.random() * 900),
  ship: 0,
  color: '#3fa9ff',
  loadout: CFG.loadout.default.slice(),
  graphics: 'medium',
  camera: 'tp',
  controls: {
    gyro: false, gyroSens: 1.0, gyroDeadzone: 2.5, gyroMaxAngle: 28,
    gyroSteer: 'roll', invertPitch: false, invertSteer: false,
    stickSens: 1.0, mouseSens: 1.0, invertMouseY: false,
    touch: 'auto', // auto | on | off
    stickX: 'yaw',       // aim stick left/right: 'yaw' (buttons roll) | 'roll' (buttons yaw)
    invertStick: false,  // aim stick up/down
    stickExpo: 1.0,      // response curve: 1 = linear, higher = finer near centre
    rcsSens: 1.0,        // RCS strafe stick strength
    touchRcs: true,      // show the RCS strafe stick
    touchSize: 1.0,      // on-screen button scale
    touchHaptics: true,  // short vibration on button press (Android)
    touchGuideSeen: false, // the numbered controls guide shows on the first touch flight
    calib: null,   // calibrated neutral quaternion [x,y,z,w]
  },
  assist: { mode: 'full', rotPitch: true, rotYaw: true, rotRoll: true, trans: true },
  audio: { music: 0.5, sfx: 0.8, engine: 0.6, alerts: 0.9 },
  hud: { fp: clone(HUD_PRESETS[HUD_DEFAULT]), tp: clone(HUD_PRESETS[HUD_DEFAULT]), opacity: 1 },
  lastIp: '',
};

function merge(base, over) {
  if (!over || typeof over !== 'object') return base;
  for (const k of Object.keys(base)) {
    if (over[k] === undefined) continue;
    if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) merge(base[k], over[k]);
    else base[k] = over[k];
  }
  return base;
}

function load() {
  const s = clone(DEFAULTS);
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) merge(s, JSON.parse(raw));
  } catch (e) { /* storage unavailable */ }
  for (const m of ['fp', 'tp']) for (const el of HUD_ELEMENTS) if (!s.hud[m][el]) s.hud[m][el] = clone(HUD_PRESETS[HUD_DEFAULT][el]);
  return s;
}

export const S = load();

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* ignore */ }
}

export function applyHudPreset(mode, preset) {
  S.hud[mode] = clone(HUD_PRESETS[preset] || HUD_PRESETS[HUD_DEFAULT]);
  saveSettings();
}

export function assistAxes() {
  const a = S.assist;
  switch (a.mode) {
    case 'full': return { pitch: true, yaw: true, roll: true, trans: true };
    case 'partial': return { pitch: true, yaw: true, roll: true, trans: false };
    case 'manual': return { pitch: false, yaw: false, roll: false, trans: false };
    default: return { pitch: a.rotPitch, yaw: a.rotYaw, roll: a.rotRoll, trans: a.trans };
  }
}
