/** Fully synthesised engine, ambience and effects (Web Audio). */
import { clamp, smooth } from './math';
import type { Settings } from './settings';

export interface AudioFrame {
  rpm: number; // Hz-independent engine rpm
  load: number; // 0..1 throttle
  speed: number; // m/s
  nitro: number;
  skid: number;
  river: number;
  rain: number;
  night: number;
  tunnel: number;
}

export class GameAudio {
  ctx: AudioContext | null = null;
  private engineBus!: GainNode;
  private ambientBus!: GainNode;
  private sfxBus!: GainNode;
  musicBus!: GainNode;
  analyser!: AnalyserNode;
  private master!: GainNode;
  private oscs: OscillatorNode[] = [];
  private lfo!: OscillatorNode;
  private engineFilter!: BiquadFilterNode;
  private engineGain!: GainNode;
  private echoSend!: GainNode;
  private wind!: { g: GainNode; f: BiquadFilterNode };
  private river!: { g: GainNode; f: BiquadFilterNode };
  private rain!: { g: GainNode; f: BiquadFilterNode };
  private skid!: { g: GainNode; f: BiquadFilterNode };
  private nitro!: { g: GainNode; f: BiquadFilterNode };
  private noise!: AudioBuffer;
  private nextChirp = 0;
  private settings: Settings;

  constructor(settings: Settings) {
    this.settings = settings;
  }

  /** must be called from a user gesture */
  async unlock(): Promise<boolean> {
    if (!this.ctx) {
      try {
        this.build();
      } catch (error) {
        const failed = this.ctx as AudioContext | null;
        this.ctx = null;
        if (failed) void failed.close().catch((closeError: unknown) => console.warn('Unable to close failed Web Audio context:', closeError));
        console.warn('Unable to initialize Web Audio:', error);
        return false;
      }
    }
    const ctx = this.ctx;
    if (!ctx) throw new Error('Web Audio context initialization returned without a context.');
    try {
      if (ctx.state !== 'running') await ctx.resume();
      return ctx.state === 'running';
    } catch (error) {
      console.warn('Unable to resume Web Audio after user interaction:', error);
      return false;
    }
  }

