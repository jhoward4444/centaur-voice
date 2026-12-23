// ============================================================
// MODULE: audio/audio-recorder
// Purpose: Reliable WebAudio PCM16 microphone recorder with Bluetooth A2DP crackle avoidance,
// AudioWorklet off-main-thread capture, explicit AudioContext resume, and 16 kHz resampling.
// ============================================================

import type { OpenedMic } from './mic-notices.js';
import {
  acquirePreferredMicStream,
  formatMicError,
  listAudioInputDevices,
  resampleTo16kFloat,
  type AudioInputOption,
} from './audio-input-devices.js';

export { formatMicError, listAudioInputDevices, type AudioInputOption };

/** Keep listening briefly after Stop so a word that is still trailing off is not clipped. */
const STOP_TAIL_MS = 250;

export interface RecordedAudioResult {
  /** 16 kHz mono. */
  samples: Float32Array;
}

export interface RecorderStartOptions {
  avoidBluetoothMic?: boolean;
  workletUrl?: string;
  onFloat16kFrame?: (float16k: Float32Array) => void;
  /** The microphone vanished mid-recording. Audio captured so far is intact; call stop() to get it. */
  onDeviceLost?: () => void;
}

export class VoiceAudioRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private captureNode: AudioNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private levelTimer: ReturnType<typeof setInterval> | null = null;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;
  private chunks: Float32Array[] = [];
  private runToken = 0;

  async start(
    deviceId: string,
    onLevels: (levels: number[]) => void,
    opts?: RecorderStartOptions,
  ): Promise<OpenedMic> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone API unavailable in this environment');
    }
    const token = ++this.runToken;
    await this.cleanup();
    if (token !== this.runToken) return { label: '', fellBackToDefault: false };

    const { stream, fellBackToDefault } = await acquirePreferredMicStream(
      deviceId,
      opts?.avoidBluetoothMic !== false,
    );
    const track = stream.getAudioTracks()[0];
    const opened: OpenedMic = { label: track?.label ?? '', fellBackToDefault };
    if (token !== this.runToken) {
      for (const track of stream.getTracks()) { try { track.stop(); } catch { /* ignore */ } }
      return opened;
    }

    // Without this, WebAudio keeps delivering silence after the device is gone. Our own stop() never fires it.
    track?.addEventListener('ended', () => {
      if (token === this.runToken) opts?.onDeviceLost?.();
    });

    this.stream = stream;
    this.chunks = [];
    const workletUrl = opts?.workletUrl ?? './voice-capture-worklet.js';
    await this.attachAudioGraph(token, onLevels, workletUrl, opts?.onFloat16kFrame);

    this.stallTimer = setTimeout(() => {
      if (token !== this.runToken || this.chunks.length > 0 || !this.stream) return;
      if (this.stream.getAudioTracks()[0]?.readyState === 'live') {
        void this.attachAudioGraph(token, onLevels, workletUrl, opts?.onFloat16kFrame);
      }
    }, 450);
    return opened;
  }

  private async attachAudioGraph(
    token: number,
    onLevels: (levels: number[]) => void,
    workletUrl: string,
    onFloat16kFrame?: (float16k: Float32Array) => void,
  ): Promise<void> {
    if (this.levelTimer) { clearInterval(this.levelTimer); this.levelTimer = null; }
    try { this.captureNode?.disconnect(); this.source?.disconnect(); this.analyser?.disconnect(); } catch { /* ignore */ }
    if (this.ctx && this.ctx.state !== 'closed') { try { await this.ctx.close(); } catch { /* ignore */ } }
    if (token !== this.runToken || !this.stream) return;

    const ctx = new AudioContext({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* ignore */ } }
    if (token !== this.runToken || !this.stream) { try { await ctx.close(); } catch { /* ignore */ } return; }

    this.ctx = ctx;
    this.source = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 64;
    const rate = ctx.sampleRate || 16_000;
    const onSamples = (copy: Float32Array): void => {
      const frame = resampleTo16kFloat([copy], rate);
      this.chunks.push(frame);
      onFloat16kFrame?.(frame);
    };

    let node: AudioNode | null = null;
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await ctx.audioWorklet.addModule(workletUrl);
        if (token === this.runToken) {
          const worklet = new AudioWorkletNode(ctx, 'centaur-voice-capture', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          worklet.port.onmessage = (ev: MessageEvent<Float32Array>) => {
            if (ev.data?.length) onSamples(new Float32Array(ev.data));
          };
          node = worklet;
        }
      } catch {
        node = null;
      }
    }
    if (!node) {
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (ev) => onSamples(new Float32Array(ev.inputBuffer.getChannelData(0)));
      node = proc;
    }

    this.captureNode = node;
    const mute = ctx.createGain();
    mute.gain.value = 0;
    this.source.connect(this.analyser);
    this.source.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);

    const bins = new Uint8Array(this.analyser.frequencyBinCount);
    let smooth = Array.from({ length: 8 }, () => 0.12);
    this.levelTimer = setInterval(() => {
      if (!this.analyser) return;
      this.analyser.getByteFrequencyData(bins);
      smooth = smooth.map((prev, i) => prev * 0.38 + Math.max(0.12, Math.min(1, (bins[Math.min(bins.length - 1, i * 2 + 2)] ?? 0) / 160)) * 0.62);
      onLevels(smooth);
    }, 60);
  }

  async stop(): Promise<RecordedAudioResult> {
    const token = ++this.runToken;
    await new Promise((resolve) => setTimeout(resolve, STOP_TAIL_MS));
    if (token !== this.runToken) throw new Error('voice-dictation-cancelled');
    const samples = resampleTo16kFloat(this.chunks, 16_000);
    await this.cleanup();
    if (samples.length < 1600) throw new Error('Recording too short — hold slightly longer and speak clearly.');
    return { samples };
  }

  cancel(): void {
    this.runToken += 1;
    void this.cleanup();
  }

  async reset(): Promise<void> {
    this.runToken += 1;
    await this.cleanup();
  }

  private async cleanup(): Promise<void> {
    if (this.stallTimer) { clearTimeout(this.stallTimer); this.stallTimer = null; }
    if (this.levelTimer) { clearInterval(this.levelTimer); this.levelTimer = null; }
    try { this.captureNode?.disconnect(); } catch { /* ignore */ }
    try { this.source?.disconnect(); } catch { /* ignore */ }
    try { this.analyser?.disconnect(); } catch { /* ignore */ }
    for (const track of this.stream?.getTracks() ?? []) { try { track.stop(); } catch { /* ignore */ } }
    const ctx = this.ctx;
    this.captureNode = null;
    this.source = null;
    this.analyser = null;
    this.ctx = null;
    this.stream = null;
    this.chunks = [];
    if (ctx && ctx.state !== 'closed') { try { await ctx.close(); } catch { /* ignore */ } }
  }
}
