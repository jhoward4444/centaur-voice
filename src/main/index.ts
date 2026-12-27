// ============================================================
// MODULE: main/index
// Purpose: Electron Main Process entrypoint for Centaur Voice.
// Coordinates single-instance lock, System Tray, non-focus-stealing Pill,
// on-demand Settings window, Global/PTT shortcuts, ASR worker bridge,
// --smoke-test, and --capture-screenshots.
// ============================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, clipboard as systemClipboard, ClipboardItem, ipcMain, net, shell, type BrowserWindow } from 'electron';
import {
  IPC,
  type AddCustomModelInput,
  type CompleteDictationResult,
  type PillInitPayload,
  type PillReportStatePayload,
  type PillVisualMode,
  type SettingsSnapshot,
} from '../shared/ipc-channels.js';
import { emptyDictationMessage, micLostMessage } from '../audio/mic-notices.js';
import type {
  OsPasteResult,
  SettingsNavSection,
  VoiceDictationMode,
  VoiceModelId,
  VoiceModelsSnapshot,
  VoicePillUiState,
  VoicePreferences,
  VoiceRecordingState,
  VoiceTranscribeResult,
} from '../shared/voice-types.js';
import { getVoiceModelDef } from '../engine/voice-models.js';
import { AsrBridge } from './asr-bridge.js';
import { AudioMuteController } from './audio-mute.js';
import { pasteText, tryWriteClipboard, wrapClipboard } from './paste-text.js';
import { PillWindowController } from './pill-window.js';
import { createPlatformAdapter } from './platform/index.js';
import { verifyWin32Koffi } from './platform/win32.js';
import { SettingsWindowController } from './settings-window.js';
import { ShortcutsController } from './shortcuts.js';
import { HistoryStore } from './stores/history-store.js';
import { PreferencesStore } from './stores/preferences-store.js';
import { TrayController } from './tray.js';
import { RELEASES_PAGE, UpdateChecker } from './update-check.js';

const clipboard = wrapClipboard(
  systemClipboard,
  (contents) => new ClipboardItem(contents as ConstructorParameters<typeof ClipboardItem>[0]),
);

function getFlagValue(flagName: string): string | null {
  const prefix = `--${flagName}=`;
  for (let i = 0; i < process.argv.length; i += 1) {
    const arg = process.argv[i]!;
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
    if (arg === `--${flagName}` && i + 1 < process.argv.length) {
      return process.argv[i + 1]!;
    }
  }
  return null;
}

function hasFlag(flagName: string): boolean {
  return process.argv.some((arg) => arg === `--${flagName}` || arg.startsWith(`--${flagName}=`));
}

const isSmokeTest = hasFlag('smoke-test');
const smokeTestOutArg = getFlagValue('smoke-test-out');
const isCaptureScreenshots = hasFlag('capture-screenshots');
const captureScreenshotsDirArg = getFlagValue('capture-screenshots');

const tempIsolationDirs: string[] = [];

if (isSmokeTest || isCaptureScreenshots) {
  const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'centaur-voice-userdata-'));
  tempIsolationDirs.push(tempUserData);
  app.setPath('userData', tempUserData);
}

function cleanupTempIsolationDirs(): void {
  for (const dir of tempIsolationDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on exit
    }
  }
}

const gotSingleInstanceLock = isSmokeTest || isCaptureScreenshots ? true : app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForWindowReady(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return;
  if (win.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      win.webContents.once('did-finish-load', done);
      win.once('closed', done);
    });
  }
  try {
    await win.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(() => true) : true');
  } catch {
    // Ignore if page closed or script failed
  }
  await sleep(160);
}

function fallbackEmptySnapshot(prefs: VoicePreferences): VoiceModelsSnapshot {
  return {
    models: [],
    modelsDir: '',
    installedCount: 0,
    hasAnyInstalledModel: false,
    activeModelId: prefs.selectedModelId,
    computeDevice: prefs.computeDevice,
    activeBackend: 'CPU',
    gpuAvailable: false,
  };
}

