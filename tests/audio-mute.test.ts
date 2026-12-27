import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AudioMuteController } from '../src/main/audio-mute.js';

describe('AudioMuteController', () => {
  let dir: string;
  let muted: boolean;
  let log: string[];
  const platform = {
    async muteSystemAudio() {
      await new Promise((r) => setTimeout(r, 10));
      if (muted) return null;
      muted = true;
      log.push('mute');
      return async () => {
        muted = false;
        log.push('unmute');
      };
    },
    async unmuteSystemAudio() {
      muted = false;
      log.push('recover');
    },
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-mute-'));
    muted = false;
    log = [];
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('mutes once while recording and restores the sound after', async () => {
    const c = new AudioMuteController(platform, dir);
    await c.setActive(true);
    await c.setActive(true);
    expect(muted).toBe(true);
    await c.setActive(false);
    expect(log).toEqual(['mute', 'unmute']);
    expect(c.isHolding()).toBe(false);
  });

  it('ends unmuted when the recording stops before the mute finishes', async () => {
    const c = new AudioMuteController(platform, dir);
    void c.setActive(true);
    await c.setActive(false);
    expect(muted).toBe(false);
    expect(c.isHolding()).toBe(false);
  });

  it('leaves sound that was already off alone', async () => {
    muted = true;
    const c = new AudioMuteController(platform, dir);
    await c.setActive(true);
    await c.setActive(false);
    expect(muted).toBe(true);
    expect(log).toEqual([]);
  });

  it('turns the sound back on after a crash, and only then', async () => {
    await new AudioMuteController(platform, dir).setActive(true);
    await new AudioMuteController(platform, dir).recoverFromCrash();
    expect(muted).toBe(false);
    await new AudioMuteController(platform, dir).recoverFromCrash();
    expect(log).toEqual(['mute', 'recover']);
  });
});
