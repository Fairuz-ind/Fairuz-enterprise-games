// Player-side game session: local 6DOF flight (client-predicted), weapons & locking, rendering of
// all ships/missiles from host snapshots (with interpolation), cameras, HUD, audio and match screens.
import * as THREE from 'three';
import { CFG, MODES, loadoutStats } from './config.js';
import { S, saveSettings, assistAxes } from './settings.js';
import { makeFlightState, stepFlight, resolveCollision } from './flight.js';
import { buildShip, SHIPS } from './ships.js';
import { makeShieldMesh } from './fx.js';
import { STATUS_NAMES, shipGuns } from './host.js';
import { audio } from './audio.js';
import { clamp, damp, r2, r3, fmtDist, fmtTime, esc, glowTexture } from './util.js';

const tv = new THREE.Vector3(), tv2 = new THREE.Vector3(), tv3 = new THREE.Vector3(), tq = new THREE.Quaternion(), tq2 = new THREE.Quaternion();
const FWD = new THREE.Vector3(0, 0, -1);
const flameGeo = new THREE.ConeGeometry(1, 1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const flameMats = new Map();
function flameMat(color) {
  if (!flameMats.has(color)) flameMats.set(color, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.55), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  return flameMats.get(color);
}
const hexRGB = c => { const x = new THREE.Color(c); return [x.r, x.g, x.b]; };

// ------------------------------------------------------------------ ship view
class ShipView {
  constructor(client, info, isLocal) {
    this.c = client; this.id = info.id; this.isLocal = isLocal;
    this.root = new THREE.Group();
    client.scene.add(this.root);
    this.p = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3();
    this.thr = 0; this.boost = false; this.shield = CFG.defense.shieldMax; this.hull = 100; this.prot = false;
    this.visible = false; this.hitFlash = 0; this.smokeT = 0; this.engT = 0;
    this.shieldMesh = makeShieldMesh(CFG.ship.hitRadius * 1.12);
    this.root.add(this.shieldMesh);
    this.setInfo(info);
  }
  setInfo(info) {
    this.info = info;
    if (this.model && this.type === info.shipType && this.color === info.color) return;
    this.type = info.shipType; this.color = info.color; this.rgb = hexRGB(info.color);
    if (this.model) { this.root.remove(this.model.root); this.model.exterior.traverse(o => o.geometry?.dispose()); }
    this.model = buildShip(info.shipType, info.color, { cockpit: this.isLocal });
    this.root.add(this.model.root);
    this.flames = this.model.engines.map(([x, y, z, r]) => {
      const m = new THREE.Mesh(flameGeo, flameMat(info.color));
      m.position.set(x, y, z); m.scale.set(r, r, 0.01);
      this.model.exterior.add(m);
      return { m, r, pos: new THREE.Vector3(x, y, z) };
    });
    if (this.c.app.world.q.shadows) this.model.exterior.traverse(o => { if (o.isMesh) o.castShadow = true; });
  }
  update(dt, camPos, fp) {
    this.root.visible = this.visible;
    if (!this.visible) return;
    this.root.position.copy(this.p); this.root.quaternion.copy(this.q);
    const dist = camPos.distanceTo(this.p);
    const far = dist > 1800;
    const hideExt = this.isLocal && fp;
    this.model.exterior.visible = !far && !hideExt;
    this.model.proxy.visible = far;
    if (this.model.cockpit) this.model.cockpit.visible = hideExt;
    const thr = this.thr, b = this.boost;
    const fx = this.c.app.fx;
    const flick = 0.85 + Math.random() * 0.3;
    for (const f of this.flames) {
      const len = (thr > 0.02 || b) ? f.r * (1.2 + thr * 4 + (b ? 6 : 0)) * flick : 0.01;
      f.m.scale.set(f.r * (b ? 1.1 : 0.9), f.r * (b ? 1.1 : 0.9), len);
    }
    if (!far && dist < 1100 && !hideExt) {
      this.engT += dt * (thr * 45 + (b ? 70 : 0));
      const back = tv2.set(0, 0, 1).applyQuaternion(this.q);
      while (this.engT > 1) {
        this.engT -= 1;
        const f = this.flames[(Math.random() * this.flames.length) | 0];
        tv.copy(f.pos).applyQuaternion(this.q).add(this.p);
        fx.engine(tv, back, thr, b, this.rgb);
      }
    }
    // damage smoke / sparks (GDD §14.4)
    const hullF = this.hull / this.c.rules.hullMax;
    if (hullF < 0.55 && !far && !hideExt) {
      this.smokeT += dt * (1 - hullF) * 14;
      while (this.smokeT > 1) {
        this.smokeT -= 1;
        tv.set((Math.random() - 0.5) * 4, Math.random() * 1.5, Math.random() * 4).applyQuaternion(this.q).add(this.p);
        fx.smokePuff(tv, tv2.copy(this.v).multiplyScalar(0.15), 2.5, 1.4, 0.18, 0.55);
        if (hullF < 0.25 && Math.random() < 0.5) fx.sparks(tv, 3, 25);
      }
    }
    // shield bubble: flashes on impact, flickers when low, gone at 0; gold pulse while protected
    this.hitFlash = Math.max(0, this.hitFlash - dt * 2.8);
    const u = this.shieldMesh.material.uniforms;
    u.hit.value = this.hitFlash; u.level.value = this.shield / CFG.defense.shieldMax; u.t.value += dt; u.prot.value = this.prot ? 1 : 0;
    this.shieldMesh.visible = !hideExt && !far && (this.hitFlash > 0.01 || this.prot || (this.shield > 0 && this.shield <= 3));
  }
  dispose() { this.c.scene.remove(this.root); this.model.exterior.traverse(o => o.geometry?.dispose()); this.shieldMesh.material.dispose(); }
}

// ------------------------------------------------------------------ missile view
const mslGeo = new THREE.CylinderGeometry(0.25, 0.35, 3.2, 6).rotateX(Math.PI / 2);
const mslMat = new THREE.MeshStandardMaterial({ color: '#d0d4d8', flatShading: true, metalness: 0.4 });
let mslGlowTex = null;

export class GameClient {
  constructor(app, { link, localId, isHost, mode, rules, spectatorOnly = false }) {
    this.app = app; this.scene = app.scene; this.camera = app.camera;
    this.link = link; this.localId = localId; this.isHost = isHost; this.hostLocal = !!link.host;
    this.mode = mode; this.M = MODES[mode]; this.rules = rules;
    this.spectatorOnly = spectatorOnly;
    this.inbox = [];
    this.roster = new Map(); this.views = new Map(); this.missiles = new Map();
    this.snaps = []; this.hostClock = 0; this.lastSnapAt = 0; this.haveSnap = false;
    this.phase = 'lobby'; this.phaseT = 0; this.remain = -1; this.phaseInfo = {};
    this.st = makeFlightState();
    this.status = spectatorOnly ? 'spectating' : 'lobby';
    this.shield = CFG.defense.shieldMax; this.hull = rules.hullMax; this.comp = { engine: 1, rcs: 1, weapons: 1 };
    this.prot = false; this.deathT = 0; this.ammo = { rocket: 0, missile: 0 }; this.guns = 0;
    this.heat = 0; this.overheated = false; this.nextGun = 0; this.nextSec = 0; this.fire2Prev = false;
    this.sec = null; this.target = null; this.lockT = 0; this.lockState = null; this.lockSent = 0; this.lockTgtSent = null;
    this.warnings = new Map(); // attackerId -> {w, s, t}
    this.sendAcc = 0; this.envAcc = 0; this.dockReqT = 0; this.collideCd = 0;
    this.camMode = S.camera === 'fp' ? 'fp' : 'tp';
    this.camQ = new THREE.Quaternion(); this.camInit = false; this.shake = 0;
    this.specId = null; this.specT = 0; this.cine = { t: 0, id: null, style: 0 };
    this.vis = new Map(); this.visT = 0;
    this.result = null; this.ended = false;
    this.showroomRot = 0;
    this.applyLocalLoadout();
    this.introModel = null;
  }

  get me() { return this.roster.get(this.localId); }

  applyLocalLoadout() {
    const lo = S.loadout;
    const s = loadoutStats(lo);
    this.st.massFactor = s.massFactor; this.st.rotFactor = s.rotation;
    this.guns = s.guns;
    this.ammo = { rocket: s.rockets, missile: s.missiles };
    if (!this.sec || this.ammo[this.sec] <= 0) this.sec = this.ammo.rocket > 0 ? 'rocket' : this.ammo.missile > 0 ? 'missile' : null;
  }

  sendHost(d) { this.link.sendHost(d); }

  // ------------------------------------------------------------------ messages
  handle(d) {
    switch (d.k) {
      case 'snap': return this.onSnap(d);
      case 'roster': return this.onRoster(d);
      case 'phase': return this.onPhase(d);
      case 'shot': {
        const o = this.views.get(d.o);
        const col = d.c || '#ffd080';
        for (let i = 0; i < d.b.length; i += 2) this.app.fx.tracer(tv.fromArray(d.b[i]), tv2.fromArray(d.b[i + 1]), col, d.o);
        if (o) audio.gun(this.camera.position.distanceTo(o.p));
        return;
      }
      case 'msl': {
        this.addMissile(d.id, d.w, d.p, d.v, d.tgt, d.o);
        const o = this.views.get(d.o);
        audio.launch(d.w === 'missile', d.o === this.localId ? 0 : o ? this.camera.position.distanceTo(o.p) : 3000);
        return;
      }
      case 'mx': {
        const m = this.missiles.get(d.id);
        tv.fromArray(d.p);
        this.app.fx.missileBurst(tv);
        audio.explosion(this.camera.position.distanceTo(tv), false);
        if (m) { this.scene.remove(m.g); this.missiles.delete(d.id); }
        return;
      }
      case 'hit': return this.onHit(d);
      case 'kill': return this.onKill(d);
      case 'launch':
        if (d.id !== this.localId) return;
        this.st.p.fromArray(d.p); this.st.q.fromArray(d.q); this.st.v.fromArray(d.v); this.st.w.set(0, 0, 0);
        this.st.fuel = CFG.ship.fuelMax; this.st.energy = CFG.ship.energyMax;
        this.setStatus('active');
        this.camInit = false;
        audio.launch(true, 0);
        this.app.ui.toast('LAUNCH');
        return;
      case 'docked': if (d.id === this.localId) { this.setStatus('in_station'); audio.chime([523, 659, 784]); } return;
      case 'repaired':
        if (d.id !== this.localId) return;
        this.hull = d.hull; this.shield = d.shield; this.ammo = { ...d.ammo }; this.comp = { engine: 1, rcs: 1, weapons: 1 };
        this.st.fuel = CFG.ship.fuelMax; this.st.energy = CFG.ship.energyMax; this.heat = 0; this.overheated = false;
        audio.chime([440, 554, 659, 880]);
        this.app.ui.hangarRefresh?.();
        return;
      case 'revived': if (d.id === this.localId) { this.applyLocalLoadout(); this.hull = this.rules.hullMax; this.shield = CFG.defense.shieldMax; this.comp = { engine: 1, rcs: 1, weapons: 1 }; this.setStatus('in_station'); } return;
      case 'ammo': this.ammo = { ...d.ammo }; return;
      case 'lockwarn': if (d.s) this.warnings.set(d.by, { w: d.w, s: d.s, t: 4 }); else this.warnings.delete(d.by); return;
      case 'corr': this.st.p.fromArray(d.p); this.st.v.fromArray(d.v); return;
      case 'end': this.result = d.result; this.ended = true; this.app.onMatchEnd(this, d.result); return;
      case 'msg': this.app.hud.addFeed(`<span class="sys">${esc(d.text)}</span>`); return;
      case 'reject': this.app.onRejected(d.reason); return;
    }
  }

  onRoster(d) {
    this.rules = d.rules; this.mode = d.mode;
    const seen = new Set();
    for (const p of d.players) {
      seen.add(p.id);
      this.roster.set(p.id, p);
      let v = this.views.get(p.id);
      if (!v) { v = new ShipView(this, p, p.id === this.localId); this.views.set(p.id, v); }
      else v.setInfo(p);
      if (p.id === this.localId) {
        if (p.status !== this.status && ['respawning', 'out', 'in_station'].includes(p.status) && this.status !== 'active') this.setStatus(p.status);
        if (p.status === 'in_station' && this.status === 'active') this.setStatus('in_station');
      }
    }
    for (const [id, v] of this.views) if (!seen.has(id)) { v.dispose(); this.views.delete(id); this.roster.delete(id); }
    this.app.ui.rosterChanged?.(this);
  }

  onPhase(d) {
    const prev = this.phase;
    this.phase = d.ph; this.phaseT = 0; this.phaseInfo = d; this.rules = d.rules || this.rules;
    if (d.ph === 'intro') { this.app.ui.showIntro(this); }
    if (d.ph === 'live' && prev !== 'live' && !this.spectatorOnly) { this.app.ui.hideIntro(); audio.music('combat'); if (this.M.ranked) this.app.ui.banner('MATCH START'); }
    if (d.ph === 'prep') { if (prev !== 'prep') this.app.ui.readyLocal = false; this.app.ui.onPrep?.(this); }
    if (d.ph === 'lobby' && prev !== 'lobby') this.app.backToLobby?.();
  }

  onSnap(d) {
    const now = performance.now() / 1000;
    if (!this.haveSnap || Math.abs(this.hostClock - d.t) > 0.5) this.hostClock = d.t;
    else this.hostClock += (d.t - this.hostClock) * 0.1;
    this.haveSnap = true;
    this.lastSnapAt = now;
    const map = new Map();
    for (const a of d.s) map.set(a[0], a);
    this.snaps.push({ t: d.t, map });
    while (this.snaps.length > 2 && this.snaps[1].t < d.t - 1.0) this.snaps.shift();
    if (d.ph !== this.phase && !(d.ph === 'lobby')) { /* phase msg will arrive */ }
    if (Math.abs(d.pt - this.phaseT) > 0.25) this.phaseT = d.pt;
    this.remain = d.rm;
    const mine = map.get(this.localId);
    if (mine) {
      this.shield = mine[14]; this.hull = mine[15]; this.prot = !!mine[16]; this.deathT = mine[17];
      const st = STATUS_NAMES[mine[1]];
      if (st !== this.status) {
        if (st === 'respawning' || st === 'out') this.setStatus(st);
        else if (st === 'in_station' && this.status !== 'in_station' && this.status !== 'eliminated') this.setStatus('in_station');
      }
    }
    // missiles
    const live = new Set();
    for (const m of d.m) {
      live.add(m[0]);
      let mv = this.missiles.get(m[0]);
      if (!mv) mv = this.addMissile(m[0], m[7] ? 'missile' : 'rocket', [m[1], m[2], m[3]], [m[4], m[5], m[6]], m[8], null);
      mv.p.set(m[1], m[2], m[3]); mv.v.set(m[4], m[5], m[6]); mv.tgt = m[8]; mv.age = 0;
    }
    for (const [id, mv] of this.missiles) if (!live.has(id) && (mv.age += 0.05) > 0.6) { this.scene.remove(mv.g); this.missiles.delete(id); }
  }

  addMissile(id, w, p, v, tgt, owner) {
    let mv = this.missiles.get(id);
    if (mv) return mv;
    if (!mslGlowTex) mslGlowTex = glowTexture('rgba(255,240,200,1)', 'rgba(255,160,60,0.5)');
    const g = new THREE.Group();
    g.add(new THREE.Mesh(mslGeo, mslMat));
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: mslGlowTex, blending: THREE.AdditiveBlending, depthWrite: false, color: w === 'missile' ? '#ffd27a' : '#ff9a5a' }));
    s.scale.setScalar(w === 'missile' ? 9 : 7); s.position.z = 2;
    g.add(s);
    this.scene.add(g);
    mv = { id, w, g, p: new THREE.Vector3().fromArray(p), v: new THREE.Vector3().fromArray(v), tgt, owner, age: 0, trail: 0 };
    this.missiles.set(id, mv);
    return mv;
  }

  onHit(d) {
    const v = this.views.get(d.t);
    const isMe = d.t === this.localId;
    if (v) {
      if (d.ly === 'shield' || d.ly === 'both') v.hitFlash = 1;
      if (d.p && (d.ly === 'hull' || d.ly === 'both')) this.app.fx.sparks(tv.fromArray(d.p), 12, 60);
      else if (d.p) this.app.fx.sparks(tv.fromArray(d.p), 6, 40, [0.4, 0.8, 1]);
      v.shield = d.sh; v.hull = d.hu;
    }
    if (isMe) {
      this.shield = d.sh; this.hull = d.hu;
      if (d.cp) { this.comp.engine = d.cp[0]; this.comp.rcs = d.cp[1]; this.comp.weapons = d.cp[2]; }
      if (d.ly === 'hull' || d.ly === 'both') { audio.hullHit(); this.app.hud.damageFlash('hull'); this.shake = Math.min(1, this.shake + (d.w === 'bullet' ? 0.25 : 0.8)); }
      else { audio.shieldHit(); this.app.hud.damageFlash('shield'); this.shake = Math.min(1, this.shake + 0.15); }
    }
    if (d.by === this.localId && !isMe) this.hitMarker = 0.15;
  }

  onKill(d) {
    const vv = this.views.get(d.v);
    const victim = this.roster.get(d.v), killer = d.by ? this.roster.get(d.by) : null;
    tv.fromArray(d.p);
    const vel = tv2.fromArray(d.vel || [0, 0, 0]);
    this.app.fx.explosion(d.v === this.localId ? this.st.p : tv, 1.3, d.v === this.localId ? this.st.v : vel);
    audio.explosion(d.v === this.localId ? 0 : this.camera.position.distanceTo(tv), true);
    if (vv) vv.visible = false;
    const nm = p => p ? `<b style="color:${esc(p.color)}">${esc(p.name)}</b>` : '';
    const cause = { crash: 'crashed', atmosphere: 'burned up', boundary: 'lost in space', collision: 'collision' }[d.cause];
    if (killer && killer.id !== d.v) this.app.hud.addFeed(`${nm(killer)} <span class="x">✖</span> ${nm(victim)}`);
    else this.app.hud.addFeed(`${nm(victim)} <span class="x">${esc(cause || 'destroyed')}</span>`);
    if (d.by === this.localId && d.v !== this.localId) { this.app.ui.banner('ELIMINATED ' + (victim?.name || '')); audio.chime([880, 1175]); }
    if (d.v === this.localId) {
      this.setStatus('eliminated');
      this.killedBy = killer;
      this.app.ui.showEliminated(this, killer, cause);
    }
    if (this.target === d.v) this.target = null;
  }

  setStatus(s) {
    const prev = this.status;
    if (prev === s) return;
    this.status = s;
    if (s === 'active') { this.app.ui.hideHangar(); this.app.ui.hideSpectator(); this.app.input.setEnabled(true); this.app.hud.show(true); this.specId = null; }
    else { this.app.input.setEnabled(false); }
    if (s === 'in_station') { this.app.hud.show(false); this.app.ui.hideSpectator(); this.app.ui.showHangar(this); }
    if (s === 'eliminated' || s === 'respawning' || s === 'out') { this.app.hud.show(false); this.app.ui.hideHangar(); this.app.ui.showSpectator(this); this.pickSpectate(1); }
    if (s !== 'active') audio.engine(false);
  }

  // ------------------------------------------------------------------ local actions
  requestLaunch() { if (this.phase === 'live') this.sendHost({ k: 'launch' }); }
  requestRepair() { this.sendHost({ k: 'repair' }); }
  requestRevive() { this.sendHost({ k: 'revive' }); }
  sendConfig() {
    this.applyLocalLoadout();
    this.sendHost({ k: 'cfg', shipType: S.ship, color: S.color, loadout: S.loadout, name: S.name });
  }
  setReady(v) { this.sendHost({ k: 'ready', v }); }
  cycleWeapon() {
    const opts = ['rocket', 'missile'].filter(w => this.ammo[w] > 0);
    if (!opts.length) { this.sec = null; return; }
    const i = opts.indexOf(this.sec);
    this.sec = opts[(i + 1) % opts.length];
    this.lockT = 0; this.lockState = null;
  }
  enemiesVisible() {
    const out = [];
    for (const [id, v] of this.views) {
      if (id === this.localId || !v.visible) continue;
      const r = this.roster.get(id);
      if (!r || !this.isEnemy(r)) continue;
      if (!this.vis.get(id)) continue;
      out.push(v);
    }
    return out;
  }
  isEnemy(r) {
    if (!r || r.id === this.localId) return false;
    if (this.mode === 'team') return r.team !== this.me?.team;
    return true;
  }
  cycleTarget() {
    const fwd = tv3.set(0, 0, -1).applyQuaternion(this.st.q);
    const list = this.enemiesVisible().map(v => ({ id: v.id, a: fwd.angleTo(tv.copy(v.p).sub(this.st.p).normalize()) })).sort((a, b) => a.a - b.a);
    if (!list.length) { this.target = null; return; }
    const i = list.findIndex(x => x.id === this.target);
    this.target = list[(i + 1) % list.length].id;
    this.lockT = 0;
  }
  autoTarget() {
    const fwd = tv3.set(0, 0, -1).applyQuaternion(this.st.q);
    let best = null, bs = 1e9;
    for (const v of this.enemiesVisible()) {
      const rel = tv.copy(v.p).sub(this.st.p);
      const d = rel.length();
      if (d > 3500) continue;
      const a = fwd.angleTo(rel.divideScalar(d || 1));
      if (a > 0.6) continue;
      const s = a * 1500 + d * 0.3;
      if (s < bs) { bs = s; best = v.id; }
    }
    if (best) this.target = best;
  }
  toggleCamera() { this.camMode = this.camMode === 'fp' ? 'tp' : 'fp'; S.camera = this.camMode; saveSettings(); this.camInit = false; }

  // ------------------------------------------------------------------ per-frame
  update(dt) {
    const msgs = this.inbox; this.inbox = [];
    for (const m of msgs) { try { this.handle(m); } catch (e) { console.warn('client msg', m.k, e); } }
    this.hostClock += dt;
    this.phaseT += dt;
    const W = this.app.world;
    const input = this.app.input;
    const inp = input.update(dt);
    const active = this.status === 'active';

    if (active) this.updateLocalFlight(dt, inp);
    else this.fire2Prev = false;

    this.interpolate(dt);
    // local ship view mirrors local sim
    const myView = this.views.get(this.localId);
    if (myView) {
      myView.visible = active;
      if (active) { myView.p.copy(this.st.p); myView.q.copy(this.st.q); myView.v.copy(this.st.v); myView.thr = this.st.thrustOut; myView.boost = this.st.boosting; myView.shield = this.shield; myView.hull = this.hull; myView.prot = this.prot; }
    }
    // line-of-sight cache for enemy indicators (5 Hz)
    if ((this.visT -= dt) <= 0) {
      this.visT = 0.2;
      const eye = active ? this.st.p : this.camera.position;
      for (const [id, v] of this.views) {
        if (id === this.localId) continue;
        const d = v.p.distanceTo(eye);
        this.vis.set(id, v.visible && d < 4000 && !W.segmentBlocked(eye, v.p));
      }
    }
    this.updateMissiles(dt);
    this.updateCamera(dt);
    const camPos = this.camera.position;
    const fp = this.camMode === 'fp' && active;
    for (const v of this.views.values()) v.update(dt, camPos, fp);
    this.app.fx.update(dt, (a, b, owner) => this.tracerHit(a, b, owner));
    W.update(this.hostClock, dt, camPos);
    if (active) this.updateHud(dt, inp); else audio.silenceTones();
    this.app.hud.tickFeed(dt);
    for (const [k, w] of this.warnings) if ((w.t -= dt) <= 0) this.warnings.delete(k);
    this.app.ui.tick?.(this, dt);
  }

  tracerHit(a, b, owner) {
    for (const [id, v] of this.views) {
      if (id === owner || !v.visible) continue;
      const R = CFG.ship.hitRadius;
      tv.copy(b).sub(v.p);
      if (Math.abs(tv.x) > 40 || Math.abs(tv.y) > 40 || Math.abs(tv.z) > 40) continue;
      // swept check
      const ab = tv2.copy(b).sub(a), ap = tv3.copy(v.p).sub(a);
      const t = clamp(ap.dot(ab) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
      if (ap.sub(ab.multiplyScalar(t)).lengthSq() < R * R) return true;
    }
    return this.app.world.bulletHitsWorld(a, b);
  }

  updateLocalFlight(dt, inp) {
    const st = this.st, W = this.app.world;
    st.comp = this.comp; st.compGameplay = this.rules.componentDamage === 'gameplay';
    stepFlight(st, inp, dt, W, assistAxes());
    // collisions (client-side for own ship), reported to host for damage
    const c = resolveCollision(st, W);
    this.collideCd -= dt;
    if (c) {
      if (c.kind === 'earth') { this.sendHost({ k: 'crash', cause: 'crash' }); }
      else if (c.impact > CFG.defense.collisionMinSpeed && this.collideCd <= 0) {
        this.collideCd = 0.3;
        this.sendHost({ k: 'env', dmg: (c.impact - CFG.defense.collisionMinSpeed) * CFG.defense.collisionDmgPerMs, cause: 'collision' });
        this.shake = Math.min(1, this.shake + c.impact / 80);
        this.app.fx.sparks(st.p, 14, 50);
        audio.hullHit();
      }
    }
    if (st.outOfBounds || st.inAtmo) {
      this.envAcc += dt;
      if (this.envAcc > 0.5) { this.sendHost({ k: 'env', dmg: (st.inAtmo ? CFG.defense.atmosphereHeatDps : CFG.defense.boundaryDps) * this.envAcc, cause: st.inAtmo ? 'atmosphere' : 'boundary' }); this.envAcc = 0; }
    } else this.envAcc = 0;
    if (st.inAtmo && Math.random() < 0.6) this.app.fx.sparks(tv.copy(st.p).addScaledVector(st.v, 0.05), 2, 30, [1, 0.5, 0.2]);
    // docking trigger (GDD §12.4: trigger-zone docking)
    this.dockReqT -= dt;
    this.inDock = W.dockAt(st.p) >= 0;
    if (this.inDock && st.v.length() < 95 && this.dockReqT <= 0) { this.dockReqT = 1; this.sendHost({ k: 'dock' }); }
    // weapons
    this.updateWeapons(dt, inp);
    // state to host
    this.sendAcc += dt;
    if (this.hostLocal || this.sendAcc >= 1 / CFG.net.sendRate) {
      this.sendAcc = 0;
      this.sendHost({ k: 'st', s: [r2(st.p.x), r2(st.p.y), r2(st.p.z), r3(st.q.x), r3(st.q.y), r3(st.q.z), r3(st.q.w), r2(st.v.x), r2(st.v.y), r2(st.v.z), r2(st.thrustOut), st.boosting ? 1 : 0] });
    }
    audio.engine(true, clamp(st.thrustOut, 0, 1), st.boosting);
  }

  updateWeapons(dt, inp) {
    const st = this.st, W = this.app.world;
    const combat = this.M.combat && this.phase === 'live';
    const inSafe = W.inSafeZone(st.p);
    this.inSafe = inSafe;
    const G = CFG.weapons.gun;
    if (this.heat > 0) { this.heat = Math.max(0, this.heat - G.coolRate * dt); if (this.overheated && this.heat <= G.recoverAt) this.overheated = false; }
    const now = this.hostClock;
    const gameplayComp = this.rules.componentDamage === 'gameplay';
    const fwd = tv3.set(0, 0, -1).applyQuaternion(st.q).clone();
    // gun
    if (inp.fire && combat && !inSafe && this.guns > 0 && now >= this.nextGun && !(this.rules.gunHeat && this.overheated)) {
      const rate = G.rate * (gameplayComp ? 0.4 + 0.6 * this.comp.weapons : 1);
      this.nextGun = now + 1 / rate;
      if (this.rules.gunHeat) { this.heat += G.heatPerShot * this.guns; if (this.heat >= G.overheatAt) this.overheated = true; }
      const guns = shipGuns(S.ship);
      for (let i = 0; i < Math.min(this.guns, 4); i++) {
        const g = guns[i % guns.length];
        const o = tv.copy(g).applyQuaternion(st.q).add(st.p);
        if (i >= guns.length) o.addScaledVector(fwd, -1.5);
        const v = tv2.copy(fwd).multiplyScalar(G.speed).add(st.v);
        this.app.fx.tracer(o, v, this.me?.color || '#ffd080', this.localId);
      }
      this.sendHost({ k: 'fire', w: 'gun', d: [r3(fwd.x), r3(fwd.y), r3(fwd.z)] });
      audio.gun(0);
    }
    // target & lock (GDD §13.1)
    if (this.target) {
      const tvw = this.views.get(this.target);
      if (!tvw || !tvw.visible || !this.vis.get(this.target) || tvw.p.distanceTo(st.p) > 4500) { this.target = null; }
    }
    if (!this.target && combat) this.autoTarget();
    let newLock = null;
    if (this.sec && this.ammo[this.sec] <= 0) this.cycleWeapon();
    if (this.sec && this.target && combat && !inSafe) {
      const Wp = CFG.weapons[this.sec];
      const tvw = this.views.get(this.target);
      const rel = tv.copy(tvw.p).sub(st.p);
      const d = rel.length();
      const inCone = fwd.angleTo(rel.divideScalar(d)) < Wp.cone && d < Wp.range;
      if (inCone) { this.lockT = Math.min(Wp.lockTime, this.lockT + dt); newLock = this.lockT >= Wp.lockTime ? 'locked' : 'locking'; }
      else this.lockT = Math.max(0, this.lockT - dt * 2);
    } else this.lockT = 0;
    if (newLock !== this.lockState || this.lockTgtSent !== this.target) {
      const s = newLock === 'locked' ? 2 : newLock === 'locking' ? 1 : 0;
      if (this.lockTgtSent && this.lockTgtSent !== this.target) this.sendHost({ k: 'lock', tgt: this.lockTgtSent, w: this.sec, s: 0 });
      if (this.target) this.sendHost({ k: 'lock', tgt: this.target, w: this.sec, s });
      this.lockTgtSent = this.target;
    }
    this.lockState = newLock;
    // secondary fire (press)
    if (inp.fire2 && !this.fire2Prev && this.sec && combat && !inSafe && this.ammo[this.sec] > 0 && now >= this.nextSec) {
      const Wp = CFG.weapons[this.sec];
      this.nextSec = now + Wp.refire;
      this.sendHost({ k: 'fire', w: this.sec, tgt: this.lockState === 'locked' ? this.target : null });
      this.ammo[this.sec]--;
      this.lockT = 0;
    }
    this.fire2Prev = inp.fire2;
    if (inp.fire && (this.prot)) this.prot = false;
  }

  interpolate(dt) {
    if (!this.snaps.length) return;
    const delay = this.hostLocal ? 0 : CFG.net.interpDelay;
    const rt = this.hostClock - delay;
    const snaps = this.snaps;
    let a = snaps[snaps.length - 1], b = null;
    for (let i = snaps.length - 1; i > 0; i--) {
      if (snaps[i - 1].t <= rt) { a = snaps[i - 1]; b = snaps[i]; break; }
    }
    const span = b ? Math.max(1e-4, b.t - a.t) : 1;
    const k = b ? clamp((rt - a.t) / span, 0, 1) : 0;
    const latest = snaps[snaps.length - 1];
    for (const [id, v] of this.views) {
      if (id === this.localId) continue;
      const sa = a.map.get(id), sb = b ? b.map.get(id) : null;
      const s = sb || sa || latest.map.get(id);
      if (!s) { v.visible = false; continue; }
      const status = STATUS_NAMES[s[1]];
      v.visible = status === 'active';
      if (!v.visible) continue;
      if (sa && sb) {
        v.p.set(sa[2] + (sb[2] - sa[2]) * k, sa[3] + (sb[3] - sa[3]) * k, sa[4] + (sb[4] - sa[4]) * k);
        tq.set(sa[5], sa[6], sa[7], sa[8]); tq2.set(sb[5], sb[6], sb[7], sb[8]);
        v.q.copy(tq).slerp(tq2, k);
      } else {
        const ext = clamp(rt - (b ? b.t : a.t), 0, 0.25);
        v.p.set(s[2] + s[9] * ext, s[3] + s[10] * ext, s[4] + s[11] * ext);
        v.q.set(s[5], s[6], s[7], s[8]);
      }
      v.v.set(s[9], s[10], s[11]);
      v.thr = s[12]; v.boost = !!s[13]; v.shield = s[14]; v.hull = s[15]; v.prot = !!s[16];
    }
  }

  updateMissiles(dt) {
    const fx = this.app.fx;
    for (const m of this.missiles.values()) {
      m.p.addScaledVector(m.v, this.hostLocal ? 0 : dt);
      m.g.position.copy(m.p);
      const sp = m.v.length();
      if (sp > 1) { tq.setFromUnitVectors(tv.set(0, 0, -1), tv2.copy(m.v).divideScalar(sp)); m.g.quaternion.copy(tq); }
      m.trail += dt * 40;
      while (m.trail > 1) { m.trail -= 1; fx.smokePuff(m.p, tv.copy(m.v).multiplyScalar(-0.05), 1.6, 1.6, 0.75, 0.45); }
      fx.add.spawn(m.p.x, m.p.y, m.p.z, -m.v.x * 0.05, -m.v.y * 0.05, -m.v.z * 0.05, 0.12, 3, 1, 1, 0.75, 0.35, 1, 0);
    }
  }

  // ------------------------------------------------------------------ cameras
  updateCamera(dt) {
    const cam = this.camera;
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const ui = this.app.ui;
    if (cam.view?.enabled) cam.clearViewOffset(); // re-applied by showroom() when needed
    if (this.phase === 'intro' && !this.spectatorOnly) return this.introCamera(dt);
    if (this.status === 'active') {
      const st = this.st;
      if (this.camMode === 'fp') {
        cam.near !== 0.2 && (cam.near = 0.2, cam.updateProjectionMatrix());
        const off = this.views.get(this.localId)?.model.cockpitPos || tv.set(0, 1.2, -3);
        cam.position.copy(off).applyQuaternion(st.q).add(st.p);
        cam.quaternion.copy(st.q);
        this.targetFov = 74 + (st.boosting ? 6 : 0);
      } else {
        cam.near !== 1 && (cam.near = 1, cam.updateProjectionMatrix());
        if (!this.camInit) { this.camQ.copy(st.q); this.camInit = true; }
        this.camQ.slerp(st.q, 1 - Math.exp(-6.5 * dt));
        const sp = st.v.length();
        tv.set(0, 6.5, 27 + sp * 0.012 + (st.boosting ? 4 : 0)).applyQuaternion(this.camQ);
        cam.position.copy(st.p).add(tv).addScaledVector(st.v, -0.012);
        cam.quaternion.copy(this.camQ).multiply(tq.setFromAxisAngle(tv.set(1, 0, 0), -0.07));
        this.targetFov = 68 + Math.min(sp / CFG.ship.softMaxSpeed, 1) * 8 + (st.boosting ? 6 : 0);
      }
      if (this.shake > 0) { const s = this.shake * this.shake * 0.8; cam.position.x += (Math.random() - 0.5) * s; cam.position.y += (Math.random() - 0.5) * s; cam.rotateZ((Math.random() - 0.5) * s * 0.02); }
    } else if (this.status === 'in_station' || this.status === 'lobby' || (this.spectatorOnly && ui.showroomActive)) {
      cam.near !== 0.5 && (cam.near = 0.5, cam.updateProjectionMatrix());
      if (ui.observation) return this.observationCamera(dt);
      this.showroom(dt);
      this.targetFov = 55;
    } else if (this.spectatorOnly) {
      this.cinematic(dt);
    } else {
      this.spectatorCamera(dt);
    }
    cam.fov = damp(cam.fov, this.targetFov || 70, 4, dt);
    cam.updateProjectionMatrix();
    this.app.fx.setScale(innerHeight, cam.fov);
  }

  showroom(dt) {
    // Central Hangar: the selected ship rests in the docking bay
    const cam = this.camera, dock = this.app.world.docks[0];
    const type = this.app.ui.previewShip ?? S.ship;
    const color = (this.mode === 'team' && this.me && this.me.team >= 0) ? CFG.teams[this.me.team].color : S.color;
    if (!this.showModel || this.showModel.type !== type || this.showModel.color !== color) {
      if (this.showModel) { this.scene.remove(this.showModel.root); }
      const m = buildShip(type, color);
      m.type = type; m.color = color;
      this.showModel = m;
      this.scene.add(m.root);
    }
    this.showModel.root.visible = true;
    this.showroomRot += dt * 0.35;
    this.showModel.root.position.copy(dock.inside).add(tv.set(0, 2, 0));
    this.showModel.root.rotation.set(0, this.showroomRot, 0);
    cam.position.copy(dock.inside).add(tv.set(42, 7, 22));
    cam.lookAt(tv2.copy(dock.inside).add(tv.set(-2, 1, 0)));
    // keep the ship in the free area beside the hangar panel
    const W = innerWidth, H = innerHeight;
    const pw = this.panelWidth(W);
    const shift = pw > 0 && W - pw > 200 ? pw * 0.5 : 0;
    if (shift) cam.setViewOffset(W, H, shift, 0, W, H);
  }
  panelWidth(W) {
    if (!this._pwT || performance.now() - this._pwT > 500) {
      this._pwT = performance.now();
      let w = 0;
      for (const el of document.querySelectorAll('.hangar-wrap')) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.left > W * 0.25) w = Math.max(w, W - r.left); }
      this._pw = w;
    }
    return this._pw;
  }
  hideShowroom() { if (this.showModel) this.showModel.root.visible = false; }

  observationCamera(dt) {
    // Observation Deck: look out from the station at Earth and the battle
    const cam = this.camera;
    cam.position.set(0, 196, 0);
    const c = tv2.set(0, 0, 0); let n = 0;
    for (const v of this.views.values()) if (v.visible) { c.add(v.p); n++; }
    if (n) c.divideScalar(n); else c.set(Math.cos(this.hostClock * 0.05) * 3000, -1500, Math.sin(this.hostClock * 0.05) * 3000);
    this.obsLook = this.obsLook || c.clone();
    this.obsLook.lerp(c, 1 - Math.exp(-1.5 * dt));
    cam.lookAt(this.obsLook);
    this.targetFov = 60;
    if (this.showModel) this.showModel.root.visible = false;
  }

  pickSpectate(dir = 1) {
    const ids = [...this.views.keys()].filter(id => id !== this.localId && this.views.get(id).visible);
    if (!ids.length) { this.specId = null; return; }
    const pref = this.mode === 'team' ? ids.filter(id => this.roster.get(id)?.team === this.me?.team) : [];
    const list = pref.length ? pref : ids;
    const i = list.indexOf(this.specId);
    this.specId = list[(i + dir + list.length) % list.length];
    this.camInit = false;
  }
  spectatorCamera(dt) {
    const cam = this.camera;
    if (this.showModel) this.showModel.root.visible = false;
    let v = this.specId ? this.views.get(this.specId) : null;
    this.specT += dt;
    if ((!v || !v.visible) && this.specT > 2.5) { this.pickSpectate(1); v = this.specId ? this.views.get(this.specId) : null; }
    if (v && v.visible && this.specT > 2.5) {
      if (!this.camInit) { this.camQ.copy(v.q); this.camInit = true; }
      this.camQ.slerp(v.q, 1 - Math.exp(-4 * dt));
      tv.set(0, 9, 38).applyQuaternion(this.camQ);
      cam.position.copy(v.p).add(tv);
      cam.quaternion.copy(this.camQ).multiply(tq.setFromAxisAngle(tv.set(1, 0, 0), -0.1));
      this.targetFov = 68;
    } else {
      // hold on the explosion site for a moment, then orbit it
      const c = this.st.p;
      const a = this.hostClock * 0.15;
      cam.position.set(c.x + Math.cos(a) * 90, c.y + 30, c.z + Math.sin(a) * 90);
      cam.lookAt(c);
      this.targetFov = 60;
    }
  }
  cinematic(dt) {
    // menu backdrop camera: cuts between dogfighting ships with varied framing
    const cam = this.camera, c = this.cine;
    c.t -= dt;
    let v = c.id ? this.views.get(c.id) : null;
    if (c.t <= 0 || !v || !v.visible) {
      const ids = [...this.views.keys()].filter(id => this.views.get(id).visible);
      c.id = ids.length ? ids[(Math.random() * ids.length) | 0] : null;
      c.t = 6 + Math.random() * 4; c.style = (Math.random() * 4) | 0; c.init = false;
      v = c.id ? this.views.get(c.id) : null;
    }
    if (!v) {
      const a = this.hostClock * 0.03;
      cam.position.set(Math.cos(a) * 1500, 300, Math.sin(a) * 1500);
      cam.lookAt(0, -400, 0);
      this.targetFov = 55;
      return;
    }
    if (!c.init) { this.camQ.copy(v.q); c.init = true; c.side = Math.random() < 0.5 ? -1 : 1; }
    this.camQ.slerp(v.q, 1 - Math.exp(-2.5 * dt));
    if (c.style === 0) { tv.set(0, 8, 42).applyQuaternion(this.camQ); cam.position.copy(v.p).add(tv); cam.quaternion.copy(this.camQ); }
    else if (c.style === 1) { tv.set(c.side * 30, 6, -10).applyQuaternion(this.camQ); cam.position.copy(v.p).add(tv); cam.lookAt(v.p); }
    else if (c.style === 2) { tv.set(c.side * 12, -4, -60).applyQuaternion(this.camQ); cam.position.copy(v.p).add(tv); cam.lookAt(tv2.copy(v.p).addScaledVector(v.v, 0.2)); }
    else { const a = this.hostClock * 0.4; tv.set(Math.cos(a) * 45, 12, Math.sin(a) * 45); cam.position.copy(v.p).add(tv); cam.lookAt(v.p); }
    this.targetFov = 58;
  }
  introCamera(dt) {
    // Player introductions (GDD §16.2): each ship shown in turn, camera orbiting around it
    const cam = this.camera, info = this.phaseInfo;
    if (this.showModel) this.showModel.root.visible = false;
    const per = info.per || 1.5;
    const idx = Math.floor(this.phaseT / per);
    const list = info.intro || [];
    const stage = tv3.set(0, 90, 900);
    if (idx < list.length) {
      const r = this.roster.get(list[idx]);
      if (r && (!this.introModel || this.introModel.pid !== r.id)) {
        if (this.introModel) this.scene.remove(this.introModel.root);
        this.introModel = buildShip(r.shipType, r.color);
        this.introModel.pid = r.id;
        this.introModel.root.position.copy(stage);
        this.scene.add(this.introModel.root);
        this.app.ui.introPlayer(r, idx, list.length);
      }
      const a = (this.phaseT % per) / per * 1.6 + idx * 1.3;
      cam.position.set(stage.x + Math.cos(a) * 34, stage.y + 8 + Math.sin(a * 0.7) * 4, stage.z + Math.sin(a) * 34);
      cam.lookAt(stage);
      this.introModel.root.rotation.y += dt * 0.2;
      this.targetFov = 50;
    } else {
      if (this.introModel) { this.scene.remove(this.introModel.root); this.introModel = null; this.app.ui.introArena(); }
      const k = (this.phaseT - per * list.length) / 2.8;
      cam.position.set(Math.cos(k * 0.8 + 0.3) * (1600 - k * 500), 420 - k * 200, Math.sin(k * 0.8 + 0.3) * (1600 - k * 500));
      cam.lookAt(0, -150, 0);
      this.targetFov = 60;
    }
    cam.fov = damp(cam.fov, this.targetFov, 4, dt); cam.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ HUD data
  updateHud(dt, inp) {
    const st = this.st, cam = this.camera, W = this.app.world, hud = this.app.hud;
    const Wd = innerWidth, Hd = innerHeight;
    const proj = (p, out) => {
      tv.copy(p).project(cam);
      const behind = tv.z > 1;
      out.x = (tv.x * 0.5 + 0.5) * Wd; out.y = (-tv.y * 0.5 + 0.5) * Hd;
      if (behind) { out.x = Wd - out.x; out.y = Hd - out.y; }
      out.behind = behind;
      out.on = !behind && out.x > 0 && out.x < Wd && out.y > 0 && out.y < Hd;
      return out;
    };
    const fwd = tv3.set(0, 0, -1).applyQuaternion(st.q).clone();
    const cross = proj(tv2.copy(st.p).addScaledVector(fwd, 800), {});
    const sp = st.v.length();
    let vel = null, retro = null;
    if (sp > 3) {
      const vn = tv2.copy(st.v).divideScalar(sp);
      const pv = proj(tv2.copy(st.p).addScaledVector(vn, 1000), {}); if (pv.on) vel = pv;
      const pr = proj(tv2.copy(st.p).addScaledVector(vn, -1000), {}); if (pr.on) retro = pr;
    }
    // markers
    const markers = [];
    const mk = (p, type, label, extra = {}) => {
      const s = proj(p, {});
      const dist = p.distanceTo(st.p);
      let x = s.x, y = s.y, off = !s.on, ang = 0;
      if (off) {
        const cx = Wd / 2, cy = Hd / 2;
        let dx = x - cx, dy = y - cy;
        if (s.behind && Math.abs(dx) < 1 && Math.abs(dy) < 1) dy = 1;
        ang = Math.atan2(dy, dx);
        const m = Math.min((cx - 40) / Math.abs(dx || 1e-3), (cy - 40) / Math.abs(dy || 1e-3));
        x = cx + dx * m; y = cy + dy * m;
      }
      markers.push(Object.assign({ x, y, off, ang, type, label, dist }, extra));
    };
    const radar = [];
    const inv = tq.copy(st.q).invert();
    const rad = (p, type, extra) => { const r = tv2.copy(p).sub(st.p).applyQuaternion(inv); if (r.length() < 6000 || type === 'station') radar.push(Object.assign({ x: r.x, y: r.y, z: r.z, type }, extra)); };
    let target = null;
    for (const [id, v] of this.views) {
      if (id === this.localId || !v.visible) continue;
      const r = this.roster.get(id); if (!r) continue;
      const enemy = this.isEnemy(r);
      const d = v.p.distanceTo(st.p);
      if (enemy && !this.vis.get(id)) continue; // no enemy indicators through obstacles / at unlimited range
      if (!enemy && d > 9000) continue;
      const isT = id === this.target;
      mk(v.p, (enemy ? 'foe' : 'friend') + (isT ? ' target' : ''), r.tag || r.name, { locked: isT && this.lockState === 'locked', prot: v.prot });
      if (d < 3000) rad(v.p, enemy ? 'foe' : 'friend', { target: isT });
      if (isT) {
        const rel = tv.copy(v.p).sub(st.p);
        const closing = -tv2.copy(v.v).sub(st.v).dot(rel.normalize());
        target = { name: r.name, tag: r.tag, ship: SHIPS[r.shipType]?.name + ' · ' + SHIPS[r.shipType]?.label, dist: d, closing, shield: v.shield, hull: v.hull, friend: !enemy };
      }
    }
    mk(tv.set(0, 0, 0), 'station', 'STATION');
    rad(tv.set(0, 0, 0), 'station');
    const nearStation = st.p.length() < 2600;
    if (nearStation) for (const dk of W.docks) mk(dk.mouth, 'dock', 'DOCK');
    for (const m of this.missiles.values()) if (m.p.distanceTo(st.p) < 3000) rad(m.p, 'missile');
    // lead pip and lock ring for current target
    let lead = null, lockRing = null;
    const tvw = this.target ? this.views.get(this.target) : null;
    if (tvw && tvw.visible) {
      const G = CFG.weapons.gun;
      let tof = tvw.p.distanceTo(st.p) / G.speed;
      for (let i = 0; i < 2; i++) { tv2.copy(tvw.p).addScaledVector(tvw.v, tof).addScaledVector(st.v, -tof); tof = tv2.distanceTo(st.p) / G.speed; }
      const lp = proj(tv2, {}); if (lp.on && this.guns > 0) lead = lp;
      if (this.lockState) { const lr = proj(tvw.p, {}); if (lr.on) lockRing = lr; }
    }
    // alerts
    const alerts = [];
    let warn = null;
    const incoming = [...this.missiles.values()].some(m => m.tgt === this.localId);
    if (incoming) { alerts.push('!MISSILE INCOMING'); warn = 'missile'; }
    else if ([...this.warnings.values()].some(w => w.s > 0)) { alerts.push('!LOCK WARNING'); warn = 'locked'; }
    if (st.outOfBounds) { alerts.push('!RETURN TO COMBAT AREA'); warn = warn || 'alarm'; }
    else if (st.p.length() > CFG.world.arenaWarn) alerts.push('APPROACHING ARENA LIMIT');
    if (st.inAtmo) { alerts.push('!ATMOSPHERE — PULL UP'); warn = warn || 'alarm'; }
    else if (st.alt < CFG.world.atmosphereAlt * 2.2) alerts.push('LOW ALTITUDE');
    if (this.prot && this.M.combat) alerts.push('SPAWN PROTECTION');
    if (this.inSafe && this.M.combat) alerts.push('SAFE ZONE — WEAPONS OFFLINE');
    if (st.fuel <= 0) alerts.push('!NO FUEL — RETURN TO STATION');
    else if (st.fuel < 15) alerts.push('LOW FUEL');
    if (this.overheated) alerts.push('GUN OVERHEATED');
    if (this.hull < this.rules.hullMax * 0.3) alerts.push('!HULL CRITICAL');
    let hint = '';
    if (this.inDock) hint = st.v.length() < 95 ? 'DOCKING…' : 'SLOW DOWN TO DOCK';
    else if (nearStation && st.p.length() < 900) hint = 'Fly into a hangar bay (green lights) to dock: repair, rearm, change ship';
    audio.tones(dt, this.lockState, warn);
    audio.setIntensity(clamp((incoming ? 0.6 : 0) + (this.target ? 0.4 : 0.1), 0, 1));
    // heading: compass around the local "up" (away from Earth)
    const upv = tv.copy(st.p).sub(W.EC).normalize();
    const f = tv2.copy(fwd).addScaledVector(upv, -fwd.dot(upv));
    const north = tv3.set(0, 0, -1).addScaledVector(upv, upv.z).normalize();
    const east = new THREE.Vector3().crossVectors(north, upv);
    let heading = Math.atan2(f.dot(east), f.dot(north)) * 180 / Math.PI; if (heading < 0) heading += 360;
    // match info
    const me = this.me;
    const timer = this.remain >= 0 ? fmtTime(this.remain) : '∞';
    let mh = `<div class="mm">${esc(this.M.short)} <b>${timer}</b></div>`;
    if (this.M.ranked) {
      const lives = me && me.lives >= 0 ? `♥ ${me.lives}` : '♥ ∞';
      mh += `<div class="ms">K ${me?.stats.kills || 0} · D ${me?.stats.deaths || 0} · A ${me?.stats.assists || 0} · ${lives}</div>`;
      if (this.mode === 'team') {
        const c = [0, 1].map(t => [...this.roster.values()].filter(p => p.team === t && p.status !== 'out' && p.status !== 'disconnected').length);
        mh += `<div class="ms"><span style="color:${CFG.teams[0].color}">BLU ${c[0]}</span> · <span style="color:${CFG.teams[1].color}">RED ${c[1]}</span></div>`;
      } else {
        const left = [...this.roster.values()].filter(p => p.status !== 'out' && p.status !== 'disconnected').length;
        mh += `<div class="ms">${left} pilots in contention</div>`;
      }
    } else if (this.mode === 'practice') mh += `<div class="ms">Drones: shoot to practise · ${me?.stats.kills || 0} down</div>`;
    else if (this.mode === 'free') mh += `<div class="ms">Free Flight · no combat</div>`;
    const am = { full: 'FULL', partial: 'PARTIAL', manual: 'MANUAL', custom: 'CUSTOM' }[S.assist.mode];
    const combat = !!this.M.combat;
    this.app.input.setTouchState({
      combat, safe: combat && this.inSafe, guns: this.guns, heat: this.heat / CFG.weapons.gun.overheatAt, overheated: this.overheated,
      sec: this.sec, ammo: this.sec ? this.ammo[this.sec] : 0,
      otherSec: ['rocket', 'missile'].find(w => w !== this.sec && this.ammo[w] > 0) || null,
      lockState: this.lockState, lockProg: this.sec ? this.lockT / CFG.weapons[this.sec].lockTime : 0,
      target: target ? target.name : null, boostOk: CFG.ship.boostUnlimited || (st.fuel > 0 && st.energy > 2),
    });
    hud.update({
      camMode: this.camMode, combat, speed: sp, accelG: st.gForce, alt: st.alt, heading, throttle: inp.throttle, assist: am, zone: W.zoneAt(st.p),
      shield: this.shield, hull: this.hull, hullMax: this.rules.hullMax, fuel: st.fuel, energy: st.energy, comp: this.comp,
      heat: this.heat, overheated: this.overheated, guns: this.guns, sec: this.sec, ammo: this.ammo, lockState: this.lockState,
      lockProg: this.sec ? this.lockT / CFG.weapons[this.sec].lockTime : 0, secReady: this.sec && this.ammo[this.sec] > 0,
      target, matchHtml: mh, W: Wd, H: Hd, cross, vel, retro, lead, lockRing, markers, radar, alerts, hint,
      mouse: this.app.input.locked ? { x: Wd / 2 + this.app.input.mouse.x * Hd * 0.25, y: Hd / 2 + this.app.input.mouse.y * Hd * 0.25 } : null,
      dockBtn: false,
    });
  }

  dispose() {
    if (this.camera.view?.enabled) this.camera.clearViewOffset();
    for (const v of this.views.values()) v.dispose();
    this.views.clear();
    for (const m of this.missiles.values()) this.scene.remove(m.g);
    this.missiles.clear();
    if (this.showModel) this.scene.remove(this.showModel.root);
    if (this.introModel) this.scene.remove(this.introModel.root);
    this.app.fx.clear();
    audio.engine(false); audio.silenceTones();
  }
}
