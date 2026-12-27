# ARCHITECTURE.md — Process Topology, Native Platform Layer & Windows Packaging

## 1. Process Topology (Low Idle RAM, Never Freezes UI)

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│  Electron Main Process (`src/main/`)                                         │
│  • Single-instance lock, System Tray / macOS Menu Bar, Context Menu          │
│  • Preferences & History JSON stores (`userData`)                            │
│  • Global Toggle + Push-to-Talk Shortcuts (`globalShortcut` + PTT key-up)    │
│  • Platform Adapter (`src/main/platform/` — Win32 koffi / macOS darwin)      │
│  • Window Manager:                                                           │
│      1. Pill BrowserWindow (always-alive, focusable:false, skipTaskbar:true) │
│      2. Settings BrowserWindow (created on demand, destroyed when closed!)   │
└───────────────────┬───────────────────────────────────────┬──────────────────┘
                    │ IPC (contextBridge)                   │ utilityProcess / worker
                    ▼                                       ▼
┌───────────────────────────────────────┐ ┌────────────────────────────────────┐
│  Pill Renderer (`pill.html`)          │ │  ASR Engine Worker (`src/worker/`) │
│  • Pill UI State Machine (60fps)      │ │  • Runs `src/engine/voice-engine`  │
│  • Hosts `VoiceAudioRecorder` +       │ │  • `onnxruntime-node` (Parakeet)   │
│    `LiveDictationQueue` so mic works  │ │  • `@huggingface/transformers`     │
│    even when Settings window is       │ │  • Streaming HF model downloads    │
│    completely closed/destroyed!       │ │  • Never blocks Main or UI thread! │
└───────────────────────────────────────┘ └────────────────────────────────────┘
```

### Why Mic Capture Lives in the Pill Window (and Settings Destroys on Close)
- The Pill window is already alive (`96×28` minimal DOM) whenever Centaur Voice is running. Hosting `VoiceAudioRecorder` + `LiveDictationQueue` inside the Pill window means dictation works instantly from any global shortcut **without keeping the heavy Settings window in memory**.
- When the user closes the Settings popup window, **destroy it** (`settingsWin.close()` → null). Re-opening Settings from the Tray takes `<120ms` from local Vite assets and saves ~70–100 MB of idle RAM!
- When the user views **Settings → General**, its live mic test meter can either open a temporary local `AnalyserNode` preview (cleaned up on tab/window unmount) or mirror live levels while recording.

### Why ASR Inference Runs in a Node Worker (`node:worker_threads` or Electron `utilityProcess`)
- `onnxruntime-node` session initialization (loading 630 MB INT8 weights) and CPU/GPU tensor execution take 100–600ms synchronous native bursts. Running `src/engine/*` inside Electron `utilityProcess.fork()` (or `worker_threads.Worker`) ensures:
  - The Pill's 60fps live waveform animation never drops a single frame while `LiveDictationQueue` transcribes earlier breath-pause segments in the background!
  - Tray menus and global shortcuts stay 100% responsive during model hot-swaps and downloads.

---

## 2. Cross-Platform Native Seam (`src/main/platform/`)

Define a single clean interface in `src/main/platform/types.ts`:

```ts
export interface DesktopPlatformAdapter {
  readonly platform: 'win32' | 'darwin' | 'linux';
  initAppChrome(): void; // e.g., app.dock?.hide() on macOS
  pasteClipboardIntoActiveApp(opts?: { thenEnter?: boolean }): Promise<{ pasted: boolean; accessibilityGranted: boolean; reason?: string }>;
  isShortcutKeyPhysicallyDown(accelerator: string): boolean | null; // For true Push-to-Talk hold release
  checkAccessibilityPermission(promptIfNeeded: boolean): boolean;
  muteSystemAudio(): Promise<(() => Promise<void>) | null>; // Core Audio via koffi on Windows, osascript on macOS
  unmuteSystemAudio(): Promise<void>;
}
```

### 2.1 Windows Implementation (`src/main/platform/win32.ts` via `koffi`)
**Do NOT spawn `powershell.exe` to paste on Windows** — spawning PowerShell adds 300–500ms lag and CPU spikes. Use `koffi` (`^2.15.0` / `2.16.3`, prebuilt N-API binary, zero C++ compiler needed!) to call `user32.dll` directly in **`<1ms`**:

1. **Instant `Ctrl+V` Injection:**
   - Write dictated text via Electron's `clipboard.writeText(text)`.
   - Before injecting `Ctrl+V`, briefly wait (up to `120ms` max, polling `GetAsyncKeyState(VK_MENU)` / `VK_SHIFT`) if the user's physical `Alt` or `Shift` key from their shortcut chord is still held down, OR send clean modifier-neutral `VK_CONTROL` down → `VK_V` down → `VK_V` up → `VK_CONTROL` up via Win32 `SendInput`! (Waiting up to 120ms for `Alt` release prevents `Alt+Ctrl+V` misfires in Word/Slack!).
2. **True Push-to-Talk Hold-and-Release:**
   - Electron's `globalShortcut.register` fires on key-down, not key-up.
   - On Windows, map the primary key of `pushToTalkShortcut` to its Win32 Virtual-Key code (`VK_SPACE`, `VK_RMENU`, `VK_F13`, etc.) and poll `user32.GetAsyncKeyState(vk) & 0x8000` every `25ms` ONLY while Push-to-Talk recording is active. The instant the key is released, stop recording & paste!

### 2.2 macOS Implementation (`src/main/platform/darwin.ts`)
1. **Menu Bar Only:** Call `app.dock?.hide()` inside `app.whenReady()`. Use a macOS template tray icon (`icon.setTemplateImage(true)`).
2. **Accessibility Check:** `systemPreferences.isTrustedAccessibilityClient(promptIfNeeded)`.
3. **Instant `Cmd+V` Injection:** Write `clipboard.writeText(text)`. If Accessibility is granted, invoke `osascript -e 'tell application "System Events" to keystroke "v" using command down'` (if denied, return `{ pasted: false, accessibilityGranted: false }` so the Pill displays the Held Transcript card with 1-click Copy + permission hint!).
4. **Push-to-Talk Fallback on macOS:** If physical key-state polling isn't active on macOS without a native addon, document/support tap-toggle or global shortcut repeat hold detection cleanly so it never hangs.

---

## 3. Critical Electron Packaging Rules (`electron-builder.yml`)

Native `.node` addons and `.dll` / `.dylib` libraries (`koffi`, `onnxruntime-node`, `@huggingface/transformers` / `sharp` exclusions) **CANNOT be loaded by the OS dynamic linker from inside an `.asar` archive**.

Your `electron-builder.yml` **MUST** configure:
1. **`asar: true` with `asarUnpack`:**
   ```yaml
   asar: true
   asarUnpack:
     - "**/node_modules/koffi/**"
     - "**/node_modules/onnxruntime-node/**"
     - "**/node_modules/onnxruntime-common/**"
     - "**/node_modules/@huggingface/transformers/**"
   ```
2. **Exclude `@huggingface/transformers` unused image libraries (`sharp`):**
   - We only use `automatic-speech-recognition` audio pipelines (`Float32Array` inputs), NEVER image vision! Ensure bundler/external config marks `onnxruntime-node`, `@huggingface/transformers`, and `koffi` as **external** in esbuild for the main/worker bundle so Node resolves them from unpacked `app.asar.unpacked/node_modules`, and strip/ignore optional `sharp` binaries if pulled so the installer stays lean and clean.
3. **Windows NSIS Installer Config:**
   ```yaml
   appId: com.centaurvoice.app
   productName: Centaur Voice
   publish: null
   win:
     target:
       - target: nsis
         arch: [x64]
     icon: build/icon.png
   nsis:
     oneClick: false
     perMachine: false
     allowToChangeInstallationDirectory: false
     createDesktopShortcut: false
     createStartMenuShortcut: true
     shortcutName: Centaur Voice
     uninstallDisplayName: Centaur Voice
     artifactName: Centaur-Voice-Setup-${version}.${ext}
     deleteAppDataOnUninstall: false
   mac:
     category: public.app-category.productivity
     target:
       - target: dmg
         arch: [arm64, x64]
     icon: build/icon.png
     extendInfo:
       LSUIElement: true
       NSMicrophoneUsageDescription: "Centaur Voice uses your microphone strictly for local on-device speech dictation."
   ```
   *(Notice `LSUIElement: true` on macOS — that is Apple's native Info.plist key for Menu-Bar-only apps so no Dock icon ever flashes even for a millisecond on launch!)*

---

## 4. Building & Running Windows Node / Electron From WSL (Environment Guide)

When working on a Windows-hosted repo from a WSL bash shell:

> **CRITICAL:** Always install `node_modules` and build the Electron app using **Windows `node.exe` / `npm.cmd`**, NOT Linux `/usr/bin/node`! If you run Linux `npm install` on `/mnt/c/...`, npm will download `linux-x64` binaries for `electron`, `onnxruntime-node`, and `koffi`, which will fail when building or running the Windows `.exe`!

### WSL → Windows PowerShell Pattern
1. Invoke Windows `powershell.exe` (`/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe`) with native Windows `node.exe` / `npm.cmd` on `PATH`.
2. `cd /mnt/c` first before invoking `powershell.exe` (avoids `UNC paths are not supported` errors), then `Set-Location '<repo-root>'`.
3. Pass `-NoProfile -NonInteractive` and redirect `</dev/null` so PowerShell never hangs waiting for stdin.
4. `npm run package:win` outputs the finished Windows NSIS installer to `out/package/Centaur-Voice-Setup-<version>.exe`.

*(When running natively inside a Windows PowerShell or macOS terminal, run `npm` / `node` directly in the repository root.)*
