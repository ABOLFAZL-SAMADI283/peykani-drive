import { useEffect, useState } from 'react';
import keyart from '../assets/keyart.jpg';

const TIPS = [
  'برای دنده عقب، ترمز را نگه دارید تا پیکان بایستد و سپس R درگیر شود.',
  'آسفالت خیس زیباست؛ اما ترمز را دست‌کم نگیرید.',
  'نیترو آرام‌آرام پر می‌شود. برای پیچ‌ها خرجش نکنید.',
  'آهنگ‌های خودتان را با ضبط بالای صفحه به جاده بیاورید.',
];

export function LoadingScreen({ progress, label, done, error }: { progress: number; label: string; done: boolean; error: string }) {
  const [tip, setTip] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTip((v) => (v + 1) % TIPS.length), 3500);
    return () => clearInterval(t);
  }, []);
  return (
    <div dir="rtl" className={`absolute inset-0 z-40 overflow-hidden bg-black text-white transition-opacity duration-1000 ${done ? 'pointer-events-none opacity-0' : 'opacity-100'}`}>
      <img src={keyart} alt="" className="anim-kenburns absolute inset-0 h-full w-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/20 to-black/40" />
      <div className="anim-rise absolute left-[5%] top-[7%] text-left" dir="ltr">
        <h1 className="logo text-[clamp(34px,8vw,96px)] leading-none">PEYKANI</h1>
        <div className="mt-1 text-right text-[clamp(16px,2.6vw,30px)] font-extrabold tracking-wide text-white/90">پیکانی</div>
      </div>
      <div className="safe-b absolute inset-x-[5%] pb-2">
        {error ? (
          <p className="rounded-lg bg-red-950/80 p-4 text-sm font-medium">{error}</p>
        ) : (
          <>
            <p key={tip} className="anim-rise mb-4 max-w-xl text-xs font-medium text-white/70 sm:text-sm">{TIPS[tip]}</p>
            <div className="mb-2 flex items-end justify-between text-xs font-medium text-white/85 sm:text-sm">
              <span>{label}…</span>
              <span className="text-2xl font-black tabular-nums" dir="ltr">{Math.round(progress * 100)}%</span>
            </div>
            <div className="h-[3px] w-full overflow-hidden rounded bg-white/15" dir="ltr">
              <div className="h-full bg-gradient-to-r from-orange-600 via-amber-300 to-white shadow-[0_0_14px_#ffb35c] transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
            </div>
          </>
        )}
        <div className="mt-3 flex flex-wrap justify-between gap-2 text-[10px] font-medium text-white/50 sm:text-xs">
          <span>ساخته شده توسط ابوالفضل صمدی</span>
          <span dir="ltr">Developer: Abolfazl Samadi</span>
        </div>
      </div>
    </div>
  );
}

export function TitleScreen({ leaving, onStart }: { leaving: boolean; onStart: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') onStart();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onStart]);
  return (
    <div dir="rtl" className={`absolute inset-0 z-30 text-white transition-opacity duration-700 ${leaving ? 'pointer-events-none opacity-0' : 'opacity-100'}`}>
      <div className="absolute inset-x-0 top-0 h-[7vh] bg-black" />
      <div className="absolute inset-x-0 bottom-0 h-[7vh] bg-black" />
      <div className="absolute inset-0 bg-gradient-to-l from-black/55 via-transparent to-transparent" />
      <div className="anim-rise absolute right-[6%] top-1/2 flex -translate-y-1/2 flex-col items-start">
        <div className="w-full text-right" dir="ltr">
          <h1 className="logo text-[clamp(36px,8vw,104px)] leading-none">PEYKANI</h1>
        </div>
        <div className="mt-1 text-[clamp(18px,3vw,36px)] font-black">پیکانی</div>
        <div className="mt-1 text-[11px] font-medium tracking-wide text-white/70 sm:text-sm">جاده چالوس · غروبی که تمام نمی‌شود</div>
        <button
          onClick={onStart}
          className="group relative mt-[6vh] overflow-hidden border border-white/40 bg-white px-10 py-3 text-base font-black text-black transition hover:bg-amber-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-400 sm:px-16 sm:py-4 sm:text-lg"
          style={{ clipPath: 'polygon(12px 0,100% 0,calc(100% - 12px) 100%,0 100%)' }}
        >
          <span className="anim-shine pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-amber-400/60 to-transparent" />
          <span className="relative">شروع رانندگی</span>
        </button>
      </div>
      <div className="absolute inset-x-[6%] bottom-0 flex h-[7vh] items-center justify-between text-[9px] font-medium text-white/55 sm:text-xs">
        <span>ساخته شده توسط ابوالفضل صمدی</span>
        <span dir="ltr">Developer: Abolfazl Samadi</span>
      </div>
    </div>
  );
}
