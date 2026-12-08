// Procedural WebAudio sound (GDD §17.3-17.4): engine, weapons, warnings, explosions, dynamic music.
import { S } from './settings.js';

export class AudioSys {
  constructor() { this.ctx = null; this.musicMode = null; this.intensity = 0; this.lockT = 0; this.warnT = 0; }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC(); } catch (e) { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = 0.9;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp); comp.connect(c.destination);
    this.bus = {};
    for (const k of ['music', 'sfx', 'engine', 'alerts']) { const g = c.createGain(); g.connect(this.master); this.bus[k] = g; }
    this.applyVolumes();
    const len = c.sampleRate * 1.5;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.buildEngine();
    this.buildTones();
    this.nextNote = 0; this.step = 0;
    this.timer = setInterval(() => this.schedule(), 30);
  }
  applyVolumes() {
    if (!this.ctx) return;
    const a = S.audio;
    this.bus.music.gain.value = a.music * 0.5;
    this.bus.sfx.gain.value = a.sfx * 0.8;
    this.bus.engine.gain.value = a.engine * 0.55;
    this.bus.alerts.gain.value = a.alerts * 0.5;
  }
  now() { return this.ctx.currentTime; }
  noiseSrc() { const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.loop = true; return s; }

  // ---------------- engine hum ----------------
  buildEngine() {
    const c = this.ctx;
    this.eGain = c.createGain(); this.eGain.gain.value = 0;
    this.eFilter = c.createBiquadFilter(); this.eFilter.type = 'lowpass'; this.eFilter.frequency.value = 300; this.eFilter.Q.value = 2;
    this.eOsc1 = c.createOscillator(); this.eOsc1.type = 'sawtooth'; this.eOsc1.frequency.value = 55;
    this.eOsc2 = c.createOscillator(); this.eOsc2.type = 'sawtooth'; this.eOsc2.frequency.value = 110.7;
    const n = this.noiseSrc(); this.eNoiseF = c.createBiquadFilter(); this.eNoiseF.type = 'bandpass'; this.eNoiseF.frequency.value = 500; this.eNoiseF.Q.value = 0.7;
    this.eNoiseG = c.createGain(); this.eNoiseG.gain.value = 0;
    n.connect(this.eNoiseF); this.eNoiseF.connect(this.eNoiseG); this.eNoiseG.connect(this.bus.engine);
    this.eOsc1.connect(this.eFilter); this.eOsc2.connect(this.eFilter); this.eFilter.connect(this.eGain); this.eGain.connect(this.bus.engine);
    this.eOsc1.start(); this.eOsc2.start(); n.start();
  }
  engine(on, thr = 0, boost = false) {
    if (!this.ctx) return;
    const t = this.now();
    const g = on ? 0.18 + thr * 0.22 : 0;
    this.eGain.gain.setTargetAtTime(g, t, 0.08);
    this.eFilter.frequency.setTargetAtTime(220 + thr * 1100 + (boost ? 900 : 0), t, 0.1);
    this.eOsc1.frequency.setTargetAtTime(48 + thr * 34 + (boost ? 20 : 0), t, 0.15);
    this.eOsc2.frequency.setTargetAtTime(97 + thr * 70 + (boost ? 45 : 0), t, 0.15);
    this.eNoiseG.gain.setTargetAtTime(on ? (0.05 + thr * 0.12 + (boost ? 0.35 : 0)) : 0, t, 0.08);
    this.eNoiseF.frequency.setTargetAtTime(boost ? 1600 : 500 + thr * 500, t, 0.1);
  }

  // ---------------- one-shots ----------------
  env(node, t, a, peak, dec) { node.gain.setValueAtTime(0.0001, t); node.gain.exponentialRampToValueAtTime(peak, t + a); node.gain.exponentialRampToValueAtTime(0.0001, t + a + dec); }
  vol(dist) { return dist == null ? 1 : Math.max(0, 1 - dist / 2500) ** 1.5; }
  gun(dist) {
    if (!this.ctx) return; const v = this.vol(dist); if (v < 0.02) return;
    const c = this.ctx, t = this.now();
    const o = c.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(180, t + 0.06);
    const g = c.createGain(); this.env(g, t, 0.003, 0.12 * v, 0.07);
    const n = c.createBufferSource(); n.buffer = this.noise; const nf = c.createBiquadFilter(); nf.type = 'highpass'; nf.frequency.value = 2500;
    const ng = c.createGain(); this.env(ng, t, 0.002, 0.1 * v, 0.05);
    o.connect(g); g.connect(this.bus.sfx); n.connect(nf); nf.connect(ng); ng.connect(this.bus.sfx);
    o.start(t); o.stop(t + 0.1); n.start(t, Math.random()); n.stop(t + 0.08);
  }
  launch(heavy, dist) {
    if (!this.ctx) return; const v = this.vol(dist); if (v < 0.02) return;
    const c = this.ctx, t = this.now();
    const n = c.createBufferSource(); n.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(heavy ? 300 : 600, t); f.frequency.exponentialRampToValueAtTime(heavy ? 2400 : 3200, t + 0.5);
    const g = c.createGain(); this.env(g, t, 0.02, 0.5 * v, heavy ? 1.0 : 0.6);
    n.connect(f); f.connect(g); g.connect(this.bus.sfx); n.start(t, Math.random()); n.stop(t + 1.2);
  }
  explosion(dist, big = true) {
    if (!this.ctx) return; const v = this.vol(dist == null ? null : dist * 0.6); if (v < 0.02) return;
    const c = this.ctx, t = this.now();
    const n = c.createBufferSource(); n.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(2200, t); f.frequency.exponentialRampToValueAtTime(120, t + 1.4);
    const g = c.createGain(); this.env(g, t, 0.01, (big ? 0.9 : 0.5) * v, big ? 1.6 : 0.8);
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.6);
    const og = c.createGain(); this.env(og, t, 0.005, 0.7 * v, 0.7);
    n.connect(f); f.connect(g); g.connect(this.bus.sfx); o.connect(og); og.connect(this.bus.sfx);
    n.start(t, Math.random()); n.stop(t + 2); o.start(t); o.stop(t + 0.8);
  }
  shieldHit() {
    if (!this.ctx) return; const c = this.ctx, t = this.now();
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(1800, t); o.frequency.exponentialRampToValueAtTime(500, t + 0.18);
    const g = c.createGain(); this.env(g, t, 0.004, 0.22, 0.2);
    o.connect(g); g.connect(this.bus.alerts); o.start(t); o.stop(t + 0.25);
  }
  hullHit() {
    if (!this.ctx) return; const c = this.ctx, t = this.now();
    const n = c.createBufferSource(); n.buffer = this.noise; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
    const g = c.createGain(); this.env(g, t, 0.003, 0.5, 0.25);
    n.connect(f); f.connect(g); g.connect(this.bus.sfx); n.start(t, Math.random()); n.stop(t + 0.3);
  }
  ui(kind = 'click') {
    if (!this.ctx) return; const c = this.ctx, t = this.now();
    const o = c.createOscillator(); o.type = 'sine';
    const f0 = kind === 'back' ? 520 : kind === 'ok' ? 880 : 700;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * (kind === 'back' ? 0.7 : 1.4), t + 0.07);
    const g = c.createGain(); this.env(g, t, 0.003, 0.12, 0.09);
    o.connect(g); g.connect(this.bus.sfx); o.start(t); o.stop(t + 0.12);
  }
  chime(freqs = [660, 880, 1320]) {
    if (!this.ctx) return; const c = this.ctx; let t = this.now();
    for (const f of freqs) { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f; const g = c.createGain(); this.env(g, t, 0.005, 0.18, 0.25); o.connect(g); g.connect(this.bus.alerts); o.start(t); o.stop(t + 0.3); t += 0.09; }
  }

  // ---------------- lock / warning tones (per frame) ----------------
  buildTones() {
    const c = this.ctx;
    this.lockOsc = c.createOscillator(); this.lockOsc.type = 'sine'; this.lockOsc.frequency.value = 1250;
    this.lockG = c.createGain(); this.lockG.gain.value = 0;
    this.lockOsc.connect(this.lockG); this.lockG.connect(this.bus.alerts); this.lockOsc.start();
    this.warnOsc = c.createOscillator(); this.warnOsc.type = 'square'; this.warnOsc.frequency.value = 700;
    const wf = c.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 2200;
    this.warnG = c.createGain(); this.warnG.gain.value = 0;
    this.warnOsc.connect(wf); wf.connect(this.warnG); this.warnG.connect(this.bus.alerts); this.warnOsc.start();
  }
  tones(dt, lock, warn) {
    if (!this.ctx) return;
    const t = this.now();
    this.lockT += dt; this.warnT += dt;
    let lg = 0;
    if (lock === 'locking') lg = (this.lockT % 0.18) < 0.07 ? 0.12 : 0;
    else if (lock === 'locked') { lg = 0.1; this.lockOsc.frequency.setTargetAtTime(1650, t, 0.01); }
    if (lock !== 'locked') this.lockOsc.frequency.setTargetAtTime(1250, t, 0.01);
    this.lockG.gain.setTargetAtTime(lg, t, 0.005);
    let wg = 0;
    if (warn === 'missile') { wg = (this.warnT % 0.25) < 0.12 ? 0.16 : 0; this.warnOsc.frequency.setTargetAtTime((this.warnT % 0.5) < 0.25 ? 900 : 650, t, 0.005); }
    else if (warn === 'locked') { wg = (this.warnT % 0.6) < 0.3 ? 0.1 : 0; this.warnOsc.frequency.setTargetAtTime(620, t, 0.01); }
    else if (warn === 'alarm') { wg = (this.warnT % 1.0) < 0.4 ? 0.07 : 0; this.warnOsc.frequency.setTargetAtTime(480, t, 0.01); }
    this.warnG.gain.setTargetAtTime(wg, t, 0.005);
  }
  silenceTones() { if (!this.ctx) return; const t = this.now(); this.lockG.gain.setTargetAtTime(0, t, 0.01); this.warnG.gain.setTargetAtTime(0, t, 0.01); }

  // ---------------- music sequencer ----------------
  music(mode) { this.musicMode = mode; }
  setIntensity(x) { this.intensity = x; }
  schedule() {
    if (!this.ctx || !this.musicMode) return;
    const c = this.ctx;
    const bpm = this.musicMode === 'combat' ? 134 : 112;
    const stepDur = 60 / bpm / 4;
    if (this.nextNote < c.currentTime) this.nextNote = c.currentTime + 0.05;
    while (this.nextNote < c.currentTime + 0.12) {
      this.playStep(this.step, this.nextNote, stepDur);
      this.nextNote += stepDur;
      this.step = (this.step + 1) % 256;
    }
  }
  playStep(step, t, sd) {
    const combat = this.musicMode === 'combat';
    const bar = Math.floor(step / 16) % 4, s = step % 16;
    // Dm - Bb - C - Am  (military / tense)
    const roots = [38, 34, 36, 33];
    const chords = [[62, 65, 69], [58, 62, 65], [60, 64, 67], [57, 60, 64]];
    const r = roots[bar];
    const I = this.intensity;
    if (s % 4 === 0 && (combat || s % 8 === 0)) this.kick(t, combat ? 0.55 : 0.35);
    if (combat && (s === 4 || s === 12)) this.snare(t, 0.25);
    if (combat && s % 2 === 0 && I > 0.2) this.hat(t, 0.05 + I * 0.05);
    if (!combat && (s === 6 || s === 14) && bar % 2) this.hat(t, 0.04);
    if (combat ? s % 2 === 0 : s % 4 === 0 || s === 14) this.bass(t, r + (s === 14 ? 12 : 0), sd * (combat ? 1.6 : 3), combat ? 0.22 : 0.18);
    if (s === 0) this.pad(t, chords[bar], sd * 16, combat ? 0.05 : 0.07);
    if ((combat && I > 0.45 && (s === 0 || s === 3 || s === 6 || s === 10)) || (!combat && bar % 2 === 1 && (s === 0 || s === 3 || s === 6)))
      this.lead(t, chords[bar][(s / 3 | 0) % 3] + 12, sd * 2, combat ? 0.05 : 0.04);
  }
  m2f(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  kick(t, v) { const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12); this.env(g, t, 0.002, v, 0.22); o.connect(g); g.connect(this.bus.music); o.start(t); o.stop(t + 0.3); }
  snare(t, v) { const c = this.ctx, n = c.createBufferSource(); n.buffer = this.noise; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; const g = c.createGain(); this.env(g, t, 0.002, v, 0.16); n.connect(f); f.connect(g); g.connect(this.bus.music); n.start(t, Math.random()); n.stop(t + 0.2); }
  hat(t, v) { const c = this.ctx, n = c.createBufferSource(); n.buffer = this.noise; const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000; const g = c.createGain(); this.env(g, t, 0.001, v, 0.04); n.connect(f); f.connect(g); g.connect(this.bus.music); n.start(t, Math.random()); n.stop(t + 0.06); }
  bass(t, m, d, v) { const c = this.ctx, o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = this.m2f(m); const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(220, t + d); const g = c.createGain(); this.env(g, t, 0.005, v, d); o.connect(f); f.connect(g); g.connect(this.bus.music); o.start(t); o.stop(t + d + 0.05); }
  pad(t, notes, d, v) { const c = this.ctx; for (const m of notes) for (const det of [-7, 7]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = this.m2f(m - 12); o.detune.value = det; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v / 3, t + d * 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + d); o.connect(f); f.connect(g); g.connect(this.bus.music); o.start(t); o.stop(t + d + 0.05); } }
  lead(t, m, d, v) { const c = this.ctx, o = c.createOscillator(); o.type = 'square'; o.frequency.value = this.m2f(m); const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2400; const g = c.createGain(); this.env(g, t, 0.01, v, d); o.connect(f); f.connect(g); g.connect(this.bus.music); o.start(t); o.stop(t + d + 0.05); }
}

export const audio = new AudioSys();
