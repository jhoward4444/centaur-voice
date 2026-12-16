// ============================================================
// MODULE: main/pill-window
// Purpose: Always-alive, non-focus-stealing (`focusable: false`, `skipTaskbar: true`)
// Floating Pill BrowserWindow manager with screen-coordinate drag & anchor clamping.
// ============================================================

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, screen } from 'electron';
import {
  IPC,
  type PillCommand,
  type PillInitPayload,
  type PillVisualMode,
} from '../shared/ipc-channels.js';
import type { PillAnchor, VoicePillIdleStyle, VoiceRecordingState } from '../shared/voice-types.js';
import { clampAnchorToWorkArea, computePillBounds, defaultPillAnchor, type PillBounds } from './pill-geometry.js';

export interface PillWindowStateInput {
  recordingState: VoiceRecordingState;
  heldText: string | null;
  pillIdleStyle: VoicePillIdleStyle;
  isHovered: boolean;
}

export class PillWindowController {
  private win: BrowserWindow | null = null;
  private isDragging = false;
  private startAnchor: PillAnchor | null = null;
  private lastDragAnchor: PillAnchor | null = null;
  private screenshotOverrideMode: PillVisualMode | null = null;
  private savedAnchor: PillAnchor | null = null;
  private lastBounds: PillBounds | null = null;
  private stateInput: PillWindowStateInput = {
    recordingState: 'idle',
    heldText: null,
    pillIdleStyle: 'hairline',
    isHovered: false,
  };
  private displayListenerBound = false;

  private getPreloadPath(): string {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(dir, '../preload/pill-preload.cjs');
  }

