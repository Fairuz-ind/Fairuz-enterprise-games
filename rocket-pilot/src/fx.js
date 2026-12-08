// Pooled visual effects (GDD §17.2, §18): particles, tracers, explosions, shield & protection bubbles.
import * as THREE from 'three';
import { glowTexture } from './util.js';

const PVERT = `attribute float size; attribute float alpha; attribute vec3 color; uniform float scale;
varying vec3 vC; varying float vA;
void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); gl_PointSize = alpha <= 0.0 ? 0.0 : clamp(size*scale/max(-mv.z,0.1), 0.0, 256.0);
gl_Position = projectionMatrix*mv; vC = color; vA = alpha; }`;
const PFRAG = `varying vec3 vC; varying float vA; uniform float soft;
void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard; float a = pow(1.0 - d*2.0, soft); gl_FragColor = vec4(vC, a*vA); }`;

class PSys {
  constructor(scene, cap, additive) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3); this.col = new Float32Array(cap * 3);
    this.size = new Float32Array(cap); this.alpha = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.max = new Float32Array(cap);
    this.s0 = new Float32Array(cap); this.s1 = new Float32Array(cap); this.a0 = new Float32Array(cap); this.drag = new Float32Array(cap);
    this.next = 0; this.budget = cap;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 500 }, soft: { value: additive ? 1.6 : 1.0 } },
      vertexShader: PVERT, fragmentShader: PFRAG, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 5 : 4;
    this.geo = g;
    scene.add(this.points);
    this.active = 0;
  }
  spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, drag = 0) {
    const i = this.next; this.next = (this.next + 1) % this.budget;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i3] = r; this.col[i3 + 1] = g; this.col[i3 + 2] = b;
    this.life[i] = life; this.max[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a; this.drag[i] = drag;
  }
  update(dt) {
    let n = 0;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) { if (this.alpha[i] !== 0) this.alpha[i] = 0; continue; }
      n++;
      const l = (this.life[i] -= dt);
      const i3 = i * 3;
      if (l <= 0) { this.alpha[i] = 0; continue; }
      const k = this.drag[i] ? Math.exp(-this.drag[i] * dt) : 1;
      this.vel[i3] *= k; this.vel[i3 + 1] *= k; this.vel[i3 + 2] *= k;
      this.pos[i3] += this.vel[i3] * dt; this.pos[i3 + 1] += this.vel[i3 + 1] * dt; this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const t = 1 - l / this.max[i];
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      this.alpha[i] = this.a0[i] * (t < 0.1 ? t * 10 : 1 - (t - 0.1) / 0.9);
    }
    this.active = n;
    const a = this.geo.attributes;
    a.position.needsUpdate = a.color.needsUpdate = a.size.needsUpdate = a.alpha.needsUpdate = true;
  }
}

const SHIELD_GEO = new THREE.IcosahedronGeometry(1, 2);
export function makeShieldMesh(radius) {
  const m = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color('#5fd0ff') }, hit: { value: 0 }, level: { value: 1 }, t: { value: 0 }, prot: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); vP = position; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 color; uniform float hit; uniform float level; uniform float t; uniform float prot; varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.2);
        float hex = 0.5 + 0.5*sin(vP.x*9.0 + t*3.0)*sin(vP.y*9.0 - t*2.0)*sin(vP.z*9.0);
        float low = level < 0.35 ? (0.5+0.5*sin(t*22.0)) * (0.35-level) * 1.6 : 0.0;
        float sh = (hit*(0.35 + f*1.1) + low*f) * (0.6 + hex*0.6);
        float pr = prot * (0.13 + 0.07*sin(t*7.0)) * (0.12 + f*1.6);
        vec3 c = color*sh + vec3(1.0,0.78,0.25)*pr;
        gl_FragColor = vec4(c, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(SHIELD_GEO, m);
  mesh.scale.setScalar(radius);
  mesh.renderOrder = 6;
  return mesh;
}

