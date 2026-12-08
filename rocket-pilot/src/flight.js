// 6DOF Newtonian flight model with momentum & inertia (GDD §8).
// - No automatic manoeuvre buttons; manoeuvres emerge from pitch/yaw/roll/throttle/RCS/boost.
// - Flight Assist only uses the ship's real thrust/torque authority; it never caps rotation.
import * as THREE from 'three';
import { CFG } from './config.js';
import { clamp } from './util.js';

const C = CFG.ship;
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
const acc = new THREE.Vector3(), grav = new THREE.Vector3(), dq = new THREE.Quaternion(), axis = new THREE.Vector3(), vPrev = new THREE.Vector3();

export function makeFlightState() {
  return {
    p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(),
    fuel: C.fuelMax, energy: C.energyMax, energyCd: 0, massFactor: 1, rotFactor: 1,
    comp: { engine: 1, rcs: 1, weapons: 1 }, compGameplay: false,
    boosting: false, thrustOut: 0, gForce: 0, outOfBounds: false, inAtmo: false, alt: 0,
  };
}

export function emptyInput() {
  return { pitch: 0, yaw: 0, roll: 0, throttle: 0, sx: 0, sy: 0, boost: false };
}

// axes: { pitch, yaw, roll, trans } booleans (assist per axis)
export function stepFlight(s, inp, dt, world, axes) {
  const mf = s.massFactor;
  const engF = s.compGameplay ? 0.45 + 0.55 * s.comp.engine : 1;
  const rcsF = s.compGameplay ? 0.45 + 0.55 * s.comp.rcs : 1;
  const hasEnergy = s.energy > 0.5;

  // ---------------- rotation (local angular velocity, rad/s) ----------------
  const rotAuth = s.rotFactor * rcsF;
  const tgt = [inp.pitch, -inp.yaw, -inp.roll];
  const ax = [axes.pitch, axes.yaw, axes.roll];
  const amax = [C.angAccel.pitch, C.angAccel.yaw, C.angAccel.roll];
  const rate = [C.assistRate.pitch, C.assistRate.yaw, C.assistRate.roll];
  const w = [s.w.x, s.w.y, s.w.z];
  for (let i = 0; i < 3; i++) {
    const aMax = amax[i] * rotAuth;
    let a;
    if (ax[i]) a = clamp((tgt[i] * rate[i] - w[i]) * 7, -aMax, aMax);
    else a = tgt[i] * aMax;
    w[i] += a * dt;
  }
  s.w.set(w[0], w[1], w[2]);
  const wl = s.w.length();
  if (wl > 1e-6) {
    axis.copy(s.w).divideScalar(wl);
    dq.setFromAxisAngle(axis, wl * dt);
    s.q.multiply(dq).normalize();
  }

  // ---------------- translation ----------------
  fwd.set(0, 0, -1).applyQuaternion(s.q);
  right.set(1, 0, 0).applyQuaternion(s.q);
  up.set(0, 1, 0).applyQuaternion(s.q);
  const mainMax = (s.fuel > 0 ? C.mainAccel * engF : 0) / mf;
  const retroMax = (hasEnergy ? C.reverseAccel * rcsF : 0) / mf;
  const rcsMax = (hasEnergy ? C.rcsAccel * rcsF : 0) / mf;
  const canBoost = inp.boost && (C.boostUnlimited || (s.fuel > 0 && s.energy > 2));
  const boostCost = canBoost && !C.boostUnlimited;
  const boostA = canBoost ? C.boostAccel * engF / mf : 0;
  s.boosting = canBoost;

  let aF = 0, aR = 0, aU = 0, mainUse = 0, rcsUse = 0;
  const vf = s.v.dot(fwd), vr = s.v.dot(right), vu = s.v.dot(up);
  if (axes.trans) {
    const desired = canBoost ? C.boostSpeed : inp.throttle * C.cruiseSpeed;
    const e = desired - vf;
    if (e > 0) { aF = Math.min(e * 1.6, mainMax + boostA); mainUse = mainMax > 0 ? Math.min(1, Math.max(0, aF - boostA) / mainMax) : 0; }
    else { aF = Math.max(e * 1.6, -retroMax); rcsUse += retroMax > 0 ? -aF / retroMax : 0; }
    aR = clamp((inp.sx * 70 - vr) * 1.8, -rcsMax, rcsMax);
    aU = clamp((inp.sy * 70 - vu) * 1.8, -rcsMax, rcsMax);
    rcsUse += rcsMax > 0 ? (Math.abs(aR) + Math.abs(aU)) / rcsMax * 0.5 : 0;
  } else {
    if (inp.throttle >= 0) { aF = inp.throttle * mainMax; mainUse = inp.throttle; }
    else { aF = inp.throttle * 4 * retroMax; rcsUse += -inp.throttle * 4; }
    aF += boostA;
    aR = inp.sx * rcsMax; aU = inp.sy * rcsMax;
    rcsUse += (Math.abs(inp.sx) + Math.abs(inp.sy)) * 0.5;
  }
  s.thrustOut = clamp(mainUse + (canBoost ? 1 : 0), 0, 2);

  // fuel / energy budgets — heavier loadouts burn more (GDD §13.3)
  // unlimited boost: holding boost costs no fuel at all (main engine included)
  const freeBoost = canBoost && C.boostUnlimited;
  if (!freeBoost) s.fuel = Math.max(0, s.fuel - (C.fuelBurn * mainUse + (boostCost ? C.boostFuel : 0)) * mf * dt);
  const eUse = C.rcsEnergy * Math.min(rcsUse, 2) + (boostCost ? C.boostEnergy : 0);
  if (eUse > 0.05) { s.energy = Math.max(0, s.energy - eUse * dt); s.energyCd = C.energyRegenDelay; }
  else if ((s.energyCd -= dt) <= 0) s.energy = Math.min(C.energyMax, s.energy + C.energyRegen * dt);

  vPrev.copy(s.v);
  acc.set(0, 0, 0).addScaledVector(fwd, aF).addScaledVector(right, aR).addScaledVector(up, aU);
  acc.add(world.gravityAt(s.p, grav));
  // arena boundary: gentle push back toward the station
  const dist = s.p.length();
  s.outOfBounds = dist > CFG.world.arenaRadius;
  if (s.outOfBounds) acc.addScaledVector(s.p, -30 / dist);
  s.v.addScaledVector(acc, dt);

  // gameplay soft cap on linear speed (TBD); rotation is never capped
  const sp = s.v.length();
  if (sp > C.softMaxSpeed) s.v.multiplyScalar((C.softMaxSpeed + (sp - C.softMaxSpeed) * Math.exp(-1.5 * dt)) / sp);
  // upper atmosphere drag
  s.alt = world.altitude(s.p);
  s.inAtmo = s.alt < CFG.world.atmosphereAlt;
  if (s.alt < CFG.world.atmosphereAlt * 2.2) {
    const k = (1 - s.alt / (CFG.world.atmosphereAlt * 2.2)) * 0.9;
    s.v.multiplyScalar(Math.exp(-k * dt));
  }
  s.p.addScaledVector(s.v, dt);
  s.gForce = vPrev.sub(s.v).length() / Math.max(dt, 1e-4) / 9.81;
}

const hit = { n: new THREE.Vector3(), depth: 0, kind: '', vel: new THREE.Vector3() };
const rel = new THREE.Vector3();
// Push the ship out of world geometry and bounce. Returns {kind, impact} or null.
export function resolveCollision(s, world, radius = CFG.ship.hitRadius * 0.8) {
  const h = world.collide(s.p, radius, hit);
  if (!h) return null;
  s.p.addScaledVector(h.n, h.depth + 0.05);
  rel.copy(s.v).sub(h.vel);
  const vn = rel.dot(h.n);
  let impact = 0;
  if (vn < 0) {
    impact = -vn;
    s.v.addScaledVector(h.n, -vn * 1.35);
    s.w.multiplyScalar(0.6).add(rel.set((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(Math.min(impact, 80) * 0.02));
  }
  return { kind: h.kind, impact };
}
