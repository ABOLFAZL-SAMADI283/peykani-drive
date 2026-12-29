import * as THREE from 'three';
import { applyTextureQuality, loadAssets, type Assets } from './assets';
import { GameAudio } from './audio';
import { Peykan } from './car';
import { Effects, NitroFlame, RoadMirror } from './effects';
import { Environment } from './environment';
import { Input } from './input';
import { sharedUniforms, type SharedUniforms } from './materials';
import { clamp, damp, lerp, noise1, smooth } from './math';
import { CarStereo } from './music';
import { CarPhysics } from './physics';
import { PostPipeline } from './post';
import { loadSettings, saveSettings, type Settings } from './settings';
import { BLOCK, BRIDGE_END, BRIDGE_START, TUNNEL_END, TUNNEL_START, Track, blockType, lateralLimit, newPose, profileAt } from './track';
import { World, crown } from './world';

export type Mode = 'title' | 'drive';

export interface HudState {
  kmh: number;
  gear: string;
  rpm: number;
  nitro: number;
  boosting: boolean;
  atmosphere: string;
  fps: number;
}

export interface MapData {
  road: [number, number, number][]; // x (right), y (forward), feature
  river: number;
}

export class Engine {
  settings: Settings = loadSettings();
  audio = new GameAudio(this.settings);
  stereo = new CarStereo(this.audio);
  input = new Input();
  mode: Mode = 'title';
  paused = false;
  hud: HudState = { kmh: 0, gear: '1', rpm: 850, nitro: 1, boosting: false, atmosphere: '', fps: 60 };

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(56, 1, 0.3, 2600);
  private assets!: Assets;
  private U!: SharedUniforms;
  private track = new Track();
  private world!: World;
  private env!: Environment;
  private post!: PostPipeline;
  private effects!: Effects;
  private mirror = new RoadMirror();
  private car!: Peykan;
  private flame = new NitroFlame();
  physics = new CarPhysics();
  private cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
  private cubeCam = new THREE.CubeCamera(0.5, 400, this.cubeRT);
  private cubeFace = 0;
  private cubeReady = false;

  private listeners = new Set<(h: HudState) => void>();
  private raf = 0;
  private last = 0;
  private time = 0;
  private offset = new THREE.Vector2();
  private prevViewProj = new THREE.Matrix4();
  private resetBlur = true;
  private dynScale = 1;
  private frameAcc = 0;
  private frameCount = 0;
  private camRel = 0;
  private cameraYaw = 0;
  private cameraPitch = 0;
  private camD = 2.5;
  private camBack = 6.2;
  private fov = 56;
  private titleT = 0;
  private intro = 0; // blend from title camera to chase camera
  private introFrom = new THREE.Vector3();
  private introLook = new THREE.Vector3();
  private fade = 0;
  private travel = 0;
  private lastThud = 0;
  private pauseRender = 3;
  private pose = newPose();
  private tmp = newPose();
  private carPos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private ready = false;
  private destroyed = false;
  private ro: ResizeObserver | null = null;
  private onVisibility = () => {
    this.last = performance.now();
    this.audio.setMuted(document.hidden);
    if (document.hidden && this.mode === 'drive' && !this.stereo.picking) this.onPauseRequest();
    if (!document.hidden) this.stereo.picking = false;
  };
  onPauseRequest: () => void = () => {};

  constructor(private canvasEl: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
  }

