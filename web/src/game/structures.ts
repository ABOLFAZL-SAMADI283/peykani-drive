/** Roadside buildings: village houses, way-side restaurants, lamps. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvas, type Assets } from './assets';

export interface StructureKit {
  houses: THREE.Group[];
  restaurants: THREE.Group[];
  windowMat: THREE.MeshStandardMaterial;
  lampMat: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
}

class Parts {
  private map = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(m: THREE.Material, g: THREE.BufferGeometry) {
    const geo = g.index ? g.toNonIndexed() : g;
    if (!this.map.has(m)) this.map.set(m, []);
    this.map.get(m)!.push(geo);
  }
  box(m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    // world scaled uvs
    const uv = g.attributes.uv;
    const n = g.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const sx = Math.abs(n.getX(i)) > 0.5 ? d : w;
      const sy = Math.abs(n.getY(i)) > 0.5 ? d : h;
      uv.setXY(i, (uv.getX(i) * sx) / 2, (uv.getY(i) * sy) / 2);
    }
    g.rotateY(ry);
    g.translate(x, y, z);
    this.add(m, g);
  }
  group(): THREE.Group {
    const g = new THREE.Group();
    for (const [m, geos] of this.map) {
      const mesh = new THREE.Mesh(mergeGeometries(geos)!, m);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    return g;
  }
}

function gable(w: number, rise: number, d: number) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(0, rise);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d / 2);
  return g;
}

function signBoard(title: string, sub: string, bg: string, fg: string) {
  const [c, g] = canvas(1024, 220);
  g.fillStyle = bg;
  g.fillRect(0, 0, 1024, 220);
  g.strokeStyle = fg;
  g.lineWidth = 8;
  g.strokeRect(12, 12, 1000, 196);
  g.direction = 'rtl';
  g.textAlign = 'center';
  g.fillStyle = fg;
  g.font = '900 96px Vazirmatn, Tahoma';
  g.fillText(title, 512, 118);
  g.font = '500 44px Vazirmatn, Tahoma';
  g.fillText(sub, 512, 184);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.55, roughness: 0.5 });
}

export function buildStructures(a: Assets): StructureKit {
  const std = (color: number, roughness = 0.85, metalness = 0, map?: THREE.Texture) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, map: map ?? null });
  const concrete = std(0xbdb8ae, 0.9, 0, a.concrete);
  const wood = std(0xc9a27a, 0.8, 0, a.wood);
  const stone = std(0x9a948a, 0.95, 0, a.rock);
  const plaster = [std(0xd8cdb8, 0.92, 0, a.concrete), std(0xc48b66, 0.92, 0, a.concrete), std(0x9fb3ad, 0.92, 0, a.concrete)];
  const roofs = [std(0x8e2f25, 0.48, 0.55), std(0x2f5a4e, 0.48, 0.55), std(0x55606c, 0.42, 0.65)];
  const carpet = std(0x8f1f24, 0.95);
  const metal = std(0x6c737a, 0.45, 0.8);
  const frame = std(0x3b2a1d, 0.7);
  const windowMat = new THREE.MeshStandardMaterial({ color: 0x1c2730, emissive: 0xffb45a, emissiveIntensity: 0.7, roughness: 0.1, metalness: 0.6 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffb04a, emissiveIntensity: 5, side: THREE.DoubleSide });

  const windows = (p: Parts, z: number, y: number, xs: number[]) => {
    for (const x of xs) {
      p.box(windowMat, 0.95, 1.05, 0.06, x, y, z);
      p.box(frame, 1.1, 0.09, 0.14, x, y + 0.57, z);
      p.box(frame, 1.1, 0.09, 0.14, x, y - 0.57, z);
      p.box(frame, 0.07, 1.05, 0.1, x, y, z + 0.02);
    }
  };

  // houses face +Z
  const houses = [0, 1, 2].map((i) => {
    const p = new Parts();
    const w = 6 + i * 1.3;
    const d = 4.6 + (i % 2);
    const h = i === 2 ? 5.2 : 3.1;
    p.box(stone, w + 0.3, 1.6, d + 0.3, 0, -0.35, 0);
    p.box(plaster[i], w, h, d, 0, 0.45 + h / 2, 0);
    const roof = gable(w + 1, 1.7, d + 0.9);
    roof.translate(0, 0.45 + h, 0);
    p.add(roofs[i], roof);
    p.box(wood, 1, 2.1, 0.08, -w * 0.28, 1.5, d / 2 + 0.02);
    windows(p, d / 2 + 0.01, 1.85, [w * 0.08, w * 0.34]);
    if (h > 4) {
      windows(p, d / 2 + 0.01, 4.1, [-w * 0.3, 0, w * 0.3]);
      p.box(wood, w + 0.4, 0.14, 1.3, 0, 3.05, d / 2 + 0.55);
      p.box(frame, w + 0.4, 0.08, 0.08, 0, 3.95, d / 2 + 1.15);
      for (let x = -w / 2; x <= w / 2; x += 0.55) p.box(frame, 0.05, 0.85, 0.05, x, 3.53, d / 2 + 1.15);
    }
    p.box(stone, 0.5, 1.3, 0.5, w * 0.3, h + 1.6, -0.8);
    return p.group();
  });

  const names: [string, string, string][] = [
    ['رستوران کوهپایه', 'کباب کوبیده · قزل‌آلا · چای زغالی', '#6d1812'],
    ['سفره‌خانه سیاه‌بیشه', 'آش رشته · املت · دیزی', '#0f3d30'],
  ];
  const restaurants = names.map(([title, sub, bg], i) => {
    const p = new Parts();
    p.box(stone, 14, 1.4, 6.6, 0, -0.45, -1);
    p.box(plaster[i], 13, 3.3, 4.6, 0, 1.9, -2);
    windows(p, 0.33, 1.9, [-5, -3.3, -1.6, 1.6, 3.3, 5]);
    p.box(wood, 1.3, 2.3, 0.08, 0, 1.4, 0.32);
    p.box(roofs[i], 14.2, 0.16, 8, 0, 3.75, -0.4);
    for (const x of [-6.6, -2.2, 2.2, 6.6]) p.box(wood, 0.18, 3.5, 0.18, x, 1.9, 3.3);
    // takht: traditional wooden beds with carpets
    for (const x of [-4.4, 4.4]) {
      p.box(wood, 2.6, 0.14, 1.9, x, 0.65, 1.95);
      p.box(carpet, 2.4, 0.04, 1.7, x, 0.74, 1.95);
      for (const lx of [-1.15, 1.15]) for (const lz of [-0.8, 0.8]) p.box(wood, 0.12, 0.4, 0.12, x + lx, 0.4, 1.95 + lz);
      for (const lx of [-1.25, 1.25]) p.box(wood, 0.08, 0.55, 1.9, x + lx, 1.0, 1.95);
      p.box(wood, 2.6, 0.55, 0.08, x, 1.0, 1.05);
    }
    for (let x = -6; x <= 6; x += 1.5) {
      const b = new THREE.SphereGeometry(0.085, 8, 6);
      b.translate(x, 3.45 + Math.sin(x * 2) * 0.05, 3.45);
      p.add(lampMat, b);
    }
    p.box(metal, 9.4, 2.1, 0.12, 0, 4.9, 1.4);
    const g = p.group();
    const board = new THREE.Mesh(new THREE.PlaneGeometry(9.2, 1.98), signBoard(title, sub, bg, '#ffe9b8'));
    board.position.set(0, 4.9, 1.47);
    g.add(board);
    return g;
  });

  return { houses, restaurants, windowMat, lampMat, concrete, metal, wood };
}
