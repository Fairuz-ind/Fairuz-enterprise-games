// Continuous orbital world (GDD §11-12): Earth, Station (safe zone + hangars + launch slots),
// satellites, NPC traffic, debris field / asteroids, orbital debris, stars and sun.
import * as THREE from 'three';
import { CFG } from './config.js';
import { mulberry32, fbm3, clamp, smoothstep, segSphere, glowTexture } from './util.js';

const W = CFG.world;
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3();

function stdMat(color, extra = {}) {
  return new THREE.MeshStandardMaterial(Object.assign({ color, flatShading: true, roughness: 0.7, metalness: 0.3 }, extra));
}

// ---------------- SDF primitives for station collision ----------------
function sdCapsule(p, a, b, r) {
  const pax = p.x - a.x, pay = p.y - a.y, paz = p.z - a.z;
  const bax = b.x - a.x, bay = b.y - a.y, baz = b.z - a.z;
  const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz), 0, 1);
  const dx = pax - bax * h, dy = pay - bay * h, dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}
function sdBox(p, c, h) {
  const qx = Math.abs(p.x - c.x) - h.x, qy = Math.abs(p.y - c.y) - h.y, qz = Math.abs(p.z - c.z) - h.z;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, Math.max(qy, qz)), 0);
}
function sdTorusXZ(p, R, r) {
  const q = Math.sqrt(p.x * p.x + p.z * p.z) - R;
  return Math.sqrt(q * q + p.y * p.y) - r;
}

export class World {
  constructor(scene, qualityKey = 'medium', seed = 1337) {
    this.scene = scene;
    this.qk = qualityKey;
    this.q = CFG.quality[qualityKey] || CFG.quality.medium;
    this.rng = mulberry32(seed);
    this.EC = new THREE.Vector3().fromArray(W.earthCenter);
    this.R = W.earthRadius;
    this.sunDir = new THREE.Vector3(-0.55, 0.42, -0.72).normalize();
    this.root = new THREE.Group();
    scene.add(this.root);
    this.prims = [];      // station collision primitives
    this.asteroids = [];  // {p, r, big}
    this.sats = [];
    this.npcs = [];
    this.frame = 0;
    this.time = 0;
    this.buildLights();
    this.buildStars();
    this.buildEarth();
    this.buildStation();
    this.buildAsteroids();
    this.buildSatellites();
    this.buildNPCs();
    this.buildDebris();
    this.buildSafeZone();
    this.buildSlots();
  }

  // ---------------------------------------------------------------- lights / sky
  buildLights() {
    const sun = new THREE.DirectionalLight('#fff3df', 3.0);
    sun.position.copy(this.sunDir).multiplyScalar(1000);
    this.sun = sun;
    this.root.add(sun, sun.target);
    this.root.add(new THREE.HemisphereLight('#a9c8ff', '#28466e', 0.55));
    this.root.add(new THREE.AmbientLight('#404a5a', 0.35));
    if (this.q.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      const c = sun.shadow.camera; c.left = -90; c.right = 90; c.top = 90; c.bottom = -90; c.near = 1; c.far = 2400;
      sun.shadow.bias = -0.0008;
    }
    const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('rgba(255,250,235,1)', 'rgba(255,220,160,0.4)'), blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    sunSprite.scale.setScalar(5200);
    sunSprite.position.copy(this.sunDir).multiplyScalar(40000);
    sunSprite.renderOrder = -2;
    this.root.add(sunSprite);
  }

