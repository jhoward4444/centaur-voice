// ============================================================
// MODULE: preload/pill-preload
// Purpose: Secure contextBridge preload exposing `window.centaurPill`
// to the non-focus-stealing Floating Pill renderer.
// ============================================================

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type CentaurPillBridge,
  type PillCommand,
  type PillInitPayload,
  type PillReportStatePayload,
} from '../shared/ipc-channels.js';
import type { SettingsNavSection, VoiceTranscribeResult } from '../shared/voice-types.js';

const pillBridge: CentaurPillBridge = {
  getInit: () => ipcRenderer.invoke(IPC.PILL_GET_INIT),

  onStateUpdate: (cb: (state: PillInitPayload) => void) => {
    const listener = (_event: IpcRendererEvent, payload: PillInitPayload) => cb(payload);
    ipcRenderer.on(IPC.PILL_STATE_PUSH, listener);
    return () => ipcRenderer.removeListener(IPC.PILL_STATE_PUSH, listener);
  },

  onCommand: (cb: (cmd: PillCommand) => void) => {
    const listener = (_event: IpcRendererEvent, cmd: PillCommand) => cb(cmd);
    ipcRenderer.on(IPC.PILL_COMMAND, listener);
    return () => ipcRenderer.removeListener(IPC.PILL_COMMAND, listener);
  },

  reportState: (payload: PillReportStatePayload) => ipcRenderer.invoke(IPC.PILL_REPORT_STATE, payload),

  setHovered: (hovered: boolean) => ipcRenderer.invoke(IPC.PILL_SET_HOVER, hovered),

  transcribeSegment: (audioPcm16Base64: string, sampleRate: number) =>
    ipcRenderer.invoke(IPC.PILL_TRANSCRIBE_SEGMENT, audioPcm16Base64, sampleRate),

  completeDictation: (result: VoiceTranscribeResult) =>
    ipcRenderer.invoke(IPC.PILL_COMPLETE_DICTATION, result),

  cycleMode: () => ipcRenderer.invoke(IPC.PILL_CYCLE_MODE),

  pasteText: (text: string) => ipcRenderer.invoke(IPC.PILL_PASTE_TEXT, text),

  copyText: (text: string) => ipcRenderer.invoke(IPC.PILL_COPY_TEXT, text),

  dismissHeld: () => ipcRenderer.invoke(IPC.PILL_DISMISS_HELD),

  openSettings: (section?: SettingsNavSection) => ipcRenderer.invoke(IPC.PILL_OPEN_SETTINGS, section),

  openContextMenu: () => ipcRenderer.invoke(IPC.PILL_OPEN_CONTEXT_MENU),

  dragStart: () => ipcRenderer.invoke(IPC.PILL_DRAG_START),

  dragMove: (totalDeltaX: number, totalDeltaY: number) =>
    ipcRenderer.invoke(IPC.PILL_DRAG_MOVE, totalDeltaX, totalDeltaY),

  dragEnd: () => ipcRenderer.invoke(IPC.PILL_DRAG_END),
};

contextBridge.exposeInMainWorld('centaurPill', pillBridge);
