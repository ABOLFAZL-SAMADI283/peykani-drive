/**
 * Procedurally modelled classic Paykan (Rootes Arrow platform).
 * Proportions: 4.34 m long, 1.60 m wide, 2.49 m wheelbase.
 * Local axes: +Z forward, +X driver (left) side, origin on the ground.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { canvas } from './assets';
import { clamp, lerp, smooth } from './math';

const AXLE = 1.245;
const WHEEL_R = 0.31;
const ARCH_R = 0.385;

function curve(points: [number, number][], x: number): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i][0]) {
      const [a, av] = points[i - 1];
      const [b, bv] = points[i];
      return lerp(av, bv, (x - a) / (b - a));
    }
  }
  return points[points.length - 1][1];
}

const beltAt = (z: number) =>
  curve([[-2.2, 0.925], [-2.1, 0.975], [-1.45, 1.005], [0.76, 0.995], [1.2, 0.935], [1.75, 0.865], [1.88, 0.835], [1.96, 0.79]], z);
const widthAt = (z: number) =>
  curve([[-2.2, 0.745], [-2.1, 0.775], [-1.7, 0.795], [-1, 0.802], [0.9, 0.802], [1.7, 0.785], [1.9, 0.772], [1.96, 0.745]], z);
const isCabin = (z: number) => z > -1.4 && z < 0.72;

function bottomAt(z: number): number {
  let b = curve([[-2.2, 0.42], [-1.95, 0.34], [-1.7, 0.27], [1.65, 0.27], [1.96, 0.38]], z);
  for (const a of [-AXLE, AXLE]) {
    const d = z - a;
    if (Math.abs(d) < ARCH_R) b = Math.max(b, WHEEL_R + Math.sqrt(ARCH_R * ARCH_R - d * d));
  }
  return b;
}

/** half cross-section, bottom centre → top centre */
function section(z: number): [number, number][] {
  const w = widthAt(z);
  const b = bottomAt(z);
  const belt = beltAt(z);
  const side: [number, number][] = [
    [0, 0.27],
    [w - 0.1, b],
    [w - 0.022, b + 0.035],
    [w, Math.max(b + 0.07, 0.5)],
    [w + 0.004, Math.max(b + 0.085, 0.72)],
    [w - 0.016, Math.max(b + 0.105, 0.768)],
    [w - 0.026, Math.max(b + 0.13, belt - 0.045)],
    [w - 0.07, belt],
  ];
  if (isCabin(z)) side.push([w - 0.13, belt - 0.005], [w - 0.15, 0.55], [0, 0.52]);
  else side.push([w * 0.6, belt + 0.022], [w * 0.3, belt + 0.032], [0, belt + 0.036]);
  return side;
}

function aoColor(y: number) {
  return lerp(0.42, 1, smooth(0.25, 0.7, y));
}

