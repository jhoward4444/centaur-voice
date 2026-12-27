# Centaur Voice

[![Latest Release](https://img.shields.io/github/v/release/jhoward4444/centaur-voice?style=flat-square&label=release)](https://github.com/jhoward4444/centaur-voice/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/jhoward4444/centaur-voice/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/jhoward4444/centaur-voice/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-52525b?style=flat-square)](#download--install)
[![License: PolyForm Noncommercial](https://img.shields.io/badge/license-PolyForm%20Noncommercial-52525b?style=flat-square)](./LICENSE)

**100% offline, ultra-minimal desktop voice dictation for Windows and macOS.**

Centaur Voice runs silently in your System Tray (Windows) or Menu Bar (macOS) with a tiny, non-focus-stealing floating pill. Press a global shortcut, speak, and your words are transcribed locally on-device and pasted straight into whatever app you're typing in — no accounts, no API keys, no cloud audio uploads, and no telemetry.

---

## Preview

### Floating Pill (Zero Focus Stealing)

| Hover | Recording | Held Fallback (No Focus / Paste Blocked) |
| :---: | :---: | :---: |
| <img src="./docs/screenshots/pill-hover.png" alt="Floating pill hover state" width="136" /> | <img src="./docs/screenshots/pill-recording.png" alt="Floating pill recording state with live waveform" width="172" /> | <img src="./docs/screenshots/pill-held.png" alt="Floating pill held transcript card with Paste and Copy actions" width="240" /> |

### Settings & Local Model Manager

<p align="center">
  <img src="./docs/screenshots/settings-general.png" alt="Centaur Voice General Settings" width="760" />
</p>
<p align="center">
  <img src="./docs/screenshots/settings-models.png" alt="Centaur Voice Local Models Manager" width="760" />
</p>

---

## Features

- **100% Local & Private:** All speech recognition runs on-device via ONNX Runtime (`Parakeet`) and Transformers.js (`Whisper`). The network is used only to download models you choose from Hugging Face and to check GitHub once a day for a new version, which you can turn off.
- **Zero Focus Stealing:** The floating pill (`focusable: false`) sits above your apps without stealing focus from your editor, browser, or terminal.
- **Global Shortcuts & Push-to-Talk:** Toggle recording with `Alt+Space` (`Option+Space` on macOS), hold a Push-to-Talk shortcut, or press `Escape` to cancel an active recording. All three can be changed in **Settings → Shortcuts**.
- **Instant Auto-Paste:** Pastes directly into your active app (`<1ms` Win32 `SendInput` on Windows, Accessibility `Cmd+V` on macOS) and can put back what you had copied before, including images, formatted text and files.
- **Offline Post-Processing Modes:**
  - **Clean:** Removes filler words, applies punctuation, and capitalizes sentences.
  - **Prompt:** Formats multi-sentence thoughts into a concise lead line + bullet list.
  - **Raw:** Your exact words, with custom vocabulary applied.
- **End with a Period:** Adds a closing period or question mark when the speech model leaves it off. Skips short phrases and sentences that sound unfinished. On by default, in **Settings → General**.
- **Press Enter After Pasting:** Sends chat messages without touching the keyboard. Skipped if you switch windows first. Off by default.
- **Mute Sound While Recording:** Silences music and videos while you talk, then turns them back on. Off by default, because it also silences calls.
- **Update Notice:** Tells you in the tray menu and Settings when a new version is out. You download and install it yourself.
- **Spoken Commands** (Clean and Prompt modes):
  - Say **"scratch that"** to remove the sentence you just said.
  - Say **"number one… number two…"** to get a numbered list.
  - Say **"new line"** or **"new paragraph"** to break the text.
- **Custom Vocabulary:** Add a name or term once and slightly misheard versions are fixed too (`Superbase` becomes `Supabase`). Real English words are never changed. For bigger mix-ups, add an exact rule (`versal -> Vercel`).
- **History:** Review or copy recent dictations, stored only on your computer.
- **Bluetooth-Friendly Audio Capture:** Option to prefer dedicated hardware mics over Bluetooth Hands-Free Profile (HFP) so your stereo headphone audio doesn't degrade while dictating.

---

## Download & Install

Grab the latest installer from **[GitHub Releases](https://github.com/jhoward4444/centaur-voice/releases)**:

- **Windows (x64):** Download `Centaur-Voice-Setup-*.exe` and run the installer.
  - *SmartScreen note:* Because the installer is currently unsigned, Windows SmartScreen may show *"Windows protected your PC"*. Click **More info → Run anyway** to install.
  - *Tray visibility:* On Windows 11, Centaur Voice sets `IsPromoted = 1` once on its own `NotifyIconSettings` registry key so the tray icon stays visible in the bottom-right corner (respecting your choice if you later hide it in Windows Taskbar settings).
- **macOS 13 Ventura or later:**
  - **Apple Silicon (M1/M2/M3/M4):** Download `Centaur-Voice-*-arm64.dmg`
  - **Intel Mac:** Download `Centaur-Voice-*-x64.dmg`
  - Drag **Centaur Voice** into **Applications** and launch it.
  - *Gatekeeper note (macOS 15 Sequoia+):* Because the build is ad-hoc signed rather than notarized with a paid Apple Developer ID, macOS may block the first launch. Open **System Settings → Privacy & Security**, scroll to **Security**, and click **Open Anyway** (or run `xattr -cr "/Applications/Centaur Voice.app"` in Terminal as a fallback).
  - *Permissions:* Grant **Microphone** (recording), **Accessibility** (keyboard simulation), and **Automation → System Events** (auto-pasting into other apps). Settings → General includes a one-click prompt for Accessibility.

---

## Quick Start

1. Launch **Centaur Voice** — you'll see its icon in the System Tray / Menu Bar and the minimal floating pill on screen.
2. Open **Settings → Models** (click the tray icon or hover the pill and click the gear icon) and download a speech model.
3. Click into any text field, press **`Alt+Space`** (`Option+Space` on macOS), speak, and press **`Alt+Space`** again to transcribe and paste. Press **`Escape`** while recording to cancel (you can change this key in **Settings → Shortcuts**).

---

## Which Model Should I Pick?

Models are downloaded on demand to your local app data folder and can be switched or removed anytime in **Settings → Models**:

| Model | Download | Languages | Best For |
| --- | --- | --- | --- |
| **Parakeet Unified** *(Recommended)* | ~445 MB | English | Best accuracy and punctuation we measured; fast on graphics cards and modern CPUs |
| **Parakeet v2** | ~660 MB | English | Fastest choice without a supported graphics card |
| **Parakeet Ultra** | ~730 MB | 25 EU Languages | Multilingual European dictation |
| **Whisper Base** | ~140 MB | English | Small download for older computers; noticeably less accurate |

Downloads are pinned to the exact files tested with each release and verified after downloading. Models from earlier versions (Parakeet v3, Moonshine, other Whisper sizes) keep working if you already have them.

You can also register custom Hugging Face ONNX/Whisper repositories in **Settings → Models → + Add Custom Model**.

---

## What to Expect on Your Computer

Your computer does all the work, not a server in the cloud. Your voice stays private and there is nothing to pay for, but speed depends on your hardware. Speech is transcribed in the background while you talk, so long dictations don't add up to a long wait: after you stop, only the last stretch is left to process.

| Your computer | What it's like |
| --- | --- |
| **Dedicated graphics card (Windows)** | Text appears almost immediately |
| **No graphics card, fast recent processor** | Usually a short pause, around a second |
| **Older or low-power laptop** | A longer pause. Try **Parakeet v2** first, then **Whisper Base** |
| **Mac** | Runs on the processor. Not yet tested on real Macs for this version |

For reference, on a high-end desktop (Intel i9-14900K, NVIDIA RTX 5090), the typical wait after stopping with Parakeet Unified was about 0.15 seconds on the graphics card. On the processor alone it was about 0.6 seconds with 8 threads and 1.3 seconds with 4. Expect slower results on most laptops.

- **Choosing GPU or CPU:** **Settings → Models → Hardware Acceleration** is set to **Auto**, which uses your graphics card when it can and the processor otherwise. The badge next to it shows which one is in use. If dictation feels slow on a laptop with built-in graphics, try switching to **CPU**. The graphics card changes the speed, not the choice of models.
- **Whisper models run on the processor**, even if you have a graphics card.
- **The first dictation after launch can be slower** while the model loads.
- **Accuracy:** expect an occasional wrong word, especially with names, jargon, background noise or a distant microphone. Add words it keeps missing in **Settings → Vocabulary**.
- **No AI rewriting:** Clean and Prompt modes follow fixed rules. They tidy up your words but don't rewrite them the way a cloud AI service can.
- **Can I use a cloud service or my own API key?** No. Centaur Voice is offline by design and has no cloud option.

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

## Troubleshooting & FAQ

- **Why does Windows SmartScreen or macOS Gatekeeper show a warning?**
  Centaur Voice is an independent, source-available project and the installers aren't yet signed with paid Windows EV / Apple Developer certificates. You can verify the entire codebase here, inspect the [GitHub Actions release workflow](./.github/workflows/release.yml) that builds every installer directly from this repo, or [build from source](#building-from-source) in 3 commands.
- **It transcribed my speech, but didn't paste into my app.**
  - **macOS:** Make sure both **Accessibility** and **Automation → System Events** are enabled for Centaur Voice in *System Settings → Privacy & Security*.
  - **Windows:** Standard user apps cannot inject keystrokes into elevated (*Run as Administrator*) windows (such as an Admin Terminal). In that case, Centaur Voice holds the transcript in the pill with one-click **Copy** / **Paste** buttons.
- **My Bluetooth headphones switch to muffled call audio when dictating.**
  Turn on **Avoid Bluetooth Earbud Mic** in *Settings → General*. Centaur Voice will prefer your laptop or desk microphone instead of triggering Bluetooth Hands-Free Profile (HFP), keeping your headphone audio crisp.
- **How do I remove downloaded models or uninstall cleanly?**
  Delete any model directly in *Settings → Models* (or click **Open Folder** to manage them manually). Uninstalling the app preserves your downloaded models and preferences; to wipe everything, also delete `%LOCALAPPDATA%\CentaurVoice` and `%APPDATA%\centaur-voice` on Windows (or `~/Library/Application Support/CentaurVoice` and `~/Library/Application Support/centaur-voice` on macOS).

---

## Privacy & Local Storage

- **No telemetry, analytics, or cloud transcription.** There are two kinds of network request: downloading a speech model you choose from Hugging Face, and asking GitHub once a day for the latest version number. The version check sends nothing about you or your dictations, though GitHub sees your IP address as with any website. Turn it off with **Check for Updates** in Settings → General.
- **Clipboard note:** Auto-paste uses your OS clipboard. If you have OS cloud clipboard sync enabled (Windows Clipboard Sync or Apple Universal Clipboard), turn off **Keep Copy on Clipboard** in Settings → General so Centaur Voice restores your previous clipboard right after pasting.
- **Where files live:**
  - Preferences & local dictation history (last 100 entries): Electron `userData` (`%APPDATA%\centaur-voice` on Windows, `~/Library/Application Support/centaur-voice` on macOS).
  - Downloaded models: `%LOCALAPPDATA%\CentaurVoice\models` on Windows, `~/Library/Application Support/CentaurVoice/models` on macOS.

---

## Licenses & Credits

Centaur Voice is built with [Electron](https://www.electronjs.org), [ONNX Runtime](https://onnxruntime.ai), [Transformers.js](https://github.com/huggingface/transformers.js), [React](https://react.dev), [Tailwind CSS](https://tailwindcss.com), [Lucide](https://lucide.dev) icons and [Koffi](https://koffi.dev). Their licenses are in [`THIRD-PARTY-NOTICES.txt`](./THIRD-PARTY-NOTICES.txt), which is also included with the app.

### Speech models

Speech models are downloaded directly on demand by the user from Hugging Face (no weights are bundled in this repository):

- **Parakeet Unified** — NVIDIA ([NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/)), ONNX conversion by [mrfakename](https://huggingface.co/mrfakename)
- **Parakeet TDT v2** — NVIDIA ([CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)), ONNX conversion by [istupakov](https://huggingface.co/istupakov)
- **Parakeet Ultra** — [Moondream](https://huggingface.co/moondream/parakeet-ultra), based on NVIDIA Parakeet TDT v3 ([CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)), ONNX conversion by [Masterx](https://huggingface.co/Masterx) / [drakulavich](https://huggingface.co/drakulavich)
- **Whisper** — OpenAI ([MIT](https://github.com/openai/whisper/blob/main/LICENSE)), ONNX conversions by [onnx-community](https://huggingface.co/onnx-community)

---

## License

[PolyForm Noncommercial 1.0.0](./LICENSE). In short: you can use, change and share Centaur Voice for free for any noncommercial purpose, but you may not sell it or use it commercially. The license text is what counts, not this summary. For commercial use, [open an issue](https://github.com/jhoward4444/centaur-voice/issues) to ask.

Versions 0.1.0 to 0.1.2 were released under the MIT license and remain available under it.

Centaur Voice is an independent project. It is not affiliated with or endorsed by Superwhisper, Wispr Flow, NVIDIA, OpenAI, or any other company mentioned here.
