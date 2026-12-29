/** Surface shaders: procedural noise, wet asphalt, terrain variation, water, foliage. */
import * as THREE from 'three';
import type { Assets } from './assets';

export interface SharedUniforms {
  uTime: { value: number };
  uNoise: { value: THREE.Texture };
  uWet: { value: number };
  uReflTex: { value: THREE.Texture | null };
  uReflMat: { value: THREE.Matrix4 };
  uReflAmt: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
}

export function sharedUniforms(noise: THREE.Texture): SharedUniforms {
  return {
    uTime: { value: 0 },
    uNoise: { value: noise },
    uWet: { value: 0.5 },
    uReflTex: { value: null },
    uReflMat: { value: new THREE.Matrix4() },
    uReflAmt: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 0.6, 0.3) },
  };
}

const worldVarying = (shader: THREE.WebGLProgramParametersWithUniforms) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
    .replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 wp4 = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        wp4 = instanceMatrix * wp4;
      #endif
      vWP = (modelMatrix * wp4).xyz;`,
    );
};

export function roadMaterial(a: Assets, U: SharedUniforms) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, envMapIntensity: 1 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, { uAsphalt: { value: a.asphalt } });
    worldVarying(sh);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRoad; attribute float aFlag; varying vec2 vR; varying float vFlag;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = aRoad; vFlag = aFlag;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uAsphalt, uNoise, uReflTex;
        uniform float uWet, uReflAmt, uTime;
        uniform mat4 uReflMat;
        varying vec2 vR; varying float vFlag; varying vec3 vWP;
        float gWet; float gPaint; float gGrain;
        float lineAA(float d, float halfW) { float fw = fwidth(d) + 1e-4; return 1.0 - smoothstep(halfW - fw, halfW + fw, abs(d)); }`,
      )
      .replace(
        '#include <map_fragment>',
        `float u = vR.x; float s = vR.y; float au = abs(u);
        vec3 tex = texture2D(uAsphalt, vec2(u, s) / 4.0).rgb;
        vec3 tex2 = texture2D(uAsphalt, vec2(s, u) / 15.3).rgb;
        vec4 nBig = texture2D(uNoise, vec2(u, s) / 64.0);
        vec4 nMid = texture2D(uNoise, vec2(u * 1.7, s) / 16.0);
        vec4 nFine = texture2D(uNoise, vec2(u, s) / 2.0);
        gGrain = tex.r;
        vec3 col = tex * mix(0.62, 1.05, tex2.r * 1.5) * 0.75;
        col *= 0.78 + 0.44 * nBig.r;
        // repair patches
        float cell = floor(s / 16.0);
        float h = fract(sin(cell * 91.17) * 4375.54);
        float patchM = step(0.62, h) * step(abs(u - (h * 10.0 - 8.0)), 1.1) * step(abs(fract(s / 16.0) - 0.5), 0.12 + h * 0.15);
        col *= 1.0 - patchM * 0.38;
        // cracks
        float crack = 1.0 - smoothstep(0.0, 0.018, abs(nMid.g - 0.5));
        col *= 1.0 - crack * step(0.58, nBig.g) * 0.6;
        // tyre tracks
        float lane = abs(au - 2.5);
        float ruts = exp(-pow((lane - 0.85) * 2.6, 2.0));
        col *= 1.0 - ruts * 0.17;
        // markings
        float wear = smoothstep(0.24, 0.5, nMid.r * 0.6 + nFine.g * 0.5);
        float edge = lineAA(au - 4.62, 0.085);
        float dashZone = step(0.5, fract(s / 512.0 + 0.13));
        float dash = step(fract(s / 9.0), 0.45);
        float centre = mix(lineAA(au - 0.15, 0.065), lineAA(u, 0.08) * dash, dashZone);
        vec3 paintCol = mix(mix(vec3(0.72, 0.47, 0.06), vec3(0.72), dashZone), vec3(0.74), step(0.5, edge));
        gPaint = max(edge, centre) * wear;
        col = mix(col, paintCol, gPaint * 0.92);
        // gravel shoulder
        float shoulder = smoothstep(4.95, 5.25, au + (nMid.b - 0.5) * 0.7) * (1.0 - step(0.5, vFlag));
        vec3 gravel = vec3(0.16, 0.13, 0.095) * (0.35 + 1.5 * nFine.r) * (0.5 + tex.r * 1.6);
        col = mix(col, gravel, shoulder);
        // wet patches
        vec4 nWet = texture2D(uNoise, vec2(u * 1.3, s * 0.5) / 32.0);
        float wn = nBig.a * 0.55 + nWet.a * 0.45 + ruts * 0.055 + smoothstep(3.6, 5.0, au) * 0.04;
        float thr = mix(0.74, 0.36, uWet);
        gWet = smoothstep(thr - 0.03, thr + 0.15, wn) * (1.0 - shoulder * 0.7) * step(0.02, uWet);
        col *= mix(1.0, 0.5, gWet);
        // ambient occlusion towards the verges
        col *= 1.0 - smoothstep(5.6, 6.4, au) * 0.45;
        diffuseColor.rgb = col;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = mix(clamp(0.96 - gGrain * 0.45 - gPaint * 0.2, 0.55, 0.95), 0.085, gWet);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uReflAmt > 0.001) {
          vec4 rc = uReflMat * vec4(vWP, 1.0);
          vec2 ruv = rc.xy / rc.w;
          vec2 dist = (texture2D(uNoise, vR / 3.0 + uTime * 0.02).rg - 0.5) * mix(0.05, 0.008, gWet) + (gGrain - 0.3) * 0.012;
          ruv += dist;
          vec3 refl = vec3(0.0);
          float blur = mix(0.012, 0.0016, gWet);
          refl += texture2D(uReflTex, ruv).rgb * 0.4;
          refl += texture2D(uReflTex, ruv + vec2(0.0, blur)).rgb * 0.2;
          refl += texture2D(uReflTex, ruv - vec2(0.0, blur)).rgb * 0.2;
          refl += texture2D(uReflTex, ruv + vec2(blur * 0.6, blur * 2.2)).rgb * 0.2;
          vec3 V = normalize(cameraPosition - vWP);
          float fres = 0.07 + 0.93 * pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
          float amt = uReflAmt * (gWet * 0.96 + 0.05 * step(0.02, uWet));
          outgoingLight = mix(outgoingLight, refl, clamp(fres * amt * 1.25, 0.0, 0.92));
        }
        #include <opaque_fragment>`,
      );
  };
  return m;
}