function withAO(g: THREE.BufferGeometry, fixed?: number): THREE.BufferGeometry {
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) col.fill(fixed ?? aoColor(p.getY(i)), i * 3, i * 3 + 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** strips of the lofted body; each smoothing group gets its own vertices for crisp edges */
function loft(): THREE.BufferGeometry {
  const zs: number[] = [];
  for (let z = -2.2; z < 1.96; z += 0.035) zs.push(z);
  zs.push(1.96, -1.4, -1.399, 0.72, 0.719);
  for (const a of [-AXLE, AXLE]) zs.push(a - ARCH_R, a - ARCH_R + 0.006, a + ARCH_R - 0.006, a + ARCH_R);
  zs.sort((a, b) => a - b);
  const sections = zs.map(section);
  const groups = [[0, 1], [1, 2, 3, 4], [4, 5, 6, 7], [7, 8, 9, 10]];
  const geoms: THREE.BufferGeometry[] = [];
  for (const side of [1, -1]) {
    for (const grp of groups) {
      const pos: number[] = [];
      const idx: number[] = [];
      const n = grp.length;
      zs.forEach((z, i) => {
        for (const k of grp) {
          const [x, y] = sections[i][k];
          pos.push(x * side, y, z);
        }
        if (i > 0) {
          for (let j = 0; j < n - 1; j++) {
            const a = (i - 1) * n + j;
            const b = i * n + j;
            if (side > 0) idx.push(a, a + 1, b, b, a + 1, b + 1);
            else idx.push(a, b, a + 1, b, b + 1, a + 1);
          }
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      geoms.push(g.toNonIndexed());
    }
  }
  // end caps
  for (const [z, dir] of [[1.96, 1], [-2.2, -1]] as const) {
    const s = section(z);
    const pts = [...s.map(([x, y]) => new THREE.Vector2(x, y)), ...s.slice(1, -1).reverse().map(([x, y]) => new THREE.Vector2(-x, y))];
    const shape = new THREE.ShapeGeometry(new THREE.Shape(pts)).toNonIndexed();
    shape.deleteAttribute('uv');
    const p = shape.attributes.position;
    const nor = shape.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      p.setZ(i, z);
      nor.setXYZ(i, 0, 0, dir);
    }
    if (dir < 0) {
      for (let i = 0; i < p.count; i += 3) {
        const x = p.getX(i + 1);
        const y = p.getY(i + 1);
        p.setXY(i + 1, p.getX(i + 2), p.getY(i + 2));
        p.setXY(i + 2, x, y);
      }
    }
    geoms.push(shape);
  }
  return withAO(mergeGeometries(geoms)!);
}

function quad(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like, bulge = new THREE.Vector3()) {
  // a b = bottom edge, c d = top edge (a,b,c,d counter clockwise)
  const N = 8;
  const g = new THREE.PlaneGeometry(1, 1, N, 4);
  const p = g.attributes.position;
  const A = new THREE.Vector3().copy(a);
  const B = new THREE.Vector3().copy(b);
  const C = new THREE.Vector3().copy(c);
  const D = new THREE.Vector3().copy(d);
  const bot = new THREE.Vector3();
  const top = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5;
    const v = p.getY(i) + 0.5;
    bot.lerpVectors(A, B, u);
    top.lerpVectors(D, C, u);
    bot.lerp(top, v);
    bot.addScaledVector(bulge, Math.sin(u * Math.PI));
    p.setXYZ(i, bot.x, bot.y, bot.z);
  }
  g.computeVertexNormals();
  return g;
}

function tube(points: number[][], r: number, segs = 6, closed = false) {
  const pts = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) path.add(new THREE.LineCurve3(pts[i], pts[(i + 1) % pts.length]));
  return new THREE.TubeGeometry(path, Math.max(2, pts.length * 6), r, segs, closed);
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, r = 0.012) {
  const g = r > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)) : new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function textTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const [c, g] = canvas(w, h);
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function plateTexture() {
  return textTexture(512, 116, (g) => {
    g.fillStyle = '#f4f4ef';
    g.fillRect(0, 0, 512, 116);
    g.strokeStyle = '#151515';
    g.lineWidth = 7;
    g.strokeRect(4, 4, 504, 108);
    g.fillStyle = '#0a3f98';
    g.fillRect(8, 8, 52, 100);
    g.fillStyle = '#239f40';
    g.fillRect(16, 16, 36, 9);
    g.fillStyle = '#fff';
    g.fillRect(16, 25, 36, 9);
    g.fillStyle = '#da0000';
    g.fillRect(16, 34, 36, 9);
    g.fillStyle = '#fff';
    g.font = '700 17px Arial';
    g.textAlign = 'center';
    g.fillText('I.R.', 34, 80);
    g.fillText('IRAN', 34, 99);
    g.fillStyle = '#111';
    g.direction = 'rtl';
    g.font = '900 68px Vazirmatn, Tahoma';
    g.textBaseline = 'middle';
    g.fillText('۱۲', 120, 62);
    g.fillText('ب', 205, 56);
    g.fillText('۳۶۵', 305, 62);
    g.fillRect(400, 8, 6, 100);
    g.font = '700 28px Vazirmatn, Tahoma';
    g.fillText('ایران', 456, 30);
    g.font = '900 52px Vazirmatn, Tahoma';
    g.fillText('۱۱', 456, 80);
  });
}

