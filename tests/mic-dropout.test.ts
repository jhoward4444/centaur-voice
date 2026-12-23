import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceAudioRecorder } from '../src/audio/audio-recorder.js';
import { SoundWatch, emptyDictationMessage, micLostMessage } from '../src/audio/mic-notices.js';

class FakeTrack extends EventTarget {
  readyState = 'live';
  label = 'Microphone (Wireless Microphone RX) (2ca3:4008)';
  stop() { this.readyState = 'ended'; }
  unplug() { this.readyState = 'ended'; this.dispatchEvent(new Event('ended')); }
}

const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1 }, frequencyBinCount: 32, getByteFrequencyData() {} });

class FakeAudioContext {
  state = 'running';
  sampleRate = 16_000;
  destination = {};
  createMediaStreamSource = node;
  createAnalyser = node;
  createGain = node;
  createScriptProcessor = node;
  async close() { this.state = 'closed'; }
}

describe('microphone disconnecting mid-dictation', () => {
  let track: FakeTrack;
  let getUserMedia: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    track = new FakeTrack();
    getUserMedia = vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal('AudioContext', FakeAudioContext);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reports a microphone that is unplugged while recording', async () => {
    const lost = vi.fn();
    const recorder = new VoiceAudioRecorder();
    await recorder.start('usb-mic', () => {}, { onDeviceLost: lost });
    expect(lost).not.toHaveBeenCalled();
    track.unplug();
    expect(lost).toHaveBeenCalledTimes(1);
    recorder.cancel();
  });

  it('stays quiet when the microphone goes away after the recording ended', async () => {
    const lost = vi.fn();
    const recorder = new VoiceAudioRecorder();
    await recorder.start('usb-mic', () => {}, { onDeviceLost: lost });
    recorder.cancel();
    track.unplug();
    expect(lost).not.toHaveBeenCalled();
  });

  it('says which microphone was opened and whether the chosen one was missing', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('gone'), { name: 'OverconstrainedError' }));
    const recorder = new VoiceAudioRecorder();
    const opened = await recorder.start('usb-mic', () => {});
    recorder.cancel();
    expect(opened).toMatchObject({ fellBackToDefault: true, label: track.label });
  });
});

describe('silent recordings are never dropped without a message', () => {
  it('names the microphone and explains a missing one', () => {
    expect(emptyDictationMessage(20_000, { label: 'Input (SSL 2) (31e9:0002)', fellBackToDefault: true }))
      .toMatch(/not connected, so Input \(SSL 2\) was used/);
    expect(emptyDictationMessage(20_000, { label: 'Input (SSL 2)', fellBackToDefault: false })).toMatch(/from Input \(SSL 2\)\./);
    expect(emptyDictationMessage(20_000, null)).toMatch(/^No words heard\./);
  });

  it('ignores accidental taps', () => {
    expect(emptyDictationMessage(900, null)).toBeNull();
  });

  it('tells the user where a cut-off recording stopped', () => {
    expect(micLostMessage(68_000, true)).toMatch(/stopped at 1:08/);
    expect(micLostMessage(3_000, false)).toMatch(/before any words/);
  });

  it('flags silence quickly at the start, but allows a thinking pause after speech', () => {
    const second = (level: number) => new Float32Array(16_000).fill(level);
    const silent = new SoundWatch();
    expect([1, 2, 3, 4].map(() => silent.push(second(0)))).toEqual([false, false, false, true]);
    expect(silent.push(second(0.05))).toBe(false);
    for (let i = 0; i < 14; i += 1) expect(silent.push(second(0))).toBe(false);
    expect(silent.push(second(0))).toBe(true);
  });
});
