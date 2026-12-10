// 効果音と BGM。すべて Web Audio で合成し、音のファイルは持たない。
// ブラウザの決まりで、最初のクリックまでは鳴らせない。

export interface AudioSettings {
  sfx: boolean;
  bgm: boolean;
  volume: number;
}

export type Mood = 'inn' | 'explore' | 'battle' | 'none';
export type Sfx = 'dice' | 'page' | 'sword' | 'spell' | 'success' | 'fail' | 'turn' | 'coin';

const KEY = 'kg-audio';
let settings: AudioSettings = { sfx: true, bgm: true, volume: 0.6 };
try {
  const raw = localStorage.getItem(KEY);
  if (raw) settings = { ...settings, ...(JSON.parse(raw) as Partial<AudioSettings>) };
} catch {
  // 設定が壊れていたら既定のまま
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let bgmGain: GainNode | null = null;
let mood: Mood = 'none';
let playing: Mood = 'none';
let timer: ReturnType<typeof setInterval> | null = null;
let drones: OscillatorNode[] = [];
let step = 0;
const listeners = new Set<() => void>();

export const getAudioSettings = () => settings;
export function subscribeAudio(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

export function setAudioSettings(next: Partial<AudioSettings>): void {
  settings = { ...settings, ...next };
  localStorage.setItem(KEY, JSON.stringify(settings));
  if (master && ctx) master.gain.setTargetAtTime(settings.volume, ctx.currentTime, 0.05);
  syncBgm();
  for (const f of listeners) f();
}

function unlock(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  try {
    ctx = new AudioContext();
  } catch {
    return;
  }
  master = ctx.createGain();
  master.gain.value = settings.volume;
  master.connect(ctx.destination);
  bgmGain = ctx.createGain();
  bgmGain.gain.value = 0;
  bgmGain.connect(master);
  syncBgm();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock);
}

function tone(freq: number, at: number, dur: number, vol: number, type: OscillatorType, dest: AudioNode, glideTo?: number): void {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + Math.min(0.03, dur / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(dest);
  o.start(at);
  o.stop(at + dur + 0.05);
}

function noise(at: number, dur: number, vol: number, filter: BiquadFilterType, freq: number, dest: AudioNode, sweepTo?: number): void {
  if (!ctx) return;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.setValueAtTime(freq, at);
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, at + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(dest);
  src.start(at);
}

export function sfx(kind: Sfx): void {
  if (!ctx || !master || !settings.sfx || ctx.state !== 'running') return;
  const t = ctx.currentTime + 0.01;
  const out = master;
  switch (kind) {
    case 'dice':
      for (let i = 0; i < 6; i++) {
        const at = t + i * 0.07 + Math.random() * 0.03;
        noise(at, 0.05, 0.5 - i * 0.05, 'bandpass', 1800 + Math.random() * 1500, out);
        tone(240 + Math.random() * 120, at, 0.04, 0.12, 'triangle', out);
      }
      break;
    case 'page':
      noise(t, 0.28, 0.22, 'bandpass', 900, out, 3800);
      break;
    case 'sword':
      noise(t, 0.12, 0.45, 'highpass', 2500, out);
      tone(1650, t, 0.45, 0.12, 'triangle', out, 1500);
      tone(2480, t, 0.3, 0.07, 'sine', out);
      break;
    case 'spell':
      tone(320, t, 0.6, 0.14, 'sine', out, 1280);
      tone(640, t + 0.08, 0.6, 0.08, 'triangle', out, 1920);
      for (let i = 0; i < 5; i++) tone(1400 + i * 260, t + 0.25 + i * 0.06, 0.2, 0.05, 'sine', out);
      break;
    case 'success':
      [392, 494, 587, 784].forEach((f, i) => tone(f, t + i * 0.09, 0.4, 0.14, 'triangle', out));
      break;
    case 'fail':
      [330, 294, 233].forEach((f, i) => tone(f, t + i * 0.14, 0.45, 0.13, 'sawtooth', out));
      break;
    case 'turn':
      tone(880, t, 0.9, 0.16, 'sine', out);
      tone(1320, t, 0.7, 0.07, 'sine', out);
      tone(1760, t + 0.02, 0.5, 0.04, 'sine', out);
      break;
    case 'coin':
      tone(1900, t, 0.12, 0.1, 'square', out);
      tone(2500, t + 0.07, 0.25, 0.1, 'square', out);
      break;
  }
}

// ===== BGM =====

interface Tune {
  /** ドローン（鳴らしつづける低い和音） */
  drone: number[];
  /** 旋律に使う音 */
  scale: number[];
  /** 1 拍の長さ（ミリ秒） */
  beat: number;
  /** 拍ごとに音を鳴らす確率 */
  density: number;
  wave: OscillatorType;
  /** 太鼓を入れる */
  drum?: boolean;
}

const TUNES: Record<Exclude<Mood, 'none'>, Tune> = {
  // 宿: 暖かいニ長調。リュートのような爪弾き
  inn: { drone: [146.8, 220], scale: [293.7, 329.6, 370, 440, 493.9, 587.3, 659.3], beat: 520, density: 0.6, wave: 'triangle' },
  // 探索: ドリア調のゆっくりした笛
  explore: { drone: [110, 164.8], scale: [220, 246.9, 261.6, 293.7, 329.6, 370, 440], beat: 900, density: 0.4, wave: 'sine' },
  // 戦闘: 短調、速い拍と太鼓
  battle: { drone: [98, 146.8], scale: [196, 233.1, 261.6, 293.7, 311.1, 392, 466.2], beat: 300, density: 0.7, wave: 'sawtooth', drum: true },
};

function stopBgm(): void {
  if (timer) clearInterval(timer);
  timer = null;
  const old = drones;
  drones = [];
  if (ctx && bgmGain) {
    bgmGain.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
    const stopAt = ctx.currentTime + 1.5;
    for (const o of old) o.stop(stopAt);
  }
  playing = 'none';
}

function startBgm(m: Exclude<Mood, 'none'>): void {
  if (!ctx || !bgmGain) return;
  const c = ctx;
  const out = bgmGain;
  const tune = TUNES[m];
  playing = m;
  step = 0;
  out.gain.cancelScheduledValues(c.currentTime);
  out.gain.setTargetAtTime(0.5, c.currentTime + 0.3, 1.2);
  for (const f of tune.drone) {
    const o = c.createOscillator();
    const g = c.createGain();
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    o.type = 'sawtooth';
    o.frequency.value = f;
    g.gain.value = 0.045;
    o.connect(lp).connect(g).connect(out);
    o.start();
    drones.push(o);
  }
  let last = 3;
  timer = setInterval(() => {
    if (c.state !== 'running') return;
    const t = c.currentTime + 0.02;
    step++;
    if (tune.drum && step % 2 === 0) {
      tone(70, t, 0.18, step % 8 === 0 ? 0.35 : 0.18, 'sine', out, 40);
    }
    if (Math.random() > tune.density) return;
    // 近い音へ歩くように動かすと、旋律らしく聞こえる
    last = Math.min(tune.scale.length - 1, Math.max(0, last + Math.floor(Math.random() * 5) - 2));
    const f = tune.scale[last]!;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = tune.wave === 'sawtooth' ? 1200 : 2400;
    lp.connect(out);
    tone(f, t, (tune.beat / 1000) * 2.2, tune.wave === 'sawtooth' ? 0.05 : 0.09, tune.wave, lp);
    if (step % 4 === 0) tone(f / 2, t, (tune.beat / 1000) * 3, 0.05, 'sine', out);
  }, tune.beat);
}

function syncBgm(): void {
  if (!ctx) return;
  const want: Mood = settings.bgm ? mood : 'none';
  if (want === playing) return;
  stopBgm();
  if (want !== 'none') {
    const m = want;
    // 前の曲が消えるのを待ってから始める
    setTimeout(() => {
      if (playing === 'none' && (settings.bgm ? mood : 'none') === m) startBgm(m);
    }, 700);
  }
}

/** 場面に合わせて BGM を変える */
export function setMood(m: Mood): void {
  mood = m;
  // 背景の絵も同じ合図で切りかえる（styles.css の body[data-mood]）
  if (typeof document !== 'undefined') document.body.dataset.mood = m;
  syncBgm();
}
