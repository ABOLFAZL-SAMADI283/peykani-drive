import { useState, type ReactNode } from 'react';
import type { Engine } from '../game/engine';
import { PRESETS, type Level, type Settings } from '../game/settings';

const LEVELS: [Level, string][] = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']];
const TABS = [['graphics', 'گرافیک'], ['audio', 'صدا'], ['controls', 'کنترل'], ['about', 'درباره']] as const;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-4 border-b border-white/[0.07] py-1">
      <span className="shrink-0 text-xs font-medium text-white/80 sm:text-sm">{label}</span>
      {children}
    </div>
  );
}

function Segmented({ value, onChange }: { value: string; onChange: (v: Level) => void }) {
  return (
    <div className="flex overflow-hidden rounded-lg border border-white/15" dir="ltr">
      {LEVELS.map(([v, l]) => (
        <button key={v} onClick={() => onChange(v)} className={`px-3 py-1 text-xs font-extrabold transition sm:px-4 ${value === v ? 'bg-amber-400 text-black' : 'text-white/70 hover:bg-white/10'}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

function Slider({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="flex flex-1 items-center justify-end gap-3" dir="ltr">
      <input
        type="range"
        className="w-full max-w-56"
        min={min}
        max={max}
        step={0.01}
        value={value}
        style={{ ['--fill' as string]: `${((value - min) / (max - min)) * 100}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-10 text-right text-[11px] tabular-nums text-white/60">{Math.round(value * 100)}%</span>
    </div>
  );
}

export function PauseMenu({ engine, onResume }: { engine: Engine; onResume: () => void }) {
  const [s, setS] = useState<Settings>(engine.settings);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('graphics');

  const update = (patch: Partial<Settings>) => {
    const custom = ['shadows', 'textures', 'effects', 'motionBlur', 'resolutionScale'].some((k) => k in patch) && !patch.preset;
    const next: Settings = { ...s, ...patch, ...(custom ? { preset: 'custom' as const } : {}) };
    setS(next);
    engine.applySettings(next);
  };

  return (
    <div dir="rtl" className="absolute inset-0 z-30 flex items-center justify-start bg-gradient-to-l from-black/85 via-black/55 to-black/10 text-white">
      <div className="anim-rise flex h-full w-full max-w-xl flex-col px-5 py-3 sm:px-10 sm:py-8 [@media(max-height:520px)]:max-w-4xl [@media(max-height:520px)]:py-2">
        <div className="flex items-baseline justify-between">
          <h2 className="text-2xl font-black sm:text-4xl [@media(max-height:520px)]:text-xl">توقف</h2>
          <span className="logo text-lg sm:text-2xl">PEYKANI</span>
        </div>
        <nav className="mt-2 flex gap-5 border-b border-white/15 sm:mt-5 [@media(max-height:520px)]:mt-1">
          {TABS.map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={`-mb-px border-b-2 pb-1.5 text-sm font-extrabold transition ${tab === id ? 'border-amber-400 text-white' : 'border-transparent text-white/45'}`}>
              {label}
            </button>
          ))}
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto py-1 ps-1">
          {tab === 'graphics' && (
            <div className="[@media(max-height:520px)]:grid [@media(max-height:520px)]:grid-cols-2 [@media(max-height:520px)]:gap-x-8">
              <Row label="کیفیت کلی">
                <Segmented value={s.preset} onChange={(v) => update({ preset: v, ...PRESETS[v] })} />
              </Row>
              <Row label="کیفیت سایه">
                <Segmented value={s.shadows} onChange={(v) => update({ shadows: v })} />
              </Row>
              <Row label="کیفیت بافت">
                <Segmented value={s.textures} onChange={(v) => update({ textures: v })} />
              </Row>
              <Row label="کیفیت افکت‌ها">
                <Segmented value={s.effects} onChange={(v) => update({ effects: v })} />
              </Row>
              <Row label="Motion Blur">
                <Slider value={s.motionBlur} min={0} max={1} onChange={(v) => update({ motionBlur: v })} />
              </Row>
              <Row label="Resolution Scale">
                <Slider value={s.resolutionScale} min={0.5} max={1} onChange={(v) => update({ resolutionScale: v })} />
              </Row>
              <Row label="رزولوشن پویا (حفظ فریم)">
                <button role="switch" aria-checked={s.dynamicRes} onClick={() => update({ dynamicRes: !s.dynamicRes })} className={`flex h-6 w-11 items-center rounded-full p-0.5 transition ${s.dynamicRes ? 'justify-end bg-amber-400' : 'justify-start bg-white/20'}`}>
                  <span className="h-5 w-5 rounded-full bg-white shadow" />
                </button>
              </Row>
              <p className="mt-2 text-[11px] text-white/40">
                فریم فعلی: <span dir="ltr">{Math.round(engine.hud.fps)} FPS</span> · حال‌وهوا: {engine.hud.atmosphere}
              </p>
            </div>
          )}
          {tab === 'audio' && (
            <>
              <Row label="صدای موتور"><Slider value={s.engineVol} min={0} max={1} onChange={(v) => update({ engineVol: v })} /></Row>
              <Row label="صدای محیط"><Slider value={s.ambientVol} min={0} max={1} onChange={(v) => update({ ambientVol: v })} /></Row>
              <Row label="موسیقی"><Slider value={s.musicVol} min={0} max={1} onChange={(v) => update({ musicVol: v })} /></Row>
              <Row label="افکت‌ها"><Slider value={s.sfxVol} min={0} max={1} onChange={(v) => update({ sfxVol: v })} /></Row>
            </>
          )}
          {tab === 'controls' && (
            <>
              <Row label="حساسیت فرمان"><Slider value={s.steerSensitivity} min={0.5} max={1.6} onChange={(v) => update({ steerSensitivity: v })} /></Row>
              <Row label="اندازه دکمه‌ها"><Slider value={s.buttonScale} min={0.75} max={1.3} onChange={(v) => update({ buttonScale: v })} /></Row>
              <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] text-white/55 sm:text-xs">
                <span>گاز: <b dir="ltr">W / ↑</b></span>
                <span>ترمز و دنده عقب: <b dir="ltr">S / ↓</b></span>
                <span>فرمان: <b dir="ltr">A D / ← →</b></span>
                <span>نیترو: <b dir="ltr">Shift / Space</b></span>
                <span className="col-span-2">چرخش دوربین: کشیدن در ناحیه مرکزی صفحه</span>
                <span>پخش و توقف آهنگ: <b>M</b></span>
                <span>قبلی و بعدی: <b dir="ltr">, .</b></span>
              </div>
            </>
          )}
          {tab === 'about' && (
            <div className="py-4 leading-8">
              <div className="text-lg font-black">پیکانی — PEYKANI</div>
              <p className="text-sm text-white/70">رانندگی بی‌پایان در حال‌وهوای جاده چالوس، با یک پیکان آبی.</p>
              <p className="mt-3 text-base font-extrabold text-amber-300">ساخته شده توسط ابوالفضل صمدی</p>
              <p className="text-sm text-white/60" dir="ltr">Developer: Abolfazl Samadi</p>
            </div>
          )}
        </div>

        <button onClick={onResume} className="mt-2 w-full max-w-xl bg-white py-2.5 text-sm font-black text-black transition hover:bg-amber-200 sm:py-3.5 sm:text-base [@media(max-height:520px)]:py-2" style={{ clipPath: 'polygon(12px 0,100% 0,calc(100% - 12px) 100%,0 100%)' }}>
          ادامه رانندگی
        </button>
      </div>
    </div>
  );
}
