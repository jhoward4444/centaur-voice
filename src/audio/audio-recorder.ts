// ============================================================
// MODULE: audio/audio-recorder
// Purpose: Reliable WebAudio PCM16 microphone recorder with Bluetooth A2DP crackle avoidance,
// AudioWorklet off-main-thread capture, explicit AudioContext resume, and 16 kHz resampling.
// ============================================================

import {
  acquirePreferredMicStream,
  floatToInt16,
  formatMicError,
  int16ToBase64,
  listAudioInputDevices,
  resampleTo16kFloat,
  type AudioInputOption,
} from './audio-input-devices.js';

export { formatMicError, listAudioInputDevices, type AudioInputOption };

export interface RecordedAudioResult {
  audioPcm16Base64: string;
  sampleRate: number;
  durationMs: number;
  rms: number;
  peak: number;
}

export interface RecorderStartOptions {
  avoidBluetoothMic?: boolean;
  workletUrl?: string;
  onFloat16kFrame?: (float16k: Float32Array) => void;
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
  private startedAt = 0;
  private runToken = 0;

  async start(
    deviceId: string,
    onLevels: (levels: number[]) => void,
    opts?: RecorderStartOptions,
  ): Promise<{ fellBackToDefault: boolean; avoidedBluetooth: boolean }> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone API unavailable in this environment');
    }
    const token = ++this.runToken;
    await this.cleanup();
    if (token !== this.runToken) return { fellBackToDefault: false, avoidedBluetooth: false };

    const { stream, fellBackToDefault, avoidedBluetooth } = await acquirePreferredMicStream(
      deviceId,
      opts?.avoidBluetoothMic !== false,
    );
    if (token !== this.runToken) {
      for (const track of stream.getTracks()) { try { track.stop(); } catch { /* ignore */ } }
      return { fellBackToDefault, avoidedBluetooth };
    }

    this.stream = stream;
    this.chunks = [];
    this.startedAt = Date.now();
    const workletUrl = opts?.workletUrl ?? './voice-capture-worklet.js';
    await this.attachAudioGraph(token, onLevels, workletUrl, opts?.onFloat16kFrame);

    this.stallTimer = setTimeout(() => {
      if (token !== this.runToken || this.chunks.length > 0 || !this.stream) return;
      if (this.stream.getAudioTracks()[0]?.readyState === 'live') {
        void this.attachAudioGraph(token, onLevels, workletUrl, opts?.onFloat16kFrame);
      }
    }, 450);
    return { fellBackToDefault, avoidedBluetooth };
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
      this.chunks.push(copy);
      if (onFloat16kFrame) {
        onFloat16kFrame(resampleTo16kFloat([copy], rate));
      }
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
    this.runToken += 1;
    const rate = this.ctx?.sampleRate ?? 16_000;
    const durationMs = Math.max(0, Date.now() - this.startedAt);
    const captured = this.chunks;
    await this.cleanup();
    const pcm16 = floatToInt16(resampleTo16kFloat(captured, rate));
    if (pcm16.length < 1600) throw new Error('Recording too short — hold slightly longer and speak clearly.');
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < pcm16.length; i += 1) {
      const v = pcm16[i]! / 32768;
      const abs = v < 0 ? -v : v;
      if (abs > peak) peak = abs;
      sumSq += v * v;
    }
    return {
      audioPcm16Base64: int16ToBase64(pcm16),
      sampleRate: 16_000,
      durationMs,
      rms: Math.sqrt(sumSq / pcm16.length),
      peak,
    };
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
