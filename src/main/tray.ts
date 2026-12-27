// ============================================================
// MODULE: main/tray
// Purpose: System Tray / macOS Menu Bar icon & dynamic context menu
// shared identically between Tray right-click and Pill right-click.
// ============================================================

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  Tray,
  type MenuItemConstructorOptions,
  type NativeImage,
} from 'electron';
import type {
  SettingsNavSection,
  VoiceDictationMode,
  VoiceModelId,
  VoiceModelsSnapshot,
  VoicePillIdleStyle,
  VoicePreferences,
  VoiceRecordingState,
} from '../shared/voice-types.js';

export interface TrayCallbacks {
  onStartRecording: () => void;
  onStopRecording: () => void;
  onCancelRecording: () => void;
  onSelectMode: (mode: VoiceDictationMode) => void;
  onSelectModel: (modelId: VoiceModelId) => void;
  onSelectPillStyle: (style: VoicePillIdleStyle) => void;
  onResetPillPosition: () => void;
  onOpenSettings: (section?: SettingsNavSection) => void;
  onOpenUpdatePage: () => void;
  onQuit: () => void;
}

export interface TrayRenderState {
  prefs: VoicePreferences;
  recordingState: VoiceRecordingState;
  modelsSnapshot: VoiceModelsSnapshot;
  availableUpdate: string | null;
}

const WINDOWS_TRAY_GUID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

function promoteWindowsTrayIcon(): void {
  if (process.platform !== 'win32') return;
  const execLower = process.execPath.toLowerCase();

  execFile(
    'reg.exe',
    ['query', 'HKCU\\Control Panel\\NotifyIconSettings', '/s', '/v', 'ExecutablePath'],
    { windowsHide: true },
    (err, stdout) => {
      if (err || !stdout) return;
      const lines = stdout.split(/\r?\n/);
      let currentKey = '';
      const matchedKeys: string[] = [];

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (line.startsWith('HKEY_CURRENT_USER\\Control Panel\\NotifyIconSettings\\')) {
          currentKey = line;
          continue;
        }
        if (currentKey && line.includes('ExecutablePath') && line.includes('REG_SZ')) {
          const idx = line.indexOf('REG_SZ');
          const value = line.slice(idx + 6).trim().toLowerCase();
          if (value === execLower || value.endsWith('\\centaur voice.exe')) {
            matchedKeys.push(currentKey);
          }
        }
      }

      for (const key of matchedKeys) {
        execFile('reg.exe', ['query', key, '/v', 'IsPromoted'], { windowsHide: true }, (qErr) => {
          // Only promote automatically when IsPromoted is unset; respect explicit user toggles.
          if (qErr) {
            execFile(
              'reg.exe',
              ['add', key, '/v', 'IsPromoted', '/t', 'REG_DWORD', '/d', '1', '/f'],
              { windowsHide: true },
              () => {},
            );
          }
        });
      }
    },
  );
}

export class TrayController {
  private tray: Tray | null = null;
  private callbacks: TrayCallbacks;
  private lastRecordingIcon = false;
  private idleIcon: NativeImage | null = null;
  private recordingIcon: NativeImage | null = null;
  private lastState: TrayRenderState | null = null;

  constructor(callbacks: TrayCallbacks) {
    this.callbacks = callbacks;
  }

  private resolveAssetPath(filename: string): string {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const distAsset = path.resolve(dir, '../assets', filename);
    if (fs.existsSync(distAsset)) return distAsset;
    return path.resolve(app.getAppPath(), 'assets', filename);
  }

  private loadTrayIcon(recording: boolean): NativeImage {
    if (recording) {
      if (this.recordingIcon) return this.recordingIcon;
      const rec16Path = this.resolveAssetPath('tray-recording-16.png');
      const rec32Path = this.resolveAssetPath('tray-recording.png');
      const img = nativeImage.createFromPath(fs.existsSync(rec16Path) ? rec16Path : rec32Path);
      if (fs.existsSync(rec16Path) && fs.existsSync(rec32Path)) {
        try {
          img.addRepresentation({
            scaleFactor: 2.0,
            buffer: fs.readFileSync(rec32Path),
          });
        } catch {
          // Ignore if representation fails
        }
      }
      this.recordingIcon = img;
      return img;
    }

    if (this.idleIcon) return this.idleIcon;

    if (process.platform === 'darwin') {
      const tplPath = this.resolveAssetPath('tray-Template.png');
      const img = nativeImage.createFromPath(tplPath);
      img.setTemplateImage(true);
      this.idleIcon = img;
      return img;
    }

    const icon16Path = this.resolveAssetPath('tray-idle-16.png');
    const icon32Path = this.resolveAssetPath('tray-idle.png');
    const img = nativeImage.createFromPath(icon16Path);
    if (fs.existsSync(icon32Path)) {
      try {
        img.addRepresentation({
          scaleFactor: 2.0,
          buffer: fs.readFileSync(icon32Path),
        });
      } catch {
        // Ignore if representation fails
      }
    }
    this.idleIcon = img;
    return img;
  }

