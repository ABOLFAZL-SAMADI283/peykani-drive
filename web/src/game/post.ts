/**
 * Custom HDR pipeline:
 *  scene → [SSAO · volumetric fog · camera motion blur] → bloom mip chain
 *        → ACES filmic tone mapping · colour grade · vignette
 */
import * as THREE from 'three';
import type { Level } from './settings';

const vert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const sceneFrag = /* glsl */ `
precision highp float;
uniform sampler2D tColor, tDepth, uNoise;
uniform mat4 uProj, uInvProj, uCamWorld, uPrevViewProj;
uniform vec3 uCamPos, uSunDir, uSunColor, uFogColor;
uniform float uFogDensity, uFogBase, uTime, uBlur, uTunnel, uAspect;
uniform vec2 uOffset;
varying vec2 vUv;

vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  float depth = texture2D(tDepth, vUv).x;
  vec3 P = viewPos(vUv);
  vec3 world = (uCamWorld * vec4(P, 1.0)).xyz;
  float dist = length(P);
  float jitter = ign(gl_FragCoord.xy);
  vec3 col = texture2D(tColor, vUv).rgb;

#if BLUR_SAMPLES > 0
  if (uBlur > 0.001) {
    vec4 prev = uPrevViewProj * vec4(world, 1.0);
    vec2 vel = (vUv - (prev.xy / prev.w * 0.5 + 0.5)) * uBlur * smoothstep(7.5, 18.0, dist);
    float len = length(vel);
    if (len > 0.0006) {
      vel *= min(len, 0.045) / len;
      vec3 acc = col;
      for (int i = 0; i < BLUR_SAMPLES; i++) {
        float t = (float(i) + jitter) / float(BLUR_SAMPLES) - 0.5;
        acc += texture2D(tColor, clamp(vUv + vel * t, 0.001, 0.999)).rgb;
      }
      col = acc / float(BLUR_SAMPLES + 1);
    }
  }
#endif

#if AO_SAMPLES > 0
  if (depth < 1.0 && dist < 70.0) {
    vec3 N = normalize(cross(dFdx(P), dFdy(P)));
    float radius = 0.75;
    vec2 scale = vec2(uProj[0][0], uProj[1][1]) * 0.5 * radius / max(-P.z, 0.5);
    scale = min(scale, vec2(0.09));
    float occ = 0.0;
    for (int i = 0; i < AO_SAMPLES; i++) {
      float a = (float(i) + jitter) * 2.39996;
      float r = sqrt((float(i) + 0.6) / float(AO_SAMPLES));
      vec3 S = viewPos(vUv + vec2(cos(a), sin(a)) * r * scale);
      vec3 v = S - P;
      float l2 = dot(v, v);
      occ += max(0.0, dot(N, v) / sqrt(l2 + 1e-4) - 0.12) * (1.0 - smoothstep(radius * radius * 0.6, radius * radius * 3.0, l2));
    }
    occ = clamp(1.0 - occ / float(AO_SAMPLES) * 2.1, 0.25, 1.0);
    col *= mix(occ, 1.0, smoothstep(35.0, 70.0, dist));
  }
#endif

  // ---- volumetric fog: ray march through drifting, height-weighted noise ----
  vec3 ray = world - uCamPos;
  float rayLen = length(ray);
  vec3 dir = ray / max(rayLen, 1e-4);
  bool sky = depth >= 1.0;
  float maxT = sky ? 260.0 : min(rayLen, 420.0);
  float trans = 1.0;
  float prevT = 0.0;
  for (int i = 0; i < FOG_STEPS; i++) {
    float f = (float(i) + 1.0) / float(FOG_STEPS);
    float t = maxT * f * f;
    float seg = t - prevT;
    vec3 p = uCamPos + dir * (prevT + seg * jitter);
    prevT = t;
    vec2 wp = p.xz + uOffset;
    float n1 = texture2D(uNoise, wp * 0.0052 + vec2(uTime * 0.004, p.y * 0.006)).r;
    float n2 = texture2D(uNoise, wp * 0.019 - vec2(uTime * 0.009, p.y * 0.021)).g;
    float h = p.y - uFogBase;
    float heightF = exp(-max(h + 4.0, 0.0) * 0.055) * 1.5 + 0.22 * exp(-max(h, 0.0) * 0.012);
    float banks = 0.25 + 3.2 * smoothstep(0.42, 0.72, n1 * 0.65 + n2 * 0.35);
    float near = smoothstep(6.0, 60.0, t);
    trans *= exp(-uFogDensity * heightF * banks * near * seg);
  }
  float sunAmt = pow(max(dot(dir, uSunDir), 0.0), 7.0);
  vec3 fogCol = uFogColor + uSunColor * (sunAmt * 0.75 + 0.04);
  float fogAmt = (1.0 - trans) * (1.0 - uTunnel * 0.9);
  if (sky) fogAmt *= 1.0 - smoothstep(0.0, 0.22, dir.y);
  col = mix(col, fogCol, clamp(fogAmt, 0.0, sky ? 0.6 : 0.93));
  gl_FragColor = vec4(col, 1.0);
}`;

