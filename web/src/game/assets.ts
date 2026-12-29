/** Texture loading & procedural texture generation. */
import * as THREE from 'three';
import asphaltUrl from '../assets/asphalt.jpg';
import rockUrl from '../assets/rock.jpg';
import groundUrl from '../assets/ground.jpg';
import leavesUrl from '../assets/leaves.jpg';
import pineUrl from '../assets/pine.jpg';
import { hash2, lerp, rng } from './math';
import type { Level } from './settings';

export interface Assets {
  asphalt: THREE.Texture;
  rock: THREE.Texture;
  ground: THREE.Texture;
  noise: THREE.DataTexture;
  foliage: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  wood: THREE.CanvasTexture;
  soft: THREE.CanvasTexture;
  smoke: THREE.CanvasTexture;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('image load failed'));
    img.src = src;
  });
}

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

/** Tileable multi-octave value noise in RGBA (4 independent channels). */
function noiseTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const periodic = (x: number, y: number, p: number, seed: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const h = (a: number, b: number) => hash2((a % p) + seed * 131, (b % p) + seed * 57);
    return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      for (let c = 0; c < 4; c++) {
        let s = 0;
        let a = 0.5;
        let p = c === 3 ? 32 : 4 << (c === 1 ? 1 : 0);
        for (let o = 0; o < 4; o++) {
          s += a * periodic((x / size) * p, (y / size) * p, p, c * 7 + o + 1);
          a *= 0.5;
          p *= 2;
        }
        data[(y * size + x) * 4 + c] = Math.min(255, s * 272);
      }
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Turns a photo on a black background into an alpha card. */
function keyBlack(img: HTMLImageElement, size: number): HTMLCanvasElement {
  const [c, g] = canvas(size, size);
  g.drawImage(img, 0, 0, size, size);
  const d = g.getImageData(0, 0, size, size);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const m = Math.max(p[i], p[i + 1], p[i + 2]);
    const a = Math.min(1, Math.max(0, (m - 16) / 26));
    p[i + 3] = a * 255;
    if (a < 0.99) {
      // bleed a leafy colour into transparent pixels to avoid dark halos
      p[i] = 52;
      p[i + 1] = 74;
      p[i + 2] = 34;
    }
  }
  g.putImageData(d, 0, 0);
  return c;
}

/**
 * Vegetation atlas (all foliage in one material / one draw call per species):
 *  TL broadleaf cluster · TR pine branch · BL bark · BR grass tuft
 */
function foliageAtlas(leaves: HTMLImageElement, pine: HTMLImageElement): HTMLCanvasElement {
  const S = 512;
  const [c, g] = canvas(S * 2, S * 2);
  g.drawImage(keyBlack(leaves, S), 0, 0);
  g.drawImage(keyBlack(pine, S), S, 0);
  // bark
  g.fillStyle = '#4a3a2c';
  g.fillRect(0, S, S, S);
  const r = rng(5);
  for (let i = 0; i < 2600; i++) {
    const x = r() * S;
    const y = S + r() * S;
    const l = 8 + r() * 46;
    const v = r();
    g.fillStyle = v > 0.6 ? `rgba(128,108,86,${0.2 + r() * 0.35})` : `rgba(20,13,8,${0.25 + r() * 0.4})`;
    g.fillRect(x, y, 1.5 + r() * 5, Math.min(l, S * 2 - y));
  }
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(92,112,52,${r() * 0.35})`;
    g.beginPath();
    g.ellipse(20 + r() * (S - 40), S + 20 + r() * (S - 40), 4 + r() * 16, 3 + r() * 10, 0, 0, Math.PI * 2);
    g.fill();
  }
  // grass tuft
  g.lineCap = 'round';
  for (let i = 0; i < 240; i++) {
    const x = S + S / 2 + (r() - 0.5) * S * 0.6;
    const tipx = x + (r() - 0.5) * S * 0.42;
    const top = S * 2 - 80 - r() * (S - 110);
    const light = 26 + r() * 26;
    g.strokeStyle = `hsl(${70 + r() * 35}, ${38 + r() * 22}%, ${light}%)`;
    g.lineWidth = 3 + r() * 5;
    g.beginPath();
    g.moveTo(x, S * 2 - 2);
    g.quadraticCurveTo(x, (top + S * 2) / 2, tipx, top);
    g.stroke();
  }
  for (let i = 0; i < 26; i++) {
    g.fillStyle = r() > 0.5 ? '#e9d36b' : '#e7e4d6';
    g.beginPath();
    g.arc(S + 90 + r() * (S - 180), S + 150 + r() * 250, 3 + r() * 3, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

function concreteCanvas(): HTMLCanvasElement {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#8d877d';
  g.fillRect(0, 0, 256, 256);
  const r = rng(9);
  for (let i = 0; i < 5000; i++) {
    const v = 90 + r() * 90;
    g.fillStyle = `rgba(${v},${v - 4},${v - 10},0.3)`;
    g.fillRect(r() * 256, r() * 256, 1 + r() * 3, 1 + r() * 3);
  }
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(50,44,34,${0.05 + r() * 0.12})`;
    g.fillRect(r() * 256, r() * 100, 2 + r() * 14, 40 + r() * 200);
  }
  g.strokeStyle = 'rgba(40,36,30,.5)';
  g.lineWidth = 2;
  for (let y = 0; y <= 256; y += 64) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(256, y);
    g.stroke();
  }
  return c;
}

