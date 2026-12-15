# AGENTS.md — Teamwork Orchestration, Quality Gates & Git Checkpoints

This charter governs autonomous AI agents and `/teamwork` swarms building and maintaining **Centaur Voice**.

---

## 1. Mandatory Reading Order (Before Writing Any Code)

Every coordinator and worker agent MUST read these files first:
1. [`SPEC.md`](./SPEC.md) — Product requirements, pill state machine, tray menu, dropdown model switcher, offline post-processing, and zero-taskbar/dock rules.
2. [`UI-DESIGN.md`](./UI-DESIGN.md) — Strict Linear / macOS Dark visual tokens, Forbidden AI-Slop list, wireframes, and distinct tray icon spec.
3. [`ARCHITECTURE.md`](./ARCHITECTURE.md) — Electron Main + Pill + On-Demand Settings + ASR Worker topology, `koffi` Win32 `<1ms` paste & PTT polling, macOS `darwin` parity, `asarUnpack` rules, and WSL→Windows `node.exe` execution rules.
4. Pre-seeded engine & audio files in `src/shared/`, `src/engine/`, `src/audio/`, and `public/voice-capture-worklet.js` — **reuse and wire these proven modules; do NOT rewrite Parakeet/Whisper DSP math from scratch.**

---

## 2. Recommended `/teamwork` Role Split & File Ownership

To prevent merge conflicts and out-of-scope edits during parallel teamwork:

1. **Lead / System Architect & Integrator**
   - Owns `package.json`, `tsconfig*.json`, `vite.config.ts`, `electron-builder.yml`, `scripts/`, `build/` icons, and `src/shared/ipc-channels.ts` (contract-first IPC definitions).
   - Installs Windows dependencies via native Windows `npm.cmd`, manages milestone Git commits, and runs final `.exe` NSIS packaging.
2. **Electron Shell, Worker & Cross-Platform Native Engineer**
   - Owns `src/main/**`, `src/preload/**`, and `src/worker/**`.
   - Implements single-instance lock, System Tray / macOS Menu Bar + dynamic context menu (including 1-click Mode & Model radio submenus), `focusable: false` Pill window geometry & anchor persistence, on-demand Settings window, ASR `utilityProcess`/`worker_threads` bridge, `src/main/platform/win32.ts` (`koffi` `SendInput` + `GetAsyncKeyState` PTT release), and `src/main/platform/darwin.ts`.
3. **Pill & Audio Integration Engineer**
   - Owns `pill.html` and `src/renderer/pill/**`.
   - Builds the ultra-clean `48×8` Hairline / `56×18` Micro / `136×32` Hover / `196×36` Recording / `164×34` Transcribing / `268×124` Held-or-Error Pill UI, pointer drag + right-click context menu trigger, and wires `src/audio/audio-recorder.ts` + `src/audio/live-dictation-queue.ts` to the preload IPC bridge.
4. **Linear-Dark Settings UI Engineer**
   - Owns `settings.html`, `src/renderer/styles/**`, `src/renderer/components/**`, and `src/renderer/settings/**`.
   - Implements the strict `720×480` frameless Linear/macOS Dark Popover (`176px` left nav rail + `544px` flat `SettingRow` pane), custom dark `CustomSelect` dropdowns (never ugly white native `<option>` menus!), `Switch`, `KeycapRecorder`, dropdown-first **Models** manager with inline progress & `+ Add Custom Model`, **Vocabulary** editor, **Shortcuts**, and **History**.
5. **QA, Automated Tests & Visual Screenshot Verifier**
   - Owns `tests/**` and `scripts/verify-visuals.*`.
   - Runs unit tests (post-processing, model catalog/confined deletion, pill anchor geometry, preferences store), boots the real built Electron app to capture PNG screenshots of **all Pill states** and **all 5 Settings tabs**, and visually inspects every PNG screenshot against `UI-DESIGN.md`!

---

## 3. Mandatory Atomic Git Checkpoints

The owner explicitly requires clean, regular **Git commit checkpoints** so every milestone is recoverable and easy to inspect.

Never build the entire app in one giant uncommitted dirty working tree. Commit at these 5 checkpoints (only after `npm run typecheck` passes for that stage):

- **Checkpoint 1:** `chore: scaffold build tooling, IPC contracts, and distinct app icons`
- **Checkpoint 2:** `feat(main): electron tray, cross-platform paste/PTT, and ASR worker bridge`
- **Checkpoint 3:** `feat(pill): non-focus-stealing hairline/hover/recording pill and audio pipeline`
- **Checkpoint 4:** `feat(settings): linear-dark settings popover, model dropdown, and downloader`
- **Checkpoint 5:** `test & build: unit tests, visual screenshot verification, and Windows installer config`

---

## 4. Mandatory Quality & Visual Proof Gates (Definition of Done)

Before declaring the build complete, **ALL 5 GATES** must pass with real execution evidence:

1. **Typecheck Gate:** `npm run typecheck` passes with `0` errors across Main, Preload, Worker, Engine, and Renderer.
2. **Unit & Engine Test Gate:** `npm test` passes covering:
   - `voice-postprocess.ts` (`clean`, `prompt`, `raw`, silence hallucinations, vocabulary `Centar -> Centaur`)
   - `voice-models.ts` (catalog loading, custom model registration, confined deletion safety)
   - Pill anchor & display clamping geometry across all states (`hairline`, `micro`, `hover`, `recording`, `held`)
   - ASR worker round-trip with `setVoiceTestRunner` mock PCM16 audio buffer.
3. **Visual Screenshot Inspection Gate (Anti-Slop UI Check):**
   - Run an automated Electron screenshot harness (using Electron `webContents.capturePage()` in an offscreen/test mode) that saves real PNGs into `artifacts/screenshots/` (gitignored) for:
     - `pill-hairline.png`, `pill-hover.png`, `pill-recording.png`, `pill-held.png`
     - `settings-general.png`, `settings-models.png`, `settings-vocabulary.png`, `settings-shortcuts.png`, `settings-history.png`
   - An agent MUST view every generated PNG with `read_file` and verify:
     - Crisp Linear/macOS dark palette (`#0c0c0e` / `#111113` / `1px` hairlines), zero gradients/neon/clutter
     - Zero text truncation, zero overlapping buttons, clean custom dropdowns, proper layout alignment.
     - If anything looks rough or cramped, fix the CSS/JSX and re-capture before proceeding!
4. **Packaged Unpacked Smoke Test:**
   - Verify the packaged app (`win-unpacked\Centaur Voice.exe` or `electron .` against production `dist/`) launches cleanly without missing `asarUnpack` native module errors (`koffi` & `onnxruntime-node` load cleanly).
5. **Windows `.exe` NSIS Installer Deliverable:**
   - Package `Centaur-Voice-Setup-0.1.0.exe` via Windows `node.exe` + `electron-builder` into `out/package/Centaur-Voice-Setup-0.1.0.exe`.
   - Report the exact output path, byte size, and timestamp after packaging.

---

## 5. Local Server & RAM Hygiene

- Never stop, kill, or interfere with any other running processes or dev servers on the host machine.
- If starting a temporary Vite dev server during development, pick an unused high port `< 49152` (e.g., `127.0.0.1:5188`) and **stop it immediately** once verification finishes.
