// Rocket Pilot — central configuration.
// Every value marked TBD is a PROVISIONAL placeholder for a decision the GDD leaves open
// (GDD §21). Keep them here, data-driven, so they can be changed without touching systems.

export const CFG = {
  match: {
    durationSec: 900,          // GDD §5.1: 15 minutes max
    respawnCountdown: 15,      // GDD §5.1
    protectionSec: 5,          // GDD §5.1 / §12.6
    protectOnEveryLaunch: true,// GDD §5.1 says "after leaving Station"; §12.6 after respawn. Both covered.
    livesPerPlayer: 3,         // TBD (§21 "Respawn berulang"): 0 = unlimited respawns
    maxPlayers: 20,            // GDD §6.3
    maxTeamSize: 10,           // GDD §5: 10 vs 10
    prepSec: 25,               // pre-match hangar time (TBD-ish, not specified)
    introPerPlayer: 1.6,       // TBD (§21 "Match intro")
    introMaxTotal: 18,         // keeps 20-player rooms from waiting too long (§16.2)
    practiceRespawn: 5,        // TBD (§21 "Practice/Free Flight")
  },

  defense: {
    shieldMax: 10,             // GDD §14.1 (fixed)
    bulletShieldDmg: 1,        // GDD §14.1 (fixed)
    missileShieldDmg: 10,      // GDD §14.1 (fixed) — applies to rockets and missiles
    hullMax: 100,              // TBD
    bulletHullDmg: 3,          // TBD
    rocketHullDmg: 28,         // TBD
    missileHullDmg: 42,        // TBD
    overflowDamage: false,     // TBD: does damage beyond remaining Shield carry into Hull?
    componentDamage: 'visual', // TBD: 'visual' | 'gameplay'
    collisionMinSpeed: 22,     // TBD (map/collision rules)
    collisionDmgPerMs: 0.45,   // TBD hull damage per m/s above min speed
    atmosphereHeatDps: 8,      // TBD
    boundaryDps: 4,            // TBD
  },

  ship: {
    hitRadius: 9,              // identical for all ships (GDD §7.1: fair hitboxes)
    baseMass: 100,             // abstract units; loadout weight is added on top
    mainAccel: 58,             // m/s² at base mass
    boostAccel: 70,            // extra m/s² while boosting
    rcsAccel: 24,              // m/s² translation per axis
    reverseAccel: 26,          // m/s² retro thrust (RCS based)
    angAccel: { pitch: 4.2, yaw: 2.6, roll: 6.0 }, // rad/s² torque authority
    assistRate: { pitch: 1.55, yaw: 0.95, roll: 2.6 }, // rad/s target rates when rotation assist on
    cruiseSpeed: 230,          // Full assist: throttle 100% target speed
    boostSpeed: 360,           // Full assist: boost target speed
    softMaxSpeed: 420,         // TBD gameplay speed cap (drag above it). Rotation is never capped.
    fuelMax: 100, energyMax: 100,
    fuelBurn: 0.32,            // per second at full main thrust
    boostUnlimited: true,      // boost tanpa batas: tidak memakai fuel/energy dan selalu bisa dipakai
    boostFuel: 0.9, boostEnergy: 16, // dipakai hanya kalau boostUnlimited = false
    rcsEnergy: 2.2,            // per second at full RCS
    energyRegen: 7, energyRegenDelay: 1.0,
    loadoutWeightToMass: 1.0,  // weight 100 => mass 200 (heavier = slower)
  },

  loadout: {
    capacity: 100,             // TBD (§21 "Batas loadout")
    slots: 4,                  // abstract hardpoints (physical placement TBD §13.5)
    items: {
      empty:   { name: 'Empty', weight: 0 },
      gun:     { name: 'Infinite Ammo Gun', short: 'GUN', weight: 20 },
      rocket:  { name: 'Homing Rocket Pod', short: 'HRK', weight: 25, ammo: 4 },
      missile: { name: 'Guided Missile Rack', short: 'GMS', weight: 32, ammo: 2 },
    },
    default: ['gun', 'gun', 'rocket', 'missile'],
  },

  weapons: {
    gun: {
      speed: 950, life: 1.5, rate: 8, spread: 0.0025,
      heatPerShot: 3.2, coolRate: 26, overheatAt: 100, recoverAt: 35,
      useHeat: true,           // TBD (§21 "Ammo/heat gun")
    },
    rocket: { // Homing Rocket: quick lock, agile, short range
      lockTime: 0.8, range: 1300, cone: 0.36, speed: 330, accel: 160, maxSpeed: 520,
      turnRate: 2.3, life: 5.5, prep: 0.0, fuse: 11, refire: 0.45,
    },
    missile: { // Guided Missile: long lock + launch prep, longer range, less agile
      lockTime: 2.0, range: 2800, cone: 0.21, speed: 260, accel: 220, maxSpeed: 640,
      turnRate: 1.35, life: 10, prep: 0.55, fuse: 15, refire: 1.0,
    },
  },

  world: {
    earthRadius: 5000,
    earthCenter: [0, -7600, 0],   // station sits 2600 above the surface (compressed orbit scale)
    gravityTopAlt: 1800, gravityFullAlt: 300, gravityMax: 9,
    atmosphereAlt: 260,
    arenaRadius: 7200, arenaWarn: 6400,
    safeZoneRadius: 620,
    stationAreaRadius: 1100,
    debrisCenter: [3300, -150, -2700], debrisRadius: 1500,
    renderFar: 60000,
  },

  net: {
    sendRate: 20,              // client -> host state updates / s
    snapRate: 20,              // host -> clients snapshots / s
    interpDelay: 0.1,          // seconds of interpolation buffer for remote ships
  },

  quality: {
    low:    { pixelRatio: 0.65, earthDetail: 18, asteroids: 70,  particles: 500,  debris: 90,  shadows: false, stars: 1500 },
    medium: { pixelRatio: 1.0,  earthDetail: 30, asteroids: 130, particles: 1100, debris: 180, shadows: false, stars: 2500 },
    high:   { pixelRatio: 1.6,  earthDetail: 44, asteroids: 190, particles: 1800, debris: 280, shadows: true,  stars: 4000 },
  },

  teams: [
    { key: 'BLU', name: 'Blue',  color: '#3d8bff', emblem: 'chevron' },
    { key: 'RED', name: 'Red',   color: '#ff4a4a', emblem: 'star' },
  ],
  ffaColors: ['#3d8bff','#ff4a4a','#ffd23f','#3ddc84','#c17bff','#ff8a3d','#3de0e0','#ff5fb0','#b8c4d0','#9ccc3d'],
};

