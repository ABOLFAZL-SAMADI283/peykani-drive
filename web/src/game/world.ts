/**
 * Endless world: a ring of pooled 60 m chunks. Buffers and instanced meshes are
 * allocated once and rewritten as the car advances, so memory stays flat.
 */
import * as THREE from 'three';
import type { Assets } from './assets';
import { clamp, fbm2, hash, lerp, rng, smooth } from './math';
import { foliageMaterial, roadMaterial, terrainMaterial, waterMaterial, type SharedUniforms } from './materials';
import { SIGNS, signMaterial } from './signs';
import { buildStructures, type StructureKit } from './structures';
import {
  BLOCK, BRIDGE_END, BRIDGE_START, TUNNEL_END, TUNNEL_START,
  blockType, compress, newPose, profileAt, type Pose, type Profile, type Track,
} from './track';
import { buildVegetation, type SpeciesName } from './vegetation';

export const CHUNK = 60;
const ROWS = 21;
const STEP = CHUNK / (ROWS - 1);

const U = [0, 3, 5.6, 6.4, 7, 8, 9.5, 11, 13, 17, 22, 30, 40, 52, 68, 90];
const NU = U.length;
const TCOLS = NU * 2 - 1;
const NOISE_AMP = [0, 0, 0, 0, 0.08, 0.25, 0.7, 1.1, 1.2, 1.8, 1.6, 3, 6, 9, 13, 16];
const ROAD_U = [-6.4, -5.15, -4.62, -2.5, 0, 2.5, 4.62, 5.15, 6.4];

export const crown = (d: number) => 0.07 * (1 - Math.min(1, (d * d) / 41)) - (Math.abs(d) > 6 ? 0.04 : 0);

function baseHeights(H: number, D: number) {
  return {
    mountain: [-0.15, -0.15, -0.1, -0.06, -0.3, 0.25, H * 0.45, H * 0.78, H, H + 2.5, H + 6, H + 11, H + 17, H + 25, H + 34, H + 44],
    drop: [-0.15, -0.15, -0.1, -0.08, -0.35, -1, -2.6, -3.9, -5.2, -D * 0.82, -D - 0.7, -D - 1.6, -D - 1.2, -D + 0.8, 4, 25],
    flat: [-0.15, -0.15, -0.1, -0.05, -0.06, -0.02, 0, 0.05, 0.1, 0.2, 0.4, 2, 6, 12, 20, 30],
  };
}

interface Row {
  s: number;
  local: number;
  pose: Pose;
  prof: Profile;
  rx: number;
  rz: number;
}