  private build() {
    const AudioContextConstructor =
      window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextConstructor) throw new Error('Web Audio is not supported by this browser.');
    const ctx = new AudioContextConstructor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    const bus = () => {
      const g = ctx.createGain();
      g.connect(this.master);
      return g;
    };
    this.engineBus = bus();
    this.ambientBus = bus();
    this.sfxBus = bus();
    this.musicBus = bus();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 64;
    this.analyser.smoothingTimeConstant = 0.75;
    this.analyser.connect(this.musicBus);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // engine: firing-order harmonics through soft clipping
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 512 - 1) * 2.6);
    shaper.curve = curve;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    const pre = ctx.createGain();
    pre.gain.value = 0.8;
    const types: [OscillatorType, number][] = [['sawtooth', 0.45], ['square', 0.35], ['triangle', 0.4], ['sawtooth', 0.12]];
    this.oscs = types.map(([type, level]) => {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(pre);
      o.start();
      return o;
    });
    const am = ctx.createGain();
    am.gain.value = 0.82;
    this.lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    depth.gain.value = 0.2;
    this.lfo.connect(depth).connect(am.gain);
    this.lfo.start();
    pre.connect(shaper).connect(this.engineFilter).connect(am).connect(this.engineGain).connect(this.engineBus);

    // tunnel echo
    const delay = ctx.createDelay(0.5);
    delay.delayTime.value = 0.085;
    const fb = ctx.createGain();
    fb.gain.value = 0.5;
    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 0;
    this.engineGain.connect(this.echoSend).connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(this.engineBus);

    this.wind = this.noiseLayer('bandpass', 500, 0.6, this.ambientBus);
    this.river = this.noiseLayer('lowpass', 620, 0.5, this.ambientBus);
    this.rain = this.noiseLayer('highpass', 2600, 0.3, this.ambientBus);
    this.skid = this.noiseLayer('bandpass', 1900, 7, this.sfxBus);
    this.nitro = this.noiseLayer('bandpass', 900, 0.9, this.sfxBus);
    this.apply(this.settings);
  }

  private noiseLayer(type: BiquadFilterType, freq: number, q: number, out: AudioNode) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(out);
    src.start(0, Math.random() * 2);
    return { g, f };
  }

  apply(s: Settings) {
    this.settings = s;
    if (!this.ctx) return;
    this.engineBus.gain.value = s.engineVol;
    this.ambientBus.gain.value = s.ambientVol;
    this.sfxBus.gain.value = s.sfxVol;
    this.musicBus.gain.value = s.musicVol;
  }

  setMuted(m: boolean) {
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.1);
  }

  /** silence the car & world (pause menu) but keep the radio playing */
  setPaused(p: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineBus.gain.setTargetAtTime(p ? 0 : this.settings.engineVol, t, 0.08);
    this.ambientBus.gain.setTargetAtTime(p ? this.settings.ambientVol * 0.25 : this.settings.ambientVol, t, 0.15);
    this.sfxBus.gain.setTargetAtTime(p ? 0 : this.settings.sfxVol, t, 0.05);
  }

  update(f: AudioFrame) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const set = (p: AudioParam, v: number, k = 0.05) => p.setTargetAtTime(v, t, k);
    const base = (f.rpm / 60) * 2 * (1 + f.nitro * 0.12);
    [3, 4.5, 7, 10].forEach((m, i) => set(this.oscs[i].frequency, base * m, 0.04));
    set(this.lfo.frequency, base / 4);
    set(this.engineFilter.frequency, 220 + f.rpm * 0.2 + f.load * 900 + f.nitro * 1400);
    set(this.engineGain.gain, 0.085 + f.load * 0.09 + clamp(f.rpm / 6000, 0, 1) * 0.05 + f.nitro * 0.05, 0.08);
    set(this.echoSend.gain, f.tunnel * 0.9, 0.2);
    set(this.wind.g.gain, 0.015 + smooth(5, 55, f.speed) * 0.3, 0.2);
    set(this.wind.f.frequency, 260 + f.speed * 17, 0.2);
    set(this.river.g.gain, f.river * (0.1 + 0.03 * Math.sin(t * 1.7)), 0.5);
    set(this.rain.g.gain, f.rain * 0.09, 0.5);
    set(this.skid.g.gain, f.skid * 0.11, 0.05);
    set(this.nitro.g.gain, f.nitro * 0.3, 0.07);
    set(this.nitro.f.frequency, 500 + f.nitro * 1500, 0.3);

    if (t > this.nextChirp) {
      this.nextChirp = t + 0.6 + Math.random() * 3.4;
      if (f.tunnel < 0.5 && f.rain < 0.5 && f.speed < 30) {
        if (f.night > 0.6) this.cricket();
        else this.bird();
      }
    }
  }

  private tone(freq: number, to: number, at: number, dur: number, vol: number, out: AudioNode, type: OscillatorType = 'sine') {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    o.frequency.exponentialRampToValueAtTime(to, at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + dur * 0.2);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  private bird() {
    const t = this.ctx!.currentTime;
    const base = 2200 + Math.random() * 2200;
    const n = 2 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) this.tone(base * (1 + Math.random() * 0.2), base * (0.7 + Math.random() * 0.7), t + i * 0.13, 0.09, 0.022, this.ambientBus);
  }

  private cricket() {
    const t = this.ctx!.currentTime;
    for (let i = 0; i < 9; i++) this.tone(4300, 4250, t + i * 0.055, 0.035, 0.012, this.ambientBus);
  }

  thud(strength: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 380;
    const g = ctx.createGain();
    g.gain.setValueAtTime(clamp(strength / 9, 0.1, 1) * 0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start(t, Math.random() * 2, 0.3);
    this.tone(110, 40, t, 0.2, 0.25, this.sfxBus, 'triangle');
  }

  shift() {
    if (!this.ctx) return;
    this.tone(160, 70, this.ctx.currentTime, 0.09, 0.07, this.sfxBus, 'square');
  }

  click() {
    if (!this.ctx) return;
    this.tone(900, 620, this.ctx.currentTime, 0.07, 0.08, this.sfxBus);
  }
}
