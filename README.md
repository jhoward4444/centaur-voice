# Centaur Voice

**100% offline, ultra-minimal desktop voice dictation for Windows and macOS.**

Centaur Voice runs silently in your System Tray (Windows) or Menu Bar (macOS) with a tiny, non-focus-stealing floating pill. Press a global shortcut, speak, and your words are transcribed locally on-device and pasted straight into whatever app you're typing in — no accounts, no API keys, no cloud audio uploads, and no telemetry.

---

## Features

- **100% Local & Private:** All speech recognition runs on-device via ONNX Runtime (`Parakeet TDT`) and Transformers.js (`Whisper`, `Moonshine`). Network is only used when you explicitly download a model from Hugging Face.
- **Zero Focus Stealing:** The floating pill (`focusable: false`) sits above your apps without stealing focus from your editor, browser, or terminal.
- **Global Shortcuts & Push-to-Talk:** Toggle recording with `Alt+Space` (`Option+Space` on macOS), hold a Push-to-Talk shortcut, or press `Escape` anywhere to cancel an active recording.
- **Instant Auto-Paste:** Pastes directly into your active app (`<1ms` Win32 `SendInput` on Windows, Accessibility `Cmd+V` on macOS) and optionally restores your previous clipboard.
- **Offline Post-Processing Modes:**
  - **Clean:** Removes filler words, applies punctuation, and capitalizes sentences.
  - **Prompt:** Formats multi-sentence thoughts into a concise lead line + bullet list.
  - **Raw:** Verbatim transcript with your custom vocabulary rules only.
- **Custom Vocabulary & History:** Add custom spellings/replacements (e.g. `centar -> Centaur`) and review or copy recent dictations locally.
- **Bluetooth-Friendly Audio Capture:** Option to prefer dedicated hardware mics over Bluetooth Hands-Free Profile (HFP) so your stereo headphone audio doesn't degrade while dictating.

---

## Download & Install

Grab the latest installer from **[GitHub Releases](https://github.com/jhoward4444/centaur-voice/releases)**:

- **Windows (x64):** Download `Centaur-Voice-Setup-*.exe` and run the installer.
  - *SmartScreen note:* Because the open-source installer is currently unsigned, Windows SmartScreen may show *"Windows protected your PC"*. Click **More info → Run anyway** to install.
- **macOS (Apple Silicon & Intel):** Download the `.dmg`, drag **Centaur Voice** into **Applications**, and launch it.
  - *Gatekeeper note:* If unsigned, right-click the app → **Open** on first launch (or allow it in **System Settings → Privacy & Security**).
  - *Permissions:* Grant **Microphone** access for recording and **Accessibility** access so Centaur Voice can auto-paste into other apps (Settings → General includes a one-click prompt).

---

## Quick Start

1. Launch **Centaur Voice** — you'll see its icon in the System Tray / Menu Bar and the minimal floating pill on screen.
2. Open **Settings → Models** (click the tray icon or hover the pill and click the gear icon) and download a speech model.
3. Click into any text field, press **`Alt+Space`** (`Option+Space` on macOS), speak, and press **`Alt+Space`** again to transcribe and paste. Press **`Escape`** anytime while recording to cancel.

---

## Which Model Should I Pick?

Models are downloaded on demand to your local app data folder and can be switched or removed anytime in **Settings → Models**:

| Model | Download | Languages | Best For |
| --- | --- | --- | --- |
| **Moonshine Tiny** | ~65 MB | English | Older / low-RAM laptops, ultra-fast short phrases |
| **Whisper Tiny** | ~75 MB | English | Low-RAM laptops and quick notes |
| **Whisper Base** | ~140 MB | English | Lightweight everyday dictation on modest CPUs |
| **Whisper Small** | ~460 MB | English | Structured prose and longer dictation |
| **Parakeet v2** *(Recommended)* | ~630 MB | English | Best balance of speed and ~6% WER accuracy on modern CPUs & GPUs |
| **Parakeet v3** | ~650 MB | 25 EU Languages | Fast multilingual European dictation |
| **Whisper Large v3 Turbo** | ~820 MB | 99 Languages | Maximum language coverage & technical jargon (best with GPU) |

You can also register custom Hugging Face ONNX/Whisper repositories in **Settings → Models → + Add Custom Model**.

---

## Building From Source

### Prerequisites
- **Node.js 22+** (on Windows, use native Windows `node.exe`/`npm.cmd`, not WSL Linux Node)

### Commands
```bash
# Install dependencies
npm ci

# Typecheck & run unit tests
npm run typecheck
npm test

# Build renderer + Electron main/worker/preload bundles
npm run build

# Run the built app locally
npx electron .

# Package installers
npm run package:win   # Windows NSIS installer -> out/package/Centaur-Voice-Setup-*.exe
npm run package:mac   # macOS DMG -> out/package/*.dmg
```

---

## Architecture & Engineering Docs

- [`SPEC.md`](./SPEC.md) — Product requirements, pill state machine, and offline post-processing rules
- [`UI-DESIGN.md`](./UI-DESIGN.md) — Dark UI design tokens and layout guidelines
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — Electron Main, Floating Pill, Settings, ASR Worker, and native platform adapters

---

## License

MIT — see [`LICENSE`](./LICENSE).
