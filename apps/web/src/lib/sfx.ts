/**
 * Short game cues, synthesised with Web Audio.
 *
 * shortcut: the tones are generated rather than loaded, so there is no asset to
 * ship, decode or cache. Swap `CUES` for `new Audio(url)` the day real sound
 * files exist — the call sites take a cue name and do not care.
 *
 * The context is created on the first cue, not on import: browsers refuse to
 * start audio before a user gesture, and by the time a cue fires the player has
 * already tapped something.
 */

export type Cue = 'roll' | 'buy' | 'rent' | 'jail' | 'bust';

const STORAGE_KEY = 'monopoly:muted';

const CUES: Record<Cue, { notes: number[]; type: OscillatorType; length: number }> = {
  roll: { notes: [180, 250, 200, 280], type: 'square', length: 0.045 },
  buy: { notes: [523, 659, 784], type: 'triangle', length: 0.08 },
  rent: { notes: [392, 294], type: 'sine', length: 0.1 },
  jail: { notes: [196, 165, 131], type: 'sawtooth', length: 0.12 },
  bust: { notes: [220, 185, 147, 110], type: 'sawtooth', length: 0.14 },
};

let context: AudioContext | null = null;
let muted = false;
let loaded = false;
const listeners = new Set<() => void>();

/**
 * The mute flag as an external store, read with `useSyncExternalStore`.
 *
 * Not `useState` plus an effect: the preference lives in localStorage, which
 * the server cannot see. The server snapshot is always "unmuted", the client
 * snapshot is the stored value, and React reconciles the difference itself —
 * no setState in an effect body, and no hydration mismatch.
 */
export function subscribeMuted(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

/** Client snapshot. Stable after the first call, as the hook requires. */
export function getMuted(): boolean {
  if (!loaded) {
    loaded = true;
    try {
      muted = localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      // Storage can be blocked; the session just starts unmuted.
    }
  }
  return muted;
}

/** Server snapshot: nothing is muted until a browser says otherwise. */
export function getMutedOnServer(): boolean {
  return false;
}

export function setMuted(value: boolean): void {
  muted = value;
  loaded = true;
  try {
    localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
  } catch {
    // Not worth failing a mute toggle over.
  }
  for (const listener of listeners) listener();
}

export function play(cue: Cue): void {
  if (muted || typeof window === 'undefined') return;

  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume();

    const { notes, type, length } = CUES[cue];
    notes.forEach((frequency, i) => {
      const at = context!.currentTime + i * length;
      const oscillator = context!.createOscillator();
      const gain = context!.createGain();

      oscillator.type = type;
      oscillator.frequency.value = frequency;
      // Ramped rather than switched: a square edge on a raw gain node clicks.
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.12, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length);

      oscillator.connect(gain).connect(context!.destination);
      oscillator.start(at);
      oscillator.stop(at + length + 0.02);
    });
  } catch {
    // No Web Audio, or no gesture yet. Silence is an acceptable outcome.
  }
}
