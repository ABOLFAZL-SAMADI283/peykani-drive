/** Compact car stereo (top centre). Uses the standard Android file picker. */
import { useEffect, useRef, useState } from 'react';
import type { Engine } from '../game/engine';

const fmt = (t: number) => (Number.isFinite(t) ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : '0:00');

const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d={d} />
  </svg>
);
const PLAY = 'M8 5v14l11-7z';
const PAUSE = 'M6 5h4v14H6zM14 5h4v14h-4z';
const NEXT = 'M5 5l10 7-10 7zM17 5h2.5v14H17z';
const PREV = 'M19 5L9 12l10 7zM4.5 5H7v14H4.5z';
const ADD = 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z';
const VOL = 'M4 9v6h4l5 5V4L8 9zM16 8.5a4.5 4.5 0 010 7z';

export function Radio({ engine }: { engine: Engine }) {
  const stereo = engine.stereo;
  const [, setTick] = useState(0);
  const [panel, setPanel] = useState<'none' | 'list' | 'volume'>('none');
  const file = useRef<HTMLInputElement>(null);
  const bars = useRef<HTMLDivElement>(null);
  const openPicker = () => {
    stereo.picking = true;
    file.current?.click();
  };
  const seek = useRef<HTMLInputElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const dur = useRef<HTMLSpanElement>(null);
  const seeking = useRef(false);

  useEffect(() => stereo.subscribe(() => setTick((v) => v + 1)), [stereo]);

  useEffect(() => {
    let raf = 0;
    const data = new Uint8Array(32);
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const el = stereo.el;
      const an = engine.audio.analyser;
      if (stereo.playing && an) an.getByteFrequencyData(data);
      else data.fill(0);
      bars.current?.childNodes.forEach((n, i) => {
        (n as HTMLElement).style.height = `${2 + (data[i * 2 + 1] / 255) * 18}px`;
      });
      const d = el.duration || 0;
      if (seek.current && !seeking.current) {
        const f = d ? el.currentTime / d : 0;
        seek.current.value = String(f * 1000);
        seek.current.style.setProperty('--fill', `${f * 100}%`);
      }
      if (time.current) time.current.textContent = fmt(el.currentTime);
      if (dur.current) dur.current.textContent = fmt(d);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, stereo]);

  const track = stereo.current;
  const btn = 'grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/85 transition hover:bg-white/10 active:scale-90 disabled:opacity-30';
  const name = track?.name ?? 'ضبط پیکان — آهنگ اضافه کنید';
  const long = name.length > 28;

  return (
    <div className="safe-t pointer-events-auto absolute left-1/2 z-10 w-[min(330px,calc(100vw-190px))] min-w-[230px] -translate-x-1/2 text-white">
      <div className="glass rounded-2xl px-2.5 pb-1 pt-1.5">
        <div className="flex items-center gap-2" dir="ltr">
          <div ref={bars} className="flex h-5 w-8 shrink-0 items-end justify-between">
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i} className="w-[3px] rounded-sm bg-gradient-to-t from-orange-500 to-amber-200" style={{ height: 2 }} />
            ))}
          </div>
          <button className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-center text-[11px] font-medium" onClick={() => (track ? setPanel(panel === 'list' ? 'none' : 'list') : openPicker())}>
            <span key={name} className={`inline-block ${long && stereo.playing ? 'anim-marquee' : long ? 'max-w-full truncate align-bottom' : ''}`} dir="auto">
              {long && stereo.playing ? `${name}   •   ${name}   •   ` : name}
            </span>
          </button>
          <button aria-label="افزودن موسیقی" className={btn} onClick={openPicker}>
            <Icon d={ADD} />
          </button>
        </div>
        <div className="flex items-center gap-1" dir="ltr">
          <button aria-label="قبلی" className={btn} disabled={!track} onClick={() => stereo.prev()}>
            <Icon d={PREV} size={14} />
          </button>
          <button aria-label={stereo.playing ? 'توقف' : 'پخش'} className={`${btn} bg-white/10`} onClick={() => (track ? stereo.toggle() : openPicker())}>
            <Icon d={stereo.playing ? PAUSE : PLAY} />
          </button>
          <button aria-label="بعدی" className={btn} disabled={!track} onClick={() => stereo.next()}>
            <Icon d={NEXT} size={14} />
          </button>
          <span ref={time} className="w-7 text-center text-[9px] tabular-nums text-white/60">0:00</span>
          <input
            ref={seek}
            aria-label="خط زمان"
            type="range"
            min={0}
            max={1000}
            defaultValue={0}
            className="min-w-0 flex-1"
            onPointerDown={() => (seeking.current = true)}
            onPointerUp={() => (seeking.current = false)}
            onPointerCancel={() => (seeking.current = false)}
            onChange={(e) => {
              stereo.seek(Number(e.target.value) / 1000);
              e.target.style.setProperty('--fill', `${Number(e.target.value) / 10}%`);
            }}
          />
          <span ref={dur} className="w-7 text-center text-[9px] tabular-nums text-white/60">0:00</span>
          <button aria-label="صدا" className={btn} onClick={() => setPanel(panel === 'volume' ? 'none' : 'volume')}>
            <Icon d={VOL} />
          </button>
        </div>
      </div>

      {panel === 'volume' && (
        <div className="glass anim-rise mt-1 flex items-center gap-3 rounded-xl px-4 py-1" dir="ltr">
          <Icon d={VOL} size={14} />
          <input
            aria-label="صدای موسیقی"
            type="range"
            min={0}
            max={100}
            value={Math.round(engine.settings.musicVol * 100)}
            style={{ ['--fill' as string]: `${engine.settings.musicVol * 100}%` }}
            className="flex-1"
            onChange={(e) => {
              engine.applySettings({ ...engine.settings, musicVol: Number(e.target.value) / 100 });
              setTick((v) => v + 1);
            }}
          />
        </div>
      )}
      {panel === 'list' && stereo.tracks.length > 0 && (
        <ul className="glass anim-rise mt-1 max-h-[40vh] overflow-y-auto rounded-xl p-1 text-xs">
          {stereo.tracks.map((t, i) => (
            <li key={t.url} className={`flex items-center gap-2 rounded-lg px-2 py-1 ${i === stereo.index ? 'bg-white/15 text-amber-200' : ''}`}>
              <button className="min-w-0 flex-1 truncate py-1 text-start" dir="auto" onClick={() => stereo.select(i)}>{t.name}</button>
              <button aria-label="حذف" className="px-2 text-white/40 hover:text-red-300" onClick={() => stereo.remove(i)}>✕</button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={file}
        type="file"
        accept="audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          stereo.picking = false;
          if (e.target.files) stereo.addFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
}