function woodCanvas(): HTMLCanvasElement {
  const [c, g] = canvas(256, 256);
  const r = rng(12);
  for (let x = 0; x < 256; x += 32) {
    g.fillStyle = `hsl(${22 + r() * 10}, ${34 + r() * 14}%, ${24 + r() * 12}%)`;
    g.fillRect(x, 0, 31, 256);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(20,10,4,${r() * 0.25})`;
      g.fillRect(x + r() * 30, r() * 256, 1, 10 + r() * 60);
    }
  }
  return c;
}

function radial(inner: string, outer: string, puffs = 0): HTMLCanvasElement {
  const [c, g] = canvas(128, 128);
  const blob = (x: number, y: number, rad: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, inner);
    gr.addColorStop(1, outer);
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  };
  if (!puffs) blob(64, 64, 64);
  const r = rng(3);
  for (let i = 0; i < puffs; i++) blob(34 + r() * 60, 34 + r() * 60, 18 + r() * 20);
  return c;
}

function tex(src: HTMLCanvasElement | HTMLImageElement, repeat = true, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(src);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const originals = new WeakMap<THREE.Texture, CanvasImageSource & { width: number; height: number }>();

export function applyTextureQuality(assets: Assets, level: Level, maxAniso: number) {
  const scale = level === 'low' ? 0.5 : level === 'medium' ? 0.75 : 1;
  const aniso = level === 'ultra' ? Math.min(16, maxAniso) : level === 'high' ? Math.min(8, maxAniso) : level === 'medium' ? Math.min(4, maxAniso) : 1;
  for (const t of [assets.asphalt, assets.rock, assets.ground, assets.foliage, assets.concrete, assets.wood]) {
    let orig = originals.get(t);
    if (!orig) {
      orig = t.image as HTMLImageElement;
      originals.set(t, orig);
    }
    const w = Math.round(orig.width * scale);
    if ((t.image as { width: number }).width !== w) {
      const [c, g] = canvas(w, Math.round(orig.height * scale));
      g.drawImage(orig, 0, 0, c.width, c.height);
      t.dispose();
      t.image = c;
    }
    t.anisotropy = aniso;
    t.needsUpdate = true;
  }
}

export async function loadAssets(progress: (f: number, label: string) => Promise<void>): Promise<Assets> {
  await progress(0.04, 'بارگذاری تصاویر');
  const [asphalt, rock, ground, leaves, pine] = await Promise.all(
    [asphaltUrl, rockUrl, groundUrl, leavesUrl, pineUrl].map(loadImage),
  );
  await progress(0.14, 'ساخت نویز رویه‌ای');
  const noise = noiseTexture();
  await progress(0.26, 'ساخت تکسچر پوشش گیاهی');
  const foliage = tex(foliageAtlas(leaves, pine), false);
  const t = (i: HTMLImageElement) => {
    const x = tex(i);
    x.wrapS = x.wrapT = THREE.MirroredRepeatWrapping;
    return x;
  };
  return {
    asphalt: t(asphalt),
    rock: t(rock),
    ground: t(ground),
    noise,
    foliage,
    concrete: tex(concreteCanvas()),
    wood: tex(woodCanvas()),
    soft: tex(radial('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), false),
    smoke: tex(radial('rgba(255,255,255,.45)', 'rgba(255,255,255,0)', 14), false),
  };
}
