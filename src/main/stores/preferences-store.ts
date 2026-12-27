// ============================================================
// MODULE: main/stores/preferences-store
// Purpose: Atomic JSON persistence for VoicePreferences (`<userData>/preferences.json`)
// with safe defaults, type validation, and pill anchor clamping.
// ============================================================

import fs from 'node:fs';
import path from 'node:path';
import type {
  PillAnchor,
  VoiceComputeDevice,
  VoiceDictationMode,
  VoicePillIdleStyle,
  VoicePillSurface,
  VoicePreferences,
} from '../../shared/voice-types.js';

export const DEFAULT_PREFERENCES: VoicePreferences = {
  selectedModelId: 'parakeet-unified-en-0.6b',
  mode: 'clean',
  endWithPeriod: true,
  computeDevice: 'auto',
  selectedMicDeviceId: 'default',
  avoidBluetoothMic: true,
  autoPaste: true,
  keepClipboardCopy: true,
  pressEnterAfterPaste: false,
  muteWhileRecording: false,
  checkForUpdates: true,
  launchAtLogin: false,
  playSoundCues: false,
  toggleShortcut: 'Alt+Space',
  pushToTalkShortcut: 'Ctrl+Shift+Space',
  cancelShortcut: 'Escape',
  pillIdleStyle: 'hairline',
  pillSurface: 'obsidian',
  pillAnchor: null,
  customVocabulary: [],
};

function isMode(v: unknown): v is VoiceDictationMode {
  return v === 'clean' || v === 'prompt' || v === 'raw';
}

function isComputeDevice(v: unknown): v is VoiceComputeDevice {
  return v === 'auto' || v === 'gpu' || v === 'cpu';
}

function isPillIdleStyle(v: unknown): v is VoicePillIdleStyle {
  return v === 'hairline' || v === 'micro' || v === 'expanded' || v === 'hidden';
}

function isPillSurface(v: unknown): v is VoicePillSurface {
  return v === 'obsidian' || v === 'graphite' || v === 'glass';
}

function sanitizeAnchor(v: unknown): PillAnchor | null {
  if (!v || typeof v !== 'object') return null;
  const obj = v as Record<string, unknown>;
  if (typeof obj.centerX !== 'number' || !Number.isFinite(obj.centerX)) return null;
  if (typeof obj.bottomY !== 'number' || !Number.isFinite(obj.bottomY)) return null;
  const anchor: PillAnchor = {
    centerX: Math.round(obj.centerX),
    bottomY: Math.round(obj.bottomY),
  };
  if (typeof obj.displayId === 'number' && Number.isFinite(obj.displayId)) {
    anchor.displayId = obj.displayId;
  }
  return anchor;
}

function sanitizeVocabulary(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function sanitizePreferences(raw: unknown, base: VoicePreferences = DEFAULT_PREFERENCES): VoicePreferences {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    selectedModelId:
      typeof obj.selectedModelId === 'string' && obj.selectedModelId.trim()
        ? obj.selectedModelId.trim()
        : base.selectedModelId,
    mode: isMode(obj.mode) ? obj.mode : base.mode,
    endWithPeriod: typeof obj.endWithPeriod === 'boolean' ? obj.endWithPeriod : base.endWithPeriod,
    computeDevice: isComputeDevice(obj.computeDevice) ? obj.computeDevice : base.computeDevice,
    selectedMicDeviceId:
      typeof obj.selectedMicDeviceId === 'string' && obj.selectedMicDeviceId.trim()
        ? obj.selectedMicDeviceId
        : base.selectedMicDeviceId,
    avoidBluetoothMic: typeof obj.avoidBluetoothMic === 'boolean' ? obj.avoidBluetoothMic : base.avoidBluetoothMic,
    autoPaste: typeof obj.autoPaste === 'boolean' ? obj.autoPaste : base.autoPaste,
    keepClipboardCopy: typeof obj.keepClipboardCopy === 'boolean' ? obj.keepClipboardCopy : base.keepClipboardCopy,
    pressEnterAfterPaste: typeof obj.pressEnterAfterPaste === 'boolean' ? obj.pressEnterAfterPaste : base.pressEnterAfterPaste,
    muteWhileRecording: typeof obj.muteWhileRecording === 'boolean' ? obj.muteWhileRecording : base.muteWhileRecording,
    checkForUpdates: typeof obj.checkForUpdates === 'boolean' ? obj.checkForUpdates : base.checkForUpdates,
    launchAtLogin: typeof obj.launchAtLogin === 'boolean' ? obj.launchAtLogin : base.launchAtLogin,
    playSoundCues: typeof obj.playSoundCues === 'boolean' ? obj.playSoundCues : base.playSoundCues,
    toggleShortcut: typeof obj.toggleShortcut === 'string' ? obj.toggleShortcut.trim() : base.toggleShortcut,
    pushToTalkShortcut:
      typeof obj.pushToTalkShortcut === 'string' ? obj.pushToTalkShortcut.trim() : base.pushToTalkShortcut,
    cancelShortcut: typeof obj.cancelShortcut === 'string' ? obj.cancelShortcut.trim() : base.cancelShortcut,
    pillIdleStyle: isPillIdleStyle(obj.pillIdleStyle) ? obj.pillIdleStyle : base.pillIdleStyle,
    pillSurface: isPillSurface(obj.pillSurface) ? obj.pillSurface : base.pillSurface,
    pillAnchor: obj.pillAnchor === null ? null : obj.pillAnchor !== undefined ? sanitizeAnchor(obj.pillAnchor) : base.pillAnchor,
    customVocabulary:
      obj.customVocabulary !== undefined ? sanitizeVocabulary(obj.customVocabulary) : [...base.customVocabulary],
  };
}

export class PreferencesStore {
  readonly filePath: string;
  private prefs: VoicePreferences;

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'preferences.json');
    this.prefs = this.readFromDisk();
  }

  private readFromDisk(): VoicePreferences {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { ...DEFAULT_PREFERENCES, customVocabulary: [] };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as unknown;
      return sanitizePreferences(raw, DEFAULT_PREFERENCES);
    } catch {
      return { ...DEFAULT_PREFERENCES, customVocabulary: [] };
    }
  }

  private writeToDisk(next: VoicePreferences): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  get(): VoicePreferences {
    return {
      ...this.prefs,
      pillAnchor: this.prefs.pillAnchor ? { ...this.prefs.pillAnchor } : null,
      customVocabulary: [...this.prefs.customVocabulary],
    };
  }

  update(patch: Partial<VoicePreferences>): VoicePreferences {
    const merged = sanitizePreferences(
      {
        ...this.prefs,
        ...patch,
      },
      this.prefs,
    );
    this.prefs = merged;
    this.writeToDisk(merged);
    return this.get();
  }
}
