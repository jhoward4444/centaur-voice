# SPEC.md — Centaur Voice (Standalone Desktop Dictation App)

## 1. Vision & Core Invariants

**Centaur Voice** is a lightweight, fast, 100% offline, standalone voice dictation application for **Windows** and **macOS**.

It exists as its own completely independent desktop product so the owner can dictate into any application (Cursor, VS Code, Chrome, Slack, Notion, Word, Windows Terminal, or Centaur itself) **even while rebuilding, restarting, or not running Centaur**.

### Non-Negotiable Product Rules
1. **Zero Dependency on Centaur, WSL, Ollama, Python, or Cloud APIs:**
   - Runs 100% natively inside its own Electron desktop process using local ONNX / Transformers.js speech models (`Parakeet Unified 0.6B`, `Parakeet TDT 0.6B v2`, `Parakeet Ultra 0.6B`, `Whisper Base`).
   - Uses deterministic `<1ms` local post-processing (`Clean`, `Prompt`, `Raw`) + Custom Vocabulary replacements — **zero Ollama, zero external LLM daemon, zero cloud calls**.
   - Network use is limited to model downloads the user starts and one daily version check against GitHub Releases (`src/main/update-check.ts`), which has an off switch and never downloads or installs anything.
2. **System Tray / Menu Bar Only — Zero Taskbar or Dock Clutter:**
   - **Windows:** `skipTaskbar: true` on ALL windows (both the Floating Pill and the Settings popup). Nothing ever occupies a slot on the Windows bottom taskbar. Lives exclusively in the Windows System Tray (notification area) + Floating Micro-Pill.
   - **macOS:** `app.dock.hide()` on startup so no icon sits in the macOS Dock. Lives exclusively in the macOS top Menu Bar + Floating Micro-Pill.
   - Closing the Settings window **hides/destroys the Settings window** rather than quitting the app. Quitting happens only via **Tray/Pill Right-Click → Quit Centaur Voice**.
3. **Never Steals Focus During Dictation:**
   - The Floating Pill window uses `focusable: false` (`WS_EX_NOACTIVATE` on Windows, non-activating panel behavior on macOS), `alwaysOnTop: true` (`screen-saver` level), `transparent: true`, `frame: false`.
   - Clicking or dragging the pill **must never steal keyboard cursor focus** away from the text field in whatever app the user is typing into.
4. **Cross-Platform Code From Day 1, Windows `.exe` Shipped First:**
   - Every OS-specific operation (keystroke paste injection, Push-to-Talk key-release polling, tray/menu-bar icon, login startup) sits behind `src/main/platform/` with complete **Windows (`win32`)** and **macOS (`darwin`)** implementations from Day 1.
   - Today's primary deliverable on this Windows machine is a verified, packaged **Windows `.exe` NSIS installer** (`Centaur-Voice-Setup-0.1.0.exe`), while `electron-builder.yml` also includes ready-to-run `mac` (`dmg` + `zip`) configuration for building on macOS.

---

## 2. Pre-Seeded Standalone Engine (Already in Repo — Do Not Rewrite Math)

The battle-tested speech & audio capture modules have already been extracted cleanly into this repo with zero legacy imports:

- `src/shared/voice-types.ts` — Shared TypeScript types for models, modes, pill states, preferences, history, and OS paste results.
- `src/engine/models-catalog.json` — Declarative catalog of 4 offered speech models (Parakeet Unified, Parakeet v2, Parakeet Ultra, Whisper Base), pinned to exact commits + SHA-256, plus `retired` entries shown only while still installed, with speed/accuracy metadata.
- `src/engine/voice-models.ts` — Model directory resolution (`%LOCALAPPDATA%\CentaurVoice\models` on Windows, `~/Library/Application Support/CentaurVoice/models` on macOS), custom user model extension (`custom-models.json`), streaming HuggingFace downloads with `.part` atomic writes, byte/percent progress callbacks, `AbortSignal` download cancellation, and confined safe deletion.
- `src/engine/parakeet-onnx.ts` & `src/engine/parakeet-mel.ts` — Native `onnxruntime-node` NeMo Parakeet TDT/CTC decoder.
- `src/engine/voice-compute.ts` — Hardware acceleration resolver (`auto` / `gpu` / `cpu`) probing CUDA, DirectML, CoreML, and multi-threaded CPU with silent fallback.
- `src/engine/voice-postprocess.ts` — Deterministic post-processing (`clean`, `prompt`, `raw`), Whisper silence-hallucination filter, spoken `"new line"` / `"new paragraph"` formatting, and Custom Vocabulary (`from -> to` and exact-casing rules).
- `src/engine/voice-engine.ts` — Unified transcription entry point (`transcribeVoiceAudio`, `restartVoiceEngine`, `disposeCachedVoiceModel`, `getVoiceComputeStatus`).
- `src/audio/` & `public/voice-capture-worklet.js` — Off-main-thread WebAudio `AudioWorklet` recorder, Bluetooth Hands-Free crackle avoidance, pause-aware chunk splitter, and `LiveDictationQueue` (transcribes natural breath-pause segments *while* the user is still speaking so stopping pastes almost instantaneously).