function seedScreenshotModelsDir(modelsDir: string): void {
  const parakeetDir = path.join(modelsDir, 'parakeet-unified-en-0.6b');
  fs.mkdirSync(parakeetDir, { recursive: true });
  // Ensure > 100KB so voice-models.ts reports Parakeet Unified as installed.
  fs.writeFileSync(path.join(parakeetDir, 'encoder-model.q4.onnx'), Buffer.alloc(128 * 1024, 1));
  fs.writeFileSync(path.join(parakeetDir, 'vocab.txt'), 'a\nb\nc\n', 'utf8');
}

async function runSmokeTest(asrBridge: AsrBridge): Promise<void> {
  const outPath = smokeTestOutArg
    ? path.resolve(smokeTestOutArg)
    : path.join(app.getPath('temp'), 'centaur-voice-smoke.json');

  const tempModelsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'centaur-voice-smoke-models-'));
  tempIsolationDirs.push(tempModelsDir);

  try {
    const koffiCheck =
      process.platform === 'win32'
        ? verifyWin32Koffi()
        : { ok: true, inputSize: 0 };

    if (!koffiCheck.ok) {
      throw new Error(`Win32 koffi check failed: ${koffiCheck.error ?? `inputSize=${koffiCheck.inputSize}`}`);
    }

    await asrBridge.init({ modelsDir: tempModelsDir });
    const workerSmoke = await asrBridge.smokeCheck();

    const payload = {
      status: 'SMOKE_OK',
      koffi: koffiCheck.ok,
      inputSize: koffiCheck.inputSize,
      onnxruntime: workerSmoke.onnxruntime,
      transformers: workerSmoke.transformers,
      platform: process.platform,
      arch: process.arch,
      timestamp: new Date().toISOString(),
    };

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');
    console.log('SMOKE_OK', JSON.stringify(payload));

    await asrBridge.dispose();
    cleanupTempIsolationDirs();
    app.exit(0);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(
        outPath,
        JSON.stringify({ status: 'SMOKE_FAILED', error: message, timestamp: new Date().toISOString() }, null, 2),
        'utf8',
      );
    } catch {
      // Ignore file write errors
    }
    console.error('SMOKE_FAILED:', message);
    await asrBridge.dispose();
    cleanupTempIsolationDirs();
    app.exit(1);
  }
}

