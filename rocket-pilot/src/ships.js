// The 10-ship fleet (GDD §7). All ships share identical stats & hitbox; only silhouettes differ.
// Meshes are generated procedurally in a low-poly, military-futuristic style.
// Ship local axes: forward = -Z, up = +Y, right = +X.
import * as THREE from 'three';

export const SHIPS = [
  { name: 'Falcon-01', label: 'Light Fighter', desc: 'Slim delta-wing silhouette with a single dorsal fin.' },
  { name: 'Titan-02', label: 'Heavy Fighter', desc: 'Boxy armoured body flanked by twin engine pods.' },
  { name: 'Viper-03', label: 'Interceptor', desc: 'Needle nose, forward-swept wings and canted twin tails.' },
  { name: 'Guardian-04', label: 'Support', desc: 'Wide flat hull under a structural arch, four engines.' },
  { name: 'Phantom-05', label: 'Stealth', desc: 'Faceted flying wing with buried slot nozzles.' },
  { name: 'Striker-06', label: 'Assault', desc: 'Arrow body, canards and under-slung cannon pods.' },
  { name: 'Spectre-07', label: 'Recon', desc: 'Long sensor boom, sensor dish and wingtip pods.' },
  { name: 'Hammer-08', label: 'Heavy Assault', desc: 'Transverse hammerhead prow and triple engines.' },
  { name: 'Nova-09', label: 'Experimental', desc: 'Crystal core inside a ring with three radial fins.' },
  { name: 'Aegis-10', label: 'Command Fighter', desc: 'Twin-boom layout around a central command pod.' },
];

const matCache = new Map();
function mat(color, extra = {}) {
  const key = color + JSON.stringify(extra);
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial(Object.assign({ color, flatShading: true, roughness: 0.62, metalness: 0.35 }, extra));
    m.userData.shared = true;
    matCache.set(key, m);
  }
  return m;
}

function palette(accent, variant) {
  const dark = variant === 'stealth';
  return {
    base: mat(dark ? '#3a3f47' : '#8d96a1'),
    light: mat(dark ? '#5a616b' : '#d3d9df'),
    dark: mat(dark ? '#16191e' : '#2a2f37'),
    black: mat('#121418'),
    accent: mat(accent, { emissive: accent, emissiveIntensity: 0.12 }),
    glass: mat('#1d3147', { emissive: '#3a7bd5', emissiveIntensity: 0.35, roughness: 0.15, metalness: 0.8 }),
    core: mat(accent, { emissive: accent, emissiveIntensity: 1.2 }),
  };
}