/** A grid ribbon whose active rows can change on every rebuild (pooled). */
class Ribbon {
  mesh: THREE.Mesh;
  pos: Float32Array;
  uv: Float32Array;
  col: Float32Array;
  private index: Uint16Array;
  constructor(public cols: number, mat: THREE.Material, public rows = ROWS) {
    const n = cols * rows;
    this.pos = new Float32Array(n * 3);
    this.uv = new Float32Array(n * 2);
    this.col = new Float32Array(n * 3).fill(1);
    this.index = new Uint16Array((cols - 1) * (rows - 1) * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setIndex(new THREE.BufferAttribute(this.index, 1));
    this.mesh = new THREE.Mesh(g, mat);
  }
  set(row: number, col: number, x: number, y: number, z: number, u: number, v: number, ao = 1) {
    const i = row * this.cols + col;
    this.pos.set([x, y, z], i * 3);
    this.uv.set([u, v], i * 2);
    this.col.fill(ao, i * 3, i * 3 + 3);
  }
  commit(active: (row: number) => boolean) {
    let k = 0;
    const c = this.cols;
    for (let r = 0; r < this.rows - 1; r++) {
      if (!active(r)) continue;
      for (let i = 0; i < c - 1; i++) {
        const a = r * c + i;
        this.index[k++] = a;
        this.index[k++] = a + 1;
        this.index[k++] = a + c;
        this.index[k++] = a + 1;
        this.index[k++] = a + c + 1;
        this.index[k++] = a + c;
      }
    }
    const g = this.mesh.geometry;
    g.setDrawRange(0, k);
    this.mesh.visible = k > 0;
    for (const a of Object.values(g.attributes)) a.needsUpdate = true;
    g.index!.needsUpdate = true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
}

const SPECIES: SpeciesName[] = ['beech', 'oak', 'pine', 'cypress', 'bush', 'grass', 'rock'];
const CAPACITY: Record<SpeciesName, number> = { beech: 80, oak: 40, pine: 90, cypress: 40, bush: 130, grass: 520, rock: 50 };

interface Chunk {
  index: number;
  x0: number;
  z0: number;
  group: THREE.Group;
  road: THREE.Mesh;
  terrain: THREE.Mesh;
  water: Ribbon;
  cap: Ribbon;
  arch: Ribbon;
  lamps: Ribbon[];
  rails: Ribbon[];
  parapet: Ribbon[];
  posts: THREE.InstancedMesh;
  pillars: THREE.InstancedMesh;
  poles: THREE.InstancedMesh;
  wires: THREE.LineSegments;
  veg: Record<SpeciesName, THREE.InstancedMesh>;
  props: THREE.Group;
  lod: number;
  hasTunnel: boolean;
}

export class World {
  group = new THREE.Group();
  private chunks = new Map<number, Chunk>();
  private free: Chunk[] = [];
  private vegGeo = buildVegetation();
  kit: StructureKit;
  private mats;
  private offX = 0;
  private offZ = 0;
  ahead = 10;
  behind = 2;
  density = 1;
  treeShadows = true;
  private tmpPose = newPose();
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private color = new THREE.Color();
  private portalGeo: THREE.BufferGeometry;
  private postGeo = new THREE.BoxGeometry(0.1, 0.85, 0.14);
  private signPostGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 8);
  private signGeo = new THREE.BoxGeometry(3.1, 1.3, 0.05);
  private signBack: THREE.MeshStandardMaterial;
  private plateGeo = new THREE.PlaneGeometry(5, 1.3);

  constructor(private track: Track, assets: Assets, U_: SharedUniforms) {
    this.kit = buildStructures(assets);
    const rockMat = new THREE.MeshStandardMaterial({ map: assets.rock, roughness: 0.92, vertexColors: true, envMapIntensity: 0.5 });
    const archMat = new THREE.MeshStandardMaterial({ map: assets.concrete, color: 0x9a948a, roughness: 0.9, vertexColors: true, side: THREE.DoubleSide, envMapIntensity: 0.12, emissive: 0x3a2410 });
    this.mats = {
      road: roadMaterial(assets, U_),
      terrain: terrainMaterial(assets, U_),
      water: waterMaterial(U_),
      foliage: foliageMaterial(assets, U_),
      rock: rockMat,
      arch: archMat,
      rail: new THREE.MeshStandardMaterial({ color: 0xa9b0b6, metalness: 0.85, roughness: 0.34, side: THREE.DoubleSide, vertexColors: true }),
      parapet: new THREE.MeshStandardMaterial({ map: assets.concrete, roughness: 0.85, side: THREE.DoubleSide, vertexColors: true }),
      post: new THREE.MeshStandardMaterial({ color: 0x8b9298, metalness: 0.7, roughness: 0.45 }),
      pole: new THREE.MeshStandardMaterial({ color: 0x5a4330, map: assets.wood, roughness: 0.95 }),
      wire: new THREE.LineBasicMaterial({ color: 0x0c0c0e }),
    };
    this.signBack = new THREE.MeshStandardMaterial({ color: 0x777d83, metalness: 0.7, roughness: 0.5 });

    const shape = new THREE.Shape();
    shape.moveTo(-15, -1);
    shape.lineTo(-6.4, -1);
    shape.lineTo(-6.4, 0);
    for (let i = 0; i <= 24; i++) {
      const t = Math.PI - (i / 24) * Math.PI;
      shape.lineTo(6.4 * Math.cos(t), 6.55 * Math.pow(Math.max(0, Math.sin(t)), 0.72));
    }
    shape.lineTo(6.4, -1);
    shape.lineTo(15, -1);
    shape.lineTo(14, 13);
    shape.lineTo(9, 16);
    shape.lineTo(-7, 17);
    shape.lineTo(-13, 14);
    shape.closePath();
    this.portalGeo = new THREE.ExtrudeGeometry(shape, { depth: 1.2, bevelEnabled: false });
    this.portalGeo.translate(0, 0, -0.6);
    const uv = this.portalGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 7, uv.getY(i) / 7);
  }

