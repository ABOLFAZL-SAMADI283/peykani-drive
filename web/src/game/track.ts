/**
 * Endless procedural road. Everything is a deterministic function of the
 * distance `s` along the road, so the world never ends and never needs to be
 * stored: samples are integrated lazily and pruned behind the car.
 */
import { clamp, hash, lerp, noise1, smooth } from './math';

export const DS = 3;
export const BLOCK = 420;
export const ROAD_HALF = 5.0;

export type BlockType = 'forest' | 'cliff' | 'village' | 'bridge' | 'tunnel' | 'pines' | 'meadow' | 'autumn';

export interface Sample {
  s: number;
  x: number;
  z: number;
  h: number; // heading
  y: number;
  k: number; // curvature
}

export interface Profile {
  wl: number; // -1 drop .. 0 flat .. 1 mountain (left)
  wr: number;
  bridge: number;
  tunnel: boolean;
  type: BlockType;
  rock: number; // rock wall height
  depth: number; // river depth below road
  flatL: number;
  flatR: number;
}

export const TUNNEL_START = 141;
export const TUNNEL_END = 291;
export const BRIDGE_START = 171;
export const BRIDGE_END = 249;

const typeCache: BlockType[] = [];
const sideCache: number[] = [];

export function blockType(i: number): BlockType {
  if (i <= 0) return 'forest';
  if (typeCache[i]) return typeCache[i];
  const fixed: BlockType[] = ['forest', 'cliff', 'bridge', 'village', 'pines', 'tunnel', 'autumn', 'meadow'];
  let t: BlockType;
  if (i < fixed.length) t = fixed[i];
  else {
    const pool: BlockType[] = ['forest', 'cliff', 'village', 'bridge', 'tunnel', 'pines', 'meadow', 'autumn'];
    const prev = blockType(i - 1);
    let n = Math.floor(hash(i * 911) * pool.length);
    t = pool[n];
    const special = (b: BlockType) => b === 'bridge' || b === 'tunnel';
    while (t === prev || (special(t) && special(prev))) {
      n = (n + 1) % pool.length;
      t = pool[n];
    }
  }
  typeCache[i] = t;
  return t;
}

/** +1: mountain on the right before the block centre */
function sideBefore(i: number): number {
  if (i <= 0) return -1;
  if (sideCache[i] !== undefined) return sideCache[i];
  let start = i;
  while (start > 0 && sideCache[start] === undefined) start--;
  let side = sideCache[start] ?? -1;
  for (let j = start; j < i; j++) {
    const t = blockType(j);
    if (t === 'bridge' || t === 'tunnel') side = -side;
    sideCache[j + 1] = side;
  }
  return sideCache[i] ?? side;
}

function basic(i: number, side: number, type: BlockType) {
  let wl = side < 0 ? 1 : -1;
  let wr = side > 0 ? 1 : -1;
  let flatL = 0;
  let flatR = 0;
  if (type === 'village') {
    if (wl < 0) {
      wl = 0;
      flatL = 1;
    } else {
      wr = 0;
      flatR = 1;
    }
  } else if (type === 'meadow') {
    if (wl > 0) {
      wl = 0.3;
      wr = -0.15;
    } else {
      wr = 0.3;
      wl = -0.15;
    }
  }
  let rock = 5 + hash(i * 37) * 6;
  if (type === 'cliff') rock = 15 + hash(i * 37) * 8;
  if (type === 'meadow') rock = 4;
  return { wl, wr, flatL, flatR, rock, depth: 7.5 + hash(i * 51) * 3.5 };
}

