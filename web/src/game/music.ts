/** The car stereo: plays the user's own files, remembered between sessions. */
import type { GameAudio } from './audio';

export interface Track {
  name: string;
  blob: Blob;
  url: string;
}

const DB = 'peykani-music';
const STORE = 'tracks';

function openDB(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { autoIncrement: true });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export class CarStereo {
  tracks: Track[] = [];
  index = 0;
  el = new Audio();
  /** true while the system file picker is open */
  picking = false;
  private listeners = new Set<() => void>();
  private connected = false;

  constructor(private audio: GameAudio) {
    this.el.preload = 'auto';
    for (const ev of ['play', 'pause', 'loadedmetadata', 'emptied']) this.el.addEventListener(ev, () => this.emit());
    this.el.addEventListener('ended', () => this.next());
    void this.restore();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  get current() {
    return this.tracks[this.index];
  }
  get playing() {
    return !this.el.paused;
  }

  private connect() {
    this.audio.unlock();
    if (!this.connected && this.audio.ctx) {
      this.audio.ctx.createMediaElementSource(this.el).connect(this.audio.analyser);
      this.connected = true;
    }
  }

  addFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type.startsWith('audio') || /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(f.name));
    if (!list.length) return;
    const first = this.tracks.length;
    for (const f of list) this.tracks.push({ name: f.name.replace(/\.[^.]+$/, ''), blob: f, url: URL.createObjectURL(f) });
    this.load(first, true);
    void this.persist();
  }

  private load(i: number, play: boolean) {
    if (!this.tracks.length) return;
    this.index = (i + this.tracks.length) % this.tracks.length;
    this.el.src = this.tracks[this.index].url;
    if (play) this.play();
    this.emit();
  }

  play() {
    if (!this.tracks.length) return;
    this.connect();
    if (!this.el.src) this.el.src = this.current.url;
    void this.el.play().catch(() => this.emit());
  }
  toggle() {
    if (this.playing) this.el.pause();
    else this.play();
  }
  next() {
    this.load(this.index + 1, true);
  }
  prev() {
    if (this.el.currentTime > 3) this.el.currentTime = 0;
    else this.load(this.index - 1, true);
  }
  seek(f: number) {
    if (Number.isFinite(this.el.duration)) this.el.currentTime = f * this.el.duration;
  }

  remove(i: number) {
    const [t] = this.tracks.splice(i, 1);
    if (!t) return;
    URL.revokeObjectURL(t.url);
    if (i === this.index) {
      this.el.pause();
      this.el.removeAttribute('src');
      this.el.load();
      this.index = 0;
    } else if (i < this.index) this.index--;
    this.emit();
    void this.persist();
  }

  select(i: number) {
    this.load(i, true);
  }

  private async persist() {
    try {
      const db = await openDB();
      const tx = db.transaction(STORE, 'readwrite');
      const st = tx.objectStore(STORE);
      st.clear();
      for (const t of this.tracks) st.add({ name: t.name, blob: t.blob });
    } catch {
      /* private mode or quota: the playlist simply lasts for this session */
    }
  }

  private async restore() {
    try {
      const db = await openDB();
      const req = db.transaction(STORE).objectStore(STORE).getAll();
      req.onsuccess = () => {
        if (this.tracks.length) return;
        this.tracks = (req.result as { name: string; blob: Blob }[]).map((r) => ({ ...r, url: URL.createObjectURL(r.blob) }));
        if (this.tracks.length) this.el.src = this.tracks[0].url;
        this.emit();
      };
    } catch {
      /* no persistence available */
    }
  }
}
