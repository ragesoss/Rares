import { getPrefs } from './prefs.ts';

/** Every sound is made on the spot from noise and a few oscillators, so there is nothing to download. */
let audio: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;

function ready(): { audio: AudioContext; master: GainNode; noise: AudioBuffer } | null {
  if (!getPrefs().sound || typeof AudioContext === 'undefined') return null;
  if (!audio) {
    audio = new AudioContext();
    master = audio.createGain();
    master.gain.value = 0.32;
    master.connect(audio.destination);
    noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  }
  if (audio.state === 'suspended') void audio.resume();
  return { audio, master: master!, noise: noise! };
}

interface Tone { at?: number; from: number; to?: number; length: number; level: number; shape?: OscillatorType }
function tone({ at = 0, from, to = from, length, level, shape = 'sine' }: Tone): void {
  const out = ready();
  if (!out) return;
  const start = out.audio.currentTime + at;
  const oscillator = out.audio.createOscillator();
  const envelope = out.audio.createGain();
  oscillator.type = shape;
  oscillator.frequency.setValueAtTime(from, start);
  oscillator.frequency.exponentialRampToValueAtTime(to, start + length);
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(level, start + 0.008);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
  oscillator.connect(envelope).connect(out.master);
  oscillator.start(start);
  oscillator.stop(start + length + 0.02);
}

interface Hiss { at?: number; from: number; to: number; length: number; level: number; q?: number }
function hiss({ at = 0, from, to, length, level, q = 1 }: Hiss): void {
  const out = ready();
  if (!out) return;
  const start = out.audio.currentTime + at;
  const source = out.audio.createBufferSource();
  const filter = out.audio.createBiquadFilter();
  const envelope = out.audio.createGain();
  source.buffer = out.noise;
  filter.type = 'bandpass';
  filter.Q.value = q;
  filter.frequency.setValueAtTime(from, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + length);
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(level, start + 0.012);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
  source.connect(filter).connect(envelope).connect(out.master);
  source.start(start, Math.random() * 0.5);
  source.stop(start + length + 0.02);
}

const buzz = (pattern: number | number[]) => {
  if (getPrefs().sound) navigator.vibrate?.(pattern);
};

/** Major pentatonic, so any run of tiers sounds like good news. */
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

export const sound = {
  crinkle() {
    for (let i = 0; i < 4; i++) hiss({ at: i * 0.045, from: 2800 + i * 500, to: 5200, length: 0.05, level: 0.16, q: 2 });
  },
  tear() {
    hiss({ from: 900, to: 7200, length: 0.26, level: 0.55, q: 0.8 });
    hiss({ at: 0.05, from: 3000, to: 9000, length: 0.18, level: 0.3, q: 3 });
    buzz(18);
  },
  deal() {
    hiss({ from: 2400, to: 700, length: 0.09, level: 0.22, q: 1.4 });
    tone({ at: 0.05, from: 210, to: 120, length: 0.06, level: 0.22 });
  },
  pick(round: number) {
    tone({ from: 260 + round * 38, to: 190 + round * 38, length: 0.09, level: 0.5, shape: 'triangle' });
    hiss({ at: 0.02, from: 1600, to: 500, length: 0.12, level: 0.16 });
    buzz(8);
  },
  /** A face lands on a picture. */
  drop() {
    tone({ from: 420, to: 250, length: 0.08, level: 0.4, shape: 'triangle' });
    buzz(8);
  },
  right() {
    for (const [i, note] of [659.25, 987.77].entries()) tone({ at: i * 0.085, from: note, length: 0.26, level: 0.28, shape: 'triangle' });
    buzz([10, 30, 14]);
  },
  wrong() {
    tone({ from: 233, to: 196, length: 0.16, level: 0.34, shape: 'triangle' });
    tone({ at: 0.14, from: 185, to: 147, length: 0.24, level: 0.34, shape: 'triangle' });
  },
  undo() {
    tone({ from: 240, to: 380, length: 0.1, level: 0.3, shape: 'triangle' });
  },
  stamp() {
    tone({ from: 150, to: 52, length: 0.2, level: 0.95 });
    hiss({ from: 700, to: 200, length: 0.08, level: 0.4 });
    buzz(26);
  },
  toss() {
    hiss({ from: 3200, to: 300, length: 0.34, level: 0.3, q: 0.9 });
  },
  /** More notes the rarer it gets. */
  climb(tier: number) {
    const notes = Math.min(8, 2 + tier);
    for (let i = 0; i < notes; i++) {
      tone({ at: 0.09 * i, from: SCALE[i]!, length: 0.34, level: 0.3, shape: 'triangle' });
      if (tier >= 3) tone({ at: 0.09 * i, from: SCALE[i]! * 2, length: 0.5, level: 0.08 });
    }
    if (tier >= 4) hiss({ at: 0.1, from: 5000, to: 11000, length: 1, level: 0.08, q: 0.6 });
    if (tier >= 2) buzz([12, 40, 12, 40, 30]);
  },
  spotted() {
    for (const [i, note] of [659.25, 987.77, 1318.51].entries()) tone({ at: i * 0.11, from: note, length: 0.7, level: 0.2 });
    buzz([10, 30, 10]);
  },
};