  private getHtmlTarget(): { type: 'url'; value: string } | { type: 'file'; value: string } {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      return { type: 'url', value: `${devUrl.replace(/\/+$/, '')}/pill.html` };
    }
    const dir = path.dirname(fileURLToPath(import.meta.url));
    return { type: 'file', value: path.resolve(dir, '../renderer/pill.html') };
  }

  create(initialAnchor: PillAnchor | null, initialState: PillWindowStateInput): BrowserWindow {
    this.savedAnchor = initialAnchor ? { ...initialAnchor } : null;
    this.stateInput = { ...initialState };

    if (this.win && !this.win.isDestroyed()) {
      return this.win;
    }

    const visualMode = this.resolveVisualMode();
    const resolvedAnchor = this.getResolvedAnchor();
    const display = this.getDisplayForAnchor(resolvedAnchor);
    const bounds = computePillBounds(resolvedAnchor, visualMode, display.workArea);

    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      title: '',
      ...(process.platform === 'darwin'
        ? { type: 'panel' as const }
        : process.platform === 'win32'
          ? { type: 'toolbar' as const }
          : {}),
      transparent: true,
      backgroundColor: '#00000000',
      frame: false,
      thickFrame: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: this.getPreloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    win.setAlwaysOnTop(true, 'screen-saver');
    try {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } catch {
      // Unsupported on some platforms/WM configurations.
    }

    const target = this.getHtmlTarget();
    if (target.type === 'url') {
      void win.loadURL(target.value).catch(() => {});
    } else {
      void win.loadFile(target.value).catch(() => {});
    }

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      this.syncBounds();
    });

    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
        this.lastBounds = null;
      }
    });

    if (!this.displayListenerBound) {
      this.displayListenerBound = true;
      const onDisplayChange = () => {
        if (this.win && !this.win.isDestroyed() && !this.isDragging) {
          this.syncBounds();
        }
      };
      screen.on('display-metrics-changed', onDisplayChange);
      screen.on('display-added', onDisplayChange);
      screen.on('display-removed', onDisplayChange);
    }

    this.win = win;
    return win;
  }

  getWindow(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }

  resolveVisualMode(): PillVisualMode {
    if (this.screenshotOverrideMode) return this.screenshotOverrideMode;
    const { recordingState, heldText, pillIdleStyle, isHovered } = this.stateInput;
    if (recordingState === 'recording') return 'recording';
    if (recordingState === 'transcribing') return 'transcribing';
    if (heldText) return 'held';
    if (recordingState === 'error') return 'error';
    if (isHovered) return 'hover';
    if (pillIdleStyle === 'micro') return 'micro';
    if (pillIdleStyle === 'expanded') return 'expanded';
    if (pillIdleStyle === 'hidden') return 'hidden';
    return 'hairline';
  }

  private getDisplayForAnchor(anchor: PillAnchor) {
    if (anchor.displayId !== undefined) {
      const matched = screen.getAllDisplays().find((d) => d.id === anchor.displayId);
      if (matched) return matched;
    }
    return screen.getDisplayNearestPoint({ x: anchor.centerX, y: anchor.bottomY });
  }

  getResolvedAnchor(): PillAnchor {
    if (this.savedAnchor) {
      const display = this.getDisplayForAnchor(this.savedAnchor);
      return clampAnchorToWorkArea(this.savedAnchor, this.resolveVisualMode(), display.workArea);
    }
    const primary = screen.getPrimaryDisplay();
    return defaultPillAnchor(primary.workArea, primary.id);
  }

  updateAnchor(anchor: PillAnchor | null): void {
    this.savedAnchor = anchor ? { ...anchor } : null;
    if (!this.isDragging) {
      this.syncBounds();
    }
  }

  updateState(next: Partial<PillWindowStateInput>): void {
    this.stateInput = { ...this.stateInput, ...next };
    if (!this.isDragging) {
      this.syncBounds();
    }
  }

  setScreenshotOverrideMode(mode: PillVisualMode | null): void {
    this.screenshotOverrideMode = mode;
    this.syncBounds();
  }

  syncBounds(): void {
    const win = this.getWindow();
    if (!win) return;

    const visualMode = this.resolveVisualMode();
    const anchor = this.getResolvedAnchor();
    const display = this.getDisplayForAnchor(anchor);
    const bounds = computePillBounds(anchor, visualMode, display.workArea);

    if (
      !this.lastBounds ||
      this.lastBounds.x !== bounds.x ||
      this.lastBounds.y !== bounds.y ||
      this.lastBounds.width !== bounds.width ||
      this.lastBounds.height !== bounds.height
    ) {
      this.lastBounds = bounds;
      win.setBounds(bounds, false);
    }

    if (visualMode === 'hidden' && !this.isDragging) {
      if (win.isVisible()) win.hide();
    } else {
      if (!win.isVisible()) {
        win.showInactive();
        win.setAlwaysOnTop(true, 'screen-saver');
      }
    }
  }

  refreshIdleSurface(): void {
    const win = this.getWindow();
    if (!win?.isVisible() || this.isDragging) return;
    if (this.stateInput.recordingState !== 'idle' || this.stateInput.heldText) return;

    // Refresh the native transparent surface after Settings loses activation.
    // Keep the renderer alive and never activate the pill.
    win.hide();
    this.syncBounds();
    win.webContents.invalidate();
  }

  dragStart(): void {
    if (!this.getWindow()) return;
    this.isDragging = true;
    this.startAnchor = this.getResolvedAnchor();
    this.lastDragAnchor = { ...this.startAnchor };
  }

  dragMove(totalDeltaX: number, totalDeltaY: number): void {
    const win = this.getWindow();
    if (!win || !this.isDragging || !this.startAnchor) return;
    if (!Number.isFinite(totalDeltaX) || !Number.isFinite(totalDeltaY)) return;

    const rawAnchor: PillAnchor = {
      centerX: Math.round(this.startAnchor.centerX + totalDeltaX),
      bottomY: Math.round(this.startAnchor.bottomY + totalDeltaY),
    };
    const display = screen.getDisplayNearestPoint({ x: rawAnchor.centerX, y: rawAnchor.bottomY });
    const visualMode = this.resolveVisualMode();
    const clamped = clampAnchorToWorkArea(
      { ...rawAnchor, displayId: display.id },
      visualMode,
      display.workArea,
    );
    this.lastDragAnchor = clamped;

    const bounds = computePillBounds(clamped, visualMode, display.workArea);
    this.lastBounds = bounds;
    win.setBounds(bounds, false);
  }

  dragEnd(): PillAnchor | null {
    if (!this.isDragging) return null;
    this.isDragging = false;
    const committed = this.lastDragAnchor ? { ...this.lastDragAnchor } : null;
    this.startAnchor = null;
    this.lastDragAnchor = null;
    if (committed) {
      this.savedAnchor = committed;
    }
    this.syncBounds();
    return committed;
  }

  pushState(payload: PillInitPayload): void {
    const win = this.getWindow();
    if (!win) return;
    win.webContents.send(IPC.PILL_STATE_PUSH, payload);
  }

  sendCommand(cmd: PillCommand): void {
    const win = this.getWindow();
    if (!win) return;
    win.webContents.send(IPC.PILL_COMMAND, cmd);
  }

  destroy(): void {
    const win = this.getWindow();
    if (win) {
      win.destroy();
    }
    this.win = null;
  }
}
