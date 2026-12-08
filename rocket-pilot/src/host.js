// Match authority (GDD §6.2): match state, attack validation, Shield/Hull, damage, eliminations,
// respawn, Station docking/repair/launch slots and win conditions. Runs on the host player's device
// (or locally for offline modes). Clients simulate their own flight; the host validates it.
import * as THREE from 'three';
import { CFG, MODES, defaultRules, loadoutValid, loadoutStats } from './config.js';
import { makeFlightState, stepFlight, resolveCollision, emptyInput } from './flight.js';
import { Bot, BOT_NAMES } from './ai.js';
import { buildShip, SHIPS } from './ships.js';
import { r2, r3, segSphere } from './util.js';

const STATUS_CODE = { lobby: 0, in_station: 1, active: 2, eliminated: 3, respawning: 4, out: 5, disconnected: 6 };
export const STATUS_NAMES = Object.keys(STATUS_CODE);
export { STATUS_CODE };

const gunCache = new Map();
export function shipGuns(type) {
  if (!gunCache.has(type)) {
    const s = buildShip(type, '#888888');
    gunCache.set(type, s.guns.map(g => new THREE.Vector3().fromArray(g)));
  }
  return gunCache.get(type);
}

const tv = new THREE.Vector3(), tv2 = new THREE.Vector3(), tv3 = new THREE.Vector3(), tq = new THREE.Quaternion();
const AXES_FULL = { pitch: true, yaw: true, roll: true, trans: true };

export class MatchHost {
  constructor({ link, world, mode = 'ffa', rules = {}, roomName = '' }) {
    this.link = link; this.world = world;
    this.mode = mode; this.M = MODES[mode];
    this.combat = this.M.combat;
    this.rules = Object.assign(defaultRules(), rules);
    if (mode === 'practice') { this.rules.lives = 0; this.rules.duration = 0; }
    if (mode === 'free' || mode === 'demo') { this.rules.lives = 0; this.rules.duration = 0; }
    this.roomName = roomName;
    this.players = new Map();
    this.inbox = [];
    this.phase = 'lobby'; this.phaseT = 0; this.liveT = 0;
    this.clock = 0;
    this.bullets = []; this.missiles = []; this.nextId = 1;
    this.snapAcc = 0; this.rosterDirty = true; this.rosterAcc = 0; this.ruleAcc = 0;
    this.joinSeq = 0; this.result = null; this.startedWith = 0;
    this.intro = [];
  }