export function terrainMaterial(a: Assets, U: SharedUniforms) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, envMapIntensity: 0.55 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, { uGround: { value: a.ground }, uRock: { value: a.rock } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aW; attribute vec4 aInfo; varying vec3 vW; varying vec4 vInfo; varying vec3 vN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = aW; vInfo = aInfo; vN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uGround, uRock, uNoise; uniform float uWet;
        varying vec3 vW; varying vec4 vInfo; varying vec3 vN;
        float gRock;`,
      )
      .replace(
        '#include <map_fragment>',
        `vec3 N = normalize(vN);
        vec4 n1 = texture2D(uNoise, vW.xz / 64.0);
        vec4 n2 = texture2D(uNoise, vW.xz / 16.0 + 0.37);
        vec3 g = texture2D(uGround, vW.xz / 5.333).rgb;
        vec3 g2 = texture2D(uGround, vW.zx / 21.333).rgb;
        vec3 grass = mix(g, g2, 0.45) * 1.15;
        grass *= mix(vec3(0.72, 0.9, 0.6), vec3(1.28, 1.12, 0.68), smoothstep(0.32, 0.7, n1.r));
        grass = mix(grass, grass * vec3(1.55, 0.9, 0.45), vInfo.w * smoothstep(0.3, 0.65, n2.g));
        // distant canopy variation
        float canopy = smoothstep(0.45, 0.6, texture2D(uNoise, vW.xz / 8.0).b);
        grass *= mix(1.0, 0.45 + canopy * 0.75, vInfo.z);
        vec3 bw = abs(N); bw /= (bw.x + bw.y + bw.z);
        vec3 rk = texture2D(uRock, vec2(vW.z, vW.y) / 8.0).rgb * bw.x
                + texture2D(uRock, vec2(vW.x, vW.z) / 8.0).rgb * bw.y
                + texture2D(uRock, vec2(vW.x, vW.y) / 8.0).rgb * bw.z;
        rk *= texture2D(uRock, vec2(vW.x + vW.z, vW.y) / 32.0).rgb * 1.5 + 0.35;
        rk *= 0.75 + 0.5 * n1.g;
        float strata = texture2D(uNoise, vec2((vW.x + vW.z) / 96.0, vW.y / 9.0)).r;
        rk *= 0.55 + smoothstep(0.3, 0.68, strata) * 0.95;
        float steep = 1.0 - smoothstep(0.55, 0.8, N.y + (n2.r - 0.5) * 0.45);
        gRock = clamp(max(steep, vInfo.x) , 0.0, 1.0);
        // moss on rock ledges
        float moss = smoothstep(0.38, 0.62, n2.a + (N.y - 0.45) * 0.6);
        rk = mix(rk, rk * 0.35 + grass * vec3(0.55, 0.7, 0.35), moss * 0.8);
        vec3 col = mix(grass, rk, gRock);
        // dirt verge
        float dirt = vInfo.y * smoothstep(0.25, 0.7, n2.b + vInfo.y * 0.25);
        col = mix(col, vec3(0.13, 0.095, 0.062) * (0.5 + g.g * 3.0), dirt);
        diffuseColor.rgb = col;
        diffuseColor.rgb *= vColor.r;`,
      )
      .replace('#include <color_fragment>', '')
      .replace(
        '#include <normal_fragment_maps>',
        `if (gRock > 0.05) {
          // bump from rock luminance and noise breaks up flat cliff faces
          float hgt = (dot(texture2D(uRock, vec2(vW.x + vW.z, vW.y) / 5.0).rgb, vec3(0.33)) * 1.1
                    + texture2D(uNoise, vec2(vW.x + vW.z, vW.y * 1.7) / 11.0).g * 2.4) * gRock;
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 grad = sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2);
          normal = normalize(abs(det) * normal - grad);
        }`,
      )
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(0.96, 0.6, gRock * uWet);`);
  };
  m.vertexColors = true;
  return m;
}

