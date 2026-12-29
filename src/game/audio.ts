import type { SoundLevel } from './constants';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioCtx) {
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

export function playTone(freq: number, volume: SoundLevel, duration = 0.08): void {
  if (volume === 0) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const harmonics: ReadonlyArray<[number, number]> = [
      [1, 1],
      [2.76, 0.25],
    ];

    harmonics.forEach(([harmonic, weight]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq * harmonic;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(volume * 0.08 * weight, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        now + duration * (harmonic > 1 ? 0.5 : 1.6)
      );
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration * 1.7);
    });
  } catch {
    // Audio playback can fail silently if blocked by browser policy
  }
}

export function playMelody(
  notes: readonly number[],
  stepMs: number,
  volume: SoundLevel
): number[] {
  if (volume === 0) return [];
  return notes.map((freq, idx) =>
    window.setTimeout(() => playTone(freq, volume, 0.35), idx * stepMs)
  );
}

let musicTimer: number | null = null;
let musicStep = 0;

/** A small original, procedural arcade loop. It uses no external or copyrighted audio. */
export function startBackgroundMusic(level: SoundLevel): void {
  if (level === 0 || typeof window === 'undefined') return;
  if (musicTimer !== null) return;
  const notes = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880, 698.46];
  musicStep = 0;
  musicTimer = window.setInterval(() => {
    const note = notes[musicStep % notes.length];
    playTone(note, 1, 0.16);
    musicStep += 1;
  }, 520);
}

export function stopBackgroundMusic(): void {
  if (musicTimer !== null) {
    window.clearInterval(musicTimer);
    musicTimer = null;
  }
}
