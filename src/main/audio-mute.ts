// ============================================================
// MODULE: main/audio-mute
// Purpose: Mutes the computer's sound while recording and puts it back afterwards.
// ============================================================

import fs from 'node:fs';
import path from 'node:path';
import type { DesktopPlatformAdapter } from './platform/types.js';

type AudioPlatform = Pick<DesktopPlatformAdapter, 'muteSystemAudio' | 'unmuteSystemAudio'>;

export class AudioMuteController {
  /** Exists only while we hold the mute, so a crash can't leave the computer silent for good. */
  private readonly markerPath: string;
  private wanted = false;
  private undo: (() => Promise<void>) | null = null;
  /** Changes run one after another: a quick stop must not overtake the mute it is undoing. */
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly platform: AudioPlatform,
    userDataDir: string,
  ) {
    this.markerPath = path.join(userDataDir, 'audio-muted');
  }

  /** Call once at launch. */
  async recoverFromCrash(): Promise<void> {
    if (!fs.existsSync(this.markerPath)) return;
    await this.platform.unmuteSystemAudio().catch(() => {});
    this.clearMarker();
  }

  isHolding(): boolean {
    return this.wanted || this.undo !== null;
  }

  setActive(active: boolean): Promise<void> {
    if (active === this.wanted) return this.queue;
    this.wanted = active;
    this.queue = this.queue.then(() => this.apply()).catch(() => {});
    return this.queue;
  }

  private async apply(): Promise<void> {
    if (this.wanted && !this.undo) {
      // Null when the sound was already off: then it isn't ours to turn back on.
      this.undo = await this.platform.muteSystemAudio();
      if (this.undo) this.writeMarker();
    } else if (!this.wanted && this.undo) {
      const undo = this.undo;
      this.undo = null;
      await undo();
      this.clearMarker();
    }
  }

  private writeMarker(): void {
    try {
      fs.writeFileSync(this.markerPath, '', 'utf8');
    } catch {
      // Only crash recovery is lost.
    }
  }

  private clearMarker(): void {
    fs.rmSync(this.markerPath, { force: true });
  }
}