  async init(progress: (f: number, label: string) => void) {
    const tick = async (f: number, label: string) => {
      progress(f, label);
      await new Promise((r) => setTimeout(r, 16));
      if (this.destroyed) throw new Error('destroyed');
    };
    await tick(0.01, 'بارگذاری فونت');
    try {
      await Promise.all(['500', '800', '900'].map((w) => document.fonts.load(`${w} 40px Vazirmatn`, 'پیکانی ۱۲')));
    } catch {
      /* fall back to system font */
    }
    this.assets = await loadAssets(tick);
    this.U = sharedUniforms(this.assets.noise);
    await tick(0.34, 'ساخت پیکان آبی');
    this.car = new Peykan();
    this.flame.group.position.copy(this.car.exhaust);
    this.car.body.add(this.flame.group);
    this.scene.add(this.car.root);
    await tick(0.42, 'رشد دادن جنگل‌های چالوس');
    this.world = new World(this.track, this.assets, this.U);
    this.scene.add(this.world.group);
    await tick(0.52, 'آسمان غروب و قله‌های برفی');
    this.env = new Environment(this.scene, this.renderer, this.assets.noise);
    this.post = new PostPipeline(this.renderer, this.assets.noise);
    this.effects = new Effects(this.scene, this.assets);
    this.applySettings(this.settings, false);

    this.update(0);
    let total = this.world.ahead + this.world.behind + 1;
    let missing = total;
    while (missing > 0) {
      missing = this.world.update(this.physics.s, 1);
      await tick(0.55 + 0.32 * (1 - missing / total), 'آسفالت کردن جاده چالوس');
    }
    await tick(0.9, 'آماده‌سازی شیدرها');
    this.resize();
    this.update(0);
    this.draw(0);
    await tick(0.97, 'گرم کردن موتور');
    this.draw(0);
    await tick(1, 'آماده حرکت');
    this.ready = true;

    this.input.attach();
    this.input.onMusic = (c) => this.stereo[c]();
    document.addEventListener('visibilitychange', this.onVisibility);
    this.ro = new ResizeObserver(() => {
      this.resize();
      this.pauseRender = 3;
    });
    this.ro.observe(this.canvasEl);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.input.detach();
    this.ro?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stereo.el.pause();
    void this.audio.ctx?.close();
    this.renderer.dispose();
  }

  subscribe(fn: (h: HudState) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  startDriving() {
    void this.audio.unlock();
    this.introFrom.copy(this.camera.position);
    this.introLook.copy(this.look);
    this.intro = 1;
    this.mode = 'drive';
    this.camRel = this.physics.psi + this.cameraYaw;
    this.camD = this.physics.d;
    this.camBack = 6;
  }

  orbitCamera(deltaX: number, deltaY: number) {
    if (this.mode !== 'drive' || this.paused || !Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;
    this.cameraYaw += deltaX * 0.006;
    this.cameraPitch = clamp(this.cameraPitch - deltaY * 0.004, -0.55, 0.85);
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.input.enabled = !p;
    this.input.reset();
    this.audio.setPaused(p);
    this.pauseRender = 3;
    this.last = performance.now();
  }

  applySettings(s: Settings, persist = true) {
    const prev = this.settings;
    this.settings = s;
    if (persist) saveSettings(s);
    this.audio.apply(s);
    if (this.paused) this.audio.setPaused(true);
    if (!this.world) return;
    const changedTex = !this.ready || prev.textures !== s.textures;
    const changedFx = !this.ready || prev.effects !== s.effects;
    const changedShadow = !this.ready || prev.shadows !== s.shadows;
    if (changedTex) applyTextureQuality(this.assets, s.textures, this.renderer.capabilities.getMaxAnisotropy());
    if (changedShadow) {
      this.env.setShadowQuality(s.shadows);
      this.world.treeShadows = s.shadows !== 'low';
    }
    if (changedFx) {
      this.post.setQuality(s.effects);
      this.effects.setQuality(s.effects);
      this.world.ahead = s.effects === 'ultra' ? 15 : s.effects === 'high' ? 11 : s.effects === 'medium' ? 8 : 6;
      this.world.behind = s.effects === 'low' ? 1 : 2;
      this.world.density = s.effects === 'ultra' ? 1.1 : s.effects === 'high' ? 1 : s.effects === 'medium' ? 0.7 : 0.45;
    }
    if (this.ready && (changedFx || changedShadow)) {
      this.world.invalidate();
      this.world.update(this.physics.s, 100);
    }
    if (changedFx) this.cubeReady = false;
    this.dynScale = 1;
    this.resize();
    this.resetBlur = true;
    this.pauseRender = 3;
  }

  private resize() {
    if (!this.post) return;
    const s = this.settings;
    const cw = this.canvasEl.clientWidth || window.innerWidth;
    const ch = this.canvasEl.clientHeight || window.innerHeight;
    const dprCap = s.effects === 'ultra' ? 2 : s.effects === 'high' ? 1.75 : s.effects === 'medium' ? 1.5 : 1.3;
    const budget = s.effects === 'ultra' ? 3.6e6 : s.effects === 'high' ? 2.6e6 : s.effects === 'medium' ? 1.5e6 : 0.9e6;
    let scale = Math.min(window.devicePixelRatio || 1, dprCap);
    scale = Math.min(scale, Math.sqrt(budget / (cw * ch)));
    scale *= s.resolutionScale * (s.dynamicRes ? this.dynScale : 1);
    const w = Math.round(cw * scale);
    const h = Math.round(ch * scale);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h);
    this.mirror.setSize(w / (s.effects === 'ultra' || s.effects === 'high' ? 2 : 3), h / (s.effects === 'ultra' || s.effects === 'high' ? 2 : 3));
    this.camera.aspect = cw / ch;
    this.camera.updateProjectionMatrix();
    this.resetBlur = true;
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden) return;
    const raw = (now - this.last) / 1000;
    this.last = now;
    const dt = clamp(raw, 0, 1 / 20);
    if (this.paused) {
      // keep the last frame on screen; redraw only when something changed
      if (this.pauseRender > 0) {
        this.pauseRender--;
        this.update(0);
        this.world.update(this.physics.s, 2);
        this.draw(0);
      }
      return;
    }
    this.update(dt);
    this.world.update(this.physics.s, 1);
    this.draw(dt);

    // dynamic resolution
    this.frameAcc += raw;
    this.frameCount++;
    if (this.frameAcc >= 1) {
      const ms = (this.frameAcc / this.frameCount) * 1000;
      this.hud.fps = 1000 / ms;
      if (this.settings.dynamicRes) {
        const prev = this.dynScale;
        if (ms > 29) this.dynScale = Math.max(0.55, this.dynScale - (ms > 45 ? 0.15 : 0.07));
        else if (ms < 18.5) this.dynScale = Math.min(1, this.dynScale + 0.05);
        if (prev !== this.dynScale) this.resize();
      }
      this.frameAcc = 0;
      this.frameCount = 0;
    }
  };

