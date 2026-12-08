// AI pilots (Scripts/AI). Used to fill offline matches, LAN rooms, practice drones and the menu backdrop.
// Bots fly with the same 6DOF flight model and fire through the same host-validated path as humans.
import * as THREE from 'three';
import { CFG } from './config.js';
import { clamp } from './util.js';

const tv = new THREE.Vector3(), tv2 = new THREE.Vector3(), tq = new THREE.Quaternion(), fwd = new THREE.Vector3();
const DIFF = [
  { aimErr: 16, fireCone: 0.035, react: 0.35, lockChance: 0.35, evade: 0.4 },
  { aimErr: 8, fireCone: 0.05, react: 0.2, lockChance: 0.6, evade: 0.75 },
  { aimErr: 3, fireCone: 0.07, react: 0.1, lockChance: 0.9, evade: 1.0 },
];

export const BOT_NAMES = ['ACE', 'BLADE', 'COBRA', 'DRIFT', 'EMBER', 'FROST', 'GHOST', 'HAWK', 'IRON', 'JINX', 'KILO', 'LANCE', 'MAKO', 'NOVA', 'ORBIT', 'PULSE', 'RAZOR', 'SABRE', 'TALON', 'VORTEX', 'WRAITH', 'ZEPHYR'];

export class Bot {
  constructor(host, player, difficulty = 1, drone = false) {
    this.h = host; this.pl = player; this.drone = drone;
    this.d = DIFF[clamp(difficulty, 0, 2)];
    this.target = null; this.thinkT = 0; this.retarget = 0;
    this.mode = 'patrol'; this.way = new THREE.Vector3(); this.wayT = 0;
    this.lockT = 0; this.lockTgt = null; this.stationT = 0;
    this.aimJit = new THREE.Vector3(); this.jitT = 0;
    this.desired = new THREE.Vector3(0, 0, -1); this.throttle = 0.8; this.boost = false;
    this.fireGun = false;
    this.orbitPhase = Math.random() * Math.PI * 2;
  }

  pickWaypoint() {
    const r = Math.random;
    if (this.drone) {
      const a = r() * Math.PI * 2, d = 900 + r() * 600;
      this.way.set(Math.cos(a) * d, -150 + r() * 300, Math.sin(a) * d);
    } else if (r() < 0.35) {
      this.way.fromArray(CFG.world.debrisCenter).add(tv.set((r() - 0.5) * 1800, (r() - 0.5) * 600, (r() - 0.5) * 1800));
    } else {
      const a = r() * Math.PI * 2, d = 1200 + r() * 3200;
      this.way.set(Math.cos(a) * d, -900 + r() * 1800, Math.sin(a) * d);
    }
    this.wayT = 12 + r() * 10;
  }

  chooseTarget() {
    const me = this.pl, h = this.h;
    let best = null, bestScore = 1e18;
    for (const p of h.players.values()) {
      if (p === me || p.status !== 'active' || !h.isEnemy(me, p)) continue;
      if (h.world.inSafeZone(p.st.p) || p.prot > 0) continue;
      let s = p.st.p.distanceToSquared(me.st.p);
      if (p === this.target) s *= 0.6;
      if (me.damagers.has(p.id) && h.clock - me.damagers.get(p.id) < 6) s *= 0.4;
      if (s < bestScore) { bestScore = s; best = p; }
    }
    this.target = best;
  }

