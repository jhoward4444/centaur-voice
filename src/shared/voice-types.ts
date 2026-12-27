// ============================================================
// MODULE: shared/voice-types
// Purpose: Pure, zero-dependency TypeScript contracts shared across the Electron main process,
// preload bridge, ASR engine, and React UI (Floating Pill + Settings Popover).
// ============================================================
// Why contract-first in `src/shared/`: guarantees strict type alignment across IPC boundaries
// on both Windows and macOS with zero dependency on any external app or daemon.

export type BuiltinVoiceModelId =
  | 'parakeet-unified-en-0.6b'
  | 'parakeet-tdt-0.6b-int8'
  | 'parakeet-ultra-0.6b'
  | 'parakeet-tdt-0.6b-v3-int8'
  | 'whisper-large-v3-turbo'
  | 'whisper-small.en'
  | 'whisper-base.en'
  | 'whisper-tiny.en'
  | 'moonshine-tiny';

/** Supports all curated catalog IDs plus future user-added HuggingFace ONNX/Transformers IDs. */
export type VoiceModelId = BuiltinVoiceModelId | (string & {});

export type VoiceComputeDevice = 'auto' | 'gpu' | 'cpu';
export type VoiceDictationMode = 'clean' | 'prompt' | 'raw';

/**
 * Resting visual presentation of the non-focus-stealing OS floating pill when idle:
 * - `hairline`: Ultra-thin 48x8px minimal bar (expands smoothly on hover/record) — DEFAULT
 * - `micro`: Compact 56x18px micro-capsule (expands smoothly on hover/record)
 * - `expanded`: Always shows mode dot + mic trigger + menu trigger (132x32px)
 * - `hidden`: Completely invisible when idle; appears only during recording/transcribing/held
 */
export type VoicePillIdleStyle = 'hairline' | 'micro' | 'expanded' | 'hidden';
export type VoicePillSurface = 'obsidian' | 'graphite' | 'glass';
export type VoiceRecordingState = 'idle' | 'recording' | 'transcribing' | 'error';

/** One exact file of a tested model build. `repo`/`revision` default to the model's own. */
export interface VoiceModelFile {
  path: string;
  bytes: number;
  sha256: string;
  saveAs?: string;
  repo?: string;
  revision?: string;
}

export interface VoiceModelDef {
  id: VoiceModelId;
  hfRepo: string;
  label: string;
  shortLabel: string;
  description: string;
  approxMb: number;
  languages: string;
  speedRating: 1 | 2 | 3 | 4 | 5;
  accuracyRating: 1 | 2 | 3 | 4 | 5;
  recommended?: boolean;
  quantization?: 'int4' | 'int8' | 'fp16' | 'fp32';
  runtime: 'onnx' | 'transformers';
  /** Pinned commit and files. Publishers do replace weights in place, sometimes with ones that crash on GPUs. */
  revision?: string;
  files?: VoiceModelFile[];
  /** No longer offered, but still listed and usable for people who already downloaded it. */
  retired?: boolean;
}

export interface VoiceModelStatus extends VoiceModelDef {
  installed: boolean;
  sizeBytes: number;
}

export interface VoiceModelDownloadProgress {
  modelId: VoiceModelId;
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  file?: string;
}

export interface VoiceModelsSnapshot {
  models: VoiceModelStatus[];
  modelsDir: string;
  installedCount: number;
  hasAnyInstalledModel: boolean;
  activeModelId: VoiceModelId;
  computeDevice: VoiceComputeDevice;
  activeBackend: string;
  gpuAvailable: boolean;
}

export interface VoiceTranscribeParams {
  audioPcm16Base64: string;
  sampleRate: number;
  modelId: VoiceModelId;
  mode: VoiceDictationMode;
  customVocabulary?: readonly string[];
  computeDevice?: VoiceComputeDevice;
}

/** A word (Parakeet) or phrase (Whisper) with its position inside the transcribed clip. */
export interface VoiceTextSegment {
  text: string;
  startMs: number;
  endMs: number;
}

export interface VoiceTranscribeResult {
  rawText: string;
  text: string;
  durationMs: number;
  inferenceMs: number;
  modelId: VoiceModelId;
  mode: VoiceDictationMode;
  activeBackend: string;
  /** Absent for models that cannot report timestamps (Moonshine). */
  segments?: VoiceTextSegment[];
}

export interface VoiceHistoryEntry {
  id: string;
  text: string;
  rawText: string;
  mode: VoiceDictationMode;
  modelId: VoiceModelId;
  durationMs: number;
  inferenceMs: number;
  createdAt: number;
  pastedExternally: boolean;
}

export interface PillAnchor {
  centerX: number;
  bottomY: number;
  displayId?: number;
}

export interface VoicePreferences {
  selectedModelId: VoiceModelId;
  mode: VoiceDictationMode;
  /** Adds the closing `.` or `?` when the model leaves it off, in every mode. */
  endWithPeriod: boolean;
  computeDevice: VoiceComputeDevice;
  selectedMicDeviceId: string;
  avoidBluetoothMic: boolean;
  autoPaste: boolean;
  keepClipboardCopy: boolean;
  /** Presses Enter after an automatic paste, to send chat messages hands-free. */
  pressEnterAfterPaste: boolean;
  /** Mutes the computer's sound while recording. */
  muteWhileRecording: boolean;
  /** Asks GitHub once a day whether a newer version exists. */
  checkForUpdates: boolean;
  launchAtLogin: boolean;
  playSoundCues: boolean;
  toggleShortcut: string;
  pushToTalkShortcut: string;
  /** Discards the recording. Only held globally while recording. */
  cancelShortcut: string;
  pillIdleStyle: VoicePillIdleStyle;
  pillSurface: VoicePillSurface;
  pillAnchor: PillAnchor | null;
  customVocabulary: string[];
}

export interface VoicePillUiState {
  recordingState: VoiceRecordingState;
  startedAtMs: number | null;
  levels: number[];
  mode: VoiceDictationMode;
  activeModelId: VoiceModelId;
  activeModelShortLabel: string;
  pillIdleStyle: VoicePillIdleStyle;
  pillSurface: VoicePillSurface;
  toggleShortcut: string;
  pushToTalkShortcut: string;
  statusMessage: string | null;
  errorMessage: string | null;
  hasRetryableAudio: boolean;
  heldText: string | null;
}

export interface OsPasteResult {
  clipboardUpdated: boolean;
  pastedExternally: boolean;
  accessibilityGranted: boolean;
  reason?: string;
}

export type SettingsNavSection = 'general' | 'models' | 'vocabulary' | 'shortcuts' | 'history';