// ---------- geometry helpers ----------
function loftGeo(sections, sides = 6, rot = 0, xOff = 0) {
  const pos = [];
  const rings = sections.map(([z, hw, hh, yo]) => {
    const r = [];
    for (let k = 0; k < sides; k++) {
      const a = rot + (k / sides) * Math.PI * 2;
      r.push([xOff + Math.cos(a) * hw, yo + Math.sin(a) * hh, z]);
    }
    return r;
  });
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      const a = rings[i][k], b = rings[i][k1], c = rings[i + 1][k], d = rings[i + 1][k1];
      tri(a, b, c); tri(b, d, c);
    }
  }
  const capF = [xOff, sections[0][3], sections[0][0]];
  const last = sections[sections.length - 1];
  const capB = [xOff, last[3], last[0]];
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    tri(capF, rings[0][k1], rings[0][k]);
    tri(capB, rings[rings.length - 1][k], rings[rings.length - 1][k1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
// Horizontal plate from top-view outline [[x,z],...], thickness t (centered on y=0)
function wingGeo(pts, t) {
  const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
  g.rotateX(Math.PI / 2); g.translate(0, t / 2, 0);
  return g;
}
// Vertical fin from side-view outline [[z,y],...], thickness t (centered on x=0)
function finGeo(pts, t) {
  const sh = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(-z, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
  g.rotateY(Math.PI / 2); g.translate(-t / 2, 0, 0);
  return g;
}
function cylZ(rFront, rBack, len, seg = 8) {
  const g = new THREE.CylinderGeometry(rBack, rFront, len, seg);
  g.rotateX(Math.PI / 2);
  return g;
}
function mirrorPts(pts) { return pts.map(([x, z]) => [-x, z]); }

function builder(group) {
  const add = (geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z); mesh.rotation.set(rx, ry, rz);
    group.add(mesh);
    return mesh;
  };
  return {
    add,
    loft: (s, m, sides = 6, rot = 0, xOff = 0) => add(loftGeo(s, sides, rot, xOff), m),
    wings: (pts, t, m, y = 0) => { add(wingGeo(pts, t), m, 0, y, 0); add(wingGeo(mirrorPts(pts), t), m, 0, y, 0); },
    wing: (pts, t, m, y = 0) => add(wingGeo(pts, t), m, 0, y, 0),
    fin: (pts, t, m, x = 0, rz = 0) => add(finGeo(pts, t), m, x, 0, 0, 0, 0, rz),
    box: (w, h, d, m, x, y, z, rx, ry, rz) => add(new THREE.BoxGeometry(w, h, d), m, x, y, z, rx, ry, rz),
    cyl: (rf, rb, len, m, x, y, z, seg) => add(cylZ(rf, rb, len, seg), m, x, y, z),
    engine: (P, x, y, z, r, len = 3) => {
      add(cylZ(r * 0.95, r * 1.15, len, 8), P.dark, x, y, z - len / 2);
      add(cylZ(r * 1.12, r * 0.9, 0.5, 8), P.black, x, y, z + 0.1);
      return [x, y, z + 0.4, r * 0.85];
    },
  };
}

// ---------- designs ----------
const DESIGNS = [
  // 0 Falcon-01
  (B, P) => {
    B.loft([[-11, 0.2, 0.2, 0], [-7, 1.2, 0.9, 0], [-2, 1.8, 1.35, 0.1], [3, 1.7, 1.3, 0], [7, 1.3, 1.1, 0]], P.base);
    B.loft([[-6.5, 0.1, 0.1, 0.9], [-4.5, 0.72, 0.6, 1.0], [-1.5, 0.8, 0.6, 1.0], [1, 0.25, 0.2, 0.85]], P.glass);
    B.wings([[1.5, -2], [8.5, 4.6], [8.5, 6.2], [1.5, 6.2]], 0.35, P.light, -0.2);
    B.wings([[7.2, 4.0], [8.6, 4.7], [8.6, 6.2], [7.2, 6.2]], 0.42, P.accent, -0.2);
    B.add(finGeo([[2.5, 0.8], [7, 0.8], [7.6, 4.2], [5.6, 4.2]], 0.3), P.dark);
    B.box(0.32, 0.6, 1.8, P.accent, 0, 3.6, 6.4);
    return { engines: [B.engine(P, 0, 0, 8.5, 1.1)], cockpit: [0, 1.35, -3.6], guns: [[2.4, -0.3, -3], [-2.4, -0.3, -3]] };
  },
  // 1 Titan-02
  (B, P) => {
    B.loft([[-10, 0.9, 0.7, 0], [-7, 2.2, 1.6, 0], [2, 2.8, 1.9, 0], [7, 2.4, 1.7, 0]], P.base, 4, Math.PI / 4);
    B.loft([[-6.5, 0.2, 0.1, 1.55], [-4.8, 1.0, 0.55, 1.6], [-1.6, 1.1, 0.55, 1.6], [0.5, 0.4, 0.2, 1.4]], P.glass, 6);
    for (const s of [-1, 1]) {
      B.cyl(1.0, 1.45, 13, P.dark, s * 4.4, -0.2, 2.5, 8);
      B.cyl(1.2, 1.0, 1.4, P.accent, s * 4.4, -0.2, -4.4, 8);
      B.box(3, 0.9, 5.5, P.light, s * 3.2, -0.2, 1.5);
      B.box(0.35, 2.6, 3, P.dark, s * 4.4, 1.3, 6.5);
    }
    B.box(3.2, 0.5, 6, P.accent, 0, 1.75, 2.5);
    return {
      engines: [B.engine(P, 4.4, -0.2, 9.8, 1.25, 1.2), B.engine(P, -4.4, -0.2, 9.8, 1.25, 1.2)],
      cockpit: [0, 2.05, -4.2], guns: [[4.4, -0.2, -5.3], [-4.4, -0.2, -5.3]],
    };
  },
  // 2 Viper-03
  (B, P) => {
    B.loft([[-14.5, 0.1, 0.1, 0], [-9, 0.85, 0.7, 0], [-3, 1.4, 1.1, 0], [4, 1.5, 1.2, 0], [8, 1.25, 1.0, 0]], P.light);
    B.loft([[-9, 0.1, 0.1, 0.65], [-7, 0.6, 0.5, 0.75], [-4.5, 0.65, 0.5, 0.75], [-2.5, 0.2, 0.2, 0.6]], P.glass);
    B.wings([[1.2, 4.2], [7.6, 0.4], [8.0, 1.6], [1.2, 6.6]], 0.3, P.base);
    B.wings([[1, -7.5], [3.2, -5.8], [3.2, -5.1], [1, -5.1]], 0.22, P.accent);
    for (const s of [-1, 1]) B.fin([[3.5, 0.6], [7.8, 0.6], [8.3, 3.6], [6.6, 3.6]], 0.26, P.dark, s * 1.15, -s * 0.38);
    B.box(2.2, 0.12, 0.6, P.accent, 0, 0.0, -11.5);
    return { engines: [B.engine(P, 0, 0, 10.2, 1.25, 2.6)], cockpit: [0, 1.1, -6.2], guns: [[0.9, -0.5, -9], [-0.9, -0.5, -9]] };
  },
  // 3 Guardian-04
  (B, P) => {
    B.loft([[-8.5, 1, 0.5, 0], [-5, 3.6, 1.2, 0], [2, 4.6, 1.4, 0], [6.2, 3.6, 1.1, 0]], P.base, 8);
    B.loft([[-6, 0.2, 0.1, 1.0], [-4.2, 1.1, 0.55, 1.1], [-1.4, 1.2, 0.55, 1.1], [0.6, 0.5, 0.2, 0.95]], P.glass);
    const arch = B.add(new THREE.TorusGeometry(4.4, 0.5, 4, 10, Math.PI), P.accent, 0, 0.2, 1.4);
    arch.rotation.set(0, 0, 0);
    B.add(new THREE.TorusGeometry(4.4, 0.32, 4, 10, Math.PI), P.dark, 0, 0.2, 2.6);
    for (const s of [-1, 1]) {
      B.cyl(0.4, 0.55, 4, P.light, s * 5.6, -0.2, -1, 6);
      B.box(1.2, 0.3, 2.5, P.accent, s * 4.4, 0.9, 4.8);
    }
    return {
      engines: [B.engine(P, 1.5, 0, 7.6, 0.8, 2), B.engine(P, -1.5, 0, 7.6, 0.8, 2), B.engine(P, 3.5, -0.1, 7.2, 0.7, 1.8), B.engine(P, -3.5, -0.1, 7.2, 0.7, 1.8)],
      cockpit: [0, 1.5, -3], guns: [[5.6, -0.2, -3], [-5.6, -0.2, -3]],
    };
  },
  // 4 Phantom-05
  (B, P) => {
    const outline = [[0, -10.5], [9.5, 3], [7.2, 5.2], [4.2, 3.4], [2, 5.6], [0, 4.4], [-2, 5.6], [-4.2, 3.4], [-7.2, 5.2], [-9.5, 3]];
    B.wing(outline, 0.9, P.base);
    B.loft([[-8, 0.3, 0.2, 0.3], [-4, 1.9, 0.85, 0.55], [2, 2.1, 0.75, 0.45], [4.6, 1, 0.3, 0.3]], P.dark, 4, 0);
    B.loft([[-6, 0.1, 0.1, 0.95], [-4.3, 0.5, 0.35, 1.05], [-2, 0.55, 0.35, 1.05], [-0.5, 0.2, 0.1, 0.9]], P.glass);
    B.wing([[8.2, 3.1], [9.5, 3], [7.2, 5.2], [6.9, 4.9]], 1.0, P.accent);
    B.wing([[-8.2, 3.1], [-6.9, 4.9], [-7.2, 5.2], [-9.5, 3]], 1.0, P.accent);
    const e1 = [1.3, 0.25, 5.0, 0.55], e2 = [-1.3, 0.25, 5.0, 0.55];
    B.box(1.6, 0.35, 1.2, P.black, 1.3, 0.25, 4.6); B.box(1.6, 0.35, 1.2, P.black, -1.3, 0.25, 4.6);
    return { engines: [e1, e2], cockpit: [0, 1.25, -3.6], guns: [[2.2, 0, -4], [-2.2, 0, -4]] };
  },
  // 5 Striker-06
  (B, P) => {
    B.loft([[-12, 0.15, 0.15, 0], [-8, 1.3, 1.0, 0], [0, 2.0, 1.4, 0], [6, 1.8, 1.3, 0]], P.base);
    B.loft([[-7.5, 0.1, 0.1, 0.9], [-5.6, 0.7, 0.55, 1.0], [-2.8, 0.75, 0.55, 1.0], [-1, 0.25, 0.2, 0.85]], P.glass);
    B.wings([[1, -8.2], [4.2, -6.2], [4.2, -5.3], [1, -5.3]], 0.25, P.accent);
    B.wings([[1.8, -1], [7.4, 3.2], [7.4, 4.6], [1.8, 4.2]], 0.32, P.light);
    for (const s of [-1, 1]) {
      B.cyl(0.38, 0.5, 10.5, P.dark, s * 2.7, -1.5, -2.2, 6);
      B.cyl(0.55, 0.55, 1.0, P.accent, s * 2.7, -1.5, 1.2, 6);
      B.box(0.3, 1.2, 2.4, P.base, s * 2.0, -0.9, -0.5);
    }
    B.add(finGeo([[1, 1.0], [5.8, 1.0], [6.2, 3.2], [4.4, 3.2]], 0.3), P.dark);
    return {
      engines: [B.engine(P, 1.0, 0, 7.2, 0.9, 2), B.engine(P, -1.0, 0, 7.2, 0.9, 2)],
      cockpit: [0, 1.35, -4.8], guns: [[2.7, -1.5, -7.5], [-2.7, -1.5, -7.5]],
    };
  },
  // 6 Spectre-07
  (B, P) => {
    B.loft([[-13, 0.2, 0.2, 0], [-10, 0.9, 0.8, 0], [-5, 1.1, 1.0, 0], [6, 0.75, 0.7, 0], [9, 0.95, 0.9, 0]], P.light);
    B.loft([[-10.5, 0.1, 0.1, 0.55], [-9, 0.55, 0.45, 0.7], [-6.5, 0.6, 0.45, 0.7], [-5, 0.2, 0.2, 0.6]], P.glass);
    const dish = B.add(new THREE.CylinderGeometry(1.8, 0.4, 0.6, 10), P.light, 0, 1.9, -3);
    dish.rotation.set(-0.5, 0, 0);
    B.box(0.2, 1.2, 0.2, P.dark, 0, 1.3, -3);
    B.wings([[0.8, 0], [9.2, 1.0], [9.2, 2.5], [0.8, 3.1]], 0.22, P.base);
    for (const s of [-1, 1]) {
      B.cyl(0.25, 0.55, 6.5, P.accent, s * 9.3, 0, 1.6, 6);
      B.fin([[5.5, 0.5], [9, 0.5], [9.4, 4.4], [8.2, 4.4]], 0.22, P.dark, s * 0.9, -s * 0.12);
      B.box(0.08, 0.08, 4, P.dark, s * 0.5, 0.4, -15);
    }
    return { engines: [B.engine(P, 0, 0, 10.4, 0.95, 2)], cockpit: [0, 1.05, -8], guns: [[0.7, -0.6, -11], [-0.7, -0.6, -11]] };
  },
  // 7 Hammer-08
  (B, P) => {
    B.box(10, 1.7, 3.2, P.dark, 0, 0.1, -8.2);
    B.box(10.2, 0.4, 0.7, P.accent, 0, 0.6, -9.6);
    for (const s of [-1, 1]) B.box(1.4, 2.4, 3.6, P.base, s * 4.6, 0.1, -8.2);
    B.loft([[-7, 1.6, 1.4, 0], [-2, 2.6, 2.0, 0], [5, 2.6, 2.0, 0], [8, 2.2, 1.7, 0]], P.base, 4, Math.PI / 4);
    B.loft([[-4.8, 0.2, 0.1, 1.9], [-3.4, 0.9, 0.55, 2.0], [-1, 1.0, 0.55, 2.0], [0.8, 0.3, 0.2, 1.8]], P.glass);
    B.wings([[2, 1.2], [6.2, 1.7], [6.2, 5.2], [2, 5.4]], 0.6, P.light, -0.6);
    B.box(0.6, 0.4, 7, P.accent, 0, 2.05, 3);
    return {
      engines: [B.engine(P, 0, 0.9, 9.6, 0.95, 2.2), B.engine(P, 1.7, -0.7, 9.4, 0.9, 2), B.engine(P, -1.7, -0.7, 9.4, 0.9, 2)],
      cockpit: [0, 2.3, -2.8], guns: [[4.6, 0.1, -10.2], [-4.6, 0.1, -10.2]],
    };
  },
  // 8 Nova-09
  (B, P) => {
    B.add(new THREE.IcosahedronGeometry(2.6, 0), P.light);
    B.add(new THREE.IcosahedronGeometry(1.5, 0), P.core, 0, 0, 1.4);
    B.add(new THREE.ConeGeometry(1.0, 7, 6).rotateX(-Math.PI / 2), P.base, 0, 0, -6);
    B.add(new THREE.TorusGeometry(4.7, 0.38, 4, 14), P.accent, 0, 0, 0.8);
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + i * (Math.PI * 2 / 3);
      const fin = B.add(wingGeo([[1.8, -1.5], [7.2, 2.2], [7.2, 4.4], [1.8, 3.2]], 0.3), P.dark);
      fin.rotation.set(0, 0, a - Math.PI / 2 + Math.PI / 2);
      fin.rotation.z = a;
    }
    B.loft([[-2.4, 0.1, 0.1, 1.55], [-1.6, 0.8, 0.5, 1.9], [0, 0.8, 0.5, 1.9], [0.8, 0.2, 0.1, 1.7]], P.glass);
    return { engines: [B.engine(P, 0, 0, 5.2, 1.25, 2.4)], cockpit: [0, 1.55, -1.6], guns: [[1.2, -1.2, -4], [-1.2, -1.2, -4]] };
  },
  // 9 Aegis-10
  (B, P) => {
    B.loft([[-11, 0.2, 0.2, 0], [-8, 1.3, 1.1, 0], [-2, 1.8, 1.4, 0], [3, 1.5, 1.2, 0]], P.light);
    B.loft([[-7.6, 0.1, 0.1, 0.95], [-6, 0.75, 0.55, 1.05], [-3.4, 0.8, 0.55, 1.05], [-1.8, 0.25, 0.2, 0.9]], P.glass);
    for (const s of [-1, 1]) {
      B.loft([[-6, 0.2, 0.2, 0], [-3, 1.0, 1.0, 0], [6, 1.0, 1.0, 0], [8, 0.9, 0.9, 0]], P.base, 6, 0, s * 3.6);
      B.fin([[4.5, 0.8], [7.6, 0.8], [8.1, 3.6], [6.6, 3.6]], 0.25, P.dark, s * 3.6, 0);
      B.box(0.6, 0.3, 3, P.accent, s * 3.6, 1.0, -2);
    }
    B.box(7.2, 0.45, 4, P.base, 0, 0, 0);
    B.wings([[4.4, -1], [10.5, 2.2], [10.5, 3.4], [4.4, 3.0]], 0.35, P.light);
    B.wings([[9.6, 2.0], [10.6, 2.3], [10.6, 3.4], [9.6, 3.3]], 0.4, P.accent);
    B.box(7.2, 0.25, 1.8, P.dark, 0, 2.5, 7.4);
    B.box(0.12, 2.2, 0.12, P.dark, 0, 2.2, -1.5);
    return {
      engines: [B.engine(P, 3.6, 0, 8.5, 0.85, 2), B.engine(P, -3.6, 0, 8.5, 0.85, 2)],
      cockpit: [0, 1.35, -5.0], guns: [[3.6, -0.8, -5], [-3.6, -0.8, -5]],
    };
  },
];

// Cockpit interior shown only in first-person view (no pilot body/hands, GDD §10.1)
function buildCockpit(P, accent) {
  const g = new THREE.Group();
  const frame = mat('#22262d');
  const screen = mat('#0b1a26', { emissive: '#2a7fff', emissiveIntensity: 0.55 });
  const amber = mat('#1a1406', { emissive: '#ffb030', emissiveIntensity: 0.6 });
  const add = (geo, m, x, y, z, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); g.add(o); return o; };
  add(new THREE.BoxGeometry(2.2, 0.5, 0.8), frame, 0, -0.62, -0.95, -0.35);
  add(new THREE.BoxGeometry(0.5, 0.28, 0.04), screen, -0.55, -0.42, -0.72, -0.5);
  add(new THREE.BoxGeometry(0.5, 0.28, 0.04), screen, 0.55, -0.42, -0.72, -0.5);
  add(new THREE.BoxGeometry(0.34, 0.22, 0.04), amber, 0, -0.44, -0.74, -0.5);
  add(new THREE.BoxGeometry(0.08, 1.4, 0.08), frame, -0.95, 0.05, -1.05, 0.25, 0, -0.32);
  add(new THREE.BoxGeometry(0.08, 1.4, 0.08), frame, 0.95, 0.05, -1.05, 0.25, 0, 0.32);
  add(new THREE.BoxGeometry(1.6, 0.07, 0.07), frame, 0, 0.66, -0.9);
  add(new THREE.BoxGeometry(0.06, 0.06, 1.5), frame, 0, 0.7, -0.3);
  add(new THREE.BoxGeometry(0.1, 0.9, 1.6), frame, -1.2, -0.3, -0.2);
  add(new THREE.BoxGeometry(0.1, 0.9, 1.6), frame, 1.2, -0.3, -0.2);
  add(new THREE.BoxGeometry(0.12, 0.05, 0.6), mat(accent, { emissive: accent, emissiveIntensity: 0.8 }), -1.12, 0.12, -0.4);
  add(new THREE.BoxGeometry(0.12, 0.05, 0.6), mat(accent, { emissive: accent, emissiveIntensity: 0.8 }), 1.12, 0.12, -0.4);
  return g;
}

const proxyGeo = new THREE.OctahedronGeometry(1, 0).scale(4, 1.4, 9.5);

// Returns { root, exterior, cockpit, proxy, engines:[[x,y,z,r]], cockpitPos, guns }
export function buildShip(type, accent = '#3fa9ff', opts = {}) {
  const idx = ((type % SHIPS.length) + SHIPS.length) % SHIPS.length;
  const P = palette(accent, idx === 4 ? 'stealth' : null);
  const root = new THREE.Group();
  const exterior = new THREE.Group();
  const B = builder(exterior);
  const info = DESIGNS[idx](B, P);
  root.add(exterior);
  let cockpit = null;
  if (opts.cockpit) {
    cockpit = buildCockpit(P, accent);
    cockpit.position.fromArray(info.cockpit);
    cockpit.visible = false;
    root.add(cockpit);
  }
  const proxy = new THREE.Mesh(proxyGeo, P.accent);
  proxy.visible = false;
  root.add(proxy);
  return { root, exterior, cockpit, proxy, engines: info.engines, cockpitPos: new THREE.Vector3().fromArray(info.cockpit), guns: info.guns };
}

export function shipName(t) { return SHIPS[t]?.name || 'Unknown'; }