export function waterMaterial(U: SharedUniforms) {
  const m = new THREE.MeshStandardMaterial({ color: 0x14655f, roughness: 0.14, metalness: 0.25, envMapIntensity: 0.9, emissive: 0x06201f });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRoad; varying vec2 vR;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = aRoad;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uNoise; uniform float uTime; varying vec2 vR; float gFoam;')
      .replace(
        '#include <map_fragment>',
        `vec2 flow = vec2(vR.x, vR.y - uTime * 5.0);
        float f = texture2D(uNoise, flow * vec2(1.0 / 16.0, 1.0 / 32.0)).r * texture2D(uNoise, (flow + vec2(uTime)) / vec2(8.0, 16.0)).g;
        gFoam = smoothstep(0.22, 0.36, f);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.86, 0.88), gFoam);`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.8, gFoam);')
      .replace(
        '#include <normal_fragment_maps>',
        `vec2 w1 = texture2D(uNoise, vec2(vR.x, vR.y - uTime * 4.0) / 8.0).rg - 0.5;
        vec2 w2 = texture2D(uNoise, vec2(vR.x + uTime, vR.y - uTime * 6.0) / 4.0).ba - 0.5;
        vec2 w = (w1 + w2) * 0.22;
        normal = normalize(normal + (viewMatrix * vec4(w.x, 0.0, w.y, 0.0)).xyz);`,
      );
  };
  return m;
}

export function foliageMaterial(a: Assets, U: SharedUniforms) {
  const m = new THREE.MeshStandardMaterial({
    map: a.foliage,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0,
    envMapIntensity: 0.55,
  });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    worldVarying(sh);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.23;
          float amp = smoothstep(0.3, 9.0, position.y);
          transformed.x += sin(uTime * 1.5 + ph + position.y * 0.4) * 0.11 * amp;
          transformed.z += sin(uTime * 1.1 + ph * 1.7 + position.x) * 0.08 * amp;
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir, uSunColor; varying vec3 vWP;')
      .replace(
        '#include <alphatest_fragment>',
        `{ vec2 px = vMapUv * 1024.0; vec2 dx = dFdx(px), dy = dFdy(px);
          diffuseColor.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)))) * 0.28; }
        #include <alphatest_fragment>`,
      )
      // keep the soft, outward facing normals on both faces of a card
      .replace('#include <normal_fragment_maps>', 'normal = normalize(vNormal);')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float back = pow(max(dot(normalize(vWP - cameraPosition), uSunDir), 0.0), 3.0);
        totalEmissiveRadiance += diffuseColor.rgb * uSunColor * (0.12 + back * 0.95);`,
      );
  };
  return m;
}
