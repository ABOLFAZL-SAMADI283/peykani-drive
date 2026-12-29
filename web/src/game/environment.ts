/** Sky, distant mountains, weather cycle, sun light & reflection environment. */
import * as THREE from 'three';
import { lerp, smooth } from './math';

export interface Atmosphere {
  name: string;
  sun: THREE.Color;
  sunI: number;
  elev: number;
  zenith: THREE.Color;
  mid: THREE.Color;
  horizon: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiI: number;
  fog: THREE.Color;
  fogDensity: number;
  wet: number;
  night: number;
  rain: number;
  cloud: number;
  exposure: number;
}

const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

export const ATMOSPHERES: Atmosphere[] = [
  { name: 'غروب طلایی', sun: C(1, 0.6, 0.27), sunI: 5.2, elev: 0.2, zenith: C(0.1, 0.16, 0.44), mid: C(0.55, 0.3, 0.52), horizon: C(1.25, 0.55, 0.2), hemiSky: C(0.58, 0.52, 0.8), hemiGround: C(0.3, 0.22, 0.12), hemiI: 1.55, fog: C(0.5, 0.33, 0.32), fogDensity: 0.0052, wet: 0.52, night: 0.12, rain: 0, cloud: 0.5, exposure: 1.08 },
  { name: 'شفق صورتی', sun: C(1, 0.42, 0.34), sunI: 4, elev: 0.15, zenith: C(0.08, 0.09, 0.32), mid: C(0.52, 0.2, 0.52), horizon: C(1.2, 0.38, 0.3), hemiSky: C(0.6, 0.45, 0.85), hemiGround: C(0.25, 0.16, 0.14), hemiI: 1.6, fog: C(0.42, 0.24, 0.37), fogDensity: 0.0062, wet: 0.62, night: 0.35, rain: 0, cloud: 0.6, exposure: 1.1 },
  { name: 'گرگ‌ومیش', sun: C(0.5, 0.46, 0.8), sunI: 1.4, elev: 0.3, zenith: C(0.012, 0.025, 0.1), mid: C(0.06, 0.08, 0.25), horizon: C(0.5, 0.22, 0.32), hemiSky: C(0.3, 0.4, 0.78), hemiGround: C(0.08, 0.08, 0.11), hemiI: 1.25, fog: C(0.085, 0.105, 0.2), fogDensity: 0.0065, wet: 0.58, night: 1, rain: 0, cloud: 0.35, exposure: 1.18 },
  { name: 'مه و نم‌نم باران', sun: C(1, 0.78, 0.62), sunI: 1.9, elev: 0.36, zenith: C(0.2, 0.26, 0.36), mid: C(0.4, 0.43, 0.5), horizon: C(0.72, 0.62, 0.56), hemiSky: C(0.68, 0.73, 0.85), hemiGround: C(0.22, 0.2, 0.16), hemiI: 1.9, fog: C(0.4, 0.43, 0.47), fogDensity: 0.013, wet: 0.95, night: 0.35, rain: 1, cloud: 0.95, exposure: 1.02 },
];

const SEGMENT = 1500;
const TUNNEL_LIGHT = new THREE.Color(1, 0.62, 0.3);
const TUNNEL_BOUNCE = new THREE.Color(0.5, 0.3, 0.14);
const ORDER = [0, 1, 2, 3, 0, 3, 1, 2];

export const SUN_AZIMUTH = new THREE.Vector2(0.36, 0.93).normalize();