  buildStars() {
    const n = this.q.stars, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const r = this.rng;
    for (let i = 0; i < n; i++) {
      const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      pos[i * 3] = Math.cos(a) * s * 45000; pos[i * 3 + 1] = u * 45000; pos[i * 3 + 2] = Math.sin(a) * s * 45000;
      const b = 0.45 + r() * 0.55, warm = r();
      col[i * 3] = b * (warm > 0.8 ? 1 : 0.85); col[i * 3 + 1] = b * 0.9; col[i * 3 + 2] = b * (warm < 0.3 ? 1 : 0.8);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false, fog: false }));
    pts.renderOrder = -3;
    pts.frustumCulled = false;
    this.stars = pts;
    this.root.add(pts);
  }

  // ---------------------------------------------------------------- Earth
  buildEarth() {
    const R = this.R;
    this.earthPivot = new THREE.Group();
    this.earthPivot.position.copy(this.EC);
    this.earthPivot.rotation.set(1.05, 0, 0.3); // axial tilt relative to the station frame
    this.root.add(this.earthPivot);
    this.earthSpin = new THREE.Group();
    this.earthPivot.add(this.earthSpin);

    const geo = new THREE.IcosahedronGeometry(R, this.q.earthDetail);
    const pos = geo.attributes.position;
    const n = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      n.fromBufferAttribute(pos, i).normalize();
      const h = this.heightAt(n);
      const disp = h > 0.02 ? (h - 0.02) * 220 : 0;
      pos.setXYZ(i, n.x * (R + disp), n.y * (R + disp), n.z * (R + disp));
    }
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color(), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    const C = (hex) => c.set(hex);
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); d.fromBufferAttribute(pos, i + 2);
      n.copy(a).add(b).add(d).normalize();
      const h = this.heightAt(n);
      const m = fbm3(n.x * 3 + 11, n.y * 3 + 4, n.z * 3 - 7, 3);
      const lat = Math.abs(n.y);
      if (lat > 0.9 || (lat > 0.8 && h > -0.1)) C('#e4ecf1');
      else if (h < -0.02) { const t = smoothstep(-0.35, -0.02, h); c.set('#0b335e').lerp(new THREE.Color('#1f6aa6'), t); }
      else if (h < 0.025) C('#c8b67e');
      else if (h > 0.36) C('#e0e6ea');
      else if (h > 0.25) C('#7b6b5a');
      else if (m > 0.12) C('#2f6a35');
      else if (m < -0.14 && lat < 0.55) C('#c3a066');
      else C('#5a8e3f');
      const jitter = 0.93 + ((i * 7919) % 13) / 13 * 0.12;
      for (let k = 0; k < 3; k++) { colors[(i + k) * 3] = c.r * jitter; colors[(i + k) * 3 + 1] = c.g * jitter; colors[(i + k) * 3 + 2] = c.b * jitter; }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const earth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0.0 }));
    this.earthSpin.add(earth);

    // clouds: low-poly shell with only cloudy faces kept
    const cg = new THREE.IcosahedronGeometry(R * 1.018, Math.max(8, Math.floor(this.q.earthDetail * 0.6)));
    const cp = cg.attributes.position, keep = [];
    for (let i = 0; i < cp.count; i += 3) {
      a.fromBufferAttribute(cp, i); b.fromBufferAttribute(cp, i + 1); d.fromBufferAttribute(cp, i + 2);
      n.copy(a).add(b).add(d).normalize();
      const v = fbm3(n.x * 4.2 + 30, n.y * 4.2, n.z * 4.2 - 12, 4) + (Math.abs(n.y) > 0.55 ? 0.08 : 0);
      if (v > 0.1) keep.push(a.x, a.y, a.z, b.x, b.y, b.z, d.x, d.y, d.z);
    }
    const cgeo = new THREE.BufferGeometry();
    cgeo.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
    cgeo.computeVertexNormals();
    this.clouds = new THREE.Mesh(cgeo, new THREE.MeshStandardMaterial({ color: '#ffffff', flatShading: true, transparent: true, opacity: 0.62, roughness: 1, depthWrite: false }));
    this.earthPivot.add(this.clouds);

    // atmosphere glow (outer, back side) + rim haze (front side)
    const sunU = { value: this.sunDir };
    const glow = new THREE.Mesh(new THREE.SphereGeometry(R * 1.075, 64, 32), new THREE.ShaderMaterial({
      uniforms: { sunDir: sunU, color: { value: new THREE.Color('#4da6ff') } },
      vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vW;
        void main(){ vec4 wp = modelMatrix*vec4(position,1.0); vW = normalize(wp.xyz - (modelMatrix*vec4(0.,0.,0.,1.)).xyz);
        vec4 mv = viewMatrix*wp; vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 sunDir; uniform vec3 color; varying vec3 vN; varying vec3 vV; varying vec3 vW;
        void main(){ float d = -dot(vN, vV); float i = pow(smoothstep(0.0, 0.36, d), 1.7) * (1.0 - smoothstep(0.36, 0.7, d)*0.6);
        float day = clamp(dot(vW, sunDir)*0.8 + 0.45, 0.06, 1.0); gl_FragColor = vec4(color * i * day * 1.25, 1.0); }`,
      side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    glow.position.copy(this.EC);
    this.root.add(glow);
    const haze = new THREE.Mesh(new THREE.SphereGeometry(R * 1.022, 64, 32), new THREE.ShaderMaterial({
      uniforms: { sunDir: sunU, color: { value: new THREE.Color('#6fb8ff') } },
      vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vW;
        void main(){ vec4 wp = modelMatrix*vec4(position,1.0); vW = normalize(wp.xyz - (modelMatrix*vec4(0.,0.,0.,1.)).xyz);
        vec4 mv = viewMatrix*wp; vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 sunDir; uniform vec3 color; varying vec3 vN; varying vec3 vV; varying vec3 vW;
        void main(){ float f = pow(1.0 - clamp(dot(vN, vV),0.0,1.0), 3.0); float day = clamp(dot(vW, sunDir)*0.9+0.35, 0.03, 1.0);
        gl_FragColor = vec4(color * f * day * 0.9, 1.0); }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    haze.position.copy(this.EC);
    this.root.add(haze);
  }
  heightAt(n) {
    return fbm3(n.x * 2.3 + 5.1, n.y * 2.3 - 1.7, n.z * 2.3 + 3.3, 5) + 0.18 * fbm3(n.x * 7, n.y * 7, n.z * 7, 2) - 0.04;
  }

  // ---------------------------------------------------------------- Station
  buildStation() {
    const st = new THREE.Group();
    this.station = st;
    this.root.add(st);
    const gray = stdMat('#9aa2ab'), white = stdMat('#d2d8de'), dark = stdMat('#2a2f36'), black = stdMat('#15181c');
    const stripe = stdMat('#ff8a2a', { emissive: '#ff6a00', emissiveIntensity: 0.25 });
    const panel = stdMat('#1d3563', { metalness: 0.7, roughness: 0.35, emissive: '#0c1c40', emissiveIntensity: 0.4 });
    const lightG = new THREE.MeshBasicMaterial({ color: '#4dff8a' });
    const lightR = new THREE.MeshBasicMaterial({ color: '#ff3b3b' });
    const lightW = new THREE.MeshBasicMaterial({ color: '#dff3ff' });
    const add = (geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); st.add(o); return o; };
    const P = this.prims;
    const cap = (ax, ay, az, bx, by, bz, r) => P.push({ t: 'cap', a: new THREE.Vector3(ax, ay, az), b: new THREE.Vector3(bx, by, bz), r });
    const boxP = (cx, cy, cz, hx, hy, hz) => P.push({ t: 'box', c: new THREE.Vector3(cx, cy, cz), h: new THREE.Vector3(hx, hy, hz) });

    // hub
    add(new THREE.CylinderGeometry(55, 55, 170, 8), gray);
    add(new THREE.CylinderGeometry(20, 55, 40, 8), white, 0, 105, 0);
    add(new THREE.CylinderGeometry(55, 24, 40, 8), white, 0, -105, 0);
    for (const y of [-60, 0, 60]) add(new THREE.CylinderGeometry(57, 57, 6, 8), stripe, 0, y, 0);
    cap(0, -120, 0, 0, 120, 0, 56);
    // command tower + dish
    add(new THREE.CylinderGeometry(8, 10, 40, 6), dark, 0, 145, 0);
    add(new THREE.CylinderGeometry(26, 4, 10, 12), white, 0, 170, 0, 0.3, 0, 0);
    cap(0, 125, 0, 0, 175, 0, 26);
    // ring + spokes
    add(new THREE.TorusGeometry(230, 18, 6, 36), white, 0, 0, 0, Math.PI / 2);
    add(new THREE.TorusGeometry(230, 19, 6, 36, Math.PI * 2), stripe, 0, 0, 0, Math.PI / 2).scale.set(1, 1, 0.2);
    P.push({ t: 'torus', R: 230, r: 18 });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      const s = add(new THREE.BoxGeometry(14, 14, 175), gray, Math.cos(a) * 142, 0, Math.sin(a) * 142);
      s.rotation.y = -a + Math.PI / 2;
      cap(Math.cos(a) * 55, 0, Math.sin(a) * 55, Math.cos(a) * 230, 0, Math.sin(a) * 230, 10);
    }
    // hangars (+X and -X), open toward the outside
    this.docks = [];
    this.hangarLights = [];
    for (const s of [1, -1]) {
      const cx = s * 322;
      add(new THREE.BoxGeometry(150, 6, 86), gray, cx, -28, 0); boxP(cx, -28, 0, 75, 3, 43);
      add(new THREE.BoxGeometry(150, 6, 86), gray, cx, 28, 0); boxP(cx, 28, 0, 75, 3, 43);
      add(new THREE.BoxGeometry(150, 56, 6), white, cx, 0, 40); boxP(cx, 0, 40, 75, 28, 3);
      add(new THREE.BoxGeometry(150, 56, 6), white, cx, 0, -40); boxP(cx, 0, -40, 75, 28, 3);
      add(new THREE.BoxGeometry(6, 56, 86), gray, s * 250, 0, 0); boxP(s * 250, 0, 0, 3, 28, 43);
      add(new THREE.BoxGeometry(2, 4, 70), lightW, s * 253.5, 14, 0); add(new THREE.BoxGeometry(2, 22, 26), dark, s * 253.5, -12, 0);
      add(new THREE.BoxGeometry(30, 30, 30), gray, s * 236, 0, 0);
      // mouth frame + guide lights
      add(new THREE.BoxGeometry(8, 64, 8), stripe, s * 397, 0, 42); add(new THREE.BoxGeometry(8, 64, 8), stripe, s * 397, 0, -42);
      add(new THREE.BoxGeometry(8, 8, 92), stripe, s * 397, 31, 0); add(new THREE.BoxGeometry(8, 8, 92), stripe, s * 397, -31, 0);
      for (let k = 0; k < 6; k++) {
        add(new THREE.BoxGeometry(6, 1, 2), lightG, cx + s * (60 - k * 22), -24.5, 18);
        add(new THREE.BoxGeometry(6, 1, 2), lightG, cx + s * (60 - k * 22), -24.5, -18);
        add(new THREE.BoxGeometry(10, 1, 3), lightW, cx + s * (60 - k * 22), 24.5, 0);
      }
      // interior floor detail
      add(new THREE.BoxGeometry(120, 1, 40), dark, cx, -24.6, 0);
      const pl = new THREE.PointLight('#cfe6ff', 320, 210, 1.2);
      pl.position.set(cx, 12, 0);
      st.add(pl);
      this.hangarLights.push(pl);
      this.docks.push({ side: s, min: new THREE.Vector3(Math.min(s * 258, s * 392), -22, -34), max: new THREE.Vector3(Math.max(s * 258, s * 392), 22, 34),
        mouth: new THREE.Vector3(s * 420, 0, 0), inside: new THREE.Vector3(cx, -8, 0) });
    }
    // solar trusses along ±Z
    for (const s of [1, -1]) {
      add(new THREE.BoxGeometry(10, 10, 560), dark, 0, 70, s * 335);
      cap(0, 70, s * 55, 0, 70, s * 615, 7);
      for (let k = 0; k < 5; k++) {
        const z = s * (130 + k * 110);
        for (const xs of [1, -1]) {
          add(new THREE.BoxGeometry(140, 2, 74), panel, xs * 80, 70, z);
          add(new THREE.BoxGeometry(140, 2.4, 3), gray, xs * 80, 70, z);
          boxP(xs * 80, 70, z, 70, 2, 37);
        }
      }
      // radiators below
      add(new THREE.BoxGeometry(4, 90, 70), white, 0, -170, s * 40, 0, 0, 0);
    }
    cap(0, -130, 0, 0, -215, 0, 30);
    // beacons
    this.beacons = [];
    const beaconGeo = new THREE.IcosahedronGeometry(3, 0);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const b = add(beaconGeo, i % 2 ? lightR : lightG, Math.cos(a) * 248, 0, Math.sin(a) * 248);
      this.beacons.push(b);
    }
    const top = add(beaconGeo, lightW, 0, 182, 0); top.scale.setScalar(1.6); this.beacons.push(top);
    st.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = this.q.shadows; } });
  }

  buildSlots() {
    // Launch / respawn slots around the ring (GDD §12.4): several bays, free slot selection.
    this.slots = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (const half of [1, -1]) {
      for (let k = 0; k <= 8; k++) {
        const th = half * (30 + k * 15) * Math.PI / 180;
        for (const h of [-34, 34]) {
          const p = new THREE.Vector3(Math.cos(th) * 292, h, Math.sin(th) * 292);
          const dir = new THREE.Vector3(Math.cos(th), h > 0 ? 0.22 : -0.12, Math.sin(th)).normalize();
          const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir, up);
          const q = new THREE.Quaternion().setFromRotationMatrix(m);
          this.slots.push({ p, q, dir });
        }
      }
    }
    // small launch rails on the ring for each slot pair
    const railM = stdMat('#3a4048', { emissive: '#1a5cff', emissiveIntensity: 0.25 });
    const railG = new THREE.BoxGeometry(5, 4, 22);
    const inst = new THREE.InstancedMesh(railG, railM, this.slots.length);
    this.slots.forEach((s, i) => {
      tmpV.copy(s.p).multiplyScalar(260 / 292); tmpV.y = s.p.y * 0.5;
      tmpM.compose(tmpV, s.q, tmpS.set(1, 1, 1));
      inst.setMatrixAt(i, tmpM);
    });
    this.station.add(inst);
  }

  buildSafeZone() {
    const m = new THREE.ShaderMaterial({
      uniforms: { t: { value: 0 }, op: { value: 1 } },
      vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); vP = position; gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform float t; uniform float op; varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.5); float bands = 0.5 + 0.5*sin(vP.y*0.08 + t*1.5);
        gl_FragColor = vec4(vec3(0.25,0.85,1.0) * (f*0.32 + bands*0.025) * op, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.safeShell = new THREE.Mesh(new THREE.IcosahedronGeometry(W.safeZoneRadius, 3), m);
    this.root.add(this.safeShell);
  }

  // ---------------------------------------------------------------- asteroids & debris field
  buildAsteroids() {
    const r = this.rng;
    const DC = new THREE.Vector3().fromArray(W.debrisCenter);
    const geos = [];
    for (let g = 0; g < 4; g++) {
      const geo = new THREE.IcosahedronGeometry(1, g % 2);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        tmpV.fromBufferAttribute(p, i);
        const k = 0.72 + 0.5 * (0.5 + 0.5 * Math.sin(tmpV.x * 12.9898 * (g + 1) + tmpV.y * 78.233 + tmpV.z * 37.719));
        p.setXYZ(i, tmpV.x * k, tmpV.y * k * (0.8 + g * 0.06), tmpV.z * k);
      }
      geo.computeVertexNormals();
      geos.push(geo);
    }
    const rockMat = stdMat('#7a6f66', { roughness: 0.95, metalness: 0.05 });
    const rockMat2 = stdMat('#5e5852', { roughness: 0.95, metalness: 0.05 });
    const n = this.q.asteroids;
    const list = [];
    for (let i = 0; i < n; i++) {
      const scattered = i > n * 0.86;
      let p;
      for (let tries = 0; tries < 20; tries++) {
        if (scattered) {
          const a = r() * Math.PI * 2, d = 1800 + r() * 4600;
          p = new THREE.Vector3(Math.cos(a) * d, -600 + r() * 2200, Math.sin(a) * d);
        } else {
          const u = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - u * u), d = Math.cbrt(r()) * W.debrisRadius;
          p = new THREE.Vector3(Math.cos(a) * s * d, u * d * 0.55, Math.sin(a) * s * d).add(DC);
        }
        if (p.length() > W.safeZoneRadius + 300 && this.altitude(p) > 500) break;
      }
      const roll = r();
      const rad = roll < 0.68 ? 6 + r() * 16 : roll < 0.94 ? 22 + r() * 30 : 60 + r() * 60;
      list.push({ p, r: rad, big: rad > 24, g: i % 4, rot: new THREE.Euler(r() * 6, r() * 6, r() * 6), spin: (r() - 0.5) * 0.25, axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize() });
    }
    this.asteroids = list;
    this.astMeshes = geos.map((g, gi) => {
      const items = list.filter(a => a.g === gi);
      const im = new THREE.InstancedMesh(g, gi % 2 ? rockMat2 : rockMat, items.length);
      items.forEach((a, k) => { a.inst = k; a.q = new THREE.Quaternion().setFromEuler(a.rot); tmpM.compose(a.p, a.q, tmpS.setScalar(a.r)); im.setMatrixAt(k, tmpM); });
      im.userData.items = items;
      this.root.add(im);
      return im;
    });
  }

  buildDebris() {
    const r = this.rng, n = this.q.debris;
    const geo = new THREE.TetrahedronGeometry(1, 0);
    const im = new THREE.InstancedMesh(geo, stdMat('#8a8f96', { metalness: 0.6 }), n);
    this.debris = [];
    for (let i = 0; i < n; i++) {
      const x = (r() - 0.5) * 12000, z = (r() - 0.5) * 12000, alt = 700 + r() * 1000;
      const rr = this.R + alt;
      const y = this.EC.y + Math.sqrt(Math.max(0, rr * rr - x * x - z * z));
      this.debris.push({ p: new THREE.Vector3(x, y, z), v: new THREE.Vector3((r() - 0.5) * 16, 0, (r() - 0.5) * 16), s: 0.8 + r() * 3.5, q: new THREE.Quaternion().random(), alt });
    }
    this.debrisMesh = im;
    this.root.add(im);
  }

  // ---------------------------------------------------------------- satellites
  buildSatellites() {
    const r = this.rng;
    const body = stdMat('#c9ced4'), gold = stdMat('#c9a548', { metalness: 0.8, roughness: 0.35 }), pnl = stdMat('#1f3a6e', { metalness: 0.6, emissive: '#0b1838', emissiveIntensity: 0.4 }), dark = stdMat('#2a2f36');
    for (let i = 0; i < 14; i++) {
      const g = new THREE.Group();
      const comm = i % 2 === 0;
      if (comm) {
        g.add(new THREE.Mesh(new THREE.BoxGeometry(6, 6, 8), gold));
        for (const s of [1, -1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(18, 0.4, 5), pnl); p.position.x = s * 13; g.add(p); }
        const dish = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 0.6, 1.8, 10), body); dish.position.y = -5; g.add(dish);
      } else {
        const c = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 12, 8), body); g.add(c);
        for (let k = 0; k < 4; k++) { const p = new THREE.Mesh(new THREE.BoxGeometry(1, 14, 0.4), pnl); const a = k * Math.PI / 2; p.position.set(Math.cos(a) * 7, 2, Math.sin(a) * 7); p.rotation.y = -a; g.add(p); }
        const ant = new THREE.Mesh(new THREE.BoxGeometry(0.3, 8, 0.3), dark); ant.position.y = 9; g.add(ant);
      }
      g.scale.setScalar(1.4);
      this.root.add(g);
      const alt = 850 + r() * 800;
      this.sats.push({ mesh: g, rr: this.R + alt, az: r() * Math.PI * 2, th0: r() * Math.PI * 2, w: (32 + r() * 30) / (this.R + alt) * (r() < 0.5 ? -1 : 1), r: 17, p: new THREE.Vector3(), comm });
    }
  }

  // ---------------------------------------------------------------- NPC traffic
  buildNPCs() {
    const r = this.rng;
    const hull = stdMat('#8c939b'), cont = [stdMat('#b5482f'), stdMat('#2f6db5'), stdMat('#c7a12f'), stdMat('#4f8a3c')], dark = stdMat('#2a2f36');
    const glow = new THREE.MeshBasicMaterial({ color: '#7fd0ff' });
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      const nose = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 22), hull); nose.position.z = -62; g.add(nose);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(12, 8, 10), dark); bridge.position.set(0, 11, -60); g.add(bridge);
      const spine = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 120), dark); g.add(spine);
      for (let k = 0; k < 4; k++) { const c = new THREE.Mesh(new THREE.BoxGeometry(20, 18, 24), cont[(i + k) % 4]); c.position.z = -36 + k * 26; g.add(c); }
      const eng = new THREE.Mesh(new THREE.CylinderGeometry(7, 9, 14, 8).rotateX(Math.PI / 2), hull); eng.position.z = 66; g.add(eng);
      const fl = new THREE.Mesh(new THREE.CircleGeometry(6.5, 8), glow); fl.position.z = 73.2; g.add(fl);
      this.root.add(g);
      const rc = 1700 + r() * 2600;
      this.npcs.push({ mesh: g, kind: 'cargo', rc, yc: -800 + r() * 1700, tilt: (r() - 0.5) * 0.5, a0: r() * Math.PI * 2, w: (24 + r() * 22) / rc * (r() < 0.5 ? 1 : -1), spheres: [-55, -20, 20, 55], r: 19, p: new THREE.Vector3(), q: new THREE.Quaternion() });
    }
    const yel = stdMat('#e0b22c', { emissive: '#e0a000', emissiveIntensity: 0.15 });
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      const b = new THREE.Mesh(new THREE.ConeGeometry(2.2, 14, 6).rotateX(-Math.PI / 2), hull); g.add(b);
      const w = new THREE.Mesh(new THREE.BoxGeometry(14, 0.5, 4), yel); w.position.z = 3; g.add(w);
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.4, 4, 3), dark); f.position.set(0, 2, 5); g.add(f);
      const e = new THREE.Mesh(new THREE.CircleGeometry(1.4, 6), glow); e.position.z = 7.1; g.add(e);
      g.scale.setScalar(1.3);
      this.root.add(g);
      const rc = 900 + r() * 700;
      this.npcs.push({ mesh: g, kind: 'patrol', rc, yc: -200 + r() * 400, tilt: (r() - 0.5) * 0.8, a0: r() * Math.PI * 2, w: (70 + r() * 40) / rc * (r() < 0.5 ? 1 : -1), spheres: [0], r: 9, p: new THREE.Vector3(), q: new THREE.Quaternion() });
    }
  }

  // ---------------------------------------------------------------- per-frame update
  update(t, dt, camPos) {
    this.time = t;
    this.frame++;
    this.earthSpin.rotation.y = t * 0.0035;
    this.clouds.rotation.y = t * 0.0046;
    this.safeShell.material.uniforms.t.value = t;
    const dSafe = camPos.length();
    this.safeShell.visible = dSafe < 2400;
    this.safeShell.material.uniforms.op.value = clamp(1.6 - dSafe / 1500, 0.15, 1);
    const blink = (Math.sin(t * 3) > 0.6);
    for (let i = 0; i < this.beacons.length; i++) this.beacons[i].visible = blink || i === this.beacons.length - 1;
    for (const pl of this.hangarLights) pl.visible = camPos.distanceTo(pl.position) < 700;
    if (this.q.shadows) {
      this.sun.target.position.copy(camPos);
      this.sun.position.copy(camPos).addScaledVector(this.sunDir, 1000);
    }
    const far = (p) => p.distanceToSquared(camPos) > 3500 * 3500;
    const slowFrame = this.frame % 4 === 0;
    // satellites: true circular orbits around Earth's centre
    for (const s of this.sats) {
      this.satPos(s, t, s.p);
      if (far(s.p) && !slowFrame) continue;
      s.mesh.visible = s.p.length() < 16000;
      s.mesh.position.copy(s.p);
      s.mesh.lookAt(this.EC);
      s.mesh.rotateY(t * 0.05);
    }
    for (const n of this.npcs) {
      this.npcPose(n, t, n.p, n.q);
      if (far(n.p) && !slowFrame) continue;
      n.mesh.position.copy(n.p);
      n.mesh.quaternion.copy(n.q);
    }
    // asteroid spin (cosmetic), near ones every frame, far ones every 4th frame
    for (const im of this.astMeshes) {
      let dirty = false;
      for (const a of im.userData.items) {
        if (far(a.p) && !slowFrame) continue;
        tmpQ.setFromAxisAngle(a.axis, a.spin * t);
        tmpQ.multiply(a.q);
        tmpM.compose(a.p, tmpQ, tmpS.setScalar(a.r));
        im.setMatrixAt(a.inst, tmpM);
        dirty = true;
      }
      if (dirty) im.instanceMatrix.needsUpdate = true;
    }
    // orbital debris drift
    const dm = this.debrisMesh;
    for (let i = 0; i < this.debris.length; i++) {
      const d = this.debris[i];
      d.p.addScaledVector(d.v, dt);
      if (d.p.x > 6000) d.p.x -= 12000; else if (d.p.x < -6000) d.p.x += 12000;
      if (d.p.z > 6000) d.p.z -= 12000; else if (d.p.z < -6000) d.p.z += 12000;
      const rr = this.R + d.alt;
      d.p.y = this.EC.y + Math.sqrt(Math.max(0, rr * rr - d.p.x * d.p.x - d.p.z * d.p.z));
      tmpQ.setFromAxisAngle(tmpV.set(0.3, 1, 0.2).normalize(), t * 0.4 + i);
      tmpM.compose(d.p, tmpQ.multiply(d.q), tmpS.setScalar(d.s));
      dm.setMatrixAt(i, tmpM);
    }
    dm.instanceMatrix.needsUpdate = true;
  }

  satPos(s, t, out) {
    const th = s.th0 + s.w * t;
    const c = Math.cos(th) * s.rr, sn = Math.sin(th) * s.rr;
    return out.set(this.EC.x + sn * Math.cos(s.az), this.EC.y + c, this.EC.z + sn * Math.sin(s.az));
  }
  npcPose(n, t, outP, outQ) {
    const a = n.a0 + n.w * t;
    outP.set(Math.cos(a) * n.rc, n.yc + Math.sin(a) * n.rc * n.tilt, Math.sin(a) * n.rc);
    const s = Math.sign(n.w);
    tmpV.set(-Math.sin(a) * s, Math.cos(a) * n.tilt * s, Math.cos(a) * s).normalize();
    tmpM.lookAt(tmpV2.set(0, 0, 0), tmpV, UPV);
    outQ.setFromRotationMatrix(tmpM);
    return outP;
  }
  npcVel(n, out) {
    const a = n.a0 + n.w * this.time;
    return out.set(-Math.sin(a), Math.cos(a) * n.tilt, Math.cos(a)).multiplyScalar(n.w * n.rc);
  }

  // ---------------------------------------------------------------- queries
  altitude(p) { return p.distanceTo(this.EC) - this.R; }
  inSafeZone(p) { return p.lengthSq() < W.safeZoneRadius * W.safeZoneRadius; }
  dockAt(p) {
    for (let i = 0; i < this.docks.length; i++) {
      const d = this.docks[i];
      if (p.x > d.min.x && p.x < d.max.x && p.y > d.min.y && p.y < d.max.y && p.z > d.min.z && p.z < d.max.z) return i;
    }
    return -1;
  }
  zoneAt(p) {
    if (p.length() < W.stationAreaRadius) return 'STATION AREA';
    if (this.altitude(p) < W.gravityTopAlt) return 'LOW ORBIT';
    if (tmpV.fromArray(W.debrisCenter).distanceTo(p) < W.debrisRadius + 200) return 'DEBRIS FIELD';
    return 'OPEN ORBIT';
  }
  gravityAt(p, out) {
    const alt = this.altitude(p);
    const g = W.gravityMax * (1 - smoothstep(W.gravityFullAlt, W.gravityTopAlt, alt));
    if (g <= 0) return out.set(0, 0, 0);
    return out.copy(this.EC).sub(p).normalize().multiplyScalar(g);
  }
  stationSdf(p) {
    let d = 1e9;
    for (const pr of this.prims) {
      let v;
      if (pr.t === 'cap') v = sdCapsule(p, pr.a, pr.b, pr.r);
      else if (pr.t === 'box') v = sdBox(p, pr.c, pr.h);
      else v = sdTorusXZ(p, pr.R, pr.r);
      if (v < d) d = v;
    }
    return d;
  }

  // Sphere (p, r) vs world. Returns null or {n, depth, kind, vel}
  collide(p, r, out = { n: new THREE.Vector3(), depth: 0, kind: '', vel: new THREE.Vector3() }) {
    out.vel.set(0, 0, 0);
    const alt = this.altitude(p);
    if (alt < r) { out.kind = 'earth'; out.depth = r - alt; out.n.copy(p).sub(this.EC).normalize(); return out; }
    if (p.lengthSq() < 760 * 760) {
      const d = this.stationSdf(p);
      if (d < r) {
        const e = 0.5;
        out.n.set(
          this.stationSdf(tmpV2.set(p.x + e, p.y, p.z)) - this.stationSdf(tmpV.set(p.x - e, p.y, p.z)),
          this.stationSdf(tmpV2.set(p.x, p.y + e, p.z)) - this.stationSdf(tmpV.set(p.x, p.y - e, p.z)),
          this.stationSdf(tmpV2.set(p.x, p.y, p.z + e)) - this.stationSdf(tmpV.set(p.x, p.y, p.z - e)));
        if (out.n.lengthSq() < 1e-8) out.n.set(0, 1, 0);
        out.n.normalize(); out.depth = r - d; out.kind = 'station';
        return out;
      }
    }
    for (const a of this.asteroids) {
      const rr = a.r * 0.92 + r;
      const dx = p.x - a.p.x, dy = p.y - a.p.y, dz = p.z - a.p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < rr * rr) { const d = Math.sqrt(d2) || 1; out.n.set(dx / d, dy / d, dz / d); out.depth = rr - d; out.kind = 'asteroid'; return out; }
    }
    for (const s of this.sats) {
      const rr = s.r + r;
      if (p.distanceToSquared(s.p) < rr * rr) { const d = p.distanceTo(s.p) || 1; out.n.copy(p).sub(s.p).divideScalar(d); out.depth = rr - d; out.kind = 'satellite'; return out; }
    }
    for (const n of this.npcs) {
      if (p.distanceToSquared(n.p) > 120 * 120) continue;
      for (const off of n.spheres) {
        tmpV.set(0, 0, off).applyQuaternion(n.q).add(n.p);
        const rr = n.r + r;
        const d2 = p.distanceToSquared(tmpV);
        if (d2 < rr * rr) { const d = Math.sqrt(d2) || 1; out.n.copy(p).sub(tmpV).divideScalar(d); out.depth = rr - d; out.kind = 'npc'; this.npcVel(n, out.vel); return out; }
      }
    }
    return null;
  }

  // Line of sight test used for enemy indicators (GDD §15.2: no markers through obstacles)
  segmentBlocked(a, b) {
    if (segSphere(a.x, a.y, a.z, b.x, b.y, b.z, this.EC.x, this.EC.y, this.EC.z, this.R) >= 0) return true;
    if (segSphere(a.x, a.y, a.z, b.x, b.y, b.z, 0, 0, 0, 60) >= 0) return true;
    for (const s of this.asteroids) {
      if (!s.big) continue;
      if (segSphere(a.x, a.y, a.z, b.x, b.y, b.z, s.p.x, s.p.y, s.p.z, s.r * 0.85) >= 0) return true;
    }
    return false;
  }
  // Bullet test against static/large world geometry (cheap spheres)
  bulletHitsWorld(a, b) {
    if (this.altitude(b) < 0) return true;
    if (b.lengthSq() < 700 * 700 && this.stationSdf(b) < 0) return true;
    for (const s of this.asteroids) {
      if (Math.abs(b.x - s.p.x) > s.r + 40 || Math.abs(b.z - s.p.z) > s.r + 40) continue;
      if (segSphere(a.x, a.y, a.z, b.x, b.y, b.z, s.p.x, s.p.y, s.p.z, s.r * 0.9) >= 0) return true;
    }
    return false;
  }
}

const UPV = new THREE.Vector3(0, 1, 0);