function shadowTexture() {
  return textTexture(128, 256, (g) => {
    g.filter = 'blur(12px)';
    g.fillStyle = 'rgba(0,0,0,0.85)';
    g.beginPath();
    g.roundRect(24, 26, 80, 204, 22);
    g.fill();
    g.filter = 'none';
  });
}

export class Peykan {
  root = new THREE.Group();
  body = new THREE.Group();
  private wheels: { steer: THREE.Group; spin: THREE.Group; front: boolean }[] = [];
  private tailMat: THREE.MeshStandardMaterial;
  private reverseMat: THREE.MeshStandardMaterial;
  private headMat: THREE.MeshStandardMaterial;
  private indicatorMat: THREE.MeshStandardMaterial;
  envMaterials: THREE.MeshStandardMaterial[] = [];
  headlight: THREE.SpotLight;
  private tailGlow: THREE.PointLight;
  private steeringWheel = new THREE.Group();
  readonly exhaust = new THREE.Vector3(-0.47, 0.3, -2.34);

  constructor() {
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0x1550b8, metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05,
      vertexColors: true, envMapIntensity: 1.25, side: THREE.DoubleSide,
    });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 1, roughness: 0.16, envMapIntensity: 1.5 });
    const black = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, metalness: 0.2, roughness: 0.65 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x131314, roughness: 0.88 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x8d949c, metalness: 0.9, roughness: 0.38 });
    const interior = new THREE.MeshStandardMaterial({ color: 0x3a2a22, roughness: 0.85 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x22333f, metalness: 0.35, roughness: 0.02, transparent: true, opacity: 0.34,
      envMapIntensity: 2.4, side: THREE.DoubleSide, depthWrite: false,
    });
    this.tailMat = new THREE.MeshStandardMaterial({ color: 0x8c0c08, emissive: 0xff1608, emissiveIntensity: 0.45, roughness: 0.18, metalness: 0.2 });
    this.reverseMat = new THREE.MeshStandardMaterial({ color: 0xcfd2d4, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.18, metalness: 0.3 });
    this.headMat = new THREE.MeshStandardMaterial({ color: 0xe8eef2, emissive: 0xffedc4, emissiveIntensity: 0.35, roughness: 0.08, metalness: 0.7 });
    this.indicatorMat = new THREE.MeshStandardMaterial({ color: 0xd9760a, emissive: 0xff8c0a, emissiveIntensity: 0.25, roughness: 0.2, metalness: 0.2 });
    this.envMaterials = [paint, chrome, glass, steel];

    const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const add = (m: THREE.Material, g: THREE.BufferGeometry) => {
      let geo = g.index ? g.toNonIndexed() : g;
      for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'color') geo.deleteAttribute(name);
      if (m === paint && !geo.attributes.color) geo = withAO(geo);
      if (!parts.has(m)) parts.set(m, []);
      parts.get(m)!.push(geo);
    };
    const mirrorBoth = (fn: (s: number) => void) => {
      fn(1);
      fn(-1);
    };

    add(paint, loft());

    // ---------- greenhouse ----------
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const tumble = (y: number) => lerp(0.715, 0.615, clamp((y - 1) / 0.4, 0, 1));
    const P = (s: number, z: number, y: number) => V(s * tumble(y), y, z);
    // windshield & rear window
    add(glass, quad(V(0.7, 1.0, 0.76), V(-0.7, 1.0, 0.76), V(-0.6, 1.4, 0.34), V(0.6, 1.4, 0.34), V(0, 0.004, 0.045)));
    add(glass, quad(V(-0.69, 1.01, -1.44), V(0.69, 1.01, -1.44), V(0.6, 1.4, -1.03), V(-0.6, 1.4, -1.03), V(0, 0.004, -0.045)));
    mirrorBoth((s) => {
      add(glass, quad(P(s, 0.7, 1.0), P(s, -0.24, 1.0), P(s, -0.24, 1.39), P(s, 0.32, 1.39)));
      add(glass, quad(P(s, -0.31, 1.0), P(s, -1.04, 1.0), P(s, -0.93, 1.39), P(s, -0.31, 1.39)));
      // C pillar panel
      add(paint, quad(P(s, -1.06, 1.0), P(s, -1.45, 1.0), P(s, -1.03, 1.405), P(s, -0.93, 1.405)));
      // air vent louvres
      for (let i = 0; i < 5; i++) add(black, tube([[s * 0.705, 1.09 + i * 0.022, -1.14 - i * 0.01], [s * 0.7, 1.11 + i * 0.022, -1.2 - i * 0.01]], 0.004, 4));
      // pillars
      add(paint, tube([[s * 0.71, 0.99, 0.77], [s * 0.61, 1.405, 0.34]], 0.03));
      add(paint, tube([[s * 0.718, 0.99, -0.275], [s * 0.617, 1.405, -0.275]], 0.03));
      add(paint, tube([[s * 0.71, 0.99, -1.45], [s * 0.61, 1.405, -1.03]], 0.03));
      add(paint, tube([[s * 0.61, 1.41, 0.34], [s * 0.615, 1.415, -1.03]], 0.028));
      // chrome window frames
      const f = (pts: number[][]) => add(chrome, tube(pts.map(([z, y]) => [s * (tumble(y) + 0.022), y, z]), 0.0085, 5, true));
      f([[0.66, 1.015], [0.3, 1.37], [-0.23, 1.37], [-0.23, 1.015]]);
      f([[-0.32, 1.015], [-0.32, 1.37], [-0.91, 1.37], [-1.02, 1.015]]);
      // drip rail & belt moulding
      add(chrome, tube([[s * 0.645, 1.385, 0.37], [s * 0.647, 1.402, -0.3], [s * 0.645, 1.39, -1.04]], 0.008));
      add(chrome, tube([[s * 0.735, 1.0, 0.75], [s * 0.737, 1.006, -1.44]], 0.008));
    });
    add(chrome, tube([[0.66, 1.022, 0.792], [-0.66, 1.022, 0.792]], 0.008));
    // wipers
    add(black, tube([[0.45, 1.035, 0.78], [0.05, 1.07, 0.75]], 0.007, 4));
    add(black, tube([[-0.1, 1.035, 0.78], [-0.5, 1.07, 0.75]], 0.007, 4));
    // roof: crowned loft
    {
      const roof = new THREE.BoxGeometry(1.25, 0.045, 1.42, 16, 1, 16);
      const p = roof.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const z = p.getZ(i);
        const u = Math.min(1, Math.abs(x) / 0.625);
        const v = Math.min(1, Math.abs(z) / 0.71);
        const crown = 0.05 * (1 - u * u) + 0.022 * (1 - v * v) - 0.018 * Math.pow(u, 8);
        p.setY(i, p.getY(i) + crown + 1.405);
        p.setZ(i, z - 0.34);
        p.setX(i, x * (1 - 0.035 * Math.pow(v, 4)));
      }
      roof.computeVertexNormals();
      add(paint, roof);
    }

    // ---------- interior ----------
    add(interior, box(1.3, 0.13, 0.3, 0, 0.95, 0.56, 0.05));
    mirrorBoth((s) => {
      add(interior, box(0.46, 0.55, 0.15, s * 0.34, 0.9, -0.33, 0.07));
      add(interior, box(0.22, 0.14, 0.1, s * 0.34, 1.22, -0.36, 0.05));
    });
    add(interior, box(1.28, 0.5, 0.18, 0, 0.87, -1.17, 0.08));
    add(black, box(1.3, 0.03, 0.3, 0, 0.99, -1.34, 0));
    this.steeringWheel.position.set(0.34, 1.0, 0.33);
    this.steeringWheel.rotation.x = -0.35;
    this.steeringWheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.014, 8, 28), black));
    this.steeringWheel.add(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.024, 0.02), black));
    this.body.add(this.steeringWheel);

    // ---------- front ----------
    add(black, box(0.82, 0.19, 0.03, 0, 0.66, 1.962, 0.008));
    for (let i = 0; i < 7; i++) add(chrome, box(0.8, 0.008, 0.012, 0, 0.587 + i * 0.0245, 1.982, 0));
    for (const x of [-0.27, 0, 0.27]) add(chrome, box(0.008, 0.17, 0.014, x, 0.66, 1.981, 0));
    add(chrome, tube([[-0.42, 0.765, 1.975], [0.42, 0.765, 1.975], [0.42, 0.555, 1.975], [-0.42, 0.555, 1.975]], 0.011, 6, true));
    {
      const emblem = new THREE.TorusGeometry(0.035, 0.008, 8, 18);
      emblem.translate(0, 0.665, 1.996);
      add(chrome, emblem);
      add(chrome, box(0.012, 0.085, 0.012, 0, 0.665, 1.998));
    }
    mirrorBoth((s) => {
      add(chrome, box(0.235, 0.165, 0.04, s * 0.555, 0.66, 1.965, 0.02));
      add(this.headMat, box(0.205, 0.135, 0.03, s * 0.555, 0.66, 1.981, 0.022));
      add(chrome, box(0.205, 0.005, 0.006, s * 0.555, 0.66, 1.998, 0));
      add(this.indicatorMat, box(0.062, 0.14, 0.05, s * 0.71, 0.66, 1.958, 0.016));
      // orange side repeater
      add(this.indicatorMat, box(0.012, 0.04, 0.09, s * 0.8, 0.67, 1.72, 0.005));
    });
    // bumpers
    for (const [z, d] of [[2.035, 1], [-2.285, -1]] as const) {
      const y = 0.475;
      const bump = tube([[0.815, y, z - d * 0.3], [0.805, y, z - d * 0.09], [0.72, y, z - d * 0.015], [0, y, z], [-0.72, y, z - d * 0.015], [-0.805, y, z - d * 0.09], [-0.815, y, z - d * 0.3]], 0.042, 10);
      bump.translate(0, -y, 0);
      bump.scale(1, 1.35, 1);
      bump.translate(0, y, 0);
      add(chrome, bump);
      mirrorBoth((s) => {
        add(black, box(0.06, 0.2, 0.07, s * 0.44, 0.49, z + d * 0.03, 0.025));
        add(black, box(0.06, 0.06, 0.12, s * 0.44, 0.43, z - d * 0.07));
      });
    }
    // ---------- rear ----------
    mirrorBoth((s) => {
      add(chrome, box(0.43, 0.175, 0.03, s * 0.49, 0.72, -2.203, 0.02));
      add(this.indicatorMat, box(0.11, 0.142, 0.03, s * 0.632, 0.72, -2.216));
      add(this.tailMat, box(0.19, 0.142, 0.032, s * 0.475, 0.72, -2.218));
      add(this.reverseMat, box(0.085, 0.062, 0.034, s * 0.33, 0.685, -2.219));
      add(this.tailMat, box(0.085, 0.072, 0.034, s * 0.33, 0.756, -2.219));
      add(chrome, box(0.4, 0.006, 0.006, s * 0.49, 0.72, -2.238, 0));
    });
    add(chrome, tube([[0.74, 0.86, -2.205], [-0.74, 0.86, -2.205]], 0.008));
    add(chrome, box(0.05, 0.02, 0.02, 0, 0.9, -2.2));
    {
      const pipe = new THREE.CylinderGeometry(0.038, 0.038, 0.45, 12, 1, true);
      pipe.rotateX(Math.PI / 2);
      pipe.translate(-0.47, 0.29, -2.08);
      add(steel, pipe);
      const hole = new THREE.CircleGeometry(0.03, 12);
      hole.rotateY(Math.PI);
      hole.translate(-0.47, 0.29, -2.3);
      add(black, hole);
    }

    // ---------- sides ----------
    mirrorBoth((s) => {
      // chrome waist strip and rocker strip
      const strip: number[][] = [];
      for (let z = -2.17; z <= 1.93; z += 0.2) strip.push([s * (widthAt(z) + 0.007), 0.775, z]);
      strip.push([s * (widthAt(1.93) + 0.007), 0.775, 1.93]);
      add(chrome, tube(strip, 0.0095, 5));
      add(chrome, box(0.02, 0.028, 1.7, s * 0.799, 0.335, 0, 0));
      // door shut lines
      for (const z of [0.74, -0.27]) add(black, box(0.006, 0.66, 0.008, s * 0.806, 0.66, z, 0));
      add(black, tube([[s * 0.806, 0.33, -0.8], [s * 0.806, 0.6, -0.84], [s * 0.806, 0.76, -0.96], [s * 0.8, 0.99, -1.08]], 0.004, 4));
      add(black, box(0.006, 0.008, 1.6, s * 0.806, 0.345, -0.03, 0));
      // handles
      for (const z of [-0.13, -0.9]) add(chrome, box(0.025, 0.026, 0.14, s * 0.81, 0.87, z));
      // mirrors
      add(chrome, tube([[s * 0.76, 0.99, 0.66], [s * 0.88, 1.07, 0.64]], 0.012));
      add(chrome, box(0.11, 0.085, 0.07, s * 0.9, 1.085, 0.645, 0.032));
      add(steel, box(0.09, 0.066, 0.006, s * 0.9, 1.085, 0.607, 0));
      // wheel arch lips
      for (const a of [-AXLE, AXLE]) {
        const pts: number[][] = [];
        for (let i = 0; i <= 14; i++) {
          const t = (i / 14) * Math.PI;
          const z = a + Math.cos(t) * ARCH_R;
          pts.push([s * (widthAt(z) - 0.008), Math.max(0.3, WHEEL_R + Math.sin(t) * ARCH_R), z]);
        }
        add(paint, tube(pts, 0.018, 6));
        const well = new THREE.CylinderGeometry(ARCH_R, ARCH_R, 0.3, 18, 1, true, 0, Math.PI);
        well.rotateZ(Math.PI / 2);
        well.rotateX(-Math.PI / 2);
        well.translate(s * 0.62, WHEEL_R, a);
        add(black, well);
      }
    });
    add(black, box(1.1, 0.14, 3.9, 0, 0.33, -0.1, 0));
    add(chrome, tube([[-0.6, 1.0, -1.7], [-0.6, 1.55, -1.82]], 0.004, 4)); // antenna

    for (const [mat, geos] of parts) {
      const merged = mergeGeometries(geos);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = mat !== glass;
      mesh.receiveShadow = mat !== glass;
      if (mat === glass) mesh.renderOrder = 2;
      this.body.add(mesh);
    }
    // interior double-sided to stay solid
    interior.side = THREE.DoubleSide;
    black.side = THREE.DoubleSide;

    // plates & badge
    const plate = new THREE.MeshStandardMaterial({ map: plateTexture(), roughness: 0.35, metalness: 0.1, emissive: 0x222222 });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.118), plate);
    front.position.set(0, 0.405, 2.085);
    const rear = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.104), plate);
    rear.position.set(0, 0.715, -2.207);
    rear.rotation.y = Math.PI;
    const badge = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.043),
      new THREE.MeshStandardMaterial({
        map: textTexture(256, 32, (g) => {
          g.font = 'italic 800 25px Arial';
          g.fillStyle = '#eef2f6';
          g.textAlign = 'center';
          g.fillText('PAYKAN 1600', 128, 25);
        }),
        transparent: true, metalness: 0.8, roughness: 0.25,
      }),
    );
    badge.position.set(-0.45, 0.855, -2.217);
    badge.rotation.y = Math.PI;
    this.body.add(front, rear, badge);

    // ---------- wheels ----------
    const tireProfile = [[0.205, -0.08], [0.26, -0.092], [0.296, -0.086], [0.31, -0.062], [0.31, -0.036], [0.298, -0.03], [0.31, -0.022], [0.31, 0.022], [0.298, 0.03], [0.31, 0.036], [0.31, 0.062], [0.296, 0.086], [0.26, 0.092], [0.205, 0.08]].map(([r, y]) => new THREE.Vector2(r, y));
    const tireG = new THREE.LatheGeometry(tireProfile, 30);
    const rimG = new THREE.LatheGeometry([[0.212, 0.075], [0.2, 0.088], [0.185, 0.06], [0.14, 0.045], [0.11, 0.06]].map(([r, y]) => new THREE.Vector2(r, y)), 30);
    const capG = new THREE.LatheGeometry([[0.135, 0.052], [0.128, 0.075], [0.1, 0.086], [0.05, 0.102], [0.035, 0.115], [0, 0.118]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
    const slotGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const c = new THREE.CircleGeometry(0.019, 8);
      c.rotateX(-Math.PI / 2);
      c.translate(Math.cos(a) * 0.163, 0.066, Math.sin(a) * 0.163);
      slotGeos.push(c);
    }
    const slotG = mergeGeometries(slotGeos)!;
    for (const [x, z] of [[0.69, AXLE], [-0.69, AXLE], [0.69, -AXLE], [-0.69, -AXLE]]) {
      const steer = new THREE.Group();
      steer.position.set(x, WHEEL_R, z);
      const spin = new THREE.Group();
      const orient = new THREE.Group();
      orient.rotation.z = x > 0 ? -Math.PI / 2 : Math.PI / 2;
      for (const [g, m] of [[tireG, rubber], [rimG, steel], [capG, chrome], [slotG, black]] as const) {
        const mesh = new THREE.Mesh(g, m);
        mesh.castShadow = true;
        orient.add(mesh);
      }
      spin.add(orient);
      steer.add(spin);
      this.root.add(steer);
      this.wheels.push({ steer, spin, front: z > 0 });
    }
    rimG.computeVertexNormals();
    steel.side = THREE.DoubleSide;

    // contact shadow (baked ambient occlusion under the car)
    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(2.15, 5.1),
      new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -4 }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.025;
    blob.renderOrder = 1;
    this.root.add(blob);

    this.headlight = new THREE.SpotLight(0xffe4b5, 0, 70, 0.55, 0.65, 1.3);
    this.headlight.position.set(0, 0.75, 1.9);
    this.headlight.target.position.set(0, -0.3, 14);
    this.body.add(this.headlight, this.headlight.target);
    this.tailGlow = new THREE.PointLight(0xff2010, 0, 6, 2);
    this.tailGlow.position.set(0, 0.7, -2.6);
    this.body.add(this.tailGlow);
    this.root.add(this.body);
  }

  update(dist: number, steer: number) {
    for (const w of this.wheels) {
      w.spin.rotation.x += dist / WHEEL_R;
      if (w.front) w.steer.rotation.y = steer;
    }
    this.steeringWheel.rotation.z = -steer * 5;
  }

  setLights(brake: boolean, reverse: boolean, night: number) {
    this.tailMat.emissiveIntensity = brake ? 4.2 : 0.3 + night * 1.1;
    this.tailGlow.intensity = brake ? 3 : night * 0.7;
    this.reverseMat.emissiveIntensity = reverse ? 2.6 : 0;
    this.headMat.emissiveIntensity = 0.25 + night * 3.2;
    this.indicatorMat.emissiveIntensity = 0.2 + night * 0.5;
    this.headlight.intensity = night * 120;
  }

  setEnvMap(tex: THREE.Texture | null) {
    for (const m of this.envMaterials) {
      if (m.envMap !== tex) {
        const had = !!m.envMap;
        m.envMap = tex;
        if (had !== !!tex) m.needsUpdate = true;
      }
    }
  }
}