const skyFrag = /* glsl */ `
uniform vec3 uSunDir, uSunColor, uZenith, uMid, uHorizon;
uniform float uCloud, uTime;
uniform sampler2D uNoise;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.02, 0.27, h));
  col = mix(col, uZenith, smoothstep(0.2, 0.75, h));
  float s = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(s, 6.0) * 0.45 + pow(s, 64.0) * 0.9);
  col += uSunColor * smoothstep(0.99935, 0.99965, s) * 18.0;
  if (d.y > -0.02) {
    vec2 p = d.xz / (h + 0.13);
    float n = texture2D(uNoise, p * 0.045 + uTime * 0.0012).r * 0.62
            + texture2D(uNoise, p * vec2(0.11, 0.2) - uTime * 0.002).g * 0.28
            + texture2D(uNoise, p * 0.45).b * 0.14;
    float cov = smoothstep(0.66 - uCloud * 0.22, 0.86 - uCloud * 0.18, n);
    float edge = 1.0 - smoothstep(0.0, 0.55, cov);
    vec3 lit = mix(uMid * 0.75 + uZenith * 0.25, uHorizon * 0.9 + uSunColor * 0.45, smoothstep(0.1, 0.9, pow(s, 2.0) + edge * 0.45 - h * 0.6));
    lit += uSunColor * pow(s, 10.0) * edge * 2.2;
    col = mix(col, lit, cov * smoothstep(0.0, 0.14, h) * 0.92);
  } else {
    col = mix(col, uHorizon * 0.35, smoothstep(0.0, 0.25, -d.y));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const mountainVert = /* glsl */ `