export class FX {
  constructor(scene, qualityCfg) {
    this.scene = scene;
    const cap = qualityCfg.particles;
    this.add = new PSys(scene, cap, true);
    this.smoke = new PSys(scene, Math.floor(cap * 0.6), false);
    this.glowTex = glowTexture('rgba(255,255,255,1)', 'rgba(255,200,120,0.5)');
    // tracers
    this.tracerCap = 400;
    this.tracers = [];
    const tg = new THREE.BoxGeometry(0.45, 0.45, 1);
    this.tracerMesh = new THREE.InstancedMesh(tg, new THREE.MeshBasicMaterial({ color: '#ffffff', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }), this.tracerCap);
    this.tracerMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.tracerCap * 3), 3);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.renderOrder = 5;
    scene.add(this.tracerMesh);
    for (let i = 0; i < this.tracerCap; i++) this.tracers.push({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, c: new THREE.Color(), owner: null });
    this.tNext = 0;
    // flashes
    this.flashes = [];
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: '#ffcc88' }));
      s.visible = false; s.renderOrder = 7;
      scene.add(s);
      this.flashes.push({ s, life: 0, max: 1, size: 1 });
    }
    // lights
    this.lights = [];
    for (let i = 0; i < 3; i++) { const l = new THREE.PointLight('#ffb060', 0, 400, 1.5); scene.add(l); this.lights.push({ l, life: 0, max: 1, i0: 0 }); }
    // debris chunks
    this.chunks = [];
    const cg = new THREE.TetrahedronGeometry(1, 0);
    const cm = new THREE.MeshStandardMaterial({ color: '#3a3f47', flatShading: true, emissive: '#ff6020', emissiveIntensity: 0.4 });
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(cg, cm); m.visible = false; scene.add(m);
      this.chunks.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 });
    }
    this.cNext = 0;
  }
  setBudget(qualityCfg) {
    this.add.budget = Math.min(this.add.cap, qualityCfg.particles);
    this.smoke.budget = Math.min(this.smoke.cap, Math.floor(qualityCfg.particles * 0.6));
    this.add.next %= this.add.budget; this.smoke.next %= this.smoke.budget;
  }
  setScale(h, fov) {
    const s = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    this.add.mat.uniforms.scale.value = s;
    this.smoke.mat.uniforms.scale.value = s;
  }

  tracer(p, v, color, owner, life = 1.4) {
    const t = this.tracers[this.tNext]; this.tNext = (this.tNext + 1) % this.tracerCap;
    t.alive = true; t.p.copy(p); t.v.copy(v); t.life = life; t.c.set(color); t.owner = owner;
  }

  flash(p, size, life = 0.45, color = '#ffcc88') {
    const f = this.flashes.find(x => x.life <= 0) || this.flashes[0];
    f.s.position.copy(p); f.s.visible = true; f.life = f.max = life; f.size = size; f.s.material.color.set(color);
  }
  light(p, intensity, life = 0.6) {
    const L = this.lights.find(x => x.life <= 0) || this.lights[0];
    L.l.position.copy(p); L.life = L.max = life; L.i0 = intensity;
  }

  sparks(p, n = 10, speed = 60, color = [1, 0.8, 0.4]) {
    for (let i = 0; i < n; i++) {
      const vx = (Math.random() - 0.5) * 2, vy = (Math.random() - 0.5) * 2, vz = (Math.random() - 0.5) * 2;
      const s = speed * (0.3 + Math.random());
      this.add.spawn(p.x, p.y, p.z, vx * s, vy * s, vz * s, 0.25 + Math.random() * 0.4, 1.2, 0.2, color[0], color[1], color[2], 1, 1.5);
    }
  }
  smokePuff(p, v, size = 4, life = 1.6, shade = 0.35, alpha = 0.5) {
    this.smoke.spawn(p.x, p.y, p.z, v.x + (Math.random() - 0.5) * 3, v.y + (Math.random() - 0.5) * 3, v.z + (Math.random() - 0.5) * 3, life, size, size * 3, shade, shade, shade * 1.05, alpha, 0.6);
  }
  engine(p, back, thrust, boost, color) {
    if (thrust < 0.05 && !boost) return;
    const sp = 20 + thrust * 40;
    const c = boost ? [0.6, 0.85, 1.0] : color;
    this.add.spawn(p.x + (Math.random() - 0.5) * 0.4, p.y + (Math.random() - 0.5) * 0.4, p.z + (Math.random() - 0.5) * 0.4,
      back.x * sp, back.y * sp, back.z * sp, 0.18 + thrust * 0.15 + (boost ? 0.15 : 0), 2.2 + thrust * 1.5 + (boost ? 2 : 0), 0.4, c[0], c[1], c[2], 0.7, 2.5);
  }
  explosion(p, scale = 1, v = null) {
    const bx = v ? v.x * 0.3 : 0, by = v ? v.y * 0.3 : 0, bz = v ? v.z * 0.3 : 0;
    this.flash(p, 70 * scale, 0.55, '#ffd29a');
    this.flash(p, 160 * scale, 0.25, '#ffffff');
    this.light(p, 30 * scale, 0.7);
    for (let i = 0; i < 34 * scale; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar((15 + Math.random() * 55) * scale);
      this.add.spawn(p.x, p.y, p.z, d.x + bx, d.y + by, d.z + bz, 0.5 + Math.random() * 0.7, 6 * scale, 14 * scale, 1, 0.55 + Math.random() * 0.3, 0.2, 1, 1.8);
    }
    for (let i = 0; i < 40 * scale; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar((60 + Math.random() * 160) * scale);
      this.add.spawn(p.x, p.y, p.z, d.x + bx, d.y + by, d.z + bz, 0.4 + Math.random() * 0.8, 1.4, 0.3, 1, 0.85, 0.5, 1, 1.0);
    }
    for (let i = 0; i < 18 * scale; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar((6 + Math.random() * 18) * scale);
      this.smoke.spawn(p.x, p.y, p.z, d.x + bx, d.y + by, d.z + bz, 1.8 + Math.random() * 1.5, 8 * scale, 26 * scale, 0.22, 0.2, 0.2, 0.55, 0.5);
    }
    for (let i = 0; i < 7 * scale; i++) {
      const c = this.chunks[this.cNext]; this.cNext = (this.cNext + 1) % this.chunks.length;
      c.m.position.copy(p); c.m.visible = true; c.m.scale.setScalar(0.6 + Math.random() * 1.6);
      c.v.randomDirection().multiplyScalar(20 + Math.random() * 50).add(v ? v.clone().multiplyScalar(0.4) : new THREE.Vector3());
      c.w.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); c.life = 2.5 + Math.random() * 2;
    }
  }
  missileBurst(p) {
    this.flash(p, 40, 0.4, '#ffe0a0');
    this.light(p, 12, 0.4);
    for (let i = 0; i < 26; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar(20 + Math.random() * 70);
      this.add.spawn(p.x, p.y, p.z, d.x, d.y, d.z, 0.35 + Math.random() * 0.45, 4, 9, 1, 0.7, 0.3, 1, 2);
    }
    for (let i = 0; i < 8; i++) this.smokePuff(p, new THREE.Vector3().randomDirection().multiplyScalar(8), 6, 1.6, 0.3, 0.45);
  }

  update(dt, shipHitTest) {
    this.add.update(dt);
    this.smoke.update(dt);
    // tracers
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), dir = new THREE.Vector3(), zero = new THREE.Vector3(0, 0, 0);
    const Z = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < this.tracerCap; i++) {
      const t = this.tracers[i];
      if (!t.alive) { m.makeScale(0, 0, 0); this.tracerMesh.setMatrixAt(i, m); continue; }
      t.life -= dt;
      const prev = dir.copy(t.p);
      t.p.addScaledVector(t.v, dt);
      if (t.life <= 0 || (shipHitTest && shipHitTest(prev, t.p, t.owner))) {
        if (t.life > 0) this.sparks(t.p, 5, 40, [t.c.r, t.c.g, t.c.b]);
        t.alive = false; m.makeScale(0, 0, 0); this.tracerMesh.setMatrixAt(i, m); continue;
      }
      const sp = t.v.length();
      q.setFromUnitVectors(Z, dir.copy(t.v).divideScalar(sp || 1));
      s.set(1, 1, Math.min(sp * 0.022, 22));
      m.compose(t.p, q, s);
      this.tracerMesh.setMatrixAt(i, m);
      this.tracerMesh.instanceColor.setXYZ(i, t.c.r * 1.6, t.c.g * 1.6, t.c.b * 1.6);
    }
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    this.tracerMesh.instanceColor.needsUpdate = true;
    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) { f.s.visible = false; continue; }
      const k = 1 - f.life / f.max;
      f.s.scale.setScalar(f.size * (0.4 + k * 0.8));
      f.s.material.opacity = 1 - k;
    }
    for (const L of this.lights) {
      if (L.life <= 0) { L.l.intensity = 0; continue; }
      L.life -= dt;
      L.l.intensity = Math.max(0, L.i0 * (L.life / L.max)) * 1000;
    }
    for (const c of this.chunks) {
      if (c.life <= 0) continue;
      c.life -= dt;
      if (c.life <= 0) { c.m.visible = false; continue; }
      c.m.position.addScaledVector(c.v, dt);
      c.m.rotation.x += c.w.x * dt; c.m.rotation.y += c.w.y * dt;
      if (Math.random() < 0.25) this.smokePuff(c.m.position, zero, 1.5, 0.9, 0.25, 0.35);
    }
  }
  clear() {
    for (const t of this.tracers) t.alive = false;
    this.add.life.fill(0); this.smoke.life.fill(0);
    for (const c of this.chunks) { c.life = 0; c.m.visible = false; }
  }
}