if (gotSingleInstanceLock) {
  app.on('window-all-closed', () => {
    // Keep Centaur Voice running silently in the tray / menu bar.
  });

  app.whenReady().then(async () => {
    const platformAdapter = createPlatformAdapter();
    platformAdapter.initAppChrome();

    const asrBridge = new AsrBridge();

    if (isSmokeTest) {
      await runSmokeTest(asrBridge);
      return;
    }

    const userDataDir = app.getPath('userData');
    const prefsStore = new PreferencesStore(userDataDir);
    const historyStore = new HistoryStore(userDataDir);

    let modelsSnapshot: VoiceModelsSnapshot = fallbackEmptySnapshot(prefsStore.get());
    let recordingState: VoiceRecordingState = 'idle';
    let startedAtMs: number | null = null;
    let statusMessage: string | null = null;
    let errorMessage: string | null = null;
    let hasRetryableAudio = false;
    let heldText: string | null = null;
    let isHovered = false;
    let isQuitting = false;

    const pillWin = new PillWindowController();
    let tray: TrayController | null = null;

    const audioMute = new AudioMuteController(platformAdapter, userDataDir);
    const updateChecker = new UpdateChecker(
      app.getVersion(),
      (url, init) => net.fetch(url, init),
      () => broadcastAll(),
    );
    const openUpdatePage = () => void shell.openExternal(RELEASES_PAGE);

    const shortcuts = new ShortcutsController(platformAdapter, {
      getRecordingState: () => recordingState,
      onStartRecording: (trigger) => startRecording(trigger),
      onStopRecording: () => stopRecording(),
      onCancelRecording: () => cancelRecording(),
    });

    const settingsWin = new SettingsWindowController({
      onBlur: () => shortcuts.setCaptureActive(false),
      onClosed: () => shortcuts.setCaptureActive(false),
    });

    function buildPillUiState(): VoicePillUiState {
      const prefs = prefsStore.get();
      const modelDef = getVoiceModelDef(prefs.selectedModelId);
      return {
        recordingState,
        startedAtMs,
        levels: [],
        mode: prefs.mode,
        activeModelId: prefs.selectedModelId,
        activeModelShortLabel: modelDef?.shortLabel ?? String(prefs.selectedModelId),
        pillIdleStyle: prefs.pillIdleStyle,
        pillSurface: prefs.pillSurface,
        toggleShortcut: prefs.toggleShortcut,
        pushToTalkShortcut: prefs.pushToTalkShortcut,
        statusMessage,
        errorMessage,
        hasRetryableAudio,
        heldText,
      };
    }

    function buildPillInitPayload(): PillInitPayload {
      const prefs = prefsStore.get();
      return {
        uiState: buildPillUiState(),
        prefs,
        hasAnyInstalledModel: modelsSnapshot.hasAnyInstalledModel,
        platform: process.platform,
      };
    }

    function buildSettingsSnapshot(): SettingsSnapshot {
      return {
        prefs: prefsStore.get(),
        models: modelsSnapshot,
        shortcutStatus: isCaptureScreenshots
          ? { toggleRegistered: true, pttRegistered: true }
          : shortcuts.getStatus(),
        accessibilityGranted: platformAdapter.checkAccessibilityPermission(false),
        platform: process.platform,
        recordingState,
        initialSection: settingsWin.getInitialSection(),
        appVersion: app.getVersion(),
        availableUpdate: isCaptureScreenshots ? '9.9.9' : updateChecker.getAvailable(),
      };
    }

    function broadcastAll(): void {
      const prefs = prefsStore.get();
      shortcuts.setCancelActive(recordingState === 'recording');
      void audioMute.setActive(recordingState === 'recording' && prefs.muteWhileRecording);
      pillWin.updateState({
        recordingState,
        heldText,
        pillIdleStyle: prefs.pillIdleStyle,
        isHovered,
      });
      pillWin.pushState(buildPillInitPayload());
      settingsWin.pushState(buildSettingsSnapshot());
      tray?.update({
        prefs,
        recordingState,
        modelsSnapshot,
        availableUpdate: updateChecker.getAvailable(),
      });
    }

    function ensureInstalledModelForRecording(): boolean {
      const installed = modelsSnapshot.models.filter((m) => m.installed);
      if (installed.length === 0) {
        settingsWin.open('models');
        return false;
      }

      const prefs = prefsStore.get();
      const isSelectedInstalled = installed.some((m) => m.id === prefs.selectedModelId);
      if (!isSelectedInstalled) {
        const fallbackId = installed[0]!.id;
        prefsStore.update({ selectedModelId: fallbackId });
        void asrBridge
          .warmupModel(fallbackId, prefs.computeDevice)
          .then((snap) => {
            modelsSnapshot = snap;
            broadcastAll();
          })
          .catch(() => {});
        broadcastAll();
      }
      return true;
    }

    function startRecording(trigger: 'toggle' | 'ptt' | 'tray' | 'pill'): boolean {
      if (recordingState === 'transcribing') return false;
      if (recordingState === 'recording') return true;
      if (!ensureInstalledModelForRecording()) return false;

      heldText = null;
      errorMessage = null;
      hasRetryableAudio = false;
      statusMessage = null;
      isHovered = false;
      recordingState = 'recording';
      startedAtMs = Date.now();
      broadcastAll();
      pillWin.sendCommand({ type: 'start-recording', trigger });
      return true;
    }

    function stopRecording(): void {
      shortcuts.stopPttPolling();
      if (recordingState !== 'recording') return;
      pillWin.sendCommand({ type: 'stop-recording' });
    }

    function cancelRecording(): void {
      shortcuts.stopPttPolling();
      recordingState = 'idle';
      startedAtMs = null;
      statusMessage = null;
      errorMessage = null;
      hasRetryableAudio = false;
      heldText = null;
      isHovered = false;
      broadcastAll();
      pillWin.sendCommand({ type: 'cancel-recording' });
    }

    function cycleDictationMode(): VoiceDictationMode {
      const order: VoiceDictationMode[] = ['clean', 'prompt', 'raw'];
      const current = prefsStore.get().mode;
      const next = order[(order.indexOf(current) + 1) % order.length]!;
      prefsStore.update({ mode: next });
      broadcastAll();
      return next;
    }

    // Initialize ASR Worker:
    // Normal production runs leave `modelsDir` unset so voiceModelsRoot() resolves per SPEC.md §4.
    // Screenshot mode uses an isolated temp modelsDir with a realistic installed model fixture.
    let screenshotModelsDir: string | null = null;
    if (isCaptureScreenshots) {
      screenshotModelsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'centaur-voice-shot-models-'));
      tempIsolationDirs.push(screenshotModelsDir);
      seedScreenshotModelsDir(screenshotModelsDir);

      prefsStore.update({
        selectedModelId: 'parakeet-unified-en-0.6b',
        mode: 'clean',
        computeDevice: 'auto',
        pillIdleStyle: 'hairline',
        customVocabulary: [
          'centar -> Centaur',
          'TypeScript',
          'Parakeet',
          'SuperWhisper',
          'ONNX',
        ],
      });

      const now = Date.now();
      historyStore.add({
        text: 'Check TypeScript strict mode and verify all ONNX runtime binaries unpack correctly.',
        rawText: 'check typescript strict mode and verify all onnx runtime binaries unpack correctly',
        mode: 'clean',
        modelId: 'whisper-small.en',
        durationMs: 4100,
        inferenceMs: 260,
        createdAt: now - 3_600_000,
        pastedExternally: false,
      });
      historyStore.add({
        text: 'Refactor the audio worklet buffer so breath pauses transcribe cleanly in the background.',
        rawText: 'refactor the audio worklet buffer so breath pauses transcribe cleanly in the background',
        mode: 'prompt',
        modelId: 'parakeet-unified-en-0.6b',
        durationMs: 4900,
        inferenceMs: 192,
        createdAt: now - 900_000,
        pastedExternally: true,
      });
      historyStore.add({
        text: 'Let us ship the standalone Centaur Voice release with Parakeet Unified today.',
        rawText: 'let us ship the standalone centaur voice release with parakeet unified today',
        mode: 'clean',
        modelId: 'parakeet-unified-en-0.6b',
        durationMs: 3400,
        inferenceMs: 145,
        createdAt: now - 120_000,
        pastedExternally: true,
      });
    }

    const prefsInit = prefsStore.get();
    try {
      modelsSnapshot = await asrBridge.init({
        ...(screenshotModelsDir ? { modelsDir: screenshotModelsDir } : {}),
        computeDevice: prefsInit.computeDevice,
        activeModelId: prefsInit.selectedModelId,
      });
    } catch {
      modelsSnapshot = fallbackEmptySnapshot(prefsInit);
    }

    asrBridge.onDownloadProgress((progress) => {
      settingsWin.pushDownloadProgress(progress);
    });

    // Register IPC handlers before creating BrowserWindows
    ipcMain.handle(IPC.PILL_GET_INIT, () => buildPillInitPayload());

    ipcMain.handle(IPC.PILL_REPORT_STATE, (_ev, payload: PillReportStatePayload) => {
      if (payload.recordingState === 'recording' && !ensureInstalledModelForRecording()) {
        recordingState = 'idle';
        startedAtMs = null;
        statusMessage = null;
        errorMessage = null;
        hasRetryableAudio = false;
        broadcastAll();
        pillWin.sendCommand({ type: 'cancel-recording' });
        return;
      }
      recordingState = payload.recordingState;
      startedAtMs = payload.startedAtMs !== undefined ? payload.startedAtMs : startedAtMs;
      statusMessage = payload.statusMessage !== undefined ? payload.statusMessage : null;
      errorMessage = payload.errorMessage !== undefined ? payload.errorMessage : null;
      hasRetryableAudio = Boolean(payload.hasRetryableAudio);
      if (payload.heldText !== undefined) {
        heldText = payload.heldText;
      }
      if (recordingState === 'recording' || recordingState === 'transcribing') {
        isHovered = false;
      }
      if (recordingState !== 'recording') {
        shortcuts.stopPttPolling();
      }
      broadcastAll();
    });

    ipcMain.handle(IPC.PILL_SET_HOVER, (_ev, hovered: boolean) => {
      isHovered = Boolean(hovered);
      pillWin.updateState({ isHovered });
    });

    ipcMain.handle(IPC.PILL_TRANSCRIBE_SEGMENT, async (_ev, audioPcm16Base64: string, sampleRate: number) => {
      if (!ensureInstalledModelForRecording()) {
        throw new Error('No speech model downloaded yet. Open Settings → Models to install one.');
      }
      const prefs = prefsStore.get();
      return asrBridge.transcribe({
        audioPcm16Base64,
        sampleRate,
        modelId: prefs.selectedModelId,
        mode: prefs.mode,
        customVocabulary: prefs.customVocabulary,
        computeDevice: prefs.computeDevice,
      });
    });

    ipcMain.handle(
      IPC.PILL_COMPLETE_DICTATION,
      async (_ev, result: VoiceTranscribeResult): Promise<CompleteDictationResult> => {
        shortcuts.stopPttPolling();
        const trimmed = (result?.text ?? '').trim();

        // Empty / silence guard: skip clipboard, OS paste, and history persistence.
        if (!trimmed) {
          recordingState = 'idle';
          startedAtMs = null;
          statusMessage = null;
          errorMessage = null;
          hasRetryableAudio = false;
          heldText = null;
          isHovered = false;
          broadcastAll();
          return {
            pastedExternally: false,
            heldText: null,
            accessibilityGranted: true,
            statusMessage: null,
          };
        }

        const prefs = prefsStore.get();
        const text = result.text;
        const pressEnter = prefs.pressEnterAfterPaste;
        // The space keeps back-to-back dictations apart; a message about to be sent doesn't need it.
        const textToPaste = pressEnter ? text.trimEnd() : /\s$/.test(text) ? text : `${text} `;
        let pastedExternally = false;
        let accessibilityGranted = platformAdapter.checkAccessibilityPermission(false);
        let reason: string | null = null;

        if (prefs.autoPaste) {
          const pasteRes = await pasteText(clipboard, platformAdapter, textToPaste, {
            restorePrevious: !prefs.keepClipboardCopy,
            pressEnter,
          });
          pastedExternally = pasteRes.pasted;
          accessibilityGranted = pasteRes.accessibilityGranted;
          reason = pasteRes.reason ?? null;
        } else if (prefs.keepClipboardCopy) {
          await tryWriteClipboard(clipboard, text);
        }

        const nextHistory = historyStore.add({
          text,
          rawText: result.rawText,
          mode: result.mode,
          modelId: result.modelId,
          durationMs: result.durationMs,
          inferenceMs: result.inferenceMs,
          pastedExternally,
        });
        settingsWin.pushHistory(nextHistory);

        recordingState = 'idle';
        startedAtMs = null;
        statusMessage = null;
        errorMessage = null;
        hasRetryableAudio = false;
        isHovered = false;
        heldText = pastedExternally ? null : text;
        broadcastAll();

        return {
          pastedExternally,
          heldText,
          accessibilityGranted,
          statusMessage: reason,
        };
      },
    );

    ipcMain.handle(IPC.PILL_CYCLE_MODE, () => cycleDictationMode());

    ipcMain.handle(IPC.PILL_PASTE_TEXT, async (_ev, text: string): Promise<OsPasteResult> => {
      const textToPaste = /\s$/.test(text) ? text : `${text} `;
      const res = await pasteText(clipboard, platformAdapter, textToPaste, { restorePrevious: false });
      if (res.pasted) {
        heldText = null;
        errorMessage = null;
        hasRetryableAudio = false;
        recordingState = 'idle';
        broadcastAll();
      }
      return {
        clipboardUpdated: res.clipboardUpdated,
        pastedExternally: res.pasted,
        accessibilityGranted: res.accessibilityGranted,
        reason: res.reason,
      };
    });

    ipcMain.handle(IPC.PILL_COPY_TEXT, async (_ev, text: string) => {
      await clipboard.writeText(text);
    });

    ipcMain.handle(IPC.PILL_DISMISS_HELD, () => {
      heldText = null;
      errorMessage = null;
      hasRetryableAudio = false;
      recordingState = 'idle';
      statusMessage = null;
      isHovered = false;
      broadcastAll();
    });

    ipcMain.handle(IPC.PILL_OPEN_SETTINGS, (_ev, section?: SettingsNavSection) => {
      settingsWin.open(section ?? 'general');
    });

    ipcMain.handle(IPC.PILL_OPEN_CONTEXT_MENU, () => {
      tray?.popupContextMenu(pillWin.getWindow());
    });

    ipcMain.handle(IPC.PILL_DRAG_START, () => {
      pillWin.dragStart();
    });

    ipcMain.handle(IPC.PILL_DRAG_MOVE, (_ev, totalDeltaX: number, totalDeltaY: number) => {
      pillWin.dragMove(totalDeltaX, totalDeltaY);
    });

    ipcMain.handle(IPC.PILL_DRAG_END, () => {
      const committedAnchor = pillWin.dragEnd();
      if (committedAnchor) {
        prefsStore.update({ pillAnchor: committedAnchor });
        broadcastAll();
      }
    });

    // Settings IPC handlers
    ipcMain.handle(IPC.SETTINGS_GET_STATE, () => buildSettingsSnapshot());

    ipcMain.handle(IPC.SETTINGS_UPDATE_PREFS, async (_ev, patch: Partial<VoicePreferences>) => {
      const prev = prefsStore.get();
      const next = prefsStore.update(patch);

      if (patch.launchAtLogin !== undefined && next.launchAtLogin !== prev.launchAtLogin) {
        try {
          app.setLoginItemSettings({ openAtLogin: next.launchAtLogin });
        } catch {
          // Ignore on unsupported environments
        }
      }

      if (
        patch.toggleShortcut !== undefined ||
        patch.pushToTalkShortcut !== undefined ||
        patch.cancelShortcut !== undefined
      ) {
        shortcuts.apply(next.toggleShortcut, next.pushToTalkShortcut, next.cancelShortcut);
      }

      if (patch.checkForUpdates !== undefined) {
        updateChecker.setEnabled(next.checkForUpdates);
      }

      if (patch.pillAnchor !== undefined) {
        pillWin.updateAnchor(next.pillAnchor);
      }

      const snapshotNow = buildSettingsSnapshot();
      broadcastAll();

      if (patch.computeDevice !== undefined && next.computeDevice !== prev.computeDevice) {
        void asrBridge
          .setComputeDevice(next.computeDevice, next.selectedModelId)
          .then((snap) => {
            modelsSnapshot = snap;
            broadcastAll();
          })
          .catch(() => {});
      } else if (patch.selectedModelId !== undefined && next.selectedModelId !== prev.selectedModelId) {
        void asrBridge
          .warmupModel(next.selectedModelId, next.computeDevice)
          .then((snap) => {
            modelsSnapshot = snap;
            broadcastAll();
          })
          .catch(() => {
            void asrBridge
              .getModelsSnapshot(next.selectedModelId)
              .then((snap) => {
                modelsSnapshot = snap;
                broadcastAll();
              })
              .catch(() => {});
          });
      }

      return snapshotNow;
    });

    ipcMain.handle(IPC.SETTINGS_RESET_PILL_ANCHOR, () => {
      prefsStore.update({ pillAnchor: null });
      pillWin.updateAnchor(null);
      broadcastAll();
      return buildSettingsSnapshot();
    });

    ipcMain.handle(IPC.SETTINGS_CLOSE, () => {
      settingsWin.close();
    });

    ipcMain.handle(IPC.SETTINGS_DOWNLOAD_MODEL, async (_ev, modelId: VoiceModelId) => {
      try {
        modelsSnapshot = await asrBridge.downloadModel(modelId);
        // If user has no currently installed active model, select the newly downloaded one.
        const currentSelected = prefsStore.get().selectedModelId;
        const selectedInstalled = modelsSnapshot.models.some((m) => m.id === currentSelected && m.installed);
        if (!selectedInstalled && modelsSnapshot.models.some((m) => m.id === modelId && m.installed)) {
          prefsStore.update({ selectedModelId: modelId });
          modelsSnapshot = await asrBridge.warmupModel(modelId, prefsStore.get().computeDevice).catch(() => modelsSnapshot);
        }
        broadcastAll();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    ipcMain.handle(IPC.SETTINGS_CANCEL_DOWNLOAD, async (_ev, modelId: VoiceModelId) => {
      await asrBridge.cancelDownload(modelId);
    });

    ipcMain.handle(IPC.SETTINGS_DELETE_MODEL, async (_ev, modelId: VoiceModelId) => {
      modelsSnapshot = await asrBridge.deleteModel(modelId);
      const prefs = prefsStore.get();
      if (prefs.selectedModelId === modelId) {
        const remaining = modelsSnapshot.models.filter((m) => m.installed);
        if (remaining.length > 0) {
          const fallbackId = remaining[0]!.id;
          prefsStore.update({ selectedModelId: fallbackId });
          modelsSnapshot = await asrBridge
            .warmupModel(fallbackId, prefs.computeDevice)
            .catch(() => modelsSnapshot);
        }
      }
      broadcastAll();
      return buildSettingsSnapshot();
    });

    ipcMain.handle(IPC.SETTINGS_ADD_CUSTOM_MODEL, async (_ev, input: AddCustomModelInput) => {
      modelsSnapshot = await asrBridge.addCustomModel(input);
      broadcastAll();
      return buildSettingsSnapshot();
    });

    ipcMain.handle(IPC.SETTINGS_OPEN_MODELS_DIR, async () => {
      if (!modelsSnapshot.modelsDir) return;
      fs.mkdirSync(modelsSnapshot.modelsDir, { recursive: true });
      await shell.openPath(modelsSnapshot.modelsDir);
    });

    ipcMain.handle(IPC.SETTINGS_GET_HISTORY, () => historyStore.list());

    ipcMain.handle(IPC.SETTINGS_DELETE_HISTORY_ITEM, (_ev, id: string) => {
      const next = historyStore.remove(id);
      settingsWin.pushHistory(next);
      return next;
    });

    ipcMain.handle(IPC.SETTINGS_CLEAR_HISTORY, () => {
      const next = historyStore.clear();
      settingsWin.pushHistory(next);
    });

    ipcMain.handle(IPC.SETTINGS_COPY_TEXT, async (_ev, text: string) => {
      await clipboard.writeText(text);
    });

    ipcMain.handle(IPC.SETTINGS_REQUEST_ACCESSIBILITY, () => {
      const granted = platformAdapter.checkAccessibilityPermission(true);
      settingsWin.pushState(buildSettingsSnapshot());
      return granted;
    });

    ipcMain.handle(IPC.SETTINGS_SET_SHORTCUT_CAPTURE, (_ev, active: boolean) => {
      shortcuts.setCaptureActive(Boolean(active));
    });

    ipcMain.handle(IPC.SETTINGS_OPEN_UPDATE_PAGE, () => openUpdatePage());

    // Create Tray & Pill Window
    tray = new TrayController({
      onStartRecording: () => {
        startRecording('tray');
      },
      onStopRecording: () => stopRecording(),
      onCancelRecording: () => cancelRecording(),
      onSelectMode: (mode) => {
        prefsStore.update({ mode });
        broadcastAll();
      },
      onSelectModel: async (modelId) => {
        prefsStore.update({ selectedModelId: modelId });
        try {
          modelsSnapshot = await asrBridge.warmupModel(modelId, prefsStore.get().computeDevice);
        } catch {
          // Keep snapshot
        }
        broadcastAll();
      },
      onSelectPillStyle: (pillIdleStyle) => {
        prefsStore.update({ pillIdleStyle });
        broadcastAll();
      },
      onResetPillPosition: () => {
        prefsStore.update({ pillAnchor: null });
        pillWin.updateAnchor(null);
        broadcastAll();
      },
      onOpenSettings: (section) => {
        settingsWin.open(section ?? 'general');
      },
      onOpenUpdatePage: openUpdatePage,
      onQuit: () => {
        isQuitting = true;
        app.quit();
      },
    });

    const prefs = prefsStore.get();
    pillWin.create(prefs.pillAnchor, {
      recordingState,
      heldText,
      pillIdleStyle: prefs.pillIdleStyle,
      isHovered,
    });

    if (isCaptureScreenshots) {
      const outDir = path.resolve(captureScreenshotsDirArg || path.join(process.cwd(), 'artifacts', 'screenshots'));
      fs.mkdirSync(outDir, { recursive: true });

      try {
        const pw = pillWin.getWindow()!;
        await waitForWindowReady(pw);

        const pillCaptures: Array<{
          filename: string;
          visualMode: PillVisualMode;
          uiState: Partial<VoicePillUiState>;
        }> = [
          {
            filename: 'pill-hairline.png',
            visualMode: 'hairline',
            uiState: { recordingState: 'idle', heldText: null, errorMessage: null },
          },
          {
            filename: 'pill-hover.png',
            visualMode: 'hover',
            uiState: { recordingState: 'idle', mode: 'clean', heldText: null },
          },
          {
            filename: 'pill-recording.png',
            visualMode: 'recording',
            uiState: {
              recordingState: 'recording',
              startedAtMs: Date.now() - 4200,
              levels: [0.22, 0.48, 0.84, 0.94, 0.68, 0.88, 0.56, 0.32],
              heldText: null,
            },
          },
          {
            filename: 'pill-no-sound.png',
            visualMode: 'recording',
            uiState: { recordingState: 'recording', startedAtMs: Date.now() - 6200, levels: [], heldText: null },
          },
          {
            filename: 'pill-mic-lost.png',
            visualMode: 'error',
            uiState: { recordingState: 'error', errorMessage: micLostMessage(68_000, true), heldText: null },
          },
          {
            filename: 'pill-no-words.png',
            visualMode: 'error',
            uiState: {
              recordingState: 'error',
              errorMessage: emptyDictationMessage(20_000, { label: 'Input (SSL 2 USB Audio Device)', fellBackToDefault: true }),
              heldText: null,
            },
          },
          {
            filename: 'pill-held.png',
            visualMode: 'held',
            uiState: {
              recordingState: 'idle',
              heldText: 'Let us ship the standalone Centaur Voice release with Parakeet Unified today.',
            },
          },
        ];

        for (const item of pillCaptures) {
          pillWin.setScreenshotOverrideMode(item.visualMode);
          pillWin.sendCommand({
            type: 'screenshot-override',
            visualMode: item.visualMode,
            uiState: item.uiState,
          });
          await sleep(200);
          const img = await pw.webContents.capturePage();
          fs.writeFileSync(path.join(outDir, item.filename), img.toPNG());
        }

        pillWin.setScreenshotOverrideMode(null);

        const sw = settingsWin.open('general', { inactive: true });
        await waitForWindowReady(sw);

        const tabs: SettingsNavSection[] = ['general', 'models', 'vocabulary', 'shortcuts', 'history'];
        for (const tab of tabs) {
          settingsWin.navigate(tab);
          await sleep(200);
          const img = await sw.webContents.capturePage();
          fs.writeFileSync(path.join(outDir, `settings-${tab}.png`), img.toPNG());
        }

        settingsWin.navigate('general');
        await sleep(200);
        await sw.webContents.executeJavaScript(
          `for (const el of document.querySelectorAll('*')) if (getComputedStyle(el).overflowY === 'auto') el.scrollTop = el.scrollHeight`,
        );
        await sleep(200);
        const bottom = await sw.webContents.capturePage();
        fs.writeFileSync(path.join(outDir, 'settings-general-bottom.png'), bottom.toPNG());

        await asrBridge.dispose();
        pillWin.destroy();
        settingsWin.destroy();
        cleanupTempIsolationDirs();
        app.exit(0);
      } catch (err) {
        console.error('Screenshot capture failed:', err);
        await asrBridge.dispose();
        cleanupTempIsolationDirs();
        app.exit(1);
      }
      return;
    }

    tray.init({
      prefs,
      recordingState,
      modelsSnapshot,
      availableUpdate: null,
    });
    void audioMute.recoverFromCrash();
    updateChecker.setEnabled(prefs.checkForUpdates);

    shortcuts.apply(prefs.toggleShortcut, prefs.pushToTalkShortcut, prefs.cancelShortcut);

    // Load the model now so the first dictation after launch is as fast as the rest.
    void asrBridge
      .warmupModel(prefs.selectedModelId, prefs.computeDevice)
      .then((snap) => {
        modelsSnapshot = snap;
        broadcastAll();
      })
      .catch(() => {});

    app.on('second-instance', () => {
      if (!isQuitting) {
        settingsWin.open();
      }
    });

    app.on('before-quit', (event) => {
      isQuitting = true;
      if (audioMute.isHolding()) {
        // Turn the sound back on before leaving, then quit for real.
        event.preventDefault();
        recordingState = 'idle';
        void audioMute.setActive(false).then(() => app.quit());
        return;
      }
      shortcuts.dispose();
      tray?.destroy();
      void asrBridge.dispose();
    });

    // First-launch rule (SPEC.md §3.3): open Settings -> Models automatically when zero models are downloaded.
    if (!modelsSnapshot.hasAnyInstalledModel) {
      settingsWin.open('models');
    }
  });
}