  init(initialState: TrayRenderState): void {
    if (this.tray) return;
    this.lastState = initialState;
    const isRecording = initialState.recordingState === 'recording';
    this.lastRecordingIcon = isRecording;

    this.tray =
      process.platform === 'win32'
        ? new Tray(this.loadTrayIcon(isRecording), WINDOWS_TRAY_GUID)
        : new Tray(this.loadTrayIcon(isRecording));
    this.tray.setToolTip('Centaur Voice');

    this.tray.on('click', () => {
      if (process.platform !== 'darwin') {
        this.callbacks.onOpenSettings();
      }
    });

    this.update(initialState);

    if (process.platform === 'win32') {
      setTimeout(() => promoteWindowsTrayIcon(), 600);
    }
  }

  buildMenu(state: TrayRenderState): Menu {
    const { prefs, recordingState, modelsSnapshot } = state;
    const isRecording = recordingState === 'recording';
    const isTranscribing = recordingState === 'transcribing';
    const installedModels = modelsSnapshot.models.filter((m) => m.installed);

    const shortcutLabel = prefs.toggleShortcut ? ` (${prefs.toggleShortcut})` : '';

    const modelItems: MenuItemConstructorOptions[] =
      installedModels.length > 0
        ? installedModels.map((m) => ({
            label: m.shortLabel,
            type: 'radio' as const,
            checked: m.id === prefs.selectedModelId,
            click: () => this.callbacks.onSelectModel(m.id),
          }))
        : [
            {
              label: 'No models installed',
              enabled: false,
            },
          ];

    modelItems.push(
      { type: 'separator' },
      {
        label: 'Manage & Download Models…',
        click: () => this.callbacks.onOpenSettings('models'),
      },
    );

    const template: MenuItemConstructorOptions[] = [
      isRecording
        ? {
            label: 'Stop & Paste',
            click: () => this.callbacks.onStopRecording(),
          }
        : {
            label: `Start Dictation${shortcutLabel}`,
            enabled: !isTranscribing,
            click: () => this.callbacks.onStartRecording(),
          },
      {
        label: 'Cancel Recording',
        visible: isRecording,
        enabled: isRecording,
        click: () => this.callbacks.onCancelRecording(),
      },
      { type: 'separator' },
      {
        label: 'Mode',
        submenu: [
          {
            label: 'Clean',
            type: 'radio',
            checked: prefs.mode === 'clean',
            click: () => this.callbacks.onSelectMode('clean'),
          },
          {
            label: 'Prompt',
            type: 'radio',
            checked: prefs.mode === 'prompt',
            click: () => this.callbacks.onSelectMode('prompt'),
          },
          {
            label: 'Raw',
            type: 'radio',
            checked: prefs.mode === 'raw',
            click: () => this.callbacks.onSelectMode('raw'),
          },
        ],
      },
      {
        label: 'Model',
        submenu: modelItems,
      },
      {
        label: 'Pill Style',
        submenu: [
          {
            label: 'Micro Pill',
            type: 'radio',
            checked: prefs.pillIdleStyle === 'hairline',
            click: () => this.callbacks.onSelectPillStyle('hairline'),
          },
          {
            label: 'Mini Pill',
            type: 'radio',
            checked: prefs.pillIdleStyle === 'micro',
            click: () => this.callbacks.onSelectPillStyle('micro'),
          },
          {
            label: 'Full Pill (Always On)',
            type: 'radio',
            checked: prefs.pillIdleStyle === 'expanded',
            click: () => this.callbacks.onSelectPillStyle('expanded'),
          },
          {
            label: 'Hidden Until Recording',
            type: 'radio',
            checked: prefs.pillIdleStyle === 'hidden',
            click: () => this.callbacks.onSelectPillStyle('hidden'),
          },
          { type: 'separator' },
          {
            label: 'Reset Pill Position',
            click: () => this.callbacks.onResetPillPosition(),
          },
        ],
      },
      { type: 'separator' },
      {
        label: `Download Version ${state.availableUpdate}…`,
        visible: state.availableUpdate !== null,
        click: () => this.callbacks.onOpenUpdatePage(),
      },
      {
        label: 'Settings…',
        click: () => this.callbacks.onOpenSettings('general'),
      },
      {
        label: 'Quit Centaur Voice',
        click: () => this.callbacks.onQuit(),
      },
    ];

    return Menu.buildFromTemplate(template);
  }

  update(state: TrayRenderState): void {
    this.lastState = state;
    if (!this.tray) return;

    const isRecording = state.recordingState === 'recording';
    if (isRecording !== this.lastRecordingIcon) {
      this.lastRecordingIcon = isRecording;
      this.tray.setImage(this.loadTrayIcon(isRecording));
    }

    const tooltipMode =
      state.recordingState === 'recording'
        ? 'Recording…'
        : state.recordingState === 'transcribing'
          ? 'Transcribing…'
          : 'Ready';
    this.tray.setToolTip(`Centaur Voice — ${tooltipMode}`);
    this.tray.setContextMenu(this.buildMenu(state));
  }

  popupContextMenu(targetWindow?: BrowserWindow | null): void {
    if (!this.lastState) return;
    const menu = this.buildMenu(this.lastState);
    if (targetWindow && !targetWindow.isDestroyed()) {
      menu.popup({ window: targetWindow });
    } else {
      menu.popup();
    }
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}
