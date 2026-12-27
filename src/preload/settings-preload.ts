// ============================================================
// MODULE: preload/settings-preload
// Purpose: Secure contextBridge preload exposing `window.centaurSettings`
// to the Linear-Dark Settings Popover renderer.
// ============================================================

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type AddCustomModelInput,
  type CentaurSettingsBridge,
  type SettingsSnapshot,
} from '../shared/ipc-channels.js';
import type {
  SettingsNavSection,
  VoiceHistoryEntry,
  VoiceModelDownloadProgress,
  VoiceModelId,
  VoicePreferences,
} from '../shared/voice-types.js';

const settingsBridge: CentaurSettingsBridge = {
  getState: () => ipcRenderer.invoke(IPC.SETTINGS_GET_STATE),

  onStateUpdate: (cb: (snapshot: SettingsSnapshot) => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: SettingsSnapshot) => cb(snapshot);
    ipcRenderer.on(IPC.SETTINGS_STATE_PUSH, listener);
    return () => ipcRenderer.removeListener(IPC.SETTINGS_STATE_PUSH, listener);
  },

  onNavigate: (cb: (section: SettingsNavSection) => void) => {
    const listener = (_event: IpcRendererEvent, section: SettingsNavSection) => cb(section);
    ipcRenderer.on(IPC.SETTINGS_NAVIGATE_PUSH, listener);
    return () => ipcRenderer.removeListener(IPC.SETTINGS_NAVIGATE_PUSH, listener);
  },

  updatePrefs: (patch: Partial<VoicePreferences>) => ipcRenderer.invoke(IPC.SETTINGS_UPDATE_PREFS, patch),

  resetPillAnchor: () => ipcRenderer.invoke(IPC.SETTINGS_RESET_PILL_ANCHOR),

  close: () => ipcRenderer.invoke(IPC.SETTINGS_CLOSE),

  downloadModel: (modelId: VoiceModelId) => ipcRenderer.invoke(IPC.SETTINGS_DOWNLOAD_MODEL, modelId),

  cancelDownload: (modelId: VoiceModelId) => ipcRenderer.invoke(IPC.SETTINGS_CANCEL_DOWNLOAD, modelId),

  onDownloadProgress: (cb: (progress: VoiceModelDownloadProgress) => void) => {
    const listener = (_event: IpcRendererEvent, progress: VoiceModelDownloadProgress) => cb(progress);
    ipcRenderer.on(IPC.SETTINGS_DOWNLOAD_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC.SETTINGS_DOWNLOAD_PROGRESS, listener);
  },

  deleteModel: (modelId: VoiceModelId) => ipcRenderer.invoke(IPC.SETTINGS_DELETE_MODEL, modelId),

  addCustomModel: (input: AddCustomModelInput) => ipcRenderer.invoke(IPC.SETTINGS_ADD_CUSTOM_MODEL, input),

  openModelsDir: () => ipcRenderer.invoke(IPC.SETTINGS_OPEN_MODELS_DIR),

  getHistory: () => ipcRenderer.invoke(IPC.SETTINGS_GET_HISTORY),

  onHistoryUpdate: (cb: (entries: VoiceHistoryEntry[]) => void) => {
    const listener = (_event: IpcRendererEvent, entries: VoiceHistoryEntry[]) => cb(entries);
    ipcRenderer.on(IPC.SETTINGS_HISTORY_PUSH, listener);
    return () => ipcRenderer.removeListener(IPC.SETTINGS_HISTORY_PUSH, listener);
  },

  deleteHistoryItem: (id: string) => ipcRenderer.invoke(IPC.SETTINGS_DELETE_HISTORY_ITEM, id),

  clearHistory: () => ipcRenderer.invoke(IPC.SETTINGS_CLEAR_HISTORY),

  copyText: (text: string) => ipcRenderer.invoke(IPC.SETTINGS_COPY_TEXT, text),

  requestAccessibility: () => ipcRenderer.invoke(IPC.SETTINGS_REQUEST_ACCESSIBILITY),

  setShortcutCaptureActive: (active: boolean) => ipcRenderer.invoke(IPC.SETTINGS_SET_SHORTCUT_CAPTURE, active),
  openUpdatePage: () => ipcRenderer.invoke(IPC.SETTINGS_OPEN_UPDATE_PAGE),
};

contextBridge.exposeInMainWorld('centaurSettings', settingsBridge);
