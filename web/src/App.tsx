import { useCallback, useEffect, useRef, useState } from 'react';
import { Engine } from './game/engine';
import { Hud } from './ui/Hud';
import { PauseMenu } from './ui/PauseMenu';
import { LoadingScreen, TitleScreen } from './ui/Screens';

type Phase = 'loading' | 'title' | 'drive';

function goImmersive() {
  if (!window.matchMedia('(pointer: coarse)').matches) return;
  const el = document.documentElement;
  el.requestFullscreen?.({ navigationUI: 'hide' })
    .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
    .catch(() => {});
}

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [progress, setProgress] = useState({ f: 0, label: 'آماده‌سازی' });
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let e: Engine;
    try {
      e = new Engine(canvas.current!);
    } catch {
      setError('این دستگاه از WebGL2 پشتیبانی نمی‌کند. لطفاً مرورگر را به‌روزرسانی کنید.');
      return;
    }
    let alive = true;
    e.init((f, label) => alive && setProgress({ f, label }))
      .then(() => {
        if (!alive) return;
        setEngine(e);
        setPhase('title');
        (window as unknown as { peykani: Engine }).peykani = e;
      })
      .catch((err) => {
        console.error(err);
        if (alive) setError(`خطا در بارگذاری بازی: ${err.message}`);
      });
    // ambience and engine start with the first interaction (browser autoplay policy)
    const unlock = () => void e.audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      alive = false;
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      e.destroy();
    };
  }, []);

  const start = useCallback(() => {
    if (!engine) return;
    goImmersive();
    engine.startDriving();
    engine.audio.click();
    setPhase('drive');
  }, [engine]);

  const togglePause = useCallback(
    (next: boolean) => {
      if (!engine || engine.mode !== 'drive') return;
      engine.audio.click();
      engine.setPaused(next);
      setPaused(next);
    },
    [engine],
  );

  useEffect(() => {
    if (!engine) return;
    engine.input.onPause = () => togglePause(!engine.paused);
    engine.onPauseRequest = () => togglePause(true);
  }, [engine, togglePause]);

  return (
    <main className="relative h-full w-full overflow-hidden bg-black" onContextMenu={(e) => e.preventDefault()}>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full touch-none" />
      {engine && <TitleScreen leaving={phase !== 'title'} onStart={phase === 'title' ? start : () => {}} />}
      {engine && phase === 'drive' && (
        // stays mounted while paused so the Android file picker can always deliver its result
        <div className={paused ? 'invisible' : 'contents'}>
          <Hud engine={engine} onPause={() => togglePause(true)} />
        </div>
      )}
      {engine && paused && <PauseMenu engine={engine} onResume={() => togglePause(false)} />}
      <LoadingScreen progress={progress.f} label={progress.label} done={phase !== 'loading'} error={error} />
    </main>
  );
}
