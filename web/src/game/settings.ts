export type Level = 'low' | 'medium' | 'high' | 'ultra';
export type Preset = Level | 'custom';

export interface Settings {
  preset: Preset;
  shadows: Level;
  textures: Level;
  effects: Level;
  motionBlur: number; // 0..1
  resolutionScale: number; // 0.5..1
  dynamicRes: boolean;
  engineVol: number;
  ambientVol: number;
  musicVol: number;
  sfxVol: number;
  steerSensitivity: number; // 0.5..1.6
  buttonScale: number; // 0.75..1.3
}

export const PRESETS: Record<Level, Pick<Settings, 'shadows' | 'textures' | 'effects' | 'motionBlur' | 'resolutionScale'>> = {
  low: { shadows: 'low', textures: 'low', effects: 'low', motionBlur: 0.25, resolutionScale: 0.82 },
  medium: { shadows: 'medium', textures: 'medium', effects: 'medium', motionBlur: 0.45, resolutionScale: 0.85 },
  high: { shadows: 'high', textures: 'high', effects: 'high', motionBlur: 0.55, resolutionScale: 1 },
  ultra: { shadows: 'ultra', textures: 'ultra', effects: 'ultra', motionBlur: 0.6, resolutionScale: 1 },
};

const KEY = 'peykani.settings.v1';

function detectLevel(): Level {
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  if (mobile) return cores >= 8 && mem >= 6 ? 'medium' : 'low';
  return cores >= 6 ? 'high' : 'medium';
}

export function defaultSettings(): Settings {
  const level = detectLevel();
  return {
    preset: level,
    ...PRESETS[level],
    dynamicRes: true,
    engineVol: 0.7,
    ambientVol: 0.6,
    musicVol: 0.8,
    sfxVol: 0.8,
    steerSensitivity: 1,
    buttonScale: 1,
  };
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaultSettings(), ...JSON.parse(raw) };
  } catch {
    /* storage unavailable */
  }
  return defaultSettings();
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}