  // ------------------------------------------------------------------ players
  addPlayer({ id, name, isBot = false, shipType = 0, color = '#3fa9ff', loadout, drone = false, team = -1 }) {
    if (this.players.size >= CFG.match.maxPlayers) return null;
    const p = {
      id, name: String(name || 'PILOT').slice(0, 16), isBot, drone, ready: isBot, team, tag: '', color, chosenColor: color,
      shipType: Math.max(0, Math.min(SHIPS.length - 1, shipType | 0)), loadout: loadoutValid(loadout) ? loadout.slice() : CFG.loadout.default.slice(),
      st: makeFlightState(), inp: emptyInput(), thr: 0, boost: false,
      status: 'lobby', shield: CFG.defense.shieldMax, hull: this.rules.hullMax, comp: { engine: 1, rcs: 1, weapons: 1 },
      prot: 0, protPending: false, inSafe: true, lives: this.rules.lives || Infinity, deathT: 0,
      ammo: { rocket: 0, missile: 0 }, heat: 0, overheated: false, nextGun: 0, nextSec: 0,
      stats: { kills: 0, deaths: 0, assists: 0, dmgDealt: 0, dmgRecv: 0, survival: 0 },
      damagers: new Map(), lastStT: 0, seq: this.joinSeq++, envAcc: 0,
    };
    this.applyLoadout(p);
    if (isBot) p.bot = new Bot(this, p, this.rules.difficulty, drone);
    this.players.set(id, p);
    this.rosterDirty = true;
    return p;
  }
  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    if (this.phase === 'lobby') this.players.delete(id);
    else { p.status = 'disconnected'; this.broadcastEvent({ k: 'msg', text: `${p.name} disconnected` }); }
    this.rosterDirty = true;
  }
  applyLoadout(p) {
    const s = loadoutStats(p.loadout);
    p.ammo.rocket = s.rockets; p.ammo.missile = s.missiles;
    p.guns = s.guns;
    p.st.massFactor = s.massFactor; p.st.rotFactor = s.rotation;
  }
  isEnemy(a, b) {
    if (a === b) return false;
    if (this.mode === 'team') return a.team !== b.team;
    return true;
  }
  addBots(n, drones = false) {
    const used = new Set([...this.players.values()].map(p => p.name));
    for (let i = 0; i < n; i++) {
      let nm; let k = 0;
      do { nm = (drones ? 'DRONE-' : 'AI-') + BOT_NAMES[(Math.random() * BOT_NAMES.length) | 0]; k++; } while (used.has(nm) && k < 50);
      used.add(nm);
      const lo = drones ? ['empty', 'empty', 'empty', 'empty'] : [['gun', 'gun', 'rocket', 'missile'], ['gun', 'rocket', 'rocket', 'gun'], ['gun', 'gun', 'missile', 'empty'], ['gun', 'gun', 'gun', 'rocket']][i % 4];
      this.addPlayer({ id: 'bot' + (this.nextId++), name: nm, isBot: true, drone: drones, shipType: (Math.random() * SHIPS.length) | 0, color: CFG.ffaColors[(i + 3) % CFG.ffaColors.length], loadout: lo });
    }
  }

  // ------------------------------------------------------------------ match flow
  assignIdentities() {
    const list = [...this.players.values()].sort((a, b) => a.seq - b.seq);
    if (this.mode === 'team') {
      const counts = [0, 0];
      // humans first, alternating; then bots balance
      for (const p of list.filter(x => !x.isBot)) { const t = counts[0] <= counts[1] ? 0 : 1; p.team = t; counts[t]++; }
      for (const p of list.filter(x => x.isBot)) { const t = counts[0] <= counts[1] ? 0 : 1; p.team = t; counts[t]++; }
      const n = [0, 0];
      for (const p of list) { n[p.team]++; p.tag = `${CFG.teams[p.team].key}-${String(n[p.team]).padStart(3, '0')}`; p.color = CFG.teams[p.team].color; }
    } else {
      list.forEach((p, i) => { p.team = -1; p.tag = `P-${String(i + 1).padStart(3, '0')}`; p.color = p.chosenColor; });
    }
  }
  startMatch() {
    // fill with bots according to room rules
    if (this.mode === 'ffa' || this.mode === 'team') {
      const free = CFG.match.maxPlayers - this.players.size;
      this.addBots(Math.max(0, Math.min(free, this.rules.bots)));
    } else if (this.mode === 'practice') this.addBots(5, true);
    else if (this.mode === 'demo') this.addBots(this.rules.bots || 8);
    this.assignIdentities();
    for (const p of this.players.values()) { p.lives = this.rules.lives || Infinity; this.resetShip(p, true); }
    if (this.mode === 'demo') {
      this.setPhase('live');
      for (const p of this.players.values()) this.launch(p, true);
      return;
    }
    for (const p of this.players.values()) { p.status = 'in_station'; p.ready = p.isBot; }
    this.setPhase('prep');
  }
  setPhase(ph) {
    this.phase = ph; this.phaseT = 0;
    const msg = { k: 'phase', ph, mode: this.mode, rules: this.rules, t: this.clock };
    if (ph === 'intro') {
      const list = [...this.players.values()].filter(p => p.status !== 'disconnected').sort((a, b) => (a.team - b.team) || (a.seq - b.seq));
      const per = Math.min(CFG.match.introPerPlayer, CFG.match.introMaxTotal / Math.max(1, list.length));
      this.intro = list.map(p => p.id);
      this.introDur = per * list.length + 2.8;
      msg.intro = this.intro; msg.per = per; msg.dur = this.introDur;
    }
    if (ph === 'prep') msg.dur = CFG.match.prepSec;
    this.rosterDirty = true;
    this.link.send('*', msg);
  }
  canLaunch() { return this.phase === 'live'; }

  resetShip(p, full) {
    const st = p.st;
    st.v.set(0, 0, 0); st.w.set(0, 0, 0);
    st.fuel = CFG.ship.fuelMax; st.energy = CFG.ship.energyMax;
    p.shield = CFG.defense.shieldMax; p.hull = this.rules.hullMax;
    p.comp.engine = p.comp.rcs = p.comp.weapons = 1;
    p.heat = 0; p.overheated = false;
    this.applyLoadout(p);
    if (full) p.prot = 0;
  }
  // GDD §12.5 Repair All: shield, hull, engine/RCS, weapons, energy & fuel all restored, free.
  repair(p) {
    if (p.status !== 'in_station') return false;
    this.resetShip(p, false);
    this.rosterDirty = true;
    this.link.send(p.id, { k: 'repaired', id: p.id, hull: p.hull, shield: p.shield, ammo: p.ammo });
    return true;
  }
  pickSlot(p) {
    const slots = this.world.slots;
    const order = slots.map((s, i) => i).sort(() => Math.random() - 0.5);
    let best = -1, bestScore = 1e9;
    for (const i of order) {
      const s = slots[i];
      let blocked = false, enemies = 0;
      for (const o of this.players.values()) {
        if (o === p || o.status !== 'active') continue;
        const d2 = o.st.p.distanceToSquared(s.p);
        if (d2 < 45 * 45) { blocked = true; break; }
        if (this.isEnemy(p, o) && d2 < 260 * 260) enemies++;
      }
      if (blocked) continue;
      if (enemies < bestScore) { bestScore = enemies; best = i; if (enemies === 0) break; }
    }
    if (best >= 0) return { p: slots[best].p.clone(), q: slots[best].q.clone(), dir: slots[best].dir.clone() };
    // fallback safe spawn inside the safe zone, validated against geometry
    for (let k = 0; k < 30; k++) {
      const a = Math.random() * Math.PI * 2, d = 430 + Math.random() * 120;
      const pos = new THREE.Vector3(Math.cos(a) * d, -120 + Math.random() * 240, Math.sin(a) * d);
      if (!this.world.collide(pos, 20)) {
        const dir = pos.clone().normalize();
        const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), dir, new THREE.Vector3(0, 1, 0)));
        return { p: pos, q, dir };
      }
    }
    return { p: new THREE.Vector3(0, 260, 0), q: new THREE.Quaternion(), dir: new THREE.Vector3(0, 0, -1) };
  }
  launch(p, force = false) {
    if (p.status !== 'in_station' && !force) return;
    const s = this.pickSlot(p);
    p.st.p.copy(s.p); p.st.q.copy(s.q); p.st.v.copy(s.dir).multiplyScalar(45); p.st.w.set(0, 0, 0);
    p.status = 'active'; p.inSafe = true; p.lastStT = this.clock;
    p.protPending = this.combat && (CFG.match.protectOnEveryLaunch || p.respawned); p.respawned = false; p.prot = 0;
    p.launchedAt = this.clock;
    this.rosterDirty = true;
    this.link.send(p.id, { k: 'launch', id: p.id, p: s.p.toArray().map(r2), q: s.q.toArray().map(r3), v: p.st.v.toArray().map(r2) });
  }
  dock(p) {
    if (p.status !== 'active') return false;
    if (this.world.dockAt(p.st.p) < 0 || p.st.v.length() > 95) return false;
    p.status = 'in_station';
    this.accumSurvival(p);
    this.rosterDirty = true;
    this.link.send(p.id, { k: 'docked', id: p.id });
    return true;
  }
  revive(p) {
    if (p.status !== 'respawning') return;
    p.status = 'in_station'; p.respawned = true;
    this.resetShip(p, true);
    this.rosterDirty = true;
    this.link.send(p.id, { k: 'revived', id: p.id });
  }
  accumSurvival(p) { if (p.launchedAt != null) { p.stats.survival += this.clock - p.launchedAt; p.launchedAt = null; } }

  // ------------------------------------------------------------------ messages
  recv(from, d) {
    const p = this.players.get(from);
    switch (d.k) {
      case 'hello':
        if (p) return;
        if (this.phase !== 'lobby') { this.link.send(from, { k: 'reject', reason: 'Match already in progress' }); return; }
        if (!this.addPlayer({ id: from, name: d.name, shipType: d.shipType, color: d.color, loadout: d.loadout })) this.link.send(from, { k: 'reject', reason: 'Room is full' });
        else this.broadcastEvent({ k: 'msg', text: `${String(d.name).slice(0, 16)} joined` });
        return;
    }
    if (!p) return;
    switch (d.k) {
      case 'ready': p.ready = !!d.v; this.rosterDirty = true; break;
      case 'cfg':
        if (!['lobby', 'in_station'].includes(p.status)) break;
        if (Number.isInteger(d.shipType) && d.shipType >= 0 && d.shipType < SHIPS.length) p.shipType = d.shipType;
        if (typeof d.color === 'string' && /^#[0-9a-f]{6}$/i.test(d.color)) { p.chosenColor = d.color; if (this.mode !== 'team') p.color = d.color; }
        if (loadoutValid(d.loadout)) { p.loadout = d.loadout.slice(); this.applyLoadout(p); }
        if (d.name) p.name = String(d.name).slice(0, 16);
        this.rosterDirty = true;
        break;
      case 'st': this.onState(p, d); break;
      case 'fire': this.fireFrom(p, d); break;
      case 'lock': { const t = this.players.get(d.tgt); if (t) this.lockWarn(p, t, d.w, d.s); break; }
      case 'dock': this.dock(p); break;
      case 'repair': this.repair(p); break;
      case 'launch': if (this.canLaunch()) this.launch(p); break;
      case 'revive': this.revive(p); break;
      case 'env': if (p.status === 'active' && typeof d.dmg === 'number') this.envDamage(p, Math.min(d.dmg, 80), d.cause || 'collision'); break;
      case 'crash': if (p.status === 'active') this.kill(p, null, d.cause || 'crash'); break;
      case 'leave': this.removePlayer(from); break;
    }
  }
  onState(p, d) {
    if (p.status !== 'active') return;
    const a = d.s;
    if (!Array.isArray(a) || a.length < 12 || a.some(x => typeof x !== 'number' || !isFinite(x))) return;
    tv.set(a[0], a[1], a[2]);
    const dt = Math.max(0.03, this.clock - p.lastStT);
    const maxMove = (CFG.ship.softMaxSpeed * 1.35 + 60) * dt + 25;
    if (tv.distanceTo(p.st.p) > maxMove) {
      // implausible movement (cheat / glitch) — correct the client to the host's state
      this.link.send(p.id, { k: 'corr', p: p.st.p.toArray().map(r2), v: p.st.v.toArray().map(r2) });
      p.lastStT = this.clock;
      return;
    }
    p.st.p.copy(tv);
    p.st.q.set(a[3], a[4], a[5], a[6]).normalize();
    p.st.v.set(a[7], a[8], a[9]);
    p.thr = a[10]; p.boost = !!a[11];
    p.lastStT = this.clock;
  }
  lockWarn(by, t, w, s) {
    if (t.isBot) return;
    this.link.send(t.id, { k: 'lockwarn', by: by.id, w, s });
  }

  // ------------------------------------------------------------------ weapons
  fireFrom(p, d) {
    if (!this.combat || this.phase !== 'live' || p.status !== 'active') return;
    if (this.world.inSafeZone(p.st.p)) return; // no combat inside the Station safe zone
    const now = this.clock;
    const gameplayComp = this.rules.componentDamage === 'gameplay';
    if (d.w === 'gun') {
      if (p.guns <= 0) return;
      const G = CFG.weapons.gun;
      const rate = G.rate * (gameplayComp ? 0.4 + 0.6 * p.comp.weapons : 1);
      if (now < p.nextGun - 0.04) return;
      if (this.rules.gunHeat && p.overheated) return;
      p.nextGun = now + 1 / rate;
      if (this.rules.gunHeat) { p.heat += G.heatPerShot * p.guns; if (p.heat >= G.overheatAt) p.overheated = true; }
      if (p.prot > 0 || p.protPending) { p.prot = 0; p.protPending = false; } // attacking ends spawn protection
      const fwd = tv.set(0, 0, -1).applyQuaternion(p.st.q);
      const dir = Array.isArray(d.d) && d.d.length === 3 ? tv2.fromArray(d.d).normalize() : tv2.copy(fwd);
      if (dir.dot(fwd) < 0.94) dir.copy(fwd); // gun fires along the nose
      const guns = shipGuns(p.shipType);
      const origins = [];
      for (let i = 0; i < Math.min(p.guns, 4); i++) {
        const g = guns[i % guns.length];
        const o = tv3.copy(g).applyQuaternion(p.st.q).add(p.st.p);
        if (i >= guns.length) o.addScaledVector(fwd, -1.5 * Math.floor(i / guns.length));
        const v = dir.clone().multiplyScalar(G.speed).add(p.st.v);
        v.x += (Math.random() - 0.5) * G.spread * G.speed; v.y += (Math.random() - 0.5) * G.spread * G.speed;
        this.bullets.push({ p: o.clone(), v, o: p.id, life: G.life });
        origins.push(o.toArray().map(r2), v.toArray().map(r2));
      }
      const msg = { k: 'shot', o: p.id, b: origins, c: p.color };
      if (p.isBot) this.link.send('*', msg); else this.link.sendExcept(p.id, msg);
      return;
    }
    if (d.w === 'rocket' || d.w === 'missile') {
      const W = CFG.weapons[d.w];
      if (p.ammo[d.w] <= 0 || now < p.nextSec - 0.05) return;
      if (gameplayComp && p.comp.weapons < 0.2) return;
      p.ammo[d.w]--; p.nextSec = now + W.refire;
      if (p.prot > 0 || p.protPending) { p.prot = 0; p.protPending = false; }
      let tgt = null;
      const t = d.tgt != null ? this.players.get(d.tgt) : null;
      if (t && t.status === 'active' && this.isEnemy(p, t)) {
        const rel = tv.copy(t.st.p).sub(p.st.p);
        const fwd = tv2.set(0, 0, -1).applyQuaternion(p.st.q);
        if (rel.length() < W.range * 1.25 && fwd.angleTo(rel.normalize()) < W.cone * 1.6) tgt = t.id;
      }
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(p.st.q);
      const down = new THREE.Vector3(0, -1, 0).applyQuaternion(p.st.q);
      const m = {
        id: this.nextId++, o: p.id, w: d.w, tgt, life: W.life, prep: W.prep,
        p: p.st.p.clone().addScaledVector(down, 2.5).addScaledVector(fwd, 3),
        v: p.st.v.clone().addScaledVector(fwd, W.prep > 0 ? 8 : W.speed * 0.6).addScaledVector(down, W.prep > 0 ? 6 : 0),
        dir: fwd.clone(), speed: p.st.v.length(),
      };
      this.missiles.push(m);
      this.rosterDirty = true;
      this.link.send('*', { k: 'msl', id: m.id, o: p.id, w: d.w, tgt, p: m.p.toArray().map(r2), v: m.v.toArray().map(r2) });
      this.link.send(p.id, { k: 'ammo', ammo: p.ammo });
    }
  }

  updateBullets(dt) {
    const W = this.world, R = CFG.ship.hitRadius;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= dt;
      const ax = b.p.x, ay = b.p.y, az = b.p.z;
      b.p.addScaledVector(b.v, dt);
      let dead = b.life <= 0;
      if (!dead && W.inSafeZone(b.p)) dead = true; // station shield absorbs fire
      if (!dead) {
        const owner = this.players.get(b.o);
        for (const t of this.players.values()) {
          if (t.id === b.o || t.status !== 'active') continue;
          if (owner && !this.isEnemy(owner, t)) continue;
          const tp = t.st.p;
          if (Math.abs(tp.x - b.p.x) > 60 && Math.abs(tp.x - ax) > 60) continue;
          if (segSphere(ax, ay, az, b.p.x, b.p.y, b.p.z, tp.x, tp.y, tp.z, R) >= 0) {
            this.damage(t, 'bullet', b.o, b.p);
            dead = true; break;
          }
        }
      }
      if (!dead && W.bulletHitsWorld(tv.set(ax, ay, az), b.p)) dead = true;
      if (dead) { this.bullets[i] = this.bullets[this.bullets.length - 1]; this.bullets.pop(); }
    }
  }
  updateMissiles(dt) {
    const W = this.world;
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      const C = CFG.weapons[m.w];
      m.life -= dt;
      const prev = tv3.copy(m.p);
      let exploded = false, hitId = null;
      if (m.prep > 0) {
        m.prep -= dt;
        m.p.addScaledVector(m.v, dt);
        if (m.prep <= 0) m.speed = Math.max(m.v.length(), C.speed * 0.5);
      } else {
        m.speed = Math.min(C.maxSpeed, Math.max(m.speed, C.speed * 0.5) + C.accel * dt);
        const t = m.tgt != null ? this.players.get(m.tgt) : null;
        if (t && t.status === 'active' && !W.inSafeZone(t.st.p)) {
          const dist = t.st.p.distanceTo(m.p);
          const tof = dist / Math.max(m.speed, 1);
          const aim = tv.copy(t.st.p).addScaledVector(t.st.v, Math.min(tof, 3) * 0.85).sub(m.p).normalize();
          const ang = m.dir.angleTo(aim);
          const maxTurn = C.turnRate * dt;
          if (ang > 1e-4) {
            const axis = tv2.copy(m.dir).cross(aim);
            if (axis.lengthSq() < 1e-10) axis.set(0, 1, 0);
            axis.normalize();
            m.dir.applyAxisAngle(axis, Math.min(ang, maxTurn)).normalize();
          }
          if (ang > 2.2) m.tgt = null; // overshot: lost lock (target evaded by manoeuvring)
        } else if (m.tgt != null && (!t || t.status !== 'active')) m.tgt = null;
        m.v.copy(m.dir).multiplyScalar(m.speed);
        m.p.addScaledVector(m.v, dt);
        // proximity fuse vs any enemy
        const owner = this.players.get(m.o);
        for (const t2 of this.players.values()) {
          if (t2.id === m.o || t2.status !== 'active') continue;
          if (owner && !this.isEnemy(owner, t2)) continue;
          const tp = t2.st.p;
          if (segSphere(prev.x, prev.y, prev.z, m.p.x, m.p.y, m.p.z, tp.x, tp.y, tp.z, C.fuse) >= 0) { exploded = true; hitId = t2.id; break; }
        }
      }
      if (!exploded && (m.life <= 0 || W.inSafeZone(m.p) || W.bulletHitsWorld(prev, m.p))) exploded = true;
      if (exploded) {
        if (hitId != null) this.damage(this.players.get(hitId), m.w, m.o, m.p);
        this.link.send('*', { k: 'mx', id: m.id, p: m.p.toArray().map(r2), hit: hitId });
        this.missiles[i] = this.missiles[this.missiles.length - 1]; this.missiles.pop();
      }
    }
  }

  // ------------------------------------------------------------------ damage (GDD §14)
  damage(t, kind, attackerId, pos) {
    if (!t || t.status !== 'active' || !this.combat || this.phase !== 'live') return;
    if (t.prot > 0 || t.protPending || this.world.inSafeZone(t.st.p)) return;
    const D = CFG.defense;
    const sd = kind === 'bullet' ? D.bulletShieldDmg : D.missileShieldDmg;
    const hd = kind === 'bullet' ? D.bulletHullDmg : kind === 'rocket' ? D.rocketHullDmg : D.missileHullDmg;
    let layer, dealt = 0;
    if (t.shield > 0) {
      const before = t.shield;
      t.shield = Math.max(0, t.shield - sd);
      dealt += before - t.shield;
      layer = 'shield';
      if (this.rules.overflow && sd > before) { const h = hd * (sd - before) / sd; t.hull -= h; dealt += h; layer = 'both'; }
    } else {
      t.hull -= hd; dealt += hd; layer = 'hull';
      if (Math.random() < (kind === 'bullet' ? 0.12 : 0.6)) {
        const k = ['engine', 'rcs', 'weapons'][(Math.random() * 3) | 0];
        t.comp[k] = Math.max(0, t.comp[k] - (kind === 'bullet' ? 0.15 : 0.35));
      }
    }
    t.stats.dmgRecv += dealt;
    const a = attackerId != null ? this.players.get(attackerId) : null;
    if (a) { a.stats.dmgDealt += dealt; t.damagers.set(a.id, this.clock); }
    this.link.send('*', {
      k: 'hit', t: t.id, by: attackerId, w: kind, ly: layer, sh: t.shield, hu: Math.max(0, Math.round(t.hull * 10) / 10),
      cp: [r2(t.comp.engine), r2(t.comp.rcs), r2(t.comp.weapons)], p: pos ? pos.toArray().map(r2) : null,
    });
    if (t.hull <= 0) this.kill(t, attackerId, kind);
  }
  envDamage(t, amt, cause) {
    if (!this.combat || this.phase !== 'live') return;
    if (this.world.inSafeZone(t.st.p) || t.prot > 0) return;
    // provisional (TBD collision rules): environmental damage goes straight to Hull
    t.hull -= amt; t.stats.dmgRecv += amt;
    this.link.send('*', { k: 'hit', t: t.id, by: null, w: cause, ly: 'hull', sh: t.shield, hu: Math.max(0, Math.round(t.hull * 10) / 10), cp: [t.comp.engine, t.comp.rcs, t.comp.weapons], p: null });
    if (t.hull <= 0) this.kill(t, null, cause);
  }
  kill(v, killerId, cause) {
    if (v.status !== 'active') return;
    const now = this.clock;
    if (killerId == null) { // credit the last damager for environmental finishes
      let best = null, bt = now - 8;
      for (const [id, t] of v.damagers) if (t > bt) { bt = t; best = id; }
      killerId = best;
    }
    v.status = 'eliminated'; v.hull = 0; v.deathT = 0;
    this.accumSurvival(v);
    v.stats.deaths++;
    if (isFinite(v.lives)) v.lives--;
    const k = killerId != null ? this.players.get(killerId) : null;
    if (k && k !== v) k.stats.kills++;
    const assists = [];
    for (const [id, t] of v.damagers) if (id !== killerId && now - t < 12) { const a = this.players.get(id); if (a) { a.stats.assists++; assists.push(id); } }
    v.damagers.clear();
    for (const m of this.missiles) if (m.tgt === v.id) m.tgt = null;
    this.rosterDirty = true;
    this.link.send('*', { k: 'kill', v: v.id, by: k ? k.id : null, as: assists, cause, p: v.st.p.toArray().map(r2), vel: v.st.v.toArray().map(r2) });
  }

  // ------------------------------------------------------------------ rules
  qualifies(p) { return p.status !== 'out' && p.status !== 'disconnected'; }
  checkRules() {
    if (!this.M.ranked || this.phase !== 'live') return;
    const ps = [...this.players.values()];
    const timeUp = this.rules.duration > 0 && this.liveT >= this.rules.duration;
    if (this.mode === 'ffa') {
      const q = ps.filter(p => this.qualifies(p));
      if (this.rules.lives > 0 && this.startedWith >= 2 && q.length <= 1) return this.end({ reason: 'elimination', winner: q[0]?.id ?? null });
      if (timeUp) {
        const r = ps.slice().sort((a, b) => (b.stats.kills - a.stats.kills) || (a.stats.deaths - b.stats.deaths) || (b.stats.dmgDealt - a.stats.dmgDealt));
        const draw = r.length > 1 && r[0].stats.kills === r[1].stats.kills && r[0].stats.deaths === r[1].stats.deaths && Math.round(r[0].stats.dmgDealt) === Math.round(r[1].stats.dmgDealt);
        return this.end({ reason: 'time', winner: draw ? null : r[0]?.id, draw });
      }
    } else if (this.mode === 'team') {
      const c = [0, 1].map(t => ps.filter(p => p.team === t && this.qualifies(p)).length);
      if (this.rules.lives > 0 && (c[0] === 0 || c[1] === 0)) return this.end({ reason: 'elimination', winTeam: c[0] === 0 && c[1] === 0 ? null : c[0] > 0 ? 0 : 1, draw: c[0] === 0 && c[1] === 0 });
      if (timeUp) return this.end({ reason: 'time', winTeam: c[0] === c[1] ? null : c[0] > c[1] ? 0 : 1, draw: c[0] === c[1], active: c });
    }
  }
  end(res) {
    for (const p of this.players.values()) this.accumSurvival(p);
    const table = [...this.players.values()].map(p => ({
      id: p.id, name: p.name, tag: p.tag, team: p.team, shipType: p.shipType, isBot: p.isBot, status: p.status,
      kills: p.stats.kills, deaths: p.stats.deaths, assists: p.stats.assists,
      dmgDealt: Math.round(p.stats.dmgDealt), dmgRecv: Math.round(p.stats.dmgRecv), survival: Math.round(p.stats.survival),
    })).sort((a, b) => (b.kills - a.kills) || (a.deaths - b.deaths) || (b.dmgDealt - a.dmgDealt));
    if (res.winner) { const i = table.findIndex(r => r.id === res.winner); if (i > 0) table.unshift(table.splice(i, 1)[0]); }
    table.forEach((r, i) => r.rank = i + 1);
    const teamKills = [0, 1].map(t => table.filter(r => r.team === t).reduce((s, r) => s + r.kills, 0));
    this.result = Object.assign({ mode: this.mode, table, teamKills, duration: Math.round(this.liveT) }, res);
    this.phase = 'ended';
    this.link.send('*', { k: 'end', result: this.result });
  }

  // ------------------------------------------------------------------ main loop
  update(dt) {
    this.clock += dt;
    this.phaseT += dt;
    const q = this.inbox; this.inbox = [];
    for (const [from, d] of q) { try { this.recv(from, d); } catch (e) { console.warn('host recv', e); } }

    if (this.phase === 'prep') {
      const humans = [...this.players.values()].filter(p => !p.isBot && p.status !== 'disconnected');
      const allReady = humans.length > 0 && humans.every(p => p.ready);
      if (allReady || this.phaseT >= CFG.match.prepSec) {
        if (this.mode === 'ffa' || this.mode === 'team') this.setPhase('intro');
        else this.goLive();
      }
    } else if (this.phase === 'intro') {
      if (this.phaseT >= this.introDur) this.goLive();
    } else if (this.phase === 'live') {
      this.liveT += dt;
    }

    const live = this.phase === 'live';
    for (const p of this.players.values()) {
      if (p.bot && live) {
        p.bot.think(dt);
        if (p.status === 'active') {
          stepFlight(p.st, p.inp, dt, this.world, AXES_FULL);
          p.thr = p.st.thrustOut; p.boost = p.st.boosting;
          const c = resolveCollision(p.st, this.world);
          if (c) {
            if (c.kind === 'earth') this.kill(p, null, 'crash');
            else if (c.impact > CFG.defense.collisionMinSpeed) this.envDamage(p, (c.impact - CFG.defense.collisionMinSpeed) * CFG.defense.collisionDmgPerMs, 'collision');
          }
          if (p.status === 'active' && (p.st.outOfBounds || p.st.inAtmo)) {
            p.envAcc += dt;
            if (p.envAcc > 0.5) { this.envDamage(p, (p.st.inAtmo ? CFG.defense.atmosphereHeatDps : CFG.defense.boundaryDps) * p.envAcc, p.st.inAtmo ? 'atmosphere' : 'boundary'); p.envAcc = 0; }
          }
          if (p.bot.fireGun) this.fireFrom(p, { w: 'gun' });
        }
      } else if (p.status === 'active' && !p.isBot) {
        // dead-reckon remote ships between state packets so hit tests stay smooth
        if (this.clock - p.lastStT < 0.5) p.st.p.addScaledVector(p.st.v, dt);
      }
      if (p.status === 'active') {
        const inSafe = this.world.inSafeZone(p.st.p);
        if (p.protPending && !inSafe) { p.protPending = false; p.prot = CFG.match.protectionSec; this.rosterDirty = true; }
        p.inSafe = inSafe;
        if (p.prot > 0) { p.prot -= dt; if (p.prot <= 0) { p.prot = 0; this.rosterDirty = true; } }
      }
      // gun heat (authoritative copy)
      if (p.heat > 0) { p.heat = Math.max(0, p.heat - CFG.weapons.gun.coolRate * dt); if (p.overheated && p.heat <= CFG.weapons.gun.recoverAt) p.overheated = false; }
      if (p.status === 'eliminated' || p.status === 'respawning') {
        p.deathT += dt;
        const cd = this.mode === 'practice' || this.mode === 'demo' ? CFG.match.practiceRespawn : CFG.match.respawnCountdown;
        if (p.status === 'eliminated' && p.deathT >= cd) {
          p.status = p.lives > 0 ? 'respawning' : 'out';
          this.rosterDirty = true;
        }
      }
    }
    if (live) {
      this.updateBullets(dt);
      this.updateMissiles(dt);
      if ((this.ruleAcc += dt) > 0.5) { this.ruleAcc = 0; this.checkRules(); }
    }

    // snapshots: local client every frame, remote peers at snapRate
    const snap = this.makeSnapshot();
    if (this.link.localId != null) this.link.send(this.link.localId, snap);
    this.snapAcc += dt;
    if (this.snapAcc >= 1 / CFG.net.snapRate) { this.snapAcc = 0; this.link.sendRemote(snap); }
    this.rosterAcc += dt;
    if (this.rosterDirty || this.rosterAcc > 2) { this.rosterDirty = false; this.rosterAcc = 0; this.link.send('*', this.makeRoster()); }
  }
  goLive() {
    this.setPhase('live');
    this.liveT = 0;
    this.startedWith = [...this.players.values()].filter(p => p.status !== 'disconnected').length;
    for (const p of this.players.values()) if (p.status === 'in_station') this.launch(p);
  }

  makeSnapshot() {
    const s = [];
    for (const p of this.players.values()) {
      const st = p.st;
      s.push([p.id, STATUS_CODE[p.status], r2(st.p.x), r2(st.p.y), r2(st.p.z), r3(st.q.x), r3(st.q.y), r3(st.q.z), r3(st.q.w),
        r2(st.v.x), r2(st.v.y), r2(st.v.z), r2(p.thr), p.boost ? 1 : 0, p.shield, Math.max(0, Math.round(p.hull * 10) / 10), (p.prot > 0 || p.protPending) ? 1 : 0, r2(p.deathT)]);
    }
    const m = this.missiles.map(x => [x.id, r2(x.p.x), r2(x.p.y), r2(x.p.z), r2(x.v.x), r2(x.v.y), r2(x.v.z), x.w === 'missile' ? 1 : 0, x.tgt]);
    const remain = this.rules.duration > 0 ? Math.max(0, this.rules.duration - this.liveT) : -1;
    return { k: 'snap', t: r3(this.clock), ph: this.phase, pt: r2(this.phaseT), rm: r2(remain), s, m };
  }
  makeRoster() {
    return {
      k: 'roster', mode: this.mode, phase: this.phase, rules: this.rules, room: this.roomName,
      players: [...this.players.values()].map(p => ({
        id: p.id, name: p.name, tag: p.tag, team: p.team, color: p.color, shipType: p.shipType, loadout: p.loadout,
        isBot: p.isBot, drone: p.drone, ready: p.ready, status: p.status, lives: isFinite(p.lives) ? p.lives : -1,
        prot: p.prot > 0 || p.protPending, stats: { kills: p.stats.kills, deaths: p.stats.deaths, assists: p.stats.assists },
        ammo: p.ammo, comp: p.comp, seq: p.seq,
      })),
    };
  }
  broadcastEvent(m) { this.link.send('*', m); }
}