export const MODES = {
  ffa:      { key: 'ffa', name: 'Free For All', short: 'FFA', combat: true, ranked: true },
  team:     { key: 'team', name: 'Team Battle', short: 'TEAM', combat: true, ranked: true },
  practice: { key: 'practice', name: 'Practice Arena', short: 'PRACTICE', combat: true, ranked: false },
  free:     { key: 'free', name: 'Free Flight', short: 'FREE', combat: false, ranked: false },
  demo:     { key: 'demo', name: 'Demo', short: 'DEMO', combat: true, ranked: false },
};

// Room-level rule overrides (exposed in the room/advanced settings UI so TBD rules can be tested).
export function defaultRules() {
  return {
    lives: CFG.match.livesPerPlayer,
    duration: CFG.match.durationSec,
    hullMax: CFG.defense.hullMax,
    overflow: CFG.defense.overflowDamage,
    componentDamage: CFG.defense.componentDamage,
    gunHeat: CFG.weapons.gun.useHeat,
    bots: 7,
    difficulty: 1, // 0 easy, 1 normal, 2 hard
  };
}

export function loadoutWeight(lo) {
  return lo.reduce((s, k) => s + (CFG.loadout.items[k]?.weight || 0), 0);
}
export function loadoutValid(lo) {
  return Array.isArray(lo) && lo.length === CFG.loadout.slots &&
    lo.every(k => CFG.loadout.items[k]) && loadoutWeight(lo) <= CFG.loadout.capacity;
}
export function loadoutStats(lo) {
  const w = loadoutWeight(lo);
  const mf = (CFG.ship.baseMass + w * CFG.ship.loadoutWeightToMass) / CFG.ship.baseMass;
  return {
    weight: w,
    massFactor: mf,
    accel: 1 / mf,
    rotation: 1 / Math.pow(mf, 0.6),
    fuel: mf,
    guns: lo.filter(k => k === 'gun').length,
    rockets: lo.filter(k => k === 'rocket').length * CFG.loadout.items.rocket.ammo,
    missiles: lo.filter(k => k === 'missile').length * CFG.loadout.items.missile.ammo,
  };
}
