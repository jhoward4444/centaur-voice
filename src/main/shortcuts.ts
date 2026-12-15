// ============================================================
// MODULE: main/shortcuts
// Purpose: Global Toggle & Push-to-Talk shortcut registration (`globalShortcut`),
// 25ms Win32 physical key-release polling, macOS tap-toggle fallback, and
// KeycapRecorder capture pause/resume.
// ============================================================

import { globalShortcut } from 'electron';
import type { ShortcutRegistrationStatus } from '../shared/ipc-channels.js';
import type { VoiceRecordingState } from '../shared/voice-types.js';
import type { DesktopPlatformAdapter } from './platform/types.js';

export interface ShortcutsCallbacks {
  getRecordingState: () => VoiceRecordingState;
  onStartRecording: (trigger: 'toggle' | 'ptt') => boolean;
  onStopRecording: () => void;
  onCancelRecording: () => void;
}

export class ShortcutsController {
  private platformAdapter: DesktopPlatformAdapter;
  private callbacks: ShortcutsCallbacks;
  private toggleShortcut = '';
  private pushToTalkShortcut = '';
  private capturePaused = false;
  private escapeRegistered = false;
  private pttActive = false;
  private pttPollTimer: ReturnType<typeof setInterval> | null = null;
  private status: ShortcutRegistrationStatus = {
    toggleRegistered: false,
    pttRegistered: false,
  };

  constructor(platformAdapter: DesktopPlatformAdapter, callbacks: ShortcutsCallbacks) {
    this.platformAdapter = platformAdapter;
    this.callbacks = callbacks;
  }

  getStatus(): ShortcutRegistrationStatus {
    return { ...this.status };
  }

  stopPttPolling(): void {
    this.pttActive = false;
    if (this.pttPollTimer) {
      clearInterval(this.pttPollTimer);
      this.pttPollTimer = null;
    }
  }

  setEscapeCancelActive(active: boolean): void {
    if (!active || this.capturePaused) {
      if (this.escapeRegistered) {
        try {
          globalShortcut.unregister('Escape');
        } catch {
          // Ignore unregister errors
        }
        this.escapeRegistered = false;
      }
      return;
    }

    if (this.escapeRegistered) return;
    try {
      this.escapeRegistered = globalShortcut.register('Escape', () => {
        if (this.callbacks.getRecordingState() === 'recording') {
          this.stopPttPolling();
          this.callbacks.onCancelRecording();
        }
      });
    } catch {
      this.escapeRegistered = false;
    }
  }

  setCaptureActive(active: boolean): void {
    if (this.capturePaused === active) return;
    this.capturePaused = active;
    if (active) {
      this.stopPttPolling();
      this.escapeRegistered = false;
      globalShortcut.unregisterAll();
    } else {
      this.apply(this.toggleShortcut, this.pushToTalkShortcut);
    }
  }

  apply(toggleShortcut: string, pushToTalkShortcut: string): ShortcutRegistrationStatus {
    this.toggleShortcut = toggleShortcut.trim();
    this.pushToTalkShortcut = pushToTalkShortcut.trim();

    if (this.capturePaused) {
      return this.getStatus();
    }

    this.stopPttPolling();
    this.escapeRegistered = false;
    globalShortcut.unregisterAll();

    const nextStatus: ShortcutRegistrationStatus = {
      toggleRegistered: false,
      pttRegistered: false,
    };

    if (this.toggleShortcut) {
      try {
        const ok = globalShortcut.register(this.toggleShortcut, () => {
          this.handleToggleTriggered();
        });
        nextStatus.toggleRegistered = ok;
        if (!ok) {
          nextStatus.toggleError = `Could not register "${this.toggleShortcut}" (already in use by another app).`;
        }
      } catch (err) {
        nextStatus.toggleRegistered = false;
        nextStatus.toggleError = err instanceof Error ? err.message : `Invalid shortcut "${this.toggleShortcut}".`;
      }
    }

    if (this.pushToTalkShortcut) {
      if (
        this.toggleShortcut &&
        this.pushToTalkShortcut.toLowerCase() === this.toggleShortcut.toLowerCase()
      ) {
        nextStatus.pttRegistered = false;
        nextStatus.pttError = `Push-to-Talk cannot match Toggle shortcut "${this.toggleShortcut}".`;
      } else {
        try {
          const ok = globalShortcut.register(this.pushToTalkShortcut, () => {
            this.handlePttTriggered();
          });
          nextStatus.pttRegistered = ok;
          if (!ok) {
            nextStatus.pttError = `Could not register "${this.pushToTalkShortcut}" (already in use by another app).`;
          }
        } catch (err) {
          nextStatus.pttRegistered = false;
          nextStatus.pttError =
            err instanceof Error ? err.message : `Invalid shortcut "${this.pushToTalkShortcut}".`;
        }
      }
    }

    this.status = nextStatus;
    return this.getStatus();
  }

  private handleToggleTriggered(): void {
    const state = this.callbacks.getRecordingState();
    if (state === 'transcribing') return;

    if (state === 'recording') {
      this.stopPttPolling();
      this.callbacks.onStopRecording();
      return;
    }

    this.callbacks.onStartRecording('toggle');
  }

  private handlePttTriggered(): void {
    const state = this.callbacks.getRecordingState();
    if (state === 'transcribing') return;

    const physicalDown = this.platformAdapter.isShortcutKeyPhysicallyDown(this.pushToTalkShortcut);

    // On macOS (or unmappable keys), `isShortcutKeyPhysicallyDown` returns null -> tap-toggle fallback.
    if (physicalDown === null) {
      if (state === 'recording') {
        this.callbacks.onStopRecording();
      } else {
        this.callbacks.onStartRecording('ptt');
      }
      return;
    }

    // Idempotent against OS key-repeat while Push-to-Talk is already active/recording.
    if (this.pttActive || state === 'recording') {
      return;
    }

    const started = this.callbacks.onStartRecording('ptt');
    if (!started) return;

    this.pttActive = true;
    const accel = this.pushToTalkShortcut;
    this.pttPollTimer = setInterval(() => {
      const stillDown = this.platformAdapter.isShortcutKeyPhysicallyDown(accel);
      if (stillDown === false) {
        this.stopPttPolling();
        if (this.callbacks.getRecordingState() === 'recording') {
          this.callbacks.onStopRecording();
        }
      }
    }, 25);
  }

  dispose(): void {
    this.stopPttPolling();
    this.escapeRegistered = false;
    globalShortcut.unregisterAll();
  }
}
