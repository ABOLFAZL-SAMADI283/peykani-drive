/** Minimal racing HUD: mini map, stereo, pause, speedometer and touch controls. */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Engine } from '../game/engine';
import { Radio } from './Radio';

function MiniMap({ engine }: { engine: Engine }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = () => {
      const c = ref.current;
      if (!c) return;
      const g = c.getContext('2d')!;
      const W = c.width;
      const { road, river } = engine.mapData();
      g.clearRect(0, 0, W, W);
      g.save();
      g.beginPath();
      g.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = 'rgba(9,14,18,0.68)';
      g.fillRect(0, 0, W, W);
      const k = W / 260;
      const X = (p: [number, number, number]) => W / 2 + p[0] * k;
      const Y = (p: [number, number, number]) => W * 0.68 - p[1] * k;
      const path = (off: number) => {
        g.beginPath();
        road.forEach((p, i) => (i ? g.lineTo(X(p) + off, Y(p)) : g.moveTo(X(p) + off, Y(p))));
      };
      g.lineCap = g.lineJoin = 'round';
      if (river) {
        path(river * 34 * k * 1.6);
        g.strokeStyle = 'rgba(70,170,200,0.55)';
        g.lineWidth = 7;
        g.stroke();
      }
      path(0);
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 17;
      g.stroke();
      g.strokeStyle = '#f4efe6';
      g.lineWidth = 6;
      g.stroke();
      for (let i = 1; i < road.length; i++) {
        const f = road[i][2];
        if (!f) continue;
        g.beginPath();
        g.moveTo(X(road[i - 1]), Y(road[i - 1]));
        g.lineTo(X(road[i]), Y(road[i]));
        g.strokeStyle = f === 1 ? '#8b7bd8' : f === 2 ? '#4fc3e8' : '#ffb14a';
        g.lineWidth = 8;
        g.stroke();
      }
      g.translate(W / 2, W * 0.68);
      g.fillStyle = '#2f7bff';
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(0, -13);
      g.lineTo(10, 10);
      g.lineTo(0, 5);
      g.lineTo(-10, 10);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
    };
    draw();
    const t = setInterval(draw, 66);
    return () => clearInterval(t);
  }, [engine]);
  return (
    <canvas ref={ref} width={260} height={260} className="safe-t safe-l absolute h-[clamp(74px,24vh,150px)] w-[clamp(74px,24vh,150px)] rounded-full ring-1 ring-white/20" />
  );
}