export function profileAt(s: number): Profile {
  const i = Math.floor(s / BLOCK);
  const local = s - i * BLOCK;
  const type = blockType(i);
  const flips = type === 'bridge' || type === 'tunnel';
  const before = sideBefore(Math.max(0, i));
  const side = flips && local > BLOCK / 2 ? -before : before;
  let p = basic(i, side, type);

  // blend with neighbour blocks at the boundaries
  const M = 50;
  if (local < M && i > 0) {
    const pt = blockType(i - 1);
    const pflip = pt === 'bridge' || pt === 'tunnel';
    const q = basic(i - 1, pflip ? -sideBefore(i - 1) : sideBefore(i - 1), pt);
    const t = smooth(-M, M, local);
    p = mix(q, p, t);
  } else if (local > BLOCK - M) {
    const nt = blockType(i + 1);
    const q = basic(i + 1, sideBefore(i + 1), nt);
    const t = smooth(BLOCK - M, BLOCK + M, local);
    p = mix(p, q, t);
  }

  let bridge = 0;
  let tunnel = false;
  if (type === 'tunnel') {
    const t = smooth(TUNNEL_START - 70, TUNNEL_START - 6, local) * (1 - smooth(TUNNEL_END + 6, TUNNEL_END + 70, local));
    p.wl = lerp(p.wl, 1, t);
    p.wr = lerp(p.wr, 1, t);
    p.rock = lerp(p.rock, 13, t);
    tunnel = local >= TUNNEL_START && local <= TUNNEL_END;
  } else if (type === 'bridge') {
    const t = smooth(BRIDGE_START - 55, BRIDGE_START - 2, local) * (1 - smooth(BRIDGE_END + 2, BRIDGE_END + 55, local));
    p.wl = lerp(p.wl, -1, t);
    p.wr = lerp(p.wr, -1, t);
    bridge = smooth(BRIDGE_START - 8, BRIDGE_START + 3, local) * (1 - smooth(BRIDGE_END - 3, BRIDGE_END + 8, local));
  }
  return { ...p, bridge, tunnel, type };
}

function mix(a: ReturnType<typeof basic>, b: ReturnType<typeof basic>, t: number) {
  return {
    wl: lerp(a.wl, b.wl, t),
    wr: lerp(a.wr, b.wr, t),
    flatL: lerp(a.flatL, b.flatL, t),
    flatR: lerp(a.flatR, b.flatR, t),
    rock: lerp(a.rock, b.rock, t),
    depth: lerp(a.depth, b.depth, t),
  };
}

function headingAt(s: number): number {
  const ramp = smooth(40, 200, s);
  return ramp * (0.62 * noise1(s / 230, 3) + 0.3 * noise1(s / 105, 7) + 0.12 * noise1(s / 62, 11));
}

function elevationAt(s: number): number {
  return 7 * noise1(s / 420, 21) + 2.2 * noise1(s / 160, 23);
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  h: number;
  k: number;
  grade: number;
}

export class Track {
  private samples: Sample[] = [];
  private first = 0; // index of samples[0]

  constructor() {
    const startIdx = -100;
    this.first = startIdx;
    this.samples.push({ s: startIdx * DS, x: 0, z: startIdx * DS, h: 0, y: elevationAt(startIdx * DS), k: 0 });
    this.ensure(600);
  }

  ensure(s: number) {
    let last = this.samples[this.samples.length - 1];
    while (last.s < s + DS * 2) {
      const ns = last.s + DS;
      const h = headingAt(ns);
      const mh = (last.h + h) / 2;
      const next: Sample = {
        s: ns,
        x: last.x + Math.sin(mh) * DS,
        z: last.z + Math.cos(mh) * DS,
        h,
        y: elevationAt(ns),
        k: (headingAt(ns + 1.5) - headingAt(ns - 1.5)) / 3,
      };
      this.samples.push(next);
      last = next;
    }
  }

  prune(s: number) {
    const idx = Math.floor(s / DS) - this.first;
    if (idx > 400) {
      this.samples.splice(0, idx - 100);
      this.first += idx - 100;
    }
  }

  get minS() {
    return (this.first + 1) * DS;
  }

  pose(s: number, out: Pose): Pose {
    this.ensure(s);
    const fi = clamp(s / DS - this.first, 0, this.samples.length - 2);
    const i = Math.floor(fi);
    const t = fi - i;
    const a = this.samples[i];
    const b = this.samples[i + 1];
    out.x = lerp(a.x, b.x, t);
    out.z = lerp(a.z, b.z, t);
    out.y = lerp(a.y, b.y, t);
    out.h = lerp(a.h, b.h, t);
    out.k = lerp(a.k, b.k, t);
    out.grade = (b.y - a.y) / DS;
    return out;
  }
}

export const newPose = (): Pose => ({ x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 });

/** Compress lateral offsets on the inside of bends so terrain never folds over itself. */
export function compress(u: number, side: number, k: number): number {
  if (side * k >= 0 || Math.abs(k) < 1e-5) return u;
  const R = 1 / Math.abs(k);
  const a = 0.5 * R;
  if (u <= a) return u;
  const b = 0.4 * R;
  return a + b * (1 - Math.exp(-(u - a) / b));
}

export function lateralLimit(p: Profile, side: number): number {
  if (p.tunnel) return 5.3;
  if (p.bridge > 0.5) return 4.45;
  const w = side > 0 ? p.wr : p.wl;
  const flat = side > 0 ? p.flatR : p.flatL;
  if (w < -0.25) return 4.85;
  return 5.9 + flat * 4;
}
