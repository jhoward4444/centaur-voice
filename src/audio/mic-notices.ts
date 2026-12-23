// ============================================================
// MODULE: audio/mic-notices
// Purpose: Decides when a dictation went quiet because of the microphone, and what to tell the user.
// ============================================================
// Why: a wireless receiver that drops off USB leaves WebAudio delivering perfect silence, and the
// next recording quietly falls back to whatever input is left. Both look like normal recording.

/** Frame level below which nothing is reaching the microphone (just above the engine's silence gate). */
const SOUND_RMS = 0.003;
const NEVER_HEARD_MS = 4_000;
/** Longer once speech was heard, so an ordinary thinking pause does not trigger the warning. */
const WENT_QUIET_MS = 15_000;
/** Shorter empty recordings are accidental taps; those still end silently. */
const MIN_REPORTED_MS = 2_000;

export interface OpenedMic {
  label: string;
  fellBackToDefault: boolean;
}

export class SoundWatch {
  private quietMs = 0;
  private heard = false;

  /** Returns true while the recording should be flagged as silent. */
  push(frame16k: Float32Array): boolean {
    let sum = 0;
    for (let i = 0; i < frame16k.length; i += 1) sum += frame16k[i]! * frame16k[i]!;
    if (frame16k.length > 0 && Math.sqrt(sum / frame16k.length) >= SOUND_RMS) {
      this.heard = true;
      this.quietMs = 0;
    } else {
      this.quietMs += frame16k.length / 16;
    }
    return this.quietMs >= (this.heard ? WENT_QUIET_MS : NEVER_HEARD_MS);
  }
}

/** Drops the "(2ca3:4008)" USB id Chromium appends to device names. */
function displayName(label: string): string {
  return label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();
}

/** Message for a recording that produced no words, or null when it was too short to matter. */
export function emptyDictationMessage(durationMs: number, mic: OpenedMic | null): string | null {
  if (durationMs < MIN_REPORTED_MS) return null;
  const name = mic ? displayName(mic.label) : '';
  if (mic?.fellBackToDefault) {
    return `No words heard. Your chosen microphone is not connected, so ${name || 'the system default'} was used.`;
  }
  return `No words heard${name ? ` from ${name}` : ''}. Check that it is on, or pick another in Settings.`;
}

export function micLostMessage(durationMs: number, gotWords: boolean): string {
  if (!gotWords) return 'The microphone disconnected before any words were heard. Reconnect it and try again.';
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  const at = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return `The microphone disconnected, so recording stopped at ${at}. Everything up to then was saved.`;
}