  private tunnelFactor(s: number) {
    const i = Math.floor(s / BLOCK);
    if (blockType(i) !== 'tunnel') return 0;
    const local = s - i * BLOCK;
    return smooth(TUNNEL_START - 6, TUNNEL_START + 16, local) * (1 - smooth(TUNNEL_END - 16, TUNNEL_END + 6, local));
  }

  private world2(s: number, d: number, out: THREE.Vector3, lift = 0) {
    const p = this.track.pose(s, this.tmp);
    return out.set(p.x - Math.cos(p.h) * d - this.offset.x, p.y + crown(d) + lift, p.z + Math.sin(p.h) * d - this.offset.y);
  }

  private update(dt: number) {
    this.time += dt;
    const ph = this.physics;
    const prevS = ph.s;
    const pose = this.track.pose(ph.s, this.pose);
    const prof = profileAt(ph.s);

    const controls = this.mode === 'drive' && dt > 0 ? this.input.read() : null;
    if (controls) {
      ph.step(dt, controls, pose, prof, this.settings.steerSensitivity);
    } else if (this.mode === 'title' && dt > 0) {
      // cinematic autopilot
      ph.v = damp(ph.v, 9, 1, dt);
      ph.s += ph.v * dt;
      ph.d = damp(ph.d, 2.4, 1, dt);
      ph.psi = damp(ph.psi, 0, 2, dt);
      ph.wheelAngle = Math.atan(pose.k * 2.49);
      ph.rpm = 2300 + Math.sin(this.time * 0.7) * 150;
    }
    this.travel += Math.max(0, ph.s - prevS);
    this.track.ensure(ph.s + 900);
    if (dt > 0) this.track.prune(ph.s - 250);
    this.track.pose(ph.s, pose);

    // ---- floating origin keeps precision on endless drives ----
    const ax = pose.x - Math.cos(pose.h) * ph.d;
    const az = pose.z + Math.sin(pose.h) * ph.d;
    if (Math.hypot(ax - this.offset.x, az - this.offset.y) > 900) {
      const dx = ax - this.offset.x;
      const dz = az - this.offset.y;
      this.offset.set(ax, az);
      this.world.setOffset(ax, az);
      this.camera.position.x -= dx;
      this.camera.position.z -= dz;
      this.introFrom.x -= dx;
      this.introFrom.z -= dz;
      this.effects.smoke.shift(dx, dz);
      this.effects.sparks.shift(dx, dz);
      this.resetBlur = true;
    }

    // ---- car transform ----
    const car = this.car;
    this.carPos.set(ax - this.offset.x, pose.y + crown(ph.d), az - this.offset.y);
    car.root.position.copy(this.carPos);
    car.root.rotation.order = 'YXZ';
    car.root.rotation.set(-Math.atan(pose.grade) * Math.cos(ph.psi), pose.h + ph.psi, 0);
    const rumble = Math.min(1, Math.abs(ph.v) / 20) * (Math.abs(ph.d) > 5.2 ? 3 : 1);
    car.body.position.y = noise1(ph.s * 1.3, 5) * 0.006 * rumble + (ph.rpm < 1200 ? Math.sin(this.time * 85) * 0.0016 : 0);
    car.body.rotation.set(ph.pitch, 0, ph.roll);
    car.update(ph.v * dt, ph.wheelAngle);

    const tunnel = this.tunnelFactor(ph.s);
    const night = Math.max(this.env.atmo.night, tunnel);
    car.setLights(ph.braking, ph.gear === -1, night);
    this.world.windowMat.emissiveIntensity = 0.25 + night * 2.2;

    this.updateCamera(dt);
    const camS = ph.s - this.camBack;
    const camTunnel = this.tunnelFactor(this.mode === 'drive' ? camS : ph.s);
    this.env.update(this.travel, this.time, this.camera.position, pose.y, this.world2(ph.s + 14, 0, new THREE.Vector3()), camTunnel);
    const a = this.env.atmo;
    this.U.uTime.value = this.time;
    this.U.uWet.value = lerp(a.wet, 0.35, camTunnel);
    this.U.uSunDir.value.copy(this.env.sunDir);
    this.U.uSunColor.value.copy(a.sun).multiplyScalar(Math.min(1, a.sunI / 3.5));

    // ---- particles & nitro ----
    this.flame.update(this.time, ph.nitroAmt);
    const fwd = new THREE.Vector3(Math.sin(pose.h + ph.psi), 0, Math.cos(pose.h + ph.psi));
    const side = new THREE.Vector3(fwd.z, 0, -fwd.x);
    const rear = () => this.carPos.clone().addScaledVector(fwd, -1.4).addScaledVector(side, Math.random() > 0.5 ? 0.7 : -0.7).setY(this.carPos.y + 0.12);
    if (dt > 0) {
      const sp = Math.abs(ph.v);
      const vel = () => new THREE.Vector3((Math.random() - 0.5) * 1.2, 0.5 + Math.random() * 0.6, (Math.random() - 0.5) * 1.2).addScaledVector(fwd, ph.v * 0.25);
      if (ph.skid > 0.35 && Math.random() < ph.skid) this.effects.smoke.emit(rear(), vel(), 0x9a9a9a, 1.1, 0.5, 2.2, 0.5 * ph.skid);
      if (Math.abs(ph.d) > 5.15 && sp > 5 && Math.random() < 0.7) this.effects.smoke.emit(rear(), vel(), 0x8a6f52, 1.2, 0.5, 2.4, 0.55);
      if (a.wet > 0.7 && sp > 14 && Math.random() < 0.8) this.effects.smoke.emit(rear(), vel(), 0xaab4bf, 0.6, 0.4, 1.8, 0.2);
      if (this.mode === 'drive' && sp < 6 && Math.random() < dt * 9) {
        const ex = car.exhaust.clone();
        car.root.localToWorld(ex);
        this.effects.smoke.emit(ex, fwd.clone().multiplyScalar(-0.8).setY(0.25), 0x777777, 1.4, 0.1, 0.8, 0.2);
      }
      if (ph.scrape > 0.3) {
        const at = this.carPos.clone().addScaledVector(side, ph.d > 0 ? -0.85 : 0.85).setY(this.carPos.y + 0.5);
        for (let i = 0; i < 2; i++) this.effects.sparks.emit(at, vel().multiplyScalar(2).addScaledVector(fwd, -3), 0xffa640, 0.4, 0.09, 0, 1, 12);
      }
    }
    this.effects.update(dt, this.time, this.carPos, pose.y);
    const moteColor = a.sun.clone().lerp(new THREE.Color(1, 1, 1), 0.35).multiplyScalar(0.55 * (1 - tunnel * 0.6));
    this.effects.motes.update(this.time, this.camera.position, moteColor, this.renderer.domElement.height, this.offset.x, this.offset.y);
    this.effects.rain.update(this.time, this.camera.position, a.rain * (1 - camTunnel), a.horizon, fwd.clone().multiplyScalar(-ph.v));

    // ---- audio ----
    if (this.ready) {
      const riverNear = prof.bridge > 0 ? 1 : prof.wl < -0.3 || prof.wr < -0.3 ? 0.55 : 0.05;
      this.audio.update({
        rpm: ph.rpm,
        load: this.mode === 'drive' ? Number(Boolean(controls && (controls.throttle || controls.brake && ph.gear < 0))) : 0.25,
        speed: Math.abs(ph.v),
        nitro: ph.nitroAmt,
        skid: ph.skid,
        river: riverNear * (1 - tunnel),
        rain: a.rain * (1 - tunnel * 0.8),
        night: a.night,
        tunnel,
      });
      if (ph.impact > 1.6 && this.time - this.lastThud > 0.4) {
        this.lastThud = this.time;
        this.audio.thud(ph.impact);
        navigator.vibrate?.(Math.min(80, ph.impact * 12));
      }
      if (ph.shifted) this.audio.shift();
    }

    const h = this.hud;
    h.kmh = Math.abs(ph.v) * 3.6;
    h.gear = ph.gear === -1 ? 'R' : String(ph.gear);
    h.rpm = ph.rpm;
    h.nitro = ph.nitro;
    h.boosting = ph.nitroAmt > 0.3;
    h.atmosphere = a.name;
    this.listeners.forEach((l) => l(h));
  }

