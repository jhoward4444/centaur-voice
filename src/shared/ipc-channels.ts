// ============================================================
// MODULE: shared/ipc-channels
// Purpose: Contract-first IPC channel constants, payload interfaces,
// preload bridge interfaces, and ASR worker RPC protocol.
// ============================================================

import type {
  OsPasteResult,
  SettingsNavSection,
  VoiceDictationMode,
  VoiceHistoryEntry,
  VoiceModelDownloadProgress,
  VoiceModelId,
  VoiceModelsSnapshot,
  VoicePillUiState,
  VoicePreferences,
  VoiceRecordingState,
  VoiceTranscribeParams,
  VoiceTranscribeResult,
} from './voice-types.js';

export const IPC = {
  // Pill <-> Main
  PILL_GET_INIT: 'pill:get-init',
  PILL_STATE_PUSH: 'pill:state-push',
  PILL_COMMAND: 'pill:command',
  PILL_REPORT_STATE: 'pill:report-state',
  PILL_SET_HOVER: 'pill:set-hover',
  PILL_TRANSCRIBE_SEGMENT: 'pill:transcribe-segment',
  PILL_COMPLETE_DICTATION: 'pill:complete-dictation',
  PILL_CYCLE_MODE: 'pill:cycle-mode',
  PILL_PASTE_TEXT: 'pill:paste-text',
  PILL_COPY_TEXT: 'pill:copy-text',
  PILL_DISMISS_HELD: 'pill:dismiss-held',
  PILL_OPEN_SETTINGS: 'pill:open-settings',
  PILL_OPEN_CONTEXT_MENU: 'pill:open-context-menu',
  PILL_DRAG_START: 'pill:drag-start',
  PILL_DRAG_MOVE: 'pill:drag-move',
  PILL_DRAG_END: 'pill:drag-end',

  // Settings <-> Main
  SETTINGS_GET_STATE: 'settings:get-state',
  SETTINGS_STATE_PUSH: 'settings:state-push',
  SETTINGS_UPDATE_PREFS: 'settings:update-prefs',
  SETTINGS_RESET_PILL_ANCHOR: 'settings:reset-pill-anchor',
  SETTINGS_NAVIGATE_PUSH: 'settings:navigate-push',
  SETTINGS_CLOSE: 'settings:close',
  SETTINGS_DOWNLOAD_MODEL: 'settings:download-model',
  SETTINGS_CANCEL_DOWNLOAD: 'settings:cancel-download',
  SETTINGS_DOWNLOAD_PROGRESS: 'settings:download-progress',
  SETTINGS_DELETE_MODEL: 'settings:delete-model',
  SETTINGS_ADD_CUSTOM_MODEL: 'settings:add-custom-model',
  SETTINGS_OPEN_MODELS_DIR: 'settings:open-models-dir',
  SETTINGS_GET_HISTORY: 'settings:get-history',
  SETTINGS_HISTORY_PUSH: 'settings:history-push',
  SETTINGS_DELETE_HISTORY_ITEM: 'settings:delete-history-item',
  SETTINGS_CLEAR_HISTORY: 'settings:clear-history',
  SETTINGS_COPY_TEXT: 'settings:copy-text',
  SETTINGS_REQUEST_ACCESSIBILITY: 'settings:request-accessibility',
  SETTINGS_SET_SHORTCUT_CAPTURE: 'settings:set-shortcut-capture',
  SETTINGS_OPEN_UPDATE_PAGE: 'settings:open-update-page',
} as const;

export type PillVisualMode =
  | 'hairline'
  | 'micro'
  | 'hover'
  | 'expanded'
  | 'recording'
  | 'transcribing'
  | 'held'
  | 'error'
  | 'hidden';

export type PillCommand =
  | { type: 'start-recording'; trigger: 'toggle' | 'ptt' | 'tray' | 'pill' }
  | { type: 'stop-recording' }
  | { type: 'cancel-recording' }
  | {
      type: 'screenshot-override';
      visualMode: PillVisualMode;
      uiState: Partial<VoicePillUiState>;
    };

export interface PillInitPayload {
  uiState: VoicePillUiState;
  prefs: VoicePreferences;
  hasAnyInstalledModel: boolean;
  platform: NodeJS.Platform;
}

export interface PillReportStatePayload {
  recordingState: VoiceRecordingState;
  startedAtMs?: number | null;
  statusMessage?: string | null;
  errorMessage?: string | null;
  hasRetryableAudio?: boolean;
  heldText?: string | null;
}

export interface CompleteDictationResult {
  pastedExternally: boolean;
  heldText: string | null;
  accessibilityGranted: boolean;
  statusMessage: string | null;
}