  // ------------------------------------------------------------ chunk pool
  private createChunk(): Chunk {
    const group = new THREE.Group();
    const grid = (cols: number, mat: THREE.Material, extra: Record<string, number>) => {
      const g = new THREE.BufferGeometry();
      const n = cols * ROWS;
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      for (const [name, size] of Object.entries(extra)) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size), size));
      const idx: number[] = [];
      for (let r = 0; r < ROWS - 1; r++)
        for (let c = 0; c < cols - 1; c++) {
          const a = r * cols + c;
          idx.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
        }
      g.setIndex(idx);
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      return m;
    };
    const road = grid(ROAD_U.length, this.mats.road, { aRoad: 2, aFlag: 1 });
    const terrain = grid(TCOLS, this.mats.terrain, { aW: 3, aInfo: 4, color: 3 });
    terrain.castShadow = true;
    const water = new Ribbon(5, this.mats.water);
    water.mesh.geometry.setAttribute('aRoad', new THREE.BufferAttribute(water.uv, 2));
    const cap = new Ribbon(9, this.mats.rock);
    const arch = new Ribbon(17, this.mats.arch);
    cap.mesh.castShadow = arch.mesh.castShadow = true;
    const lamps = [new Ribbon(2, this.kit.lampMat), new Ribbon(2, this.kit.lampMat)];
    const rails = [new Ribbon(5, this.mats.rail), new Ribbon(5, this.mats.rail)];
    const parapet = [new Ribbon(4, this.mats.parapet), new Ribbon(4, this.mats.parapet), new Ribbon(2, this.mats.parapet)];
    for (const r of [...rails, ...parapet]) r.mesh.castShadow = r.mesh.receiveShadow = true;
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
      const i = new THREE.InstancedMesh(g, m, n);
      i.count = 0;
      group.add(i);
      return i;
    };
    const posts = inst(this.postGeo, this.mats.post, ROWS * 2);
    const pillarGeo = new THREE.BoxGeometry(1.6, 1, 1.6);
    pillarGeo.translate(0, -0.5, 0);
    const pillars = inst(pillarGeo, this.kit.concrete, 12);
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.15, 8, 7);
    poleGeo.translate(0, 4, 0);
    const poles = inst(poleGeo, this.mats.pole, 2);
    poles.castShadow = posts.castShadow = true;
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(2 * 2 * 8 * 2 * 3), 3));
    const wires = new THREE.LineSegments(wg, this.mats.wire);
    const veg = {} as Record<SpeciesName, THREE.InstancedMesh>;
    for (const name of SPECIES) {
      const mat = name === 'rock' ? this.mats.rock : this.mats.foliage;
      const im = inst(this.vegGeo[name][0], mat, CAPACITY[name]);
      im.receiveShadow = name === 'rock' || name === 'grass';
      veg[name] = im;
    }
    const props = new THREE.Group();
    group.add(road, terrain, water.mesh, cap.mesh, arch.mesh, wires, props);
    for (const r of [...lamps, ...rails, ...parapet]) group.add(r.mesh);
    this.group.add(group);
    return { index: 0, x0: 0, z0: 0, group, road, terrain, water, cap, arch, lamps, rails, parapet, posts, pillars, poles, wires, veg, props, lod: -1, hasTunnel: false };
  }

  private rowAt(s: number): Row {
    const pose = this.track.pose(s, newPose());
    const i = Math.floor(s / BLOCK);
    return { s, local: s - i * BLOCK, pose, prof: profileAt(s), rx: -Math.cos(pose.h), rz: Math.sin(pose.h) };
  }

  /** terrain vertex at column `i` of one side: lateral offset + height above road */
  private column(row: Row, side: number, i: number, heights: ReturnType<typeof baseHeights>) {
    const { prof, pose, s } = row;
    const w = side > 0 ? prof.wr : prof.wl;
    const flat = side > 0 ? prof.flatR : prof.flatL;
    let y = w >= 0 ? lerp(heights.flat[i], heights.mountain[i], w) : lerp(heights.flat[i], heights.drop[i], -w);
    if (prof.bridge > 0 && i <= 10) y = lerp(y, -prof.depth - 1.6, prof.bridge);
    let u = U[i];
    const wall = w > 0.3 && i >= 6 && i <= 8 ? smooth(0.3, 0.9, w) : 0;
    if (wall) u += Math.max(-0.5, fbm2(s / 8.5 + side * 13, i * 1.9) * 5.5) * wall;
    u = compress(u, side, pose.k);
    const d = side * u;
    const wx = pose.x + row.rx * d;
    const wz = pose.z + row.rz * d;
    let amp = NOISE_AMP[i];
    if (flat > 0 && i < 11) amp *= 1 - flat * 0.85;
    y += fbm2(wx / 21, wz / 21) * 2 * amp;
    if (wall) y += fbm2(wx / 4.3, wz / 4.3 + i) * 4.6 * wall;
    return { d, y: pose.y + y, x: wx, z: wz, wall };
  }

  private ground(row: Row, side: number, u: number) {
    const heights = baseHeights(row.prof.rock, row.prof.depth);
    let i = 0;
    while (i < NU - 2 && U[i + 1] < u) i++;
    const a = this.column(row, side, i, heights);
    const b = this.column(row, side, i + 1, heights);
    const t = clamp((u - U[i]) / (U[i + 1] - U[i]), 0, 1);
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
  }

  // ------------------------------------------------------------ build
  private build(c: Chunk, index: number) {
    c.index = index;
    c.lod = -1;
    const s0 = index * CHUNK;
    const rows: Row[] = [];
    for (let r = -1; r <= ROWS; r++) rows.push(this.rowAt(s0 + r * STEP));
    const R = (r: number) => rows[r + 1];
    const x0 = (c.x0 = R(0).pose.x);
    const z0 = (c.z0 = R(0).pose.z);
    c.group.position.set(x0 - this.offX, 0, z0 - this.offZ);
    const wx0 = Math.floor(x0 / 512) * 512;
    const wz0 = Math.floor(z0 / 512) * 512;
    const sBase = Math.floor(s0 / 4096) * 4096;
    const blockStart = Math.floor(s0 / BLOCK) * BLOCK;
    const type = blockType(Math.floor(s0 / BLOCK));

    // road
    {
      const g = c.road.geometry;
      const p = g.attributes.position as THREE.BufferAttribute;
      const n = g.attributes.normal as THREE.BufferAttribute;
      const a = g.attributes.aRoad as THREE.BufferAttribute;
      const f = g.attributes.aFlag as THREE.BufferAttribute;
      let k = 0;
      for (let r = 0; r < ROWS; r++) {
        const row = R(r);
        const flag = row.prof.tunnel || row.prof.bridge > 0.5 ? 1 : 0;
        for (const d of ROAD_U) {
          p.setXYZ(k, row.pose.x + row.rx * d - x0, row.pose.y + crown(d), row.pose.z + row.rz * d - z0);
          n.setXYZ(k, 0, 1, -row.pose.grade);
          a.setXY(k, d, row.s - sBase);
          f.setX(k, flag);
          k++;
        }
      }
      p.needsUpdate = n.needsUpdate = a.needsUpdate = f.needsUpdate = true;
      g.computeBoundingSphere();
    }

    // terrain (with one extra row on both ends so normals are seamless)
    const grid: ReturnType<World['column']>[][] = rows.map((row) => {
      const h = baseHeights(row.prof.rock, row.prof.depth);
      const line = new Array(TCOLS);
      for (let i = 0; i < NU; i++) {
        line[NU - 1 + i] = this.column(row, 1, i, h);
        line[NU - 1 - i] = i === 0 ? line[NU - 1] : this.column(row, -1, i, h);
      }
      return line;
    });
    {
      const g = c.terrain.geometry;
      const pos = g.attributes.position as THREE.BufferAttribute;
      const nor = g.attributes.normal as THREE.BufferAttribute;
      const aw = g.attributes.aW as THREE.BufferAttribute;
      const info = g.attributes.aInfo as THREE.BufferAttribute;
      const col = g.attributes.color as THREE.BufferAttribute;
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      let k = 0;
      for (let r = 0; r < ROWS; r++) {
        const row = R(r);
        const line = grid[r + 1];
        for (let j = 0; j < TCOLS; j++) {
          const v = line[j];
          pos.setXYZ(k, v.x - x0, v.y, v.z - z0);
          const l = line[Math.max(0, j - 1)];
          const rr = line[Math.min(TCOLS - 1, j + 1)];
          const back = grid[r][j];
          const fwd = grid[r + 2][j];
          a.set(rr.x - l.x, rr.y - l.y, rr.z - l.z);
          b.set(fwd.x - back.x, fwd.y - back.y, fwd.z - back.z);
          a.cross(b).normalize();
          if (j === NU - 1) a.set(0, 1, 0);
          nor.setXYZ(k, a.x, a.y, a.z);
          aw.setXYZ(k, v.x - wx0, v.y, v.z - wz0);
          const i = Math.abs(j - (NU - 1));
          const side = j > NU - 1 ? 1 : -1;
          const w = side > 0 ? row.prof.wr : row.prof.wl;
          const dirt = i >= 2 && i <= 4 ? 1 : i === 5 ? 0.45 : 0;
          info.setXYZW(k, v.wall, dirt, smooth(24, 45, U[i]), row.prof.type === 'autumn' ? 1 : 0.08);
          let ao = 1;
          if (w > 0.3) ao = i === 4 ? 0.5 : i === 5 ? 0.6 : i === 6 ? 0.8 : 1;
          if (row.prof.bridge > 0.5 && i < 7) ao = 0.45;
          if (row.prof.tunnel && i <= 6) ao = 0.25;
          col.setXYZ(k, ao, ao, ao);
          k++;
        }
      }
      for (const at of [pos, nor, aw, info, col]) at.needsUpdate = true;
      g.computeBoundingSphere();
    }

    const inTunnel = (r: number) => type === 'tunnel' && R(r).local >= TUNNEL_START - 0.1 && R(r).local <= TUNNEL_END + 0.1 && R(r).s - blockStart >= TUNNEL_START - 0.1;
    const onBridge = (r: number) => type === 'bridge' && R(r).s - blockStart >= BRIDGE_START - 6 && R(r).s - blockStart <= BRIDGE_END + 6;
    const both = (fn: (r: number) => boolean) => (r: number) => fn(r) && fn(r + 1);
    c.hasTunnel = type === 'tunnel';

    for (let r = 0; r < ROWS; r++) {
      const row = R(r);
      const { pose, rx, rz } = row;
      const px = (d: number) => pose.x + rx * d - x0;
      const pz = (d: number) => pose.z + rz * d - z0;
      const vs = row.s - sBase;
      // water
      const wy = pose.y - row.prof.depth + 0.25;
      [-58, -30, 0, 30, 58].forEach((d, j) => {
        const dd = Math.sign(d) * compress(Math.abs(d), Math.sign(d), pose.k);
        c.water.set(r, j, px(dd), wy, pz(dd), d, vs);
      });
      // tunnel: rock roof and concrete vault
      const line = grid[r + 1];
      const L = line[NU - 1 - 8];
      const Rr = line[NU - 1 + 8];
      for (let j = 0; j < 9; j++) {
        const t = j / 8;
        const x = lerp(L.x, Rr.x, t);
        const z = lerp(L.z, Rr.z, t);
        const bump = Math.sin(t * Math.PI) * (2.5 + fbm2(x / 9, z / 9) * 5);
        const y = Math.max(pose.y + 8.4, lerp(L.y, Rr.y, t) + bump);
        c.cap.set(r, j, x - x0, y, z - z0, t * 3, vs / 9, 0.55);
      }
      for (let j = 0; j < 17; j++) {
        const t = Math.PI - (j / 16) * Math.PI;
        const d = 6.45 * Math.cos(t);
        const y = 6.6 * Math.pow(Math.max(0, Math.sin(t)), 0.72);
        c.arch.set(r, j, px(d), pose.y + y - 0.05, pz(d), j / 2.5, vs / 5, 0.3 + 0.55 * Math.min(1, y / 3));
      }
      for (let k = 0; k < 2; k++) {
        const d = k ? 2.6 : -2.6;
        c.lamps[k].set(r, 0, px(d - 0.16), pose.y + 6.0, pz(d - 0.16), 0, 0);
        c.lamps[k].set(r, 1, px(d + 0.16), pose.y + 6.0, pz(d + 0.16), 1, 0);
      }
      // guardrails
      for (let k = 0; k < 2; k++) {
        const side = k ? 1 : -1;
        const prof = [[0, 0.43], [-0.07, 0.51], [0, 0.59], [-0.07, 0.67], [0, 0.75]];
        prof.forEach(([off, y], j) => {
          const d = side * (5.75 + off);
          c.rails[k].set(r, j, px(d), pose.y + y, pz(d), j, vs, j % 2 ? 1 : 0.75);
        });
        const para = [[5.3, -0.05], [5.38, 0.68], [5.75, 0.68], [5.85, -1.5]];
        para.forEach(([d, y], j) => {
          c.parapet[k].set(r, j, px(side * d), pose.y + y, pz(side * d), j / 2, vs / 4, j === 0 ? 0.55 : j === 3 ? 0.6 : Math.floor(row.s / 3) % 2 ? 1 : 0.8);
        });
      }
      c.parapet[2].set(r, 0, px(-5.85), pose.y - 1.5, pz(-5.85), 0, vs / 4, 0.35);
      c.parapet[2].set(r, 1, px(5.85), pose.y - 1.5, pz(5.85), 3, vs / 4, 0.35);
    }
    c.water.commit(both((r) => R(r).prof.wl < -0.1 || R(r).prof.wr < -0.1 || R(r).prof.bridge > 0));
    c.cap.commit(both(inTunnel));
    c.arch.commit(both(inTunnel));
    for (const l of c.lamps) l.commit((r) => inTunnel(r) && inTunnel(r + 1) && r % 3 === 0);
    const railOn = (side: number) => (r: number) => {
      const p = R(r).prof;
      return (side > 0 ? p.wr : p.wl) < -0.25 && !onBridge(r) && !p.tunnel;
    };
    c.rails[0].commit(both(railOn(-1)));
    c.rails[1].commit(both(railOn(1)));
    for (const p of c.parapet) p.commit(both(onBridge));

    // guard posts & bridge pillars
    let np = 0;
    let npl = 0;
    for (let r = 0; r < ROWS - 1; r++) {
      const row = R(r);
      for (const side of [-1, 1]) {
        if (!railOn(side)(r)) continue;
        const d = side * 5.82;
        this.m4.makeRotationY(row.pose.h);
        this.m4.setPosition(row.pose.x + row.rx * d - x0, row.pose.y + 0.36, row.pose.z + row.rz * d - z0);
        c.posts.setMatrixAt(np++, this.m4);
      }
      if (onBridge(r) && r % 6 === 0) {
        for (const d of [-3.8, 3.8]) {
          this.m4.makeRotationY(row.pose.h);
          this.m4.scale(new THREE.Vector3(1, row.prof.depth + 2, 1));
          this.m4.setPosition(row.pose.x + row.rx * d - x0, row.pose.y - 1.5, row.pose.z + row.rz * d - z0);
          c.pillars.setMatrixAt(npl++, this.m4);
        }
      }
    }
    this.finish(c.posts, np);
    this.finish(c.pillars, npl);

    this.buildWires(c, s0, x0, z0);
    this.buildProps(c, s0, x0, z0, R);
    this.scatter(c, index, rows, x0, z0, type);
  }

  private finish(m: THREE.InstancedMesh, n: number) {
    m.count = n;
    m.visible = n > 0;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    if (n) m.computeBoundingSphere();
  }

  private poleAt(s: number) {
    const row = this.rowAt(s);
    const p = row.prof;
    if (p.tunnel || p.bridge > 0.1) return null;
    const side = p.wr >= p.wl ? 1 : -1;
    const g = this.ground(row, side, 7.6);
    return { ...g, side, rx: row.rx, rz: row.rz, h: row.pose.h };
  }

  private buildWires(c: Chunk, s0: number, x0: number, z0: number) {
    let n = 0;
    let v = 0;
    const pos = c.wires.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < 2; i++) {
      const a = this.poleAt(s0 + i * 30 + 4);
      const b = this.poleAt(s0 + i * 30 + 34);
      if (!a) continue;
      this.m4.makeRotationY(a.h);
      this.m4.setPosition(a.x - x0, a.y - 0.3, a.z - z0);
      c.poles.setMatrixAt(n++, this.m4);
      if (!b || a.side !== b.side) continue;
      for (const off of [-0.45, 0.45]) {
        for (let k = 0; k < 8; k++) {
          for (const t of [k / 8, (k + 1) / 8]) {
            const sag = Math.sin(t * Math.PI) * 0.55;
            pos.setXYZ(v++, lerp(a.x + a.rx * off, b.x + b.rx * off, t) - x0, lerp(a.y, b.y, t) + 7.55 - sag, lerp(a.z + a.rz * off, b.z + b.rz * off, t) - z0);
          }
        }
      }
    }
    this.finish(c.poles, n);
    c.wires.geometry.setDrawRange(0, v);
    pos.needsUpdate = true;
    c.wires.visible = v > 0;
    if (v) c.wires.geometry.computeBoundingSphere();
  }

  private buildProps(c: Chunk, s0: number, x0: number, z0: number, R: (r: number) => Row) {
    const props = c.props;
    props.clear();
    const inChunk = (s: number) => s >= s0 && s < s0 + CHUNK;
    const place = (o: THREE.Object3D, x: number, y: number, z: number, ry: number) => {
      o.position.set(x - x0, y, z - z0);
      o.rotation.set(0, ry, 0);
      props.add(o);
    };
    const bi = Math.floor(s0 / BLOCK);
    const type = blockType(bi);
    const start = bi * BLOCK;

    // Persian signs every 135 m, on the driver's right
    for (let k = Math.floor((s0 - 55) / 135); k <= Math.floor((s0 + CHUNK - 55) / 135); k++) {
      const s = 55 + k * 135;
      if (k < 0 || !inChunk(s)) continue;
      const row = this.rowAt(s);
      if (row.prof.tunnel || row.prof.bridge > 0.1) continue;
      const idx = k === 0 ? 0 : 1 + ((k - 1) % (SIGNS.length - 1));
      const d = 6.55;
      const x = row.pose.x + row.rx * d;
      const z = row.pose.z + row.rz * d;
      const y = row.pose.y;
      const sign = new THREE.Group();
      const face = signMaterial(idx);
      const board = new THREE.Mesh(this.signGeo, [this.signBack, this.signBack, this.signBack, this.signBack, face, this.signBack]);
      board.position.y = 2.35;
      board.castShadow = true;
      sign.add(board);
      for (const px of [-1.15, 1.15]) {
        const post = new THREE.Mesh(this.signPostGeo, this.mats.post);
        post.scale.y = 3.2;
        post.position.set(px, 1.0, -0.05);
        post.castShadow = true;
        sign.add(post);
      }
      place(sign, x, y, z, row.pose.h + Math.PI + 0.12);
    }

    if (type === 'tunnel') {
      for (const [local, face] of [[TUNNEL_START, Math.PI], [TUNNEL_END, 0]]) {
        const s = start + local;
        if (!inChunk(s)) continue;
        const row = this.rowAt(s);
        const m = new THREE.Mesh(this.portalGeo, this.mats.rock);
        m.castShadow = m.receiveShadow = true;
        if (!m.geometry.attributes.color) {
          const n = m.geometry.attributes.position.count;
          m.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.85), 3));
        }
        place(m, row.pose.x, row.pose.y, row.pose.z, row.pose.h + face);
        if (face > 1) {
          const plate = new THREE.Mesh(this.plateGeo, this.tunnelName());
          place(plate, row.pose.x - Math.sin(row.pose.h) * 0.75, row.pose.y + 8.2, row.pose.z - Math.cos(row.pose.h) * 0.75, row.pose.h + Math.PI);
        }
      }
    }

    if (type === 'village') {
      const spots: [number, number, number, number][] = [
        [95, 0, 0, 17], [138, 1, 0, 19], [215, -1, bi % 2, 18.5], [295, 2, 0, 20], [342, 0, 0, 16], [180, 2, 0, 44],
      ];
      for (const [local, house, rest, u] of spots) {
        const s = start + local;
        if (!inChunk(s)) continue;
        const row = this.rowAt(s);
        const side = row.prof.flatR >= row.prof.flatL ? 1 : -1;
        const g = this.ground(row, side, u);
        const proto = house < 0 ? this.kit.restaurants[rest] : this.kit.houses[house];
        place(proto.clone(), g.x, house < 0 ? row.pose.y : g.y, g.z, row.pose.h + (side * Math.PI) / 2);
      }
    } else if (hash(c.index * 77) > 0.55) {
      const row = R(10);
      if (!row.prof.tunnel) {
        const side = row.prof.wr < row.prof.wl ? 1 : -1;
        const u = 60 + hash(c.index) * 8;
        const g = this.ground(row, side, u);
        place(this.kit.houses[Math.floor(hash(c.index * 3) * 3)].clone(), g.x, g.y, g.z, row.pose.h + (side * Math.PI) / 2 + 0.3);
      }
    }
  }

  private nameMat: THREE.MeshStandardMaterial | null = null;
  private tunnelName() {
    if (!this.nameMat) {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 132;
      const g = c.getContext('2d')!;
      g.fillStyle = '#0e3a78';
      g.fillRect(0, 0, 512, 132);
      g.strokeStyle = '#fff';
      g.lineWidth = 6;
      g.strokeRect(8, 8, 496, 116);
      g.direction = 'rtl';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#fff';
      g.font = '800 62px Vazirmatn, Tahoma';
      g.fillText('تونل کندوان', 256, 70);
      const map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      this.nameMat = new THREE.MeshStandardMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.35 });
    }
    return this.nameMat;
  }

  private scatter(c: Chunk, index: number, rows: Row[], x0: number, z0: number, type: string) {
    const r = rng(index + 100000);
    const counts: Record<string, Record<SpeciesName, number>> = {
      forest: { beech: 70, oak: 30, pine: 16, cypress: 0, bush: 95, grass: 420, rock: 26 },
      cliff: { beech: 34, oak: 12, pine: 40, cypress: 8, bush: 70, grass: 280, rock: 48 },
      village: { beech: 36, oak: 16, pine: 6, cypress: 26, bush: 50, grass: 500, rock: 10 },
      bridge: { beech: 56, oak: 22, pine: 18, cypress: 0, bush: 70, grass: 240, rock: 44 },
      tunnel: { beech: 46, oak: 16, pine: 46, cypress: 0, bush: 70, grass: 240, rock: 36 },
      pines: { beech: 6, oak: 0, pine: 86, cypress: 30, bush: 55, grass: 320, rock: 30 },
      meadow: { beech: 22, oak: 14, pine: 4, cypress: 14, bush: 60, grass: 520, rock: 24 },
      autumn: { beech: 72, oak: 34, pine: 8, cypress: 0, bush: 90, grass: 380, rock: 22 },
    };
    const want = counts[type];
    for (const name of SPECIES) {
      const mesh = c.veg[name];
      let n = 0;
      const total = Math.min(CAPACITY[name], Math.round(want[name] * this.density));
      for (let i = 0; i < total; i++) {
        const side = r() < 0.5 ? -1 : 1;
        const ri = Math.floor(r() * (ROWS - 1));
        const ft = r();
        const a = rows[ri + 1];
        const b = rows[ri + 2];
        const p = a.prof;
        const w = side > 0 ? p.wr : p.wl;
        const flat = side > 0 ? p.flatR : p.flatL;
        let u: number;
        const q = r();
        const tree = name !== 'bush' && name !== 'grass' && name !== 'rock';
        if (tree) {
          const min = w > 0.4 ? 14 : w < -0.3 ? 8.6 : 10.5;
          u = min + (80 - min) * Math.pow(q, 1.45);
        } else if (name === 'bush') {
          u = q < 0.3 ? 7.4 + r() * 2 : 9 + Math.pow(r(), 1.4) * 55;
          if (w > 0.4 && u > 8.6 && u < 12.5 && r() < 0.6) u = 13 + r() * 5;
        } else if (name === 'grass') {
          u = w > 0.4 ? (q < 0.75 ? 6.6 + r() * 2 : 13 + r() * 8) : w < -0.3 ? 6.4 + r() * 3.5 : 6.5 + Math.pow(r(), 1.5) * 24;
        } else {
          u = w > 0.4 ? (q < 0.6 ? 7.4 + r() * 1.8 : 13 + r() * 30) : w < -0.3 ? 17 + r() * 34 : 8 + r() * 30;
        }
        if (w < -0.3 && u > 17 && u < 54 && name !== 'rock') continue;
        // keep the view down to the river open
        if (w < -0.3 && tree && u < 18 && r() < 0.72) continue;
        if (flat > 0.3 && u < 29 && name !== 'grass') continue;
        if (flat > 0.3 && u > 9 && name === 'grass' && u < 26 && r() < 0.6) continue;
        if (p.bridge > 0.05 && u < 54 && name !== 'rock') continue;
        if (p.tunnel && u < 13.5) continue;
        if (type === 'tunnel' && u < 9 && a.local > TUNNEL_START - 4 && a.local < TUNNEL_END + 4) continue;
        const ga = this.ground(a, side, u);
        const gb = this.ground(b, side, u);
        const x = lerp(ga.x, gb.x, ft);
        const z = lerp(ga.z, gb.z, ft);
        const y = lerp(ga.y, gb.y, ft);
        let s = 0.68 + r() * 0.65;
        if (name === 'grass') s = 0.35 + r() * r() * 0.85;
        if (name === 'bush') s = 0.6 + r() * 0.95;
        if (name === 'rock') s = u < 10 ? 0.18 + r() * 0.55 : 0.7 + r() * r() * 2.6;
        this.e.set(name === 'rock' ? r() * 0.5 : 0, r() * 6.283, 0);
        this.q.setFromEuler(this.e);
        this.m4.compose(new THREE.Vector3(x - x0, y - (tree ? 0.25 : 0.08), z - z0), this.q, new THREE.Vector3(s, s * (0.85 + r() * 0.35), s));
        mesh.setMatrixAt(n, this.m4);
        // natural colour variation
        const v = 0.82 + r() * 0.36;
        if (name === 'rock') this.color.setRGB(v, v * 0.98, v * 0.94);
        else if (name === 'grass') this.color.setRGB(v * (0.6 + r() * 0.6), v * (0.62 + r() * 0.2), v * 0.55);
        else if (type === 'autumn' && name !== 'pine' && r() < 0.65) {
          const hue = r();
          this.color.setRGB(v * (1.7 + hue * 0.8), v * (0.75 + hue * 0.55), v * 0.35);
        } else this.color.setRGB(v * (0.85 + r() * 0.35), v, v * (0.75 + r() * 0.3));
        mesh.setColorAt(n, this.color);
        n++;
      }
      this.finish(mesh, n);
    }
  }

  // ------------------------------------------------------------ streaming
  /** Build missing chunks. `budget` limits work per frame to avoid hitches. */
  update(s: number, budget = 1): number {
    const cur = Math.floor(s / CHUNK);
    const lo = cur - this.behind;
    const hi = cur + this.ahead;
    for (const [i, c] of this.chunks) {
      if (i < lo || i > hi) {
        this.chunks.delete(i);
        c.group.visible = false;
        this.free.push(c);
      }
    }
    let missing = 0;
    for (let k = 0; k <= this.ahead + this.behind; k++) {
      // nearest first
      const i = k <= this.ahead ? cur + k : cur - (k - this.ahead);
      if (this.chunks.has(i)) continue;
      if (budget <= 0) {
        missing++;
        continue;
      }
      budget--;
      const c = this.free.pop() ?? this.createChunk();
      this.build(c, i);
      c.group.visible = true;
      this.chunks.set(i, c);
    }
    for (const [i, c] of this.chunks) {
      const rel = i - cur;
      const lod = rel <= 2 && rel >= -1 ? 0 : rel <= 5 ? 1 : 2;
      if (lod !== c.lod) {
        c.lod = lod;
        for (const name of SPECIES) {
          const m = c.veg[name];
          m.geometry = this.vegGeo[name][lod];
          m.visible = m.count > 0 && !(name === 'grass' && lod > 0);
          m.castShadow = this.treeShadows && name !== 'grass' && (lod === 0 || (lod === 1 && name !== 'bush'));
        }
      }
    }
    return missing;
  }

  invalidate() {
    for (const [i, c] of this.chunks) {
      this.chunks.delete(i);
      c.group.visible = false;
      this.free.push(c);
    }
  }

  setOffset(x: number, z: number) {
    this.offX = x;
    this.offZ = z;
    for (const c of this.chunks.values()) c.group.position.set(c.x0 - x, 0, c.z0 - z);
  }

  /** cheaper scene for reflection passes: no road, no grass, no distant chunks */
  setReflectionPass(on: boolean) {
    for (const c of this.chunks.values()) {
      c.road.visible = !on;
      c.group.visible = !on || c.lod < 2;
      c.veg.grass.visible = !on && c.lod === 0 && c.veg.grass.count > 0;
    }
  }

  /** the paint reflection should still see the asphalt */
  setReflectionRoad(visible: boolean) {
    for (const c of this.chunks.values()) c.road.visible = visible;
  }

  get windowMat() {
    return this.kit.windowMat;
  }

  poseForMap(s: number) {
    return this.track.pose(s, this.tmpPose);
  }
}