  // Called every host frame while the bot is alive. Writes this.pl.inp.
  think(dt) {
    const me = this.pl, h = this.h, st = me.st, inp = me.inp;
    if (me.status === 'in_station') {
      this.stationT += dt;
      if (this.stationT > 1.2 && me.hull < h.rules.hullMax) h.repair(me);
      if (this.stationT > 2.5 + Math.random() && h.canLaunch()) h.launch(me);
      return;
    }
    if (me.status === 'respawning') { h.revive(me); this.stationT = 0; return; }
    if (me.status !== 'active') return;
    this.thinkT -= dt;
    fwd.set(0, 0, -1).applyQuaternion(st.q);

    if (this.thinkT <= 0) {
      this.thinkT = this.d.react * (0.7 + Math.random() * 0.6);
      if ((this.retarget -= this.d.react) <= 0) { this.retarget = 0.8; if (!this.drone && h.combat) this.chooseTarget(); }
      const lowHull = me.hull < h.rules.hullMax * 0.3 || (st.fuel < 12);
      const incoming = h.missiles.find(m => m.tgt === me.id && m.p.distanceToSquared(st.p) < 1000 * 1000);
      if (this.drone) this.mode = 'patrol';
      else if (incoming && Math.random() < this.d.evade) { this.mode = 'evade'; this.evadeDir = tv2.copy(incoming.v).cross(fwd).normalize().clone(); if (this.evadeDir.lengthSq() < 0.1) this.evadeDir.set(0, 1, 0); }
      else if (lowHull && h.mode !== 'demo') this.mode = 'dock';
      else if (this.target && this.target.status === 'active' && !h.world.inSafeZone(this.target.st.p)) this.mode = 'attack';
      else this.mode = 'patrol';
      this.jitT -= this.d.react;
      if (this.jitT <= 0) { this.jitT = 0.6; this.aimJit.randomDirection().multiplyScalar(this.d.aimErr * Math.random()); }
    }

    let throttle = 0.75, boost = false, fire = false;
    const desired = this.desired;
    switch (this.mode) {
      case 'attack': {
        const t = this.target;
        const rel = tv.copy(t.st.p).sub(st.p);
        const dist = rel.length();
        const tof = dist / (CFG.weapons.gun.speed + Math.max(0, st.v.dot(rel) / dist));
        const aim = tv2.copy(t.st.p).addScaledVector(t.st.v, tof).addScaledVector(st.v, -tof * 0.9).add(this.aimJit);
        desired.copy(aim).sub(st.p).normalize();
        const ang = fwd.angleTo(desired);
        if (dist < 140 && ang < 1.2) { desired.addScaledVector(tv.copy(st.v).normalize().cross(fwd).normalize(), 1).normalize(); throttle = 1; boost = true; }
        else { throttle = dist > 700 ? 1 : 0.55 + dist / 1600; boost = dist > 1800 && st.energy > 55; }
        if (ang < this.d.fireCone + 6 / Math.max(dist, 50) && dist < 1150) fire = true;
        // missiles / rockets
        const w = me.ammo.missile > 0 && dist > 900 ? 'missile' : me.ammo.rocket > 0 ? 'rocket' : me.ammo.missile > 0 ? 'missile' : null;
        if (w) {
          const W = CFG.weapons[w];
          const inCone = fwd.angleTo(rel.normalize()) < W.cone && dist < W.range;
          if (inCone) {
            if (this.lockTgt !== t.id) { this.lockTgt = t.id; this.lockT = 0; h.lockWarn(me, t, w, 1); }
            this.lockT += dt;
            if (this.lockT >= W.lockTime && Math.random() < this.d.lockChance * dt * 2.5) {
              h.fireFrom(me, { w, tgt: t.id });
              this.lockT = 0;
            }
          } else if (this.lockTgt) { h.lockWarn(me, t, w, 0); this.lockTgt = null; this.lockT = 0; }
        }
        break;
      }
      case 'evade': {
        desired.copy(this.evadeDir || tv.set(0, 1, 0)).addScaledVector(fwd, 0.4).normalize();
        throttle = 1; boost = st.energy > 10;
        break;
      }
      case 'dock': {
        const dock = h.world.docks[st.p.x >= 0 ? 0 : 1];
        const far = st.p.distanceTo(dock.mouth) > 60 && h.world.dockAt(st.p) < 0;
        const tgt = far ? dock.mouth : dock.inside;
        desired.copy(tgt).sub(st.p).normalize();
        const d = st.p.distanceTo(tgt);
        throttle = far ? clamp(d / 900, 0.12, 0.9) : 0.12;
        if (h.world.dockAt(st.p) >= 0) h.dock(me);
        break;
      }
      default: {
        this.wayT -= dt;
        if (this.wayT <= 0 || st.p.distanceTo(this.way) < 150) this.pickWaypoint();
        desired.copy(this.way).sub(st.p).normalize();
        throttle = this.drone ? 0.35 : 0.7;
      }
    }

    // obstacle & boundary avoidance (look ahead along velocity)
    const sp = st.v.length();
    tv.copy(st.p).addScaledVector(st.v, 1.6);
    const hit = h.world.collide(tv, 45);
    if (hit && this.mode !== 'dock') { desired.addScaledVector(hit.n, 2.5).normalize(); throttle = Math.min(throttle, 0.4); }
    if (st.alt < 700) desired.add(tv.copy(st.p).sub(h.world.EC).normalize().multiplyScalar(2.5 * (1 - st.alt / 700))).normalize();
    if (st.p.length() > CFG.world.arenaWarn) desired.addScaledVector(tv.copy(st.p).normalize(), -1.5).normalize();
    // don't loiter in the safe zone while hunting
    if (this.mode === 'attack' && h.world.inSafeZone(st.p)) throttle = 1;
    if (this.mode !== 'dock' && st.p.length() < 380) desired.addScaledVector(tv.copy(st.p).normalize(), 1.2).normalize();

    // steering: express desired direction in local frame, bank-and-pull like a pilot
    tq.copy(st.q).invert();
    const ld = tv.copy(desired).applyQuaternion(tq);
    const behind = ld.z > 0.2;
    let pitch = clamp(ld.y * 3.2 + (behind ? 0.9 : 0), -1, 1);
    let yaw = clamp(ld.x * 2.2, -1, 1);
    let roll = 0;
    const lat = Math.hypot(ld.x, ld.y);
    if (lat > 0.12) roll = clamp(Math.atan2(ld.x, Math.abs(ld.y) + 0.25) * 1.4, -1, 1);
    if (this.drone) { roll *= 0.4; pitch *= 0.6; }
    inp.pitch = pitch; inp.yaw = yaw; inp.roll = roll;
    inp.throttle = throttle; inp.boost = boost; inp.sx = 0; inp.sy = 0;
    this.fireGun = fire && h.combat && !this.drone;
    if (sp < 1) inp.throttle = Math.max(inp.throttle, 0.3);
  }
}