---

## 3. User Experience & Functional Requirements

### 3.1 Floating Pill Window (Always Active Unless Set to `Hidden`)

The Floating Pill anchors by `{ centerX, bottomY }` (defaulting to bottom-center, `56px` above the primary display's work-area bottom) so horizontal/vertical state transitions expand symmetrically from its center-bottom anchor without drifting across fractional-DPI displays.

#### Pill States & Interactions
1. **Idle — `hairline` (Default Resting State):**
   - Visual pill dimensions: **`48 × 8 px`** ultra-thin rounded capsule (`border-radius: 9999px`).
   - Surrounded by an invisible transparent hover hit-box (`96 × 28 px` window) so catching it with the mouse is effortless while taking virtually zero screen space.
   - Subtle status cue: quiet neutral border (`rgba(255,255,255,0.22)`), faint amber dot only if zero speech models are installed yet.
2. **Idle — `micro` (Optional Resting State in Settings):**
   - Visual pill dimensions: **`56 × 18 px`** compact capsule showing a tiny `5px` mode dot + mini waveform glyph.
3. **Idle — `hidden` (Optional Shortcut-Only Mode in Settings):**
   - Window hidden when idle; appears automatically at its saved anchor during `recording`, `transcribing`, `held`, or `error` states.
4. **Hover Expanded State (Triggered smoothly on pointer enter over `hairline` or `micro`):**
   - Smoothly transitions (`140ms cubic-bezier(0.16, 1, 0.3, 1)`) to **`136 × 32 px`**.
   - Layout (left to right):
     - **Mode Dot Button** (`Clean` = emerald `#10b981`, `Prompt` = sky `#38bdf8`, `Raw` = zinc `#a1a1aa`): clicking cycles `Clean → Prompt → Raw` with a crisp micro-label tooltip above the pill.
     - **Center Mic / Record Button**: **Left-clicking starts dictation immediately** (if no model is installed yet, opens the Settings window directly to the **Models** tab with a friendly prompt).
     - **Settings Button** (subtle sliders/gear icon): opens the Settings popup window.
   - **Drag anywhere** on the pill background (or hold-drag >4px before releasing) moves the pill smoothly across any monitor and saves `pillAnchor` on release.
   - **Right-click anywhere on the pill** pops open the **exact same native OS Context Menu** as right-clicking the System Tray icon!
   - Collapses back to `hairline` / `micro` `220ms` after pointer leave (never collapses mid-drag).
5. **Recording State (`196 × 36 px`):**
   - Triggered by: Left-clicking the pill mic button, pressing the **Toggle Shortcut** (`Alt+Space` default), holding the **Push-to-Talk Shortcut** (`Ctrl+Shift+Space` default), or clicking *Start Dictation* in the Tray menu.
   - Shows:
     - Pulsing `6px` coral-red recording indicator (`#ef4444`)
     - Smooth 12-bar live frequency waveform (`VoiceWaveformBars`) driven at ~60fps from WebAudio `AnalyserNode`
     - `No sound` in amber instead of the waveform when nothing reaches the microphone for the first 4 seconds (15 seconds after speech)
     - Monospace elapsed timer (`0:04`)
     - **Stop & Transcribe click target** (clicking the waveform/stop area finishes & pastes)
     - **Cancel `×` button** (discards recording without pasting; `Escape` key when appropriate or cancel action also aborts cleanly).
6. **Transcribing State (`164 × 34 px`):**
   - Subtle monochrome spinner + `"Transcribing…"` (or `"Finishing 1/2…"` for multi-segment dictations).
7. **Held Transcript / Error Popover Card (`268 × 128 px`):**
   - Normal happy path: dictated text is copied to clipboard (if `keepClipboardCopy` is on) and pasted directly into the active OS window via native `Ctrl+V` / `Cmd+V`, then the pill returns straight to Idle!
   - If `autoPaste` is toggled **Off**, OR macOS Accessibility paste permission isn't granted yet, OR an error occurred:
     - Expands cleanly upward above the pill bar showing the scrollable 3-line transcript preview (or concise error message) with compact action buttons:
       - Held transcript: **`Paste`**, **`Copy`**, **`Dismiss`**
       - A recording longer than 2 seconds that produces no words shows an error naming the microphone; it never ends silently.
     - If the microphone disconnects mid-recording, recording stops at once, everything up to then is transcribed and pasted, and the card says where it stopped.
     - Error state: **`Retry`** (re-runs transcription on the buffered audio without re-speaking!), **`Reset Mic`**, **`Dismiss`**.

---

### 3.2 System Tray / Menu Bar Menu (Right-Click Tray or Right-Click Pill)

- **Left-click on Windows Tray icon:** Opens (or focuses) the Settings popup window (or toggles visibility cleanly).
- **Right-click Context Menu items:**
  1. `Start Dictation (Alt+Space)` *(or `Stop & Paste` while recording)*
  2. `Cancel Recording` *(visible/enabled only while recording)*
  3. `---`
  4. `Mode ▸` (Radio submenu: `● Clean`, `○ Prompt`, `○ Raw`)
  5. `Model ▸` (Radio submenu listing every **installed** model by `shortLabel` for 1-click model switching right from the tray, plus `Manage & Download Models…` at the bottom of the submenu)
  6. `Pill Style ▸` (Radio submenu: `Hairline`, `Micro`, `Always Expanded`, `Hidden When Idle` + `Reset Pill Position`)
  7. `---`
  8. `Download Version X.Y.Z…` *(only when a newer release exists; opens the GitHub release page)*, then `Settings…`
  9. `Quit Centaur Voice`

---

### 3.3 Settings Popup Window (`720 × 480 px`, Left Sidebar Navigation)

Opened on demand via Tray → *Settings…*, Pill Settings icon, or automatically on **first launch when zero models are downloaded**.

Left navigation rail (`176px` wide) with **5 crisp sections**:

1. **General**
   - **Active Model** quick dropdown (same synced selector as Models tab so everyday checks take 0 extra clicks) + status pill (`Ready · CPU 8 threads` or `No model installed — Download →`).
   - **Input Microphone** dropdown (`System Default Microphone` + enumerated hardware mics + `Rescan` icon button) and a sleek **Live Mic Input Meter** (only active while viewing General tab so zero idle mic drain when closed!).
   - **Avoid Bluetooth Earbud Mic** switch (default `On` — keeps AirPods/Bluetooth headphones in crisp stereo A2DP).
   - **Mute Sound While Recording** switch (default `Off`): mutes the default speakers while recording. Sound that was already muted stays muted, and sound left muted by a crash is turned back on at the next launch (`src/main/audio-mute.ts`).
   - **Dictation Mode** segmented selector (`Clean` / `Prompt` / `Raw`) with 1-line description of the selected mode.
   - **Spoken commands** in Clean and Prompt (`src/engine/spoken-commands.ts`), deliberately cautious because a false match deletes words: "scratch that" must open a sentence or follow a comma, and removes the sentence before it; "number one ... number two ..." needs at least two items counting up from one. History's `Raw` view keeps everything.
   - **End with a Period** switch (default `On`, all modes — `src/engine/sentence-ending.ts` adds a missing closing `.` or `?`; skips text under 4 words, unfinished endings such as "the" or "because", and addresses or file names).
   - **Auto-Paste into Active App** switch (default `On`; on macOS shows a 1-click *"Grant Accessibility Permission"* banner if `isTrustedAccessibilityClient(false)` returns false).
   - **Press Enter After Pasting** switch (default `Off`): presses Enter 150ms after an automatic paste, only if the same window is still in front. Leaves out the usual trailing space. The held card's `Paste` button never presses Enter.
   - **Keep Copy on Clipboard** switch (default `On`). When off, the previous clipboard is put back after pasting, including images, formatted text and copied files.
   - **Pill Resting Style** dropdown (`Hairline (48×8)` [default], `Micro Capsule`, `Always Expanded`, `Hidden Until Recording`) + `Reset Position` button.
   - **Launch at Startup** switch (`app.setLoginItemSettings`).
   - **Check for Updates** switch (default `On`), with a `Download` button when a newer version exists.
2. **Models (Dropdown Switcher + Download Manager + Extensible Catalog)**
   - **Top Row — Active Model Dropdown:** Clean select dropdown listing all installed models (`Parakeet Unified — 445 MB`, etc.). Selecting an installed model switches `selectedModelId` and hot-warms the ASR engine in the background.
   - **Hardware Acceleration Selector:** Compact segmented control (`Auto`, `GPU`, `CPU`) showing the live active execution provider badge (e.g., `CUDA`, `DirectML`, `Apple Silicon CPU (8 threads)`).
   - **Model Catalog List:** Clean flat rows for every model in `models-catalog.json` (+ any user-added custom models):
     - Title, `Recommended` subtle pill (only on Parakeet Unified), language tag (`English`, `25 Languages`), quantization tag (`INT8`), size (`445 MB`), and concise 1-line description + subtle speed/accuracy dots.
     - **Not Installed:** Crisp `Download` button.
     - **Downloading:** Inline progress bar (`48% · 302 / 630 MB`) + `Cancel` button (aborts stream & cleans `.part` file).
     - **Installed:** `Active` badge (or `Use` button if not currently selected) + quiet `Remove` button (with inline `Confirm` / `Cancel` guard; if removing the active model, automatically falls back to another installed model).
   - **Footer Row:** Models folder path display with `Open Folder` button + **`+ Add Custom Model`** collapsible disclosure (allows adding a custom HuggingFace ONNX/Transformers repo ID + label into `custom-models.json` so new open-source models can be added anytime without rebuilding the app).
3. **Vocabulary**
   - Clean 2-column quick-add form:
     - **Spoken / Misheard** (optional, e.g. `centar`) `→` **Output / Exact Term** (e.g. `Centaur`) + `Add` button.
     - Also supports single terms (e.g. `SuperWhisper`, `TypeScript`, `Parakeet`): fixes capitals, terms heard as separate words, and near misses of one letter (two from 8 letters up). Never changes a word in the bundled English word list, a word built on the term (`parakeets`), or part of an address or file name (`src/engine/near-miss-vocabulary.ts`). `from -> to` rules stay exact and win.
   - Pre-seeded helpful examples if user clicks *"Load Starter Tech Terms"* (never forced, user-deletable in 1 click).
   - Flat list of active rules with 1-click delete `×` and instant persistence.
4. **Shortcuts**
   - **Toggle Dictation Shortcut** keycap recorder (tap once to speak, tap again to transcribe & paste; default `Alt+Space`) + preset chips (`Alt+Space`, `Ctrl+Shift+D`, `Alt+Z`) + clear button.
   - **Push-to-Talk (Hold) Shortcut** keycap recorder (hold while speaking, release to transcribe & paste; default `Ctrl+Shift+Space`) + preset chips + clear button.
   - Live registration status / conflict warning if another OS app holds that chord.
5. **History**
   - Search filter input + `Clear All` button, fixed at the top while the list scrolls. `Clear All` asks for confirmation inline.
   - Local-only history list (persisted in `userData/history.json`, capped at last 100 entries):
     - Timestamp (`2m ago`), Mode tag, Model short label, audio duration & inference speed (`3.4s audio · 180ms`), dictated text, and 1-click **`Copy`** + **`Delete`** buttons.
     - **`Raw`** toggle on entries where cleanup changed something: shows the text exactly as heard, and `Copy` copies whichever version is shown.

---

## 4. Persistence & Isolation Rules

- **App Identity:**
  - `appId`: `com.centaurvoice.app`
  - `productName`: `Centaur Voice`
  - Single-instance lock (`app.requestSingleInstanceLock()`): launching a second instance opens/focuses the **Settings** window of the already-running tray instance rather than spawning two pills!
- **Storage Paths (100% Isolated from Centaur):**
  - Preferences: `<userData>/preferences.json` (atomic `.tmp` + rename write)
  - History: `<userData>/history.json`
  - Speech Models:
    - Windows: `%LOCALAPPDATA%\CentaurVoice\models`
    - macOS: `~/Library/Application Support/CentaurVoice/models`
    - Overridable via `CENTAUR_VOICE_MODELS_DIR` env var.
    - *Bonus convenience:* If `%LOCALAPPDATA%\CentaurVoice\models` is empty on first launch, do NOT copy files behind the user's back, just start clean so the app is 100% self-contained.