const brightFrag = /* glsl */ `
uniform sampler2D tMap; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  vec3 c = vec3(0.0);
  for (int x = 0; x < 2; x++) for (int y = 0; y < 2; y++) {
    vec3 s = texture2D(tMap, vUv + (vec2(x, y) - 0.5) * uTexel).rgb;
    float l = max(s.r, max(s.g, s.b));
    c += s * clamp((l - 1.05) / max(l, 1e-4), 0.0, 1.0) * min(1.0, 14.0 / max(l, 1.0));
  }
  gl_FragColor = vec4(c * 0.25, 1.0);
}`;

const downFrag = /* glsl */ `
uniform sampler2D tMap; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb * 4.0;
  c += texture2D(tMap, vUv + uTexel).rgb + texture2D(tMap, vUv - uTexel).rgb;
  c += texture2D(tMap, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture2D(tMap, vUv - vec2(uTexel.x, -uTexel.y)).rgb;
  gl_FragColor = vec4(c / 8.0, 1.0);
}`;

const upFrag = /* glsl */ `
uniform sampler2D tMap; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tMap, vUv + vec2(-uTexel.x * 2.0, 0.0)).rgb + texture2D(tMap, vUv + vec2(uTexel.x * 2.0, 0.0)).rgb;
  c += texture2D(tMap, vUv + vec2(0.0, uTexel.y * 2.0)).rgb + texture2D(tMap, vUv - vec2(0.0, uTexel.y * 2.0)).rgb;
  c += (texture2D(tMap, vUv + uTexel).rgb + texture2D(tMap, vUv - uTexel).rgb
      + texture2D(tMap, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture2D(tMap, vUv - vec2(uTexel.x, -uTexel.y)).rgb) * 2.0;
  gl_FragColor = vec4(c / 12.0, 1.0);
}`;

const finalFrag = /* glsl */ `
uniform sampler2D tScene, tBloom;
uniform float uExposure, uBloom, uTime, uNitro, uSpeed, uFade;
varying vec2 vUv;

// ACES filmic (RRT + ODT fit by Stephen Hill)
vec3 aces(vec3 c) {
  const mat3 inM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 outM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = inM * c;
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
  return clamp(outM * (a / b), 0.0, 1.0);
}

void main() {
  vec2 q = vUv - 0.5;
  float r2 = dot(q, q);
  vec3 col = texture2D(tScene, vUv).rgb;
  if (uNitro > 0.01) {
    float k = uNitro * r2;
    vec3 acc = col;
    for (int i = 1; i < 6; i++) acc += texture2D(tScene, vUv - q * k * 0.028 * float(i)).rgb;
    col = acc / 6.0;
    col.r = mix(col.r, texture2D(tScene, vUv - q * k * 0.035).r, 0.6);
    col.b = mix(col.b, texture2D(tScene, vUv + q * k * 0.035).b, 0.6);
  }
  col += texture2D(tBloom, vUv).rgb * uBloom;
  col = aces(col * uExposure / 0.72);
  // grade: cool shadows, warm highlights, gentle contrast
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += mix(vec3(-0.006, 0.004, 0.02), vec3(0.018, 0.006, -0.014), smoothstep(0.08, 0.75, l));
  col = mix(vec3(l), col, 1.1);
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.16);
  col *= 1.0 - smoothstep(0.12, 0.75, r2 * (1.0 + uSpeed * 0.35)) * 0.55;
  float n = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) / 110.0;
  gl_FragColor = vec4(col * uFade, 1.0);
}`;

export class PostPipeline {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  sceneRT!: THREE.WebGLRenderTarget;
  private hdrRT!: THREE.WebGLRenderTarget;
  private bloom: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  compose: THREE.ShaderMaterial;
  private bright: THREE.ShaderMaterial;
  private down: THREE.ShaderMaterial;
  private upMat: THREE.ShaderMaterial;
  final: THREE.ShaderMaterial;
  private levels = 5;
  private samples = 0;
  private w = 4;
  private h = 4;

