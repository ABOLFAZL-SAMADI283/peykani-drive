/** Persian road signs, drawn with correct RTL shaping on canvas. */
import * as THREE from 'three';
import { canvas } from './assets';

type Style = 'blue' | 'green' | 'yellow' | 'brown' | 'red';

interface SignDef {
  text: string;
  style: Style;
  icon?: 'curve' | 'fall' | 'fork' | 'fuel' | 'mountain';
}

export const SIGNS: SignDef[] = [
  { text: 'جاده چالوس\nخوش آمدید', style: 'green', icon: 'mountain' },
  { text: 'از اینجا به بعد اینترنت قطع می‌شود', style: 'blue' },
  { text: 'پیچ بعدی اعتمادبه‌نفس شما را می‌گیرد', style: 'yellow', icon: 'curve' },
  { text: 'خطر سقوط پیکان', style: 'yellow', icon: 'fall' },
  { text: 'به مقصدی که هنوز مشخص نیست خوش آمدید', style: 'green' },
  { text: 'جاده تمام نمی‌شود،\nبنزین چرا!', style: 'blue', icon: 'fuel' },
  { text: 'راننده عزیز،\nبا پیکان پرواز نکن', style: 'red' },
  { text: 'رستوران بعدی،\nقیمت‌ها محرمانه است', style: 'brown', icon: 'fork' },
  { text: 'مرزن‌آباد ۲۴\nچالوس ∞', style: 'green' },
  { text: 'سبقت از پیکان\nدر شأن شما نیست', style: 'blue' },
  { text: 'مه غلیظ؛\nاحساسات خود را کنترل کنید', style: 'yellow' },
  { text: 'ترمز بگیرید،\nمنظره فرار نمی‌کند', style: 'brown', icon: 'mountain' },
  { text: 'پلیس راه:\nچای خوردن پشت فرمان ممنوع', style: 'red' },
];

const COLORS: Record<Style, [string, string]> = {
  blue: ['#12479a', '#ffffff'],
  green: ['#0d6a43', '#ffffff'],
  yellow: ['#f2b705', '#17130a'],
  brown: ['#6e3f21', '#fff5e2'],
  red: ['#f1efe8', '#a51212'],
};

function wrap(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  for (const part of text.split('\n')) {
    let line = '';
    for (const word of part.split(' ')) {
      const test = line ? `${line} ${word}` : word;
      if (g.measureText(test).width > max && line) {
        lines.push(line);
        line = word;
      } else line = test;
    }
    lines.push(line);
  }
  return lines;
}

function drawIcon(g: CanvasRenderingContext2D, icon: NonNullable<SignDef['icon']>, color: string) {
  g.save();
  g.translate(110, 160);
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 15;
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  if (icon === 'curve') {
    g.moveTo(10, 70);
    g.bezierCurveTo(10, 0, -55, 30, -20, -45);
    g.stroke();
    g.beginPath();
    g.moveTo(-48, -38);
    g.lineTo(-16, -68);
    g.lineTo(6, -30);
    g.fill();
  } else if (icon === 'fall') {
    g.moveTo(-70, 10);
    g.lineTo(0, 10);
    g.lineTo(20, 70);
    g.lineTo(70, 70);
    g.stroke();
    g.rotate(0.55);
    g.fillRect(-10, -52, 74, 24);
    g.fillRect(8, -70, 36, 20);
  } else if (icon === 'fork') {
    for (const x of [-42, -28, -14]) {
      g.moveTo(x, -60);
      g.lineTo(x, -25);
    }
    g.moveTo(-42, -25);
    g.lineTo(-14, -25);
    g.moveTo(-28, -25);
    g.lineTo(-28, 65);
    g.moveTo(32, 65);
    g.lineTo(32, -60);
    g.quadraticCurveTo(62, -30, 32, 0);
    g.stroke();
  } else if (icon === 'fuel') {
    g.strokeRect(-45, -55, 60, 115);
    g.fillRect(-35, -44, 40, 34);
    g.moveTo(15, -10);
    g.quadraticCurveTo(50, -5, 40, 45);
    g.quadraticCurveTo(62, 55, 55, -35);
    g.lineTo(35, -55);
    g.stroke();
  } else {
    g.moveTo(-75, 55);
    g.lineTo(-20, -45);
    g.lineTo(5, 0);
    g.lineTo(28, -28);
    g.lineTo(78, 55);
    g.closePath();
    g.fill();
  }
  g.restore();
}

const cache = new Map<number, THREE.MeshStandardMaterial>();

export function signMaterial(i: number): THREE.MeshStandardMaterial {
  const hit = cache.get(i);
  if (hit) return hit;
  const def = SIGNS[i];
  const [bg, fg] = COLORS[def.style];
  const [c, g] = canvas(768, 320);
  g.fillStyle = bg;
  g.fillRect(0, 0, 768, 320);
  g.strokeStyle = fg;
  g.lineWidth = 9;
  g.beginPath();
  g.roundRect(14, 14, 740, 292, 22);
  g.stroke();
  if (def.icon) drawIcon(g, def.icon, fg);
  const left = def.icon ? 210 : 44;
  const width = 724 - left;
  g.direction = 'rtl';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = fg;
  let size = 84;
  let lines: string[] = [];
  do {
    g.font = `800 ${size}px Vazirmatn, Tahoma, sans-serif`;
    lines = wrap(g, def.text, width);
    size -= 4;
  } while ((lines.length * size * 1.45 > 270 || lines.some((l) => g.measureText(l).width > width)) && size > 30);
  const lh = (size + 4) * 1.4;
  lines.forEach((l, n) => g.fillText(l, left + width / 2, 164 + (n - (lines.length - 1) / 2) * lh));
  // weathering
  for (let k = 0; k < 500; k++) {
    g.fillStyle = `rgba(60,45,30,${Math.random() * 0.08})`;
    g.fillRect(Math.random() * 768, 220 + Math.random() * Math.random() * 100, 3, 3 + Math.random() * 10);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.42, metalness: 0.15, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 });
  cache.set(i, m);
  return m;
}