const polar = (a: number, r: number) => [100 + Math.cos((a * Math.PI) / 180) * r, 100 + Math.sin((a * Math.PI) / 180) * r];
const arc = (from: number, to: number, r: number) => {
  const [x1, y1] = polar(from, r);
  const [x2, y2] = polar(to, r);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2} ${y2}`;
};
const MAX = 220;

function Speedometer({ engine }: { engine: Engine }) {
  const speed = useRef<SVGTextElement>(null);
  const gear = useRef<SVGTextElement>(null);
  const gearBox = useRef<SVGRectElement>(null);
  const bar = useRef<SVGPathElement>(null);
  const rpm = useRef<SVGPathElement>(null);
  const nitro = useRef<SVGPathElement>(null);
  const needle = useRef<SVGGElement>(null);
  useEffect(
    () =>
      engine.subscribe((h) => {
        if (!speed.current) return;
        speed.current.textContent = String(Math.round(h.kmh));
        const f = Math.min(1, h.kmh / MAX);
        bar.current!.style.strokeDashoffset = String(1 - f);
        needle.current!.setAttribute('transform', `rotate(${135 + f * 270} 100 100)`);
        rpm.current!.style.strokeDashoffset = String(1 - Math.min(1, h.rpm / 6200));
        nitro.current!.style.strokeDashoffset = String(1 - h.nitro);
        nitro.current!.style.stroke = h.boosting ? '#ffffff' : '#38d5ff';
        gear.current!.textContent = h.gear;
        const rev = h.gear === 'R';
        gear.current!.style.fill = rev ? '#fff' : '#ffb35c';
        gearBox.current!.style.fill = rev ? '#d0302a' : 'rgba(255,255,255,0.09)';
      }),
    [engine],
  );
  return (
    <svg viewBox="0 0 200 200" direction="ltr" className="safe-r absolute top-[clamp(58px,15vh,120px)] h-[clamp(124px,34vh,250px)] w-[clamp(124px,34vh,250px)] text-white">
      <defs>
        <radialGradient id="dial">
          <stop offset="55%" stopColor="rgba(6,8,14,0.66)" />
          <stop offset="100%" stopColor="rgba(6,8,14,0.2)" />
        </radialGradient>
        <linearGradient id="spd" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#ffd27a" />
          <stop offset="1" stopColor="#ff4d2e" />
        </linearGradient>
      </defs>
      <circle cx="100" cy="100" r="96" fill="url(#dial)" />
      <path d={arc(135, 405, 86)} fill="none" stroke="rgba(255,255,255,0.13)" strokeWidth="7" />
      <path ref={bar} d={arc(135, 405, 86)} fill="none" stroke="url(#spd)" strokeWidth="7" pathLength={1} strokeDasharray="1 2" strokeDashoffset="1" />
      {Array.from({ length: 23 }, (_, i) => {
        const a = 135 + (i / 22) * 270;
        const [x1, y1] = polar(a, 80);
        const [x2, y2] = polar(a, i % 2 ? 76 : 72);
        const [tx, ty] = polar(a, 61);
        return (
          <g key={i}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="white" strokeOpacity={i % 2 ? 0.35 : 0.8} strokeWidth={i % 2 ? 1 : 1.8} />
            {i % 4 === 0 && <text x={tx} y={ty + 3} fill="white" fillOpacity="0.6" fontSize="8" textAnchor="middle" fontWeight="800">{i * 10}</text>}
          </g>
        );
      })}
      <g ref={needle} transform="rotate(135 100 100)">
        <path d="M 148 98.4 L 184 100 L 148 101.6 Z" fill="#ff5b33" />
      </g>
      <text ref={speed} x="100" y="108" textAnchor="middle" fill="white" fontSize="44" fontWeight="900" fontStyle="italic">0</text>
      <text x="100" y="121" textAnchor="middle" fill="white" fillOpacity="0.55" fontSize="8" letterSpacing="2" fontWeight="800">KM/H</text>
      <path d={arc(230, 310, 45)} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="3" />
      <path ref={rpm} d={arc(230, 310, 45)} fill="none" stroke="#fff" strokeOpacity="0.7" strokeWidth="3" pathLength={1} strokeDasharray="1 2" />
      <rect ref={gearBox} x="85" y="127" width="30" height="27" rx="6" fill="rgba(255,255,255,0.09)" />
      <text ref={gear} x="100" y="147" textAnchor="middle" fontSize="19" fontWeight="900" fill="#ffb35c">1</text>
      {/* nitro energy */}
      <path d={arc(52, 128, 86)} fill="none" stroke="rgba(56,213,255,0.18)" strokeWidth="9" strokeLinecap="round" />
      <g transform="translate(200 0) scale(-1 1)">
        <path ref={nitro} d={arc(52, 128, 86)} fill="none" stroke="#38d5ff" strokeWidth="9" strokeLinecap="round" pathLength={1} strokeDasharray="1 2" style={{ filter: 'drop-shadow(0 0 4px #38d5ff)' }} />
      </g>
      <text x="100" y="173" textAnchor="middle" fill="#9feaff" fontSize="7" fontWeight="900" letterSpacing="3">NITRO</text>
    </svg>
  );
}

function hold(set: (v: boolean) => void) {
  const on = (e: RPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.dataset.on = '1';
    set(true);
    navigator.vibrate?.(8);
  };
  const off = (e: RPointerEvent<HTMLButtonElement>) => {
    delete e.currentTarget.dataset.on;
    set(false);
  };
  return { onPointerDown: on, onPointerUp: off, onPointerCancel: off, onLostPointerCapture: off };
}

function TouchControls({ engine }: { engine: Engine }) {
  const scale = engine.settings.buttonScale;
  const wheel = useRef<SVGSVGElement>(null);
  const start = useRef<{ x: number; id: number } | null>(null);
  const cameraDrag = useRef<{ x: number; y: number; id: number } | null>(null);
  const t = engine.input.touch;

  useEffect(() => () => engine.input.reset(), [engine]);

  const move = (e: RPointerEvent<HTMLDivElement>) => {
    if (start.current?.id !== e.pointerId) return;
    const range = e.currentTarget.clientWidth * 0.4;
    const v = Math.max(-1, Math.min(1, (e.clientX - start.current.x) / range));
    t.steer = Math.sign(v) * Math.pow(Math.abs(v), 1.25);
    wheel.current!.style.transform = `rotate(${v * 110}deg)`;
  };
  const end = () => {
    start.current = null;
    t.steer = 0;
    if (wheel.current) wheel.current.style.transform = 'rotate(0deg)';
  };
  const moveCamera = (e: RPointerEvent<HTMLDivElement>) => {
    const previous = cameraDrag.current;
    if (!previous || previous.id !== e.pointerId) return;
    engine.orbitCamera(e.clientX - previous.x, e.clientY - previous.y);
    cameraDrag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const endCamera = (e: RPointerEvent<HTMLDivElement>) => {
    if (cameraDrag.current?.id === e.pointerId) cameraDrag.current = null;
  };
  const size = (base: string) => `calc(${base} * ${scale})`;
  const pedal = 'pointer-events-auto touch-none-all grid place-items-center border border-white/25 bg-black/35 text-white backdrop-blur-sm transition-transform data-[on]:scale-95';

  return (
    <>
      <div
        role="group"
        aria-label="برای چرخاندن دوربین بکشید"
        className="pointer-events-auto touch-none-all absolute left-[27%] top-[38%] grid h-[24%] w-[46%] select-none place-items-center rounded-full border border-white/[0.035] bg-black/[0.01] text-[10px] text-white/25"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          cameraDrag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        }}
        onPointerMove={moveCamera}
        onPointerUp={endCamera}
        onPointerCancel={endCamera}
        onLostPointerCapture={endCamera}
      >
        چرخش دوربین
      </div>
      <div
        className="safe-l safe-b touch-none-all pointer-events-auto absolute rounded-full"
        style={{ width: size('clamp(124px,36vh,200px)'), height: size('clamp(124px,36vh,200px)') }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { x: e.clientX, id: e.pointerId };
          if (wheel.current) wheel.current.style.transition = 'none';
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      >
        <svg ref={wheel} viewBox="0 0 200 200" className="h-full w-full drop-shadow-xl transition-transform duration-100">
          <circle cx="100" cy="100" r="84" fill="rgba(0,0,0,0.22)" stroke="rgba(10,10,14,0.72)" strokeWidth="24" />
          <circle cx="100" cy="100" r="96" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.5" />
          <circle cx="100" cy="100" r="72" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5" />
          <path d="M 28 100 H 172 M 100 100 V 172" stroke="rgba(235,238,242,0.7)" strokeWidth="9" strokeLinecap="round" />
          <circle cx="100" cy="100" r="23" fill="#14161d" stroke="rgba(255,255,255,0.5)" strokeWidth="2" />
          <path d="M 92 103 L 100 90 L 108 103 L 100 112 Z" fill="#ffb35c" />
          <rect x="95" y="6" width="10" height="21" rx="3" fill="#ff8a3d" />
        </svg>
      </div>

      <div className="safe-r safe-b absolute flex items-end gap-3">
        <button aria-label="ترمز و دنده عقب" className={`${pedal} rounded-2xl data-[on]:bg-red-600/50`} style={{ width: size('clamp(62px,17vh,96px)'), height: size('clamp(72px,21vh,116px)') }} {...hold((v) => (t.brake = v))}>
          <svg viewBox="0 0 40 40" className="w-1/2" fill="none" stroke="currentColor" strokeWidth="2.5">
            <rect x="6" y="11" width="28" height="18" rx="5" />
            <path d="M11 17h18M11 23h18" />
          </svg>
        </button>
        <div className="flex flex-col items-center gap-3">
          <button aria-label="نیترو" className={`${pedal} rounded-full border-cyan-300/60 text-cyan-200 shadow-[0_0_18px_rgba(56,213,255,0.35)] data-[on]:bg-cyan-500/55`} style={{ width: size('clamp(48px,13vh,72px)'), height: size('clamp(48px,13vh,72px)') }} {...hold((v) => (t.nitro = v))}>
            <span className="text-sm font-black italic">N₂O</span>
          </button>
          <button aria-label="گاز" className={`${pedal} rounded-[26px] data-[on]:bg-amber-500/55`} style={{ width: size('clamp(70px,19vh,108px)'), height: size('clamp(92px,28vh,150px)') }} {...hold((v) => (t.throttle = v))}>
            <svg viewBox="0 0 40 60" className="w-2/5" fill="none" stroke="currentColor" strokeWidth="2.5">
              <rect x="10" y="4" width="20" height="52" rx="8" />
              <path d="M15 16h10M15 24h10M15 32h10M15 40h10" />
            </svg>
          </button>
        </div>
      </div>
    </>
  );
}

export function Hud({ engine, onPause }: { engine: Engine; onPause: () => void }) {
  const [touch, setTouch] = useState(() => window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);
  const [hint, setHint] = useState(true);
  useEffect(() => {
    const onTouch = () => setTouch(true);
    window.addEventListener('touchstart', onTouch, { once: true });
    const t = setTimeout(() => setHint(false), 7000);
    return () => {
      window.removeEventListener('touchstart', onTouch);
      clearTimeout(t);
    };
  }, []);
  return (
    <div className="anim-rise pointer-events-none absolute inset-0 z-20">
      <MiniMap engine={engine} />
      <Radio engine={engine} />
      <button aria-label="توقف بازی" onClick={onPause} className="glass safe-t safe-r pointer-events-auto absolute grid h-11 w-11 place-items-center rounded-full text-white transition hover:bg-white/15 active:scale-90">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
          <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
        </svg>
      </button>
      <Speedometer engine={engine} />
      <div dir="rtl" className="glass absolute left-1/2 top-28 hidden -translate-x-1/2 whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-medium text-white/85 portrait:block">
        برای تجربه‌ی بهتر، گوشی را افقی بگیرید
      </div>
      {touch ? (
        <TouchControls engine={engine} />
      ) : (
        <div dir="rtl" className={`glass safe-b absolute left-1/2 flex -translate-x-1/2 gap-4 whitespace-nowrap rounded-full px-5 py-2 text-xs font-medium text-white/85 transition-opacity duration-1000 ${hint ? 'opacity-100' : 'opacity-0'}`}>
          <span><b dir="ltr">W A S D</b> / جهت‌ها: رانندگی</span>
          <span><b>Shift</b>: نیترو</span>
          <span><b>M</b>: موسیقی</span>
          <span><b>Esc</b>: توقف</span>
        </div>
      )}
    </div>
  );
}