export interface ShortcutRegistrationStatus {
  toggleRegistered: boolean;
  toggleError?: string;
  pttRegistered: boolean;
  pttError?: string;
  cancelError?: string;
}

export interface AddCustomModelInput {
  hfRepo: string;
  label: string;
  shortLabel?: string;
  runtime: 'onnx' | 'transformers';
  languages?: string;
  approxMb?: number;
  description?: string;
}

export interface SettingsSnapshot {
  prefs: VoicePreferences;
  models: VoiceModelsSnapshot;
  shortcutStatus: ShortcutRegistrationStatus;
  accessibilityGranted: boolean;
  platform: NodeJS.Platform;
  recordingState: VoiceRecordingState;
  initialSection: SettingsNavSection;
  appVersion: string;
  /** The newer version that can be downloaded, if any. */
  availableUpdate: string | null;
}

export interface CentaurPillBridge {
  getInit(): Promise<PillInitPayload>;
  onStateUpdate(cb: (state: PillInitPayload) => void): () => void;
  onCommand(cb: (cmd: PillCommand) => void): () => void;
  reportState(payload: PillReportStatePayload): Promise<void>;
  setHovered(hovered: boolean): Promise<void>;
  transcribeSegment(audioPcm16Base64: string, sampleRate: number): Promise<VoiceTranscribeResult>;
  completeDictation(result: VoiceTranscribeResult): Promise<CompleteDictationResult>;
  cycleMode(): Promise<VoiceDictationMode>;
  pasteText(text: string): Promise<OsPasteResult>;
  copyText(text: string): Promise<void>;
  dismissHeld(): Promise<void>;
  openSettings(section?: SettingsNavSection): Promise<void>;
  openContextMenu(): Promise<void>;
  dragStart(): Promise<void>;
  dragMove(totalDeltaX: number, totalDeltaY: number): Promise<void>;
  dragEnd(): Promise<void>;
}

export interface CentaurSettingsBridge {
  getState(): Promise<SettingsSnapshot>;
  onStateUpdate(cb: (snapshot: SettingsSnapshot) => void): () => void;
  onNavigate(cb: (section: SettingsNavSection) => void): () => void;
  updatePrefs(patch: Partial<VoicePreferences>): Promise<SettingsSnapshot>;
  resetPillAnchor(): Promise<SettingsSnapshot>;
  close(): Promise<void>;
  downloadModel(modelId: VoiceModelId): Promise<{ ok: boolean; error?: string }>;
  cancelDownload(modelId: VoiceModelId): Promise<void>;
  onDownloadProgress(cb: (progress: VoiceModelDownloadProgress) => void): () => void;
  deleteModel(modelId: VoiceModelId): Promise<SettingsSnapshot>;
  addCustomModel(input: AddCustomModelInput): Promise<SettingsSnapshot>;
  openModelsDir(): Promise<void>;
  getHistory(): Promise<VoiceHistoryEntry[]>;
  onHistoryUpdate(cb: (entries: VoiceHistoryEntry[]) => void): () => void;
  deleteHistoryItem(id: string): Promise<VoiceHistoryEntry[]>;
  clearHistory(): Promise<void>;
  copyText(text: string): Promise<void>;
  requestAccessibility(): Promise<boolean>;
  setShortcutCaptureActive(active: boolean): Promise<void>;
  openUpdatePage(): Promise<void>;
}

// ============================================================
// ASR Worker RPC Protocol (Main <-> src/worker/asr-worker.ts)
// ============================================================

export type AsrWorkerRequestType =
  | 'init'
  | 'transcribe'
  | 'get-models-snapshot'
  | 'warmup-model'
  | 'set-compute-device'
  | 'download-model'
  | 'cancel-download'
  | 'delete-model'
  | 'add-custom-model'
  | 'smoke-check'
  | 'dispose';

export interface AsrWorkerRequest {
  id: string;
  type: AsrWorkerRequestType;
  payload?: unknown;
}

export interface AsrWorkerResponse {
  id: string;
  ok: boolean;
  data?: unknown;
  error?: string;
}

export interface AsrWorkerEvent {
  type: 'download-progress';
  payload: VoiceModelDownloadProgress;
}

export interface AsrWorkerInitPayload {
  modelsDir?: string;
  customCatalogPath?: string;
  computeDevice?: VoicePreferences['computeDevice'];
  activeModelId?: VoiceModelId;
}

export type AsrWorkerTranscribePayload = VoiceTranscribeParams;

export interface AsrWorkerSmokeCheckResult {
  onnxruntime: boolean;
  transformers: boolean;
}

declare global {
  interface Window {
    centaurPill: CentaurPillBridge;
    centaurSettings: CentaurSettingsBridge;
  }
}
