/** Atmospheric particles, tyre smoke, sparks, nitro flames and the wet-road mirror. */
import * as THREE from 'three';
import type { Assets } from './assets';
import type { Level } from './settings';

class Motes {
  points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  constructor(count: number, map: THREE.Texture) {
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos.set([Math.random() * 40, Math.random() * 14, Math.random() * 40], i * 3);
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uMap: { value: map }, uColor: { value: new THREE.Color() }, uScale: { value: 600 }, uOffset: { value: new THREE.Vector2() } },
      vertexShader: /* glsl */ `
        attribute float seed; uniform float uTime, uScale; uniform vec3 uCenter; uniform vec2 uOffset; varying float vA;
        void main() {
          vec3 box = vec3(40.0, 14.0, 40.0);
          vec3 p = position + vec3(sin(uTime * 0.3 + seed * 40.0) * 1.6 - uOffset.x, sin(uTime * 0.5 + seed * 17.0) * 0.6 - uTime * 0.12, uTime * 0.25 - uOffset.y);
          p = mod(p - uCenter + box * 0.5, box) + uCenter - box * 0.5;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float size = seed > 0.96 ? 0.09 : 0.02 + seed * 0.02;
          gl_PointSize = clamp(size * uScale / -mv.z, 0.0, 24.0);
          vA = smoothstep(1.0, 4.0, -mv.z) * (1.0 - smoothstep(14.0, 24.0, -mv.z)) * (0.5 + 0.5 * sin(uTime * 2.0 + seed * 90.0));
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform vec3 uColor; varying float vA;
        void main() { float a = texture2D(uMap, gl_PointCoord).a; gl_FragColor = vec4(uColor * a * vA, 1.0); }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
  }
  update(time: number, center: THREE.Vector3, color: THREE.Color, height: number, ox: number, oz: number) {
    const u = this.mat.uniforms;
    u.uTime.value = time;
    u.uCenter.value.copy(center);
    u.uColor.value.copy(color);
    u.uScale.value = height;
    u.uOffset.value.set(ox % 40, oz % 40);
  }
}

class Rain {
  lines: THREE.LineSegments;
  private mat: THREE.ShaderMaterial;
  constructor(count: number) {
    const pos = new Float32Array(count * 6);
    const end = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const p = [Math.random() * 30, Math.random() * 16, Math.random() * 30];
      pos.set([...p, ...p], i * 6);
      end[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('end', new THREE.BufferAttribute(end, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color() }, uVel: { value: new THREE.Vector3() } },
      vertexShader: /* glsl */ `
        attribute float end; uniform float uTime; uniform vec3 uCenter, uVel; varying float vA;
        void main() {
          vec3 box = vec3(30.0, 16.0, 30.0);
          vec3 p = position - vec3(0.0, uTime * 13.0, 0.0);
          p = mod(p - uCenter + box * 0.5, box) + uCenter - box * 0.5;
          p += end * (vec3(0.02, 0.45, 0.0) + uVel * 0.022);
          vA = 1.0 - end * 0.8;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uAlpha; uniform vec3 uColor; varying float vA;
        void main() { gl_FragColor = vec4(uColor, uAlpha * vA); }`,
    });
    this.lines = new THREE.LineSegments(g, this.mat);
    this.lines.frustumCulled = false;
  }
  update(time: number, center: THREE.Vector3, amount: number, color: THREE.Color, vel: THREE.Vector3) {
    this.lines.visible = amount > 0.02;
    const u = this.mat.uniforms;
    u.uTime.value = time;
    u.uCenter.value.copy(center);
    u.uAlpha.value = amount * 0.3;
    u.uColor.value.copy(color);
    u.uVel.value.copy(vel);
  }
}

interface Puff {
  s: THREE.Sprite;
  life: number;
  max: number;
  v: THREE.Vector3;
  size: number;
  grow: number;
  alpha: number;
  gravity: number;
}

class SpritePool {
  private items: Puff[] = [];
  private next = 0;
  constructor(scene: THREE.Scene, map: THREE.Texture, n: number, additive: boolean) {
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
      s.visible = false;
      scene.add(s);
      this.items.push({ s, life: 0, max: 1, v: new THREE.Vector3(), size: 1, grow: 0, alpha: 1, gravity: 0 });
    }
  }
  emit(pos: THREE.Vector3, vel: THREE.Vector3, color: THREE.ColorRepresentation, life: number, size: number, grow: number, alpha: number, gravity = 0) {
    const p = this.items[this.next];
    this.next = (this.next + 1) % this.items.length;
    p.s.position.copy(pos);
    p.v.copy(vel);
    (p.s.material as THREE.SpriteMaterial).color.set(color);
    p.life = p.max = life;
    p.size = size;
    p.grow = grow;
    p.alpha = alpha;
    p.gravity = gravity;
    p.s.visible = true;
  }
  update(dt: number) {
    for (const p of this.items) {
      if (!p.s.visible) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.s.visible = false;
        continue;
      }
      const t = 1 - p.life / p.max;
      p.v.y -= p.gravity * dt;
      p.s.position.addScaledVector(p.v, dt);
      p.s.scale.setScalar(p.size + p.grow * t);
      (p.s.material as THREE.SpriteMaterial).opacity = p.alpha * (1 - t) * Math.min(1, t * 8);
    }
  }
  shift(dx: number, dz: number) {
    for (const p of this.items) p.s.position.set(p.s.position.x - dx, p.s.position.y, p.s.position.z - dz);
  }
}

function flameMaterial(core: number) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uAmt: { value: 0 }, uCore: { value: core } },
    vertexShader: /* glsl */ `
      uniform float uTime, uAmt; varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        p.xy *= 1.0 + sin(uTime * 47.0 + p.z * 18.0) * 0.18 * uv.y;
        p.z *= uAmt * (0.9 + 0.25 * sin(uTime * 61.0));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uAmt, uCore; varying vec2 vUv;
      void main() {
        float f = 1.0 - vUv.y;
        float flick = 0.75 + 0.25 * sin(vUv.x * 40.0 + uTime * 30.0 - vUv.y * 20.0);
        vec3 c = mix(vec3(0.1, 0.25, 1.0), vec3(0.35, 0.8, 1.0), f);
        c = mix(c, vec3(1.0, 0.92, 0.8), uCore * f);
        c += vec3(1.0, 0.35, 0.05) * smoothstep(0.55, 1.0, vUv.y) * (1.0 - uCore);
        gl_FragColor = vec4(c * f * flick * (3.5 + uCore * 4.0) * uAmt, 1.0);
      }`,
  });
}

export class NitroFlame {
  group = new THREE.Group();
  private mats = [flameMaterial(0), flameMaterial(1)];
  private light = new THREE.PointLight(0x4aa8ff, 0, 9, 2);
  constructor() {
    const cone = (r: number, len: number) => {
      const g = new THREE.ConeGeometry(r, len, 14, 6, true);
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0, -len / 2);
      return g;
    };
    this.group.add(new THREE.Mesh(cone(0.085, 1.15), this.mats[0]), new THREE.Mesh(cone(0.045, 0.6), this.mats[1]));
    this.light.position.set(0, 0.1, -0.5);
    this.group.add(this.light);
  }
  update(time: number, amt: number) {
    for (const [i, m] of this.mats.entries()) {
      m.uniforms.uTime.value = time;
      m.uniforms.uAmt.value = amt;
      this.group.children[i].visible = amt > 0.02;
    }
    this.light.intensity = amt * 14;
  }
}

export class Effects {
  motes: Motes;
  rain: Rain;
  smoke: SpritePool;
  sparks: SpritePool;
  private leaves: THREE.InstancedMesh;
  private leafData: { p: THREE.Vector3; seed: number }[] = [];
  private level: Level = 'high';
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, assets: Assets) {
    this.motes = new Motes(900, assets.soft);
    this.rain = new Rain(1800);
    this.smoke = new SpritePool(scene, assets.smoke, 70, false);
    this.sparks = new SpritePool(scene, assets.soft, 50, true);
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, -0.07);
    leafShape.quadraticCurveTo(0.055, 0, 0, 0.08);
    leafShape.quadraticCurveTo(-0.055, 0, 0, -0.07);
    this.leaves = new THREE.InstancedMesh(new THREE.ShapeGeometry(leafShape, 4), new THREE.MeshStandardMaterial({ color: 0xb8862b, side: THREE.DoubleSide, roughness: 0.8 }), 80);
    this.leaves.frustumCulled = false;
    for (let i = 0; i < 80; i++) this.leafData.push({ p: new THREE.Vector3(Math.random() * 30, Math.random() * 7, Math.random() * 30), seed: Math.random() * 100 });
    scene.add(this.motes.points, this.rain.lines, this.leaves);
  }

  setQuality(level: Level) {
    this.level = level;
    const [motes, rain, leaves] = {
      low: [210, 420, 18],
      medium: [420, 840, 36],
      high: [700, 1400, 60],
      ultra: [900, 1800, 80],
    }[level];
    this.motes.points.geometry.setDrawRange(0, motes);
    this.rain.lines.geometry.setDrawRange(0, rain * 2);
    this.leaves.count = leaves;
  }

  update(dt: number, time: number, focus: THREE.Vector3, ground: number) {
    this.smoke.update(dt);
    this.sparks.update(dt);
    if (this.level === 'low') dt *= 1;
    for (let i = 0; i < this.leaves.count; i++) {
      const l = this.leafData[i];
      l.p.y -= dt * (0.5 + (l.seed % 1) * 0.6);
      l.p.x += Math.sin(time * 1.3 + l.seed) * dt * 1.2;
      l.p.z += Math.cos(time * 0.9 + l.seed) * dt * 0.7;
      const rel = (v: number, c: number) => ((((v - c + 15) % 30) + 30) % 30) + c - 15;
      l.p.x = rel(l.p.x, focus.x);
      l.p.z = rel(l.p.z, focus.z);
      if (l.p.y < ground || l.p.y > ground + 9) l.p.y = ground + 3 + Math.random() * 5;
      this.dummy.position.copy(l.p);
      this.dummy.rotation.set(time * 2 + l.seed, time * 1.3 + l.seed * 2, l.seed);
      this.dummy.updateMatrix();
      this.leaves.setMatrixAt(i, this.dummy.matrix);
    }
    this.leaves.instanceMatrix.needsUpdate = true;
  }

  hideForReflection(on: boolean) {
    this.motes.points.visible = !on;
    this.leaves.visible = !on;
    if (on) this.rain.lines.visible = false;
  }
}

/** Planar mirror about the local road plane, sampled only by wet asphalt. */
export class RoadMirror {
  rt: THREE.WebGLRenderTarget;
  matrix = new THREE.Matrix4();
  private cam = new THREE.PerspectiveCamera();
  private plane = new THREE.Plane();
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  }
  setSize(w: number, h: number) {
    w = Math.max(4, Math.round(w));
    h = Math.max(4, Math.round(h));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
  }
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, point: THREE.Vector3, normal: THREE.Vector3) {
    this.plane.setFromNormalAndCoplanarPoint(normal, point);
    const reflect = (v: THREE.Vector3) => v.addScaledVector(normal, -2 * this.plane.distanceToPoint(v));
    const camPos = camera.getWorldPosition(new THREE.Vector3());
    if (this.plane.distanceToPoint(camPos) <= 0) return;
    const target = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(10).add(camPos);
    const vc = this.cam;
    vc.position.copy(reflect(camPos.clone()));
    vc.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(normal);
    vc.lookAt(reflect(target));
    vc.near = camera.near;
    vc.far = camera.far;
    vc.updateMatrixWorld();
    vc.matrixWorldInverse.copy(vc.matrixWorld).invert();
    vc.projectionMatrix.copy(camera.projectionMatrix);

    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);

    // oblique near plane so nothing below the road leaks into the reflection
    const p = this.plane.clone().applyMatrix4(vc.matrixWorldInverse);
    const clip = new THREE.Vector4(p.normal.x, p.normal.y, p.normal.z, p.constant);
    const m = vc.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(clip.x) + m[8]) / m[0], (Math.sign(clip.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    m[2] = clip.x;
    m[6] = clip.y;
    m[10] = clip.z + 1;
    m[14] = clip.w;

    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, vc);
    renderer.setRenderTarget(null);
  }
}