  private updateCamera(dt: number) {
    const ph = this.physics;
    const cam = this.camera;
    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const pose = this.pose;
    const portrait = cam.aspect < 1;

    if (this.mode === 'title') {
      // slow cinematic shots around the parked-in-motion Paykan: [forward, right, up] from → to
      const shots = [
        { a: [-6.8, -1.0, 1.5], b: [-5.6, -2.9, 1.2], look: [2.5, 0.2, 0.8], fov: 46 },
        { a: [6.8, -2.8, 0.75], b: [4.8, -4.0, 1.0], look: [0, 0, 0.75], fov: 38 },
        { a: [-1.5, -5.6, 1.25], b: [2.2, -5.0, 1.45], look: [0.2, 0, 0.75], fov: 40 },
        { a: [-9, 1.6, 3.6], b: [-7.5, -1.6, 3.0], look: [5, 0, 0.8], fov: 52 },
      ];
      this.titleT += dt;
      const len = 9;
      const shot = shots[Math.floor(this.titleT / len) % shots.length];
      const k = (this.titleT % len) / len;
      this.fade = Math.min(1, this.time * 0.8 + (dt === 0 ? 1 : 0), Math.min(k, 1 - k) * len * 1.6 + 0.02);
      const off = [0, 1, 2].map((i) => lerp(shot.a[i], shot.b[i], k));
      const scale = portrait ? 1.35 : 1;
      const d = clamp(ph.d + off[1] * scale, -4.6, 5.4);
      this.world2(ph.s + off[0] * scale, d, pos, off[2]);
      this.world2(ph.s + shot.look[0], ph.d + shot.look[1], look, shot.look[2]);
      this.camBack = -off[0];
      this.fov = shot.fov + (portrait ? 14 : 0);
    } else {
      this.fade = 1;
      const speed = Math.abs(ph.v);
      this.camRel = damp(this.camRel, ph.psi * 0.65 + this.cameraYaw, 4, dt);
      this.camBack = damp(this.camBack, 5.9 + smooth(0, 45, speed) * 0.5 + ph.nitroAmt * 1.1 + (portrait ? 2.2 : 0), 3.5, dt || 1);
      const want = ph.d + Math.sin(this.camRel) * this.camBack;
      this.camD = damp(this.camD, want, 8, dt);
      const camS = ph.s - Math.cos(this.camRel) * this.camBack;
      const prof = profileAt(camS);
      const side = this.camD >= 0 ? 1 : -1;
      const limit = Math.min(lateralLimit(prof, side), 5.6) + 0.1;
      const d = clamp(this.camD, -limit, limit);
      this.world2(camS, d, pos, 2.12 - smooth(20, 55, speed) * 0.18 + this.cameraPitch);
      pos.y = Math.max(pos.y, this.carPos.y + 1.35);
      const yaw = pose.h + this.camRel + pose.k * 5;
      look.set(this.carPos.x + Math.sin(yaw) * 4.5, this.carPos.y + 0.95 + pose.grade * 4.5, this.carPos.z + Math.cos(yaw) * 4.5);
      this.fov = damp(this.fov, 55 + smooth(8, 50, speed) * 12 + ph.nitroAmt * 10 + (portrait ? 14 : 0), 5, dt || 1);
      const shake = smooth(26, 55, speed) * 0.012 + ph.nitroAmt * 0.02 + ph.scrape * 0.04;
      pos.x += noise1(this.time * 23, 1) * shake;
      pos.y += noise1(this.time * 27, 2) * shake;
    }

    if (this.intro > 0) {
      this.intro = Math.max(0, this.intro - dt / 1.8);
      const k = smooth(0, 1, this.intro);
      pos.lerp(this.introFrom, k);
      look.lerp(this.introLook, k);
    }
    cam.position.copy(pos);
    this.look.copy(look);
    cam.lookAt(look);
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }

  private captureCube(render: () => void) {
    this.car.root.visible = false;
    this.effects.hideForReflection(true);
    this.world.setReflectionPass(true);
    this.world.setReflectionRoad(true);
    this.cubeCam.position.copy(this.carPos).y += 1.1;
    this.cubeCam.updateMatrixWorld();
    render();
    this.world.setReflectionPass(false);
    this.car.root.visible = true;
    this.effects.hideForReflection(false);
  }

  private draw(dt: number) {
    const r = this.renderer;
    const s = this.settings;
    const a = this.env.atmo;
    const ph = this.physics;
    const pose = this.pose;
    const tunnel = this.tunnelFactor(this.mode === 'drive' ? ph.s - this.camBack : ph.s);

    // live environment reflections on the paint (high effects): one cube face per frame
    if (s.effects === 'high') {
      if (!this.cubeReady) {
        this.captureCube(() => this.cubeCam.update(r, this.scene));
        this.cubeRT.texture.needsPMREMUpdate = true;
        this.cubeReady = true;
      } else if (dt > 0) {
        const face = this.cubeFace;
        this.captureCube(() => {
          r.setRenderTarget(this.cubeRT, face);
          r.render(this.scene, this.cubeCam.children[face] as THREE.Camera);
          r.setRenderTarget(null);
        });
        this.cubeFace = (face + 1) % 6;
        if (this.cubeFace === 0) this.cubeRT.texture.needsPMREMUpdate = true;
      }
      this.car.setEnvMap(this.cubeRT.texture);
    } else this.car.setEnvMap(null);

    r.shadowMap.needsUpdate = true;
    // wet road mirror
    const mirrorOn = s.effects !== 'low' && a.wet > 0.05;
    if (mirrorOn) {
      const n = new THREE.Vector3(-pose.grade * Math.sin(pose.h), 1, -pose.grade * Math.cos(pose.h)).normalize();
      this.world.setReflectionPass(true);
      this.effects.hideForReflection(true);
      this.mirror.render(r, this.scene, this.camera, this.carPos, n);
      this.world.setReflectionPass(false);
      this.effects.hideForReflection(false);
      this.effects.rain.lines.visible = a.rain > 0.02 && tunnel < 1;
      this.U.uReflTex.value = this.mirror.rt.texture;
      this.U.uReflMat.value.copy(this.mirror.matrix);
    }
    this.U.uReflAmt.value = mirrorOn ? 1 : 0;

    r.setRenderTarget(this.post.sceneRT);
    r.render(this.scene, this.camera);

    const cam = this.camera;
    const cu = this.post.compose.uniforms;
    cu.uProj.value.copy(cam.projectionMatrix);
    cu.uInvProj.value.copy(cam.projectionMatrixInverse);
    cu.uCamWorld.value.copy(cam.matrixWorld);
    cu.uCamPos.value.copy(cam.position);
    cu.uSunDir.value.copy(this.env.sunDir);
    cu.uSunColor.value.copy(a.sun).multiplyScalar(Math.min(1, a.sunI / 3.5));
    cu.uFogColor.value.copy(a.fog);
    cu.uFogDensity.value = a.fogDensity;
    cu.uFogBase.value = pose.y - 5;
    cu.uTime.value = this.time;
    cu.uTunnel.value = tunnel;
    cu.uOffset.value.copy(this.offset);
    const viewProj = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    if (this.resetBlur || dt === 0) this.prevViewProj.copy(viewProj);
    this.resetBlur = false;
    // shutter strength is frame-rate independent
    const shutter = dt > 0 ? clamp(1 / 60 / dt, 0.3, 1.2) : 0;
    cu.uBlur.value = this.mode === 'drive' ? s.motionBlur * smooth(16, 42, Math.abs(ph.v)) * shutter * (1.1 + ph.nitroAmt * 0.6) : 0;
    cu.uPrevViewProj.value.copy(this.prevViewProj);
    this.prevViewProj.copy(viewProj);

    const fu = this.post.final.uniforms;
    fu.uExposure.value = a.exposure * (1 + tunnel * 0.15);
    fu.uTime.value = this.time;
    fu.uNitro.value = ph.nitroAmt;
    fu.uSpeed.value = smooth(20, 55, Math.abs(ph.v));
    fu.uFade.value = this.fade;
    this.post.render();
  }

  /** road outline around the car for the mini map (car space: x right, y ahead) */
  mapData(): MapData {
    const ph = this.physics;
    const base = this.track.pose(ph.s, newPose());
    const yaw = base.h + ph.psi;
    const cx = base.x - Math.cos(base.h) * ph.d;
    const cz = base.z + Math.sin(base.h) * ph.d;
    const road: [number, number, number][] = [];
    const p = newPose();
    for (let o = -60; o <= 260; o += 10) {
      const s = ph.s + o;
      if (s < this.track.minS) continue;
      this.track.pose(s, p);
      const dx = p.x - cx;
      const dz = p.z - cz;
      const i = Math.floor(s / BLOCK);
      const local = s - i * BLOCK;
      const t = blockType(i);
      const feature = t === 'tunnel' && local > TUNNEL_START && local < TUNNEL_END ? 1 : t === 'bridge' && local > BRIDGE_START && local < BRIDGE_END ? 2 : t === 'village' && local > 150 && local < 270 ? 3 : 0;
      road.push([-dx * Math.cos(yaw) + dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw), feature]);
    }
    const prof = profileAt(ph.s);
    return { road, river: prof.wr < -0.25 ? 1 : prof.wl < -0.25 ? -1 : 0 };
  }
}
