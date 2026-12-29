/** Procedural vegetation & rocks. Every species has 3 levels of detail. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm2, rng } from './math';

type Region = 'leaf' | 'pine' | 'bark' | 'grass';
const REGION: Record<Region, [number, number, number, number]> = {
  leaf: [0.004, 0.504, 0.496, 0.996],
  pine: [0.504, 0.504, 0.996, 0.996],
  bark: [0.01, 0.01, 0.49, 0.49],
  grass: [0.504, 0.004, 0.996, 0.496],
};

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  quad(c: THREE.Vector3[], n: THREE.Vector3[], region: Region, shade: number[]) {
    const [u0, v0, u1, v1] = REGION[region];
    const base = this.pos.length / 3;
    const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (let i = 0; i < 4; i++) {
      this.pos.push(c[i].x, c[i].y, c[i].z);
      this.nor.push(n[i].x, n[i].y, n[i].z);
      this.uv.push(uvs[i][0], uvs[i][1]);
      this.col.push(shade[i], shade[i], shade[i]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  card(center: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3, region: Region, normal: THREE.Vector3, shade: number, shadeTop = shade) {
    const p = (sx: number, sy: number) => center.clone().addScaledVector(ax, sx).addScaledVector(ay, sy);
    this.quad([p(-0.5, -0.5), p(0.5, -0.5), p(0.5, 0.5), p(-0.5, 0.5)], [normal, normal, normal, normal], region, [shade, shade, shadeTop, shadeTop]);
  }

  trunk(r0: number, r1: number, height: number, sides: number, from = new THREE.Vector3(), to?: THREE.Vector3) {
    const end = to ?? new THREE.Vector3(0, height, 0);
    const axis = end.clone().sub(from).normalize();
    const side = new THREE.Vector3(1, 0, 0).cross(axis).lengthSq() < 0.01 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    const a = side.cross(axis).normalize();
    const b = axis.clone().cross(a).normalize();
    for (let i = 0; i < sides; i++) {
      const c: THREE.Vector3[] = [];
      const n: THREE.Vector3[] = [];
      for (const [k, top] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const t = ((i + k) / sides) * Math.PI * 2;
        const dir = a.clone().multiplyScalar(Math.cos(t)).addScaledVector(b, Math.sin(t));
        c.push((top ? end : from).clone().addScaledVector(dir, top ? r1 : r0));
        n.push(dir);
      }
      this.quad(c, n, 'bark', [0.55, 0.55, 0.95, 0.95]);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

interface Crown {
  h: number;
  cy: number;
  rx: number;
  ry: number;
  trunk: number;
}

function broadleaf(seed: number, c: Crown, lod: number) {
  const b = new Builder();
  const r = rng(seed);
  if (lod === 2) {
    b.trunk(c.trunk, c.trunk * 0.7, c.cy, 3);
    for (let i = 0; i < 2; i++) {
      const a = (i * Math.PI) / 2 + 0.3;
      b.card(V(0, c.cy, 0), V(Math.cos(a) * c.rx * 2.35, 0, Math.sin(a) * c.rx * 2.35), V(0, c.ry * 2.4, 0), 'leaf', V(0, 0.8, 0.4).normalize(), 0.55, 1);
    }
    b.card(V(0, c.cy, 0), V(c.rx * 2, 0, 0), V(0, 0, c.rx * 2), 'leaf', V(0, 1, 0), 0.9);
    return b.build();
  }
  b.trunk(c.trunk, c.trunk * 0.55, c.cy, lod ? 5 : 8);
  if (!lod) {
    for (let i = 0; i < 4; i++) {
      const a = r() * Math.PI * 2;
      const y = c.cy * (0.55 + r() * 0.3);
      b.trunk(c.trunk * 0.4, c.trunk * 0.14, 0, 4, V(0, y, 0), V(Math.cos(a) * c.rx * 0.7, y + c.ry * 0.55, Math.sin(a) * c.rx * 0.7));
    }
  }
  const n = lod ? 15 : 48;
  const size = lod ? c.rx * 1.25 : c.rx * 0.8;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const yy = 1 - 2 * ((i + 0.5) / n);
    const rad = Math.sqrt(Math.max(0, 1 - yy * yy));
    const phi = i * 2.39996 + seed;
    const k = 0.45 + 0.5 * r();
    const out = V(Math.cos(phi) * rad, yy, Math.sin(phi) * rad);
    const p = V(out.x * c.rx * k, c.cy + out.y * c.ry * k, out.z * c.rx * k);
    const normal = out.clone().add(V(0, 0.55, 0)).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), out.clone().add(V(r() - 0.5, r() * 0.8, r() - 0.5)).normalize());
    q.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), r() * 6.28 + t));
    const s = size * (0.8 + r() * 0.45);
    const shade = Math.min(1.12, 0.2 + 0.45 * k + 0.5 * (yy * 0.5 + 0.5));
    b.card(p, V(s, 0, 0).applyQuaternion(q), V(0, s, 0).applyQuaternion(q), 'leaf', normal, shade);
  }
  return b.build();
}

function conifer(seed: number, h: number, radius: number, lod: number) {
  const b = new Builder();
  const r = rng(seed);
  if (lod === 2) {
    b.trunk(0.16, 0.05, h * 0.4, 3);
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      // pine texture rotated: stem at the bottom, tip up
      const x = V(Math.cos(a) * radius * 2.3, 0, Math.sin(a) * radius * 2.3);
      const y = V(0, h * 0.95, 0);
      const c = V(0, h * 0.57, 0);
      const p = (sx: number, sy: number) => c.clone().addScaledVector(x, sx).addScaledVector(y, sy);
      const n = V(0, 0.75, 0.5).normalize();
      b.quad([p(-0.5, -0.5), p(-0.5, 0.5), p(0.5, 0.5), p(0.5, -0.5)], [n, n, n, n], 'pine', [0.55, 1, 1, 0.55]);
    }
    return b.build();
  }
  b.trunk(0.2, 0.03, h * 0.96, lod ? 4 : 7);
  const tiers = lod ? 6 : 12;
  const per = lod ? 4 : 6;
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1);
    const y = h * (0.17 + 0.76 * k);
    const len = radius * (1 - k * 0.82) * (0.85 + r() * 0.3) * (lod ? 1.35 : 1.2);
    for (let i = 0; i < per; i++) {
      const a = (i / per) * Math.PI * 2 + t * 0.77 + r() * 0.4;
      const dir = V(Math.cos(a), -0.28 - r() * 0.2, Math.sin(a)).normalize();
      const side = V(-Math.sin(a), 0.14 * (r() - 0.5), Math.cos(a)).normalize();
      const c = V(0, y, 0).addScaledVector(dir, len * 0.5);
      const normal = V(Math.cos(a) * 0.55, 0.85, Math.sin(a) * 0.55).normalize();
      b.card(c, dir.clone().multiplyScalar(len), side.multiplyScalar(len * (lod ? 1.15 : 0.95)), 'pine', normal, 0.55 + 0.45 * k);
    }
  }
  for (let i = 0; i < 2; i++) {
    const a = i * 1.57;
    const x = V(Math.cos(a) * radius * 0.55, 0, Math.sin(a) * radius * 0.55);
    const c = V(0, h * 0.95, 0);
    const y = V(0, h * 0.2, 0);
    const p = (sx: number, sy: number) => c.clone().addScaledVector(x, sx).addScaledVector(y, sy);
    const n = V(0, 1, 0);
    b.quad([p(-0.5, -0.5), p(-0.5, 0.5), p(0.5, 0.5), p(0.5, -0.5)], [n, n, n, n], 'pine', [0.8, 1, 1, 0.8]);
  }
  return b.build();
}

function bush(seed: number, lod: number) {
  const b = new Builder();
  const r = rng(seed);
  const n = lod === 0 ? 11 : lod === 1 ? 5 : 3;
  for (let i = 0; i < n; i++) {
    const a = r() * 6.28;
    const out = V(Math.cos(a), 0.5 + r(), Math.sin(a)).normalize();
    const p = V(Math.cos(a) * 0.55 * r(), 0.35 + r() * 0.55, Math.sin(a) * 0.55 * r());
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), V(Math.cos(a), r() * 0.8, Math.sin(a)).normalize());
    const s = lod === 0 ? 1.15 : lod === 1 ? 1.6 : 2;
    b.card(p, V(s, 0, 0).applyQuaternion(q), V(0, s, 0).applyQuaternion(q), 'leaf', out, 0.6 + r() * 0.4);
  }
  return b.build();
}

function grassTuft() {
  const b = new Builder();
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    b.card(V(0, 0.36, 0), V(Math.cos(a) * 1.1, 0, Math.sin(a) * 1.1), V(0, 0.75, 0), 'grass', V(0, 1, 0), 0.3, 1.05);
  }
  return b.build();
}

export function rockGeometry(seed: number, detail: number) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const v = V(p.getX(i), p.getY(i), p.getZ(i));
    const d = 1 + 0.75 * fbm2(v.x * 1.7 + seed * 3.1, v.y * 1.7 + v.z * 1.3, 3);
    v.multiplyScalar(d);
    v.y *= 0.72;
    p.setXYZ(i, v.x, v.y + 0.25, v.z);
    const ao = Math.min(1, 0.45 + Math.max(0, v.y + 0.45) * 0.65);
    col.fill(ao, i * 3, i * 3 + 3);
    uv.setXY(i, uv.getX(i) * 2, uv.getY(i));
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export type SpeciesName = 'beech' | 'oak' | 'pine' | 'cypress' | 'bush' | 'grass' | 'rock';

export function buildVegetation(): Record<SpeciesName, THREE.BufferGeometry[]> {
  const lods = (fn: (lod: number) => THREE.BufferGeometry) => [fn(0), fn(1), fn(2)];
  const grass = grassTuft();
  const rock = rockGeometry(1, 2);
  return {
    beech: lods((l) => broadleaf(11, { h: 8, cy: 5.3, rx: 2.9, ry: 2.9, trunk: 0.24 }, l)),
    oak: lods((l) => broadleaf(29, { h: 11, cy: 7.2, rx: 3.9, ry: 3.3, trunk: 0.36 }, l)),
    pine: lods((l) => conifer(43, 10.5, 2.7, l)),
    cypress: lods((l) => conifer(57, 12, 1.5, l)),
    bush: lods((l) => bush(71, l)),
    grass: [grass, grass, grass],
    rock: [rock, rock, mergeGeometries([rockGeometry(1, 0)])!],
  };
}