uniform float uR, uH, uSeed, uTravel;
uniform sampler2D uNoise;
uniform vec3 uSunDir;
varying vec3 vP; varying float vT; varying float vH; varying vec2 vN;
float nz(vec2 p) { return texture2D(uNoise, p).r; }
void main() {
  float a = position.x * 6.2831853;
  float t = position.y + 0.5;
  vec2 dir = vec2(sin(a), cos(a));
  vec2 q = dir * (0.55 + uSeed * 0.13) + vec2(uTravel * 0.000055, uTravel * 0.000031) + uSeed;
  float ridge = 1.0 - abs(nz(q * 0.9) * 2.0 - 1.0);
  float peaks = pow(nz(q * 1.7 + 0.31), 2.0) * 2.0;
  float detail = texture2D(uNoise, q * 4.3).g;
  float h = uH * clamp(ridge * ridge * 0.55 + peaks * 0.75 + detail * 0.32 - 0.22, 0.14, 1.25);
  float sunAz = dot(dir, normalize(uSunDir.xz));
  h *= mix(1.0, 0.44, smoothstep(0.8, 0.99, sunAz));
  float crag = texture2D(uNoise, vec2(a * 2.3 + uSeed, t * 1.4) + q).b - 0.5;
  float r = uR - (1.0 - t) * h * 1.25 + crag * h * 0.55 * sin(t * 3.14159);
  float y = pow(t, 1.25) * h * (1.0 + (texture2D(uNoise, q * 11.0 + t).a - 0.5) * 0.22 * t);
  vec3 p = vec3(dir.x * r, y, dir.y * r);
  vP = p; vT = t; vH = y / uH; vN = vec2(a, t);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const mountainFrag = /* glsl */ `
uniform vec3 uSunDir, uSunColor, uFog, uSkyAmb, uHorizon;
uniform float uHaze, uSnow, uSeed;
uniform sampler2D uNoise;
varying vec3 vP; varying float vT; varying float vH; varying vec2 vN;
void main() {
  vec3 N = normalize(cross(dFdx(vP), dFdy(vP)));
  vec3 toCam = normalize(-vP);
  if (dot(N, toCam) < 0.0) N = -N;
  vec2 uv = vec2(vN.x * 3.0 + uSeed, vN.y * 0.7);
  float n = texture2D(uNoise, uv * 1.7).g;
  float fine = texture2D(uNoise, uv * 11.0).r;
  N = normalize(N + (vec3(texture2D(uNoise, uv * 6.0).b, texture2D(uNoise, uv * 6.0 + 0.5).a, fine) - 0.5) * 1.1);
  vec3 forest = mix(vec3(0.018, 0.045, 0.022), vec3(0.075, 0.105, 0.035), texture2D(uNoise, uv * 23.0).r * 1.4 - 0.2);
  vec3 rock = mix(vec3(0.1, 0.08, 0.075), vec3(0.24, 0.19, 0.16), fine);
  vec3 col = mix(forest, rock, smoothstep(0.34, 0.56, vH + (n - 0.5) * 0.5));
  float snow = uSnow * smoothstep(0.6, 0.74, vH + (fine - 0.5) * 0.45 + (N.y - 0.3) * 0.18);
  col = mix(col, vec3(0.56, 0.6, 0.72), snow);
  float diff = max(dot(N, uSunDir), 0.0);
  col *= uSkyAmb * 1.25 + uSunColor * diff * 2.3;
  float mist = (1.0 - smoothstep(0.0, 0.42, vH + (n - 0.5) * 0.3)) * 0.55;
  float back = pow(max(dot(-toCam, uSunDir), 0.0), 6.0);
  vec3 haze = mix(uFog, uHorizon, 0.25) + uSunColor * back * 0.45;
  col = mix(col, haze, clamp(uHaze + mist, 0.0, 0.94));
  gl_FragColor = vec4(col, 1.0);
}`;

export class Environment {
  atmo: Atmosphere = clone(ATMOSPHERES[0]);
  sunDir = new THREE.Vector3();
  private shadowDir = new THREE.Vector3();
  sun = new THREE.DirectionalLight(0xffffff, 3);
  hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1);
  private sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private mountains: THREE.Mesh[] = [];
  private envScene = new THREE.Scene();
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envKey = '';
  envMap: THREE.Texture | null = null;
  private shadowHalf = 45;

  constructor(private scene: THREE.Scene, renderer: THREE.WebGLRenderer, noise: THREE.Texture) {
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: skyVert,
      fragmentShader: skyFrag,
      uniforms: {
        uSunDir: { value: this.sunDir }, uSunColor: { value: new THREE.Color() }, uZenith: { value: new THREE.Color() },
        uMid: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uCloud: { value: 0.5 },
        uTime: { value: 0 }, uNoise: { value: noise },
      },
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(100, 40, 20), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -20;
    scene.add(this.sky);

    const rings = [
      { r: 1500, h: 560, seed: 0.13, haze: 0.42, snow: 1 },
      { r: 980, h: 300, seed: 0.57, haze: 0.33, snow: 0.55 },
      { r: 560, h: 165, seed: 0.89, haze: 0.2, snow: 0 },
    ];
    const geo = new THREE.PlaneGeometry(1, 1, 420, 40);
    rings.forEach((ring, i) => {
      const m = new THREE.Mesh(
        geo,
        new THREE.ShaderMaterial({
          vertexShader: mountainVert,
          fragmentShader: mountainFrag,
          side: THREE.DoubleSide,
          depthWrite: false,
          uniforms: {
            uR: { value: ring.r }, uH: { value: ring.h }, uSeed: { value: ring.seed }, uTravel: { value: 0 }, uNoise: { value: noise },
            uSunDir: { value: this.sunDir }, uSunColor: { value: new THREE.Color() }, uFog: { value: new THREE.Color() },
            uSkyAmb: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uHaze: { value: ring.haze }, uSnow: { value: ring.snow },
          },
        }),
      );
      m.frustumCulled = false;
      m.renderOrder = -10 + i;
      this.mountains.push(m);
      scene.add(m);
    });

    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.045;
    scene.add(this.sun, this.sun.target, this.hemi);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    const envSky = new THREE.Mesh(this.sky.geometry, this.skyMat);
    this.envScene.add(envSky);
    // dark forested horizon so the paint picks up believable reflections
    const band = new THREE.CylinderGeometry(60, 60, 18, 48, 1, true);
    const p = band.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setY(i, 3 + Math.sin(i * 1.7) * 4 + Math.sin(i * 0.43) * 5);
    this.envScene.add(new THREE.Mesh(band, new THREE.MeshBasicMaterial({ color: 0x0e1a10, side: THREE.BackSide })));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 32), new THREE.MeshBasicMaterial({ color: 0x15130f }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -4;
    this.envScene.add(floor);
  }

  setShadowQuality(level: 'low' | 'medium' | 'high' | 'ultra') {
    const size = level === 'ultra' ? 3072 : level === 'high' ? 2048 : level === 'medium' ? 1536 : 768;
    this.shadowHalf = level === 'ultra' ? 56 : level === 'high' ? 48 : level === 'medium' ? 38 : 26;
    const sh = this.sun.shadow;
    if (sh.mapSize.x !== size) {
      sh.mapSize.set(size, size);
      sh.map?.dispose();
      sh.map = null;
    }
    const cam = sh.camera;
    cam.left = cam.bottom = -this.shadowHalf;
    cam.right = cam.top = this.shadowHalf;
    cam.near = 1;
    cam.far = 260;
    cam.updateProjectionMatrix();
  }

  private sample(travel: number) {
    const i = Math.floor(travel / SEGMENT);
    const a = ATMOSPHERES[ORDER[i % ORDER.length]];
    const b = ATMOSPHERES[ORDER[(i + 1) % ORDER.length]];
    const t = smooth(SEGMENT - 450, SEGMENT, travel - i * SEGMENT);
    const o = this.atmo;
    o.name = t < 0.5 ? a.name : b.name;
    for (const k of ['sun', 'zenith', 'mid', 'horizon', 'hemiSky', 'hemiGround', 'fog'] as const) o[k].copy(a[k]).lerp(b[k], t);
    for (const k of ['sunI', 'elev', 'hemiI', 'fogDensity', 'wet', 'night', 'rain', 'cloud', 'exposure'] as const) o[k] = a[k] + (b[k] - a[k]) * t;
  }

  update(travel: number, time: number, camPos: THREE.Vector3, baseY: number, focus: THREE.Vector3, tunnel: number) {
    this.sample(travel);
    const a = this.atmo;
    this.sunDir.set(SUN_AZIMUTH.x, Math.tan(a.elev), SUN_AZIMUTH.y).normalize();
    // keep the key light high enough to reach into the valley
    this.shadowDir.set(SUN_AZIMUTH.x * 0.9 + 0.25, Math.max(Math.tan(a.elev) * 1.6, 0.52), SUN_AZIMUTH.y * 0.55).normalize();

    this.sun.color.copy(a.sun);
    this.sun.intensity = a.sunI * (1 - tunnel);
    this.hemi.color.copy(a.hemiSky);
    this.hemi.groundColor.copy(a.hemiGround);
    this.hemi.intensity = a.hemiI;
    if (tunnel > 0) {
      // sodium lamps inside the tunnel
      this.hemi.color.lerp(TUNNEL_LIGHT, tunnel);
      this.hemi.groundColor.lerp(TUNNEL_BOUNCE, tunnel);
      this.hemi.intensity = lerp(a.hemiI, 2.4, tunnel);
    }

    const texel = (this.shadowHalf * 2) / this.sun.shadow.mapSize.x;
    const tx = Math.round(focus.x / texel) * texel;
    const tz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(tx, focus.y, tz);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.shadowDir, 120);

    const u = this.skyMat.uniforms;
    u.uSunColor.value.copy(a.sun);
    u.uZenith.value.copy(a.zenith);
    u.uMid.value.copy(a.mid);
    u.uHorizon.value.copy(a.horizon);
    u.uCloud.value = a.cloud;
    u.uTime.value = time;
    this.sky.position.copy(camPos);

    for (const m of this.mountains) {
      const mu = (m.material as THREE.ShaderMaterial).uniforms;
      mu.uTravel.value = travel;
      mu.uSunColor.value.copy(a.sun).multiplyScalar(Math.min(1.2, a.sunI / 4));
      mu.uFog.value.copy(a.fog);
      mu.uSkyAmb.value.copy(a.hemiSky).multiplyScalar(0.55);
      mu.uHorizon.value.copy(a.horizon);
      m.position.set(camPos.x, baseY - 45, camPos.z);
      // simple occlusion culling: distant scenery is invisible from inside the tunnel
      m.visible = tunnel < 0.98;
    }

    const key = `${Math.round(a.elev * 50)}|${Math.round(a.horizon.r * 12)}|${Math.round(a.zenith.b * 14)}|${Math.round(a.cloud * 8)}`;
    if (key !== this.envKey) {
      this.envKey = key;
      const prevPos = this.sky.position.clone();
      this.sky.position.set(0, 0, 0);
      const rt = this.pmrem.fromScene(this.envScene, 0.015, 0.1, 500);
      this.sky.position.copy(prevPos);
      this.envRT?.dispose();
      this.envRT = rt;
      this.envMap = rt.texture;
      this.scene.environment = rt.texture;
    }
  }
}

function clone(a: Atmosphere): Atmosphere {
  return { ...a, sun: a.sun.clone(), zenith: a.zenith.clone(), mid: a.mid.clone(), horizon: a.horizon.clone(), hemiSky: a.hemiSky.clone(), hemiGround: a.hemiGround.clone(), fog: a.fog.clone() };
}
