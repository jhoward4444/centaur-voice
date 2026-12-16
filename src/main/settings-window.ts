// ============================================================
// MODULE: main/settings-window
// Purpose: On-demand frameless 720x480 Linear-Dark Settings BrowserWindow.
// Destroyed when closed (`win = null`) to minimize idle memory usage.
// ============================================================

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow } from 'electron';
import { IPC, type SettingsSnapshot } from '../shared/ipc-channels.js';
import type {
  SettingsNavSection,
  VoiceHistoryEntry,
  VoiceModelDownloadProgress,
} from '../shared/voice-types.js';

export interface SettingsWindowCallbacks {
  onBlur?: () => void;
  onClosed?: () => void;
}

export class SettingsWindowController {
  private win: BrowserWindow | null = null;
  private currentSection: SettingsNavSection = 'general';
  private callbacks: SettingsWindowCallbacks;

  constructor(callbacks: SettingsWindowCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private getPreloadPath(): string {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(dir, '../preload/settings-preload.cjs');
  }

  private getHtmlTarget(): { type: 'url'; value: string } | { type: 'file'; value: string } {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      return { type: 'url', value: `${devUrl.replace(/\/+$/, '')}/settings.html` };
    }
    const dir = path.dirname(fileURLToPath(import.meta.url));
    return { type: 'file', value: path.resolve(dir, '../renderer/settings.html') };
  }

  getInitialSection(): SettingsNavSection {
    return this.currentSection;
  }

  getWindow(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }

  open(section?: SettingsNavSection, opts?: { inactive?: boolean }): BrowserWindow {
    if (section) {
      this.currentSection = section;
    }

    const existing = this.getWindow();
    if (existing) {
      if (section) {
        existing.webContents.send(IPC.SETTINGS_NAVIGATE_PUSH, section);
      }
      if (opts?.inactive) {
        existing.showInactive();
      } else {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.focus();
      }
      return existing;
    }

    const dir = path.dirname(fileURLToPath(import.meta.url));
    const appIconPath = path.resolve(dir, '../assets/app-icon.png');

    const win = new BrowserWindow({
      width: 840,
      height: 600,
      minWidth: 740,
      minHeight: 500,
      icon: appIconPath,
      frame: false,
      skipTaskbar: false,
      resizable: true,
      minimizable: true,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: '#111113',
      show: false,
      webPreferences: {
        preload: this.getPreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const target = this.getHtmlTarget();
    if (target.type === 'url') {
      void win.loadURL(target.value).catch(() => {});
    } else {
      void win.loadFile(target.value).catch(() => {});
    }

    win.setMenu(null);

    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
      const cur = win.webContents.getZoomFactor();
      if (input.key === '=' || input.key === '+' || input.code === 'Equal' || input.code === 'NumpadAdd') {
        event.preventDefault();
        win.webContents.setZoomFactor(Math.min(1.35, Math.round((cur + 0.1) * 100) / 100));
      } else if (input.key === '-' || input.key === '_' || input.code === 'Minus' || input.code === 'NumpadSubtract') {
        event.preventDefault();
        win.webContents.setZoomFactor(Math.max(0.85, Math.round((cur - 0.1) * 100) / 100));
      } else if (input.key === '0' || input.code === 'Digit0' || input.code === 'Numpad0') {
        event.preventDefault();
        win.webContents.setZoomFactor(1);
      }
    });

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      if (opts?.inactive) {
        win.showInactive();
      } else {
        win.show();
        win.focus();
      }
    });

    win.on('blur', () => {
      this.callbacks.onBlur?.();
    });

    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
      }
      this.callbacks.onClosed?.();
    });

    this.win = win;
    return win;
  }

  navigate(section: SettingsNavSection): void {
    this.currentSection = section;
    const win = this.getWindow();
    if (win) {
      win.webContents.send(IPC.SETTINGS_NAVIGATE_PUSH, section);
    }
  }

  close(): void {
    const win = this.getWindow();
    if (win) {
      win.hide();
      win.close();
    }
  }

  destroy(): void {
    const win = this.getWindow();
    if (win) {
      win.destroy();
    }
    this.win = null;
  }

  pushState(snapshot: SettingsSnapshot): void {
    const win = this.getWindow();
    if (win) {
      win.webContents.send(IPC.SETTINGS_STATE_PUSH, snapshot);
    }
  }

  pushDownloadProgress(progress: VoiceModelDownloadProgress): void {
    const win = this.getWindow();
    if (win) {
      win.webContents.send(IPC.SETTINGS_DOWNLOAD_PROGRESS, progress);
    }
  }

  pushHistory(entries: VoiceHistoryEntry[]): void {
    const win = this.getWindow();
    if (win) {
      win.webContents.send(IPC.SETTINGS_HISTORY_PUSH, entries);
    }
  }
}
