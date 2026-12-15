// ============================================================
// MODULE: audio/audio-input-devices
// Purpose: Microphone device discovery, Bluetooth HFP crackle avoidance (Windows WASAPI & macOS
// CoreAudio AirPods), capture constraints, and 16 kHz PCM16 conversion helpers.
// ============================================================
// Why avoid Bluetooth headset mics when `deviceId === 'default'`: opening a Bluetooth earbuds mic
// forces the Bluetooth radio out of stereo A2DP into mono 8/16 kHz Hands-Free (HFP/SCO), causing
// audible crackle on start/stop and stalling audio endpoints mid-switch on both Windows and macOS.

export interface AudioInputOption {
  deviceId: string;
  label: string;
}

const BLUETOOTH_MIC_RE =
  /\b(bluetooth|hands-free|handsfree|ag audio|airpods|earbuds|galaxy buds|pixel buds|beats|bose|wf-1000|wh-1000|jabra|headset.*bt|le audio|bthhfenum)\b/i;

const VIRTUAL_LOOPBACK_RE =
  /\b(stereo mix|what u hear|wave out|virtual audio|vb-audio|cable output|loopback|blackhole|soundflower)\b/i;

export function isBluetoothInputLabel(label: string): boolean {
  return Boolean(label) && BLUETOOTH_MIC_RE.test(label);
}

export function isDedicatedHardwareMicLabel(label: string): boolean {
  return Boolean(label) && !BLUETOOTH_MIC_RE.test(label) && !VIRTUAL_LOOPBACK_RE.test(label);
}

export async function listAudioInputDevices(): Promise<AudioInputOption[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
  const devs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const seen = new Set<string>();
  const out: AudioInputOption[] = [];
  for (const d of devs) {
    if (d.kind !== 'audioinput' || !d.deviceId || d.deviceId === 'default' || d.deviceId === 'communications' || seen.has(d.deviceId)) {
      continue;
    }
    seen.add(d.deviceId);
    out.push({ deviceId: d.deviceId, label: d.label || `Microphone ${out.length + 1}` });
  }
  return out;
}

export async function resolvePreferredMicDeviceId(
  requestedDeviceId: string,
  avoidBluetoothMic: boolean,
): Promise<{ targetDeviceId: string; avoidedBluetoothLabel: string | null }> {
  if (requestedDeviceId && requestedDeviceId !== 'default') {
    return { targetDeviceId: requestedDeviceId, avoidedBluetoothLabel: null };
  }
  if (!avoidBluetoothMic) {
    return { targetDeviceId: 'default', avoidedBluetoothLabel: null };
  }
  const devices = await listAudioInputDevices();
  const btMic = devices.find((d) => isBluetoothInputLabel(d.label));
  const dedicatedMic = devices.find((d) => isDedicatedHardwareMicLabel(d.label));
  if (btMic && dedicatedMic) {
    return { targetDeviceId: dedicatedMic.deviceId, avoidedBluetoothLabel: btMic.label };
  }
  return { targetDeviceId: 'default', avoidedBluetoothLabel: null };
}

/**
 * Why `echoCancellation: false` for dictation: Chromium's WebRTC AEC opens a communications
 * loopback reference stream on the active output speaker, triggering Windows/macOS Bluetooth ducking.
 */
export function buildMicConstraints(targetDeviceId: string): MediaTrackConstraints {
  return {
    ...(targetDeviceId && targetDeviceId !== 'default' ? { deviceId: { exact: targetDeviceId } } : {}),
    echoCancellation: false,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  };
}

export async function acquirePreferredMicStream(
  deviceId: string,
  avoidBt: boolean,
): Promise<{ stream: MediaStream; fellBackToDefault: boolean; avoidedBluetooth: boolean }> {
  const pref = await resolvePreferredMicDeviceId(deviceId, avoidBt);
  let avoidedBluetooth = Boolean(pref.avoidedBluetoothLabel);
  let fellBackToDefault = false;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: buildMicConstraints(pref.targetDeviceId), video: false });
  } catch (err) {
    const recoverable = err instanceof Error && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError');
    if (pref.targetDeviceId !== 'default' && recoverable) {
      if (deviceId && deviceId !== 'default') fellBackToDefault = true;
      avoidedBluetooth = false;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: buildMicConstraints('default'), video: false });
      } catch (fallbackErr) {
        throw new Error(formatMicError(fallbackErr));
      }
    } else {
      throw new Error(formatMicError(err));
    }
  }
  const openedLabel = stream.getAudioTracks()[0]?.label ?? '';
  if ((!deviceId || deviceId === 'default') && avoidBt && isBluetoothInputLabel(openedLabel)) {
    const dedicated = (await listAudioInputDevices()).find((d) => isDedicatedHardwareMicLabel(d.label));
    if (dedicated) {
      for (const t of stream.getTracks()) { try { t.stop(); } catch { /* ignore */ } }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: buildMicConstraints(dedicated.deviceId), video: false });
        avoidedBluetooth = true;
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: buildMicConstraints('default'), video: false });
      }
    }
  }
  return { stream, fellBackToDefault, avoidedBluetooth };
}

export function formatMicError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /device not found/i.test(msg)) {
    return 'No microphone found — check Input Device in Settings or OS Microphone Privacy.';
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone access blocked — allow microphone permissions in OS Privacy Settings.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is busy in another app — close it or click Reset Audio Engine.';
  }
  return msg || 'Microphone failed to start.';
}

export function resampleTo16kFloat(chunks: Float32Array[], sourceRate: number): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  if (total === 0) return new Float32Array(0);
  const merged = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  if (sourceRate === 16_000) return merged;
  const ratio = sourceRate / 16_000;
  const outLen = Math.max(1, Math.round(total / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const frac = pos - lo;
    out[i] = Math.max(-1, Math.min(1, merged[lo]! * (1 - frac) + merged[Math.min(total - 1, lo + 1)]! * frac));
  }
  return out;
}

export function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]!;
    out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
  }
  return out;
}

export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  }
  return btoa(binary);
}