  constructor(private renderer: THREE.WebGLRenderer, noise: THREE.Texture) {
    const mat = (frag: string, uniforms: Record<string, THREE.IUniform>, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
      new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, ...extra });
    const u = (v: unknown) => ({ value: v });
    this.compose = mat(sceneFrag, {
      tColor: u(null), tDepth: u(null), uNoise: u(noise), uProj: u(new THREE.Matrix4()), uInvProj: u(new THREE.Matrix4()),
      uCamWorld: u(new THREE.Matrix4()), uPrevViewProj: u(new THREE.Matrix4()), uCamPos: u(new THREE.Vector3()),
      uSunDir: u(new THREE.Vector3(0, 1, 0)), uSunColor: u(new THREE.Color()), uFogColor: u(new THREE.Color()),
      uFogDensity: u(0.006), uFogBase: u(0), uTime: u(0), uBlur: u(0), uTunnel: u(0), uAspect: u(1), uOffset: u(new THREE.Vector2()),
    }, { defines: { FOG_STEPS: 10, AO_SAMPLES: 8, BLUR_SAMPLES: 7 } });
    const texel = () => u(new THREE.Vector2());
    this.bright = mat(brightFrag, { tMap: u(null), uTexel: texel() });
    this.down = mat(downFrag, { tMap: u(null), uTexel: texel() });
    this.upMat = mat(upFrag, { tMap: u(null), uTexel: texel() }, { blending: THREE.AdditiveBlending, transparent: true });
    this.final = mat(finalFrag, {
      tScene: u(null), tBloom: u(null), uExposure: u(1), uBloom: u(0.5), uTime: u(0), uNitro: u(0), uSpeed: u(0), uFade: u(1),
    });
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  setQuality(level: Level) {
    const d = this.compose.defines!;
    d.FOG_STEPS = level === 'ultra' ? 20 : level === 'high' ? 14 : level === 'medium' ? 8 : 5;
    d.AO_SAMPLES = level === 'ultra' ? 14 : level === 'high' ? 10 : level === 'medium' ? 6 : 4;
    d.BLUR_SAMPLES = level === 'ultra' ? 10 : level === 'high' ? 8 : level === 'medium' ? 6 : 4;
    this.compose.needsUpdate = true;
    this.levels = level === 'ultra' ? 6 : level === 'high' ? 5 : level === 'medium' ? 4 : 3;
    this.samples = level === 'high' ? 4 : level === 'medium' ? 2 : 0;
    this.setSize(this.w, this.h, true);
  }

  setSize(w: number, h: number, force = false) {
    w = Math.max(4, Math.round(w));
    h = Math.max(4, Math.round(h));
    if (!force && w === this.w && h === this.h && this.sceneRT) return;
    this.w = w;
    this.h = h;
    this.dispose();
    const rt = (rw: number, rh: number, opts: THREE.RenderTargetOptions = {}) =>
      new THREE.WebGLRenderTarget(Math.max(1, rw), Math.max(1, rh), { type: THREE.HalfFloatType, depthBuffer: false, ...opts });
    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.type = THREE.UnsignedIntType;
    this.sceneRT = rt(w, h, { depthBuffer: true, depthTexture, samples: this.samples });
    this.hdrRT = rt(w, h);
    this.bloom = [];
    this.up = [];
    for (let i = 0; i < this.levels; i++) {
      this.bloom.push(rt(w >> (i + 1), h >> (i + 1)));
      this.up.push(rt(w >> (i + 1), h >> (i + 1)));
    }
  }

  private dispose() {
    this.sceneRT?.depthTexture?.dispose();
    this.sceneRT?.dispose();
    this.hdrRT?.dispose();
    for (const r of [...this.bloom, ...this.up]) r.dispose();
  }

  private pass(m: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  render() {
    const cu = this.compose.uniforms;
    cu.tColor.value = this.sceneRT.texture;
    cu.tDepth.value = this.sceneRT.depthTexture;
    this.pass(this.compose, this.hdrRT);

    let src = this.hdrRT;
    for (let i = 0; i < this.levels; i++) {
      const m = i === 0 ? this.bright : this.down;
      m.uniforms.tMap.value = src.texture;
      m.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this.pass(m, this.bloom[i]);
      src = this.bloom[i];
    }
    const auto = this.renderer.autoClear;
    let acc = this.bloom[this.levels - 1];
    for (let i = this.levels - 2; i >= 0; i--) {
      // copy this level, then add the blurred lower level on top
      this.down.uniforms.tMap.value = this.bloom[i].texture;
      this.down.uniforms.uTexel.value.set(0, 0);
      this.pass(this.down, this.up[i]);
      this.renderer.autoClear = false;
      this.upMat.uniforms.tMap.value = acc.texture;
      this.upMat.uniforms.uTexel.value.set(0.5 / acc.width, 0.5 / acc.height);
      this.pass(this.upMat, this.up[i]);
      this.renderer.autoClear = auto;
      acc = this.up[i];
    }
    this.final.uniforms.tScene.value = this.hdrRT.texture;
    this.final.uniforms.tBloom.value = acc.texture;
    this.final.uniforms.uBloom.value = 0.85 / this.levels;
    this.pass(this.final, null);
  }
}
