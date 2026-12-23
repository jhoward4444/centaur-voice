# UI-DESIGN.md — Strict Anti-Slop Visual & Interaction Contract

> **CRITICAL FOR ALL UI & QA AGENTS:** The owner explicitly warned that AI-generated interfaces often look cheap, cluttered, or "AI-slop". Every pixel of **Centaur Voice** MUST follow this restrained **Linear / Raycast / macOS Dark Popover** specification. Any PR/commit violating the Forbidden List below fails QA automatically.

---

## 1. The Forbidden List (Zero Tolerance)

1. **NO gradients or neon glows:** No purple-to-blue gradients, no `box-shadow: 0 0 20px accent`, no glowing neon rings, no multi-color badges.
2. **NO "cards inside cards inside cards":** Settings pages must NOT wrap every toggle inside a thick-bordered rounded box inside another rounded box. Use clean **horizontal rows separated by `1px` hairlines** (`rgba(255,255,255,0.06)`), exactly like Linear Settings and macOS System Settings.
3. **NO decorative clutter or emojis:** Zero emojis anywhere in UI labels, headers, or empty states. Use crisp `14px`–`16px` `lucide-react` stroke icons (`strokeWidth={1.75}`) sparingly.
4. **NO oversized typography or bloated padding:** This is a precision desktop utility, not a marketing landing page. Never use `text-2xl` / `text-3xl` headers, giant `p-8` padding, or `rounded-3xl` panels inside Settings.
5. **NO browser default scrollbars or ugly native `<select>` white dropdowns on Windows:** Style dark custom scrollbars (`4px` thumb, `rgba(255,255,255,0.14)`) and use a clean dark custom popover dropdown (`CustomSelect`) so Windows never flashes an unstyled white Win32 `<option>` menu!
6. **NO focus outlines flashing bright blue:** Use subtle `focus-visible:ring-1 focus-visible:ring-white/25` keyboard rings only.

---

## 2. Exact Color Tokens (Matte Dark Neutral Palette)

Define these exact CSS variables in `src/renderer/styles/tokens.css`:

```css
:root {
  /* Surfaces */
  --cv-bg-sidebar: #0c0c0e;          /* Left navigation rail */
  --cv-bg-canvas: #111113;           /* Main settings right pane */
  --cv-bg-elevated: #18181b;         /* Inputs, dropdown triggers, buttons, hover rows */
  --cv-bg-control-hover: #222226;    /* Hovered button / dropdown option */
  --cv-bg-pill: rgba(15, 15, 18, 0.94); /* Floating pill matte obsidian fill */

  /* Borders (1px hairlines only) */
  --cv-border-subtle: rgba(255, 255, 255, 0.06);
  --cv-border-default: rgba(255, 255, 255, 0.10);
  --cv-border-strong: rgba(255, 255, 255, 0.18);

  /* Typography */
  --cv-text-primary: #f4f4f5;        /* Crisp off-white titles & values */
  --cv-text-secondary: #a1a1aa;      /* Row descriptions & inactive nav */
  --cv-text-muted: #71717a;          /* Metadata, byte counts, timestamps */

  /* Restrained Functional Accents (Status & Primary CTA only) */
  --cv-cta-bg: #f4f4f5;              /* Primary button background (clean off-white) */
  --cv-cta-fg: #09090b;              /* Primary button text (near-black) */
  --cv-cta-hover: #e4e4e7;
  --cv-status-ready: #10b981;        /* 6px dot: Ready / Clean mode */
  --cv-status-prompt: #38bdf8;       /* 6px dot: Prompt mode */
  --cv-status-recording: #ef4444;    /* 6px dot: Actively recording */
  --cv-status-warning: #f59e0b;      /* 6px dot: Missing model / warning */
}
```

### Typography Scale
- Font stack: `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', sans-serif`
- Monospace (shortcuts, timers, MB sizes): `'JetBrains Mono', 'Cascadia Code', ui-monospace, SFMono-Regular, monospace`
- `user-select: none` on chrome, nav items, labels, and buttons (`user-select: text` only on dictated history transcripts and inputs).
- Sizes:
  - Page section title: `14px` (`font-weight: 600`, `letter-spacing: -0.01em`, `--cv-text-primary`)
  - Setting row label & nav item: `12.5px` (`font-weight: 500`, `--cv-text-primary`)
  - Setting row subtitle / description: `11.5px` (`line-height: 1.4`, `--cv-text-secondary`)
  - Metadata / badges / shortcut keycaps: `11px` (`--cv-text-muted`)

---

## 3. Settings Window Wireframe (`720 × 480 px`, Fixed / Min `680 × 460`)

- Window chrome: Frameless custom titlebar (`height: 36px`, `-webkit-app-region: drag`) integrated seamlessly across the top of the two-column layout, with a clean close `×` button (`-webkit-app-region: no-drag`) at top-right on Windows (and traffic-light spacing on macOS if framed).

```text
┌──────────────────────┬───────────────────────────────────────────────────────────┐
│  [≡] Centaur Voice   │  Models                                               [×] │
│                      ├───────────────────────────────────────────────────────────┤
│  ● General           │  Active Model              [ Parakeet Unified        ▾ ]  │
│  ● Models        ◄   │  Used for all dictations. Switches instantaneously.       │
│  ● Vocabulary        │  ───────────────────────────────────────────────────────  │
│  ● Shortcuts         │  Acceleration     [ Auto ] [ GPU ] [ CPU ]   CPU · 8 thr  │
│  ● History           │  ───────────────────────────────────────────────────────  │
│                      │  AVAILABLE MODELS                                         │
│                      │                                                           │
│                      │  Parakeet Unified 0.6B  [Recommended] [INT4]       445 MB  │
│                      │  Fastest local English accuracy (~6% WER).      [Active]  │
│                      │  ───────────────────────────────────────────────────────  │
│                      │  Parakeet Ultra 0.6B  [25 Languages] [INT8]        730 MB  │
│                      │  Strong multilingual & technical jargon.      [Download]  │
│                      │  ───────────────────────────────────────────────────────  │
│                      │  Whisper Base (English)  [INT8]                   140 MB  │
│  ──────────────────  │  ████████████░░░░░░░░░░  54% · 76 / 140 MB      [Cancel]  │
│  ● Ready · Alt+Space │  ───────────────────────────────────────────────────────  │
│  Parakeet Unified    │  Models folder: ...\CentaurVoice\models  [Open] [+ Custom]│
└──────────────────────┴───────────────────────────────────────────────────────────┘
   176px Sidebar                        544px Scrollable Content Pane
```

### Key Component Primitives to Build Cleanly
1. **`SettingRow`:** Horizontal flex row (`padding: 11px 0`, `border-bottom: 1px solid var(--cv-border-subtle)`):
   - Left (`flex-1 pr-4`): `12.5px` medium label + optional `11.5px` muted 1-line description.
   - Right (`shrink-0`): Control (`Switch`, `CustomSelect`, `SegmentedControl`, or compact button).
2. **`Switch`:** Crisp `32 × 18 px` pill toggle (`#27272a` off → `#f4f4f5` on with `#09090b` `14px` thumb — clean monochrome contrast, not bright neon green!).
3. **`CustomSelect`:** Dark custom dropdown button (`height: 30px`, `min-width: 200px`, `background: var(--cv-bg-elevated)`, `border: 1px solid var(--cv-border-default)`, `border-radius: 6px`) opening a positioned dark floating menu (`#18181b`, `1px solid var(--cv-border-strong)`, subtle shadow `0 8px 24px rgba(0,0,0,0.45)`) with a checkmark next to the active item.
4. **`KeycapBadge`:** Monospace `11px` pill (`padding: 2px 6px`, `background: #18181b`, `border: 1px solid rgba(255,255,255,0.12)`, `border-radius: 4px`).

---

## 4. Floating Pill Pixel Specification

Every state renders centered at the bottom of its transparent `BrowserWindow` so transitions feel fluid and anchored:

| State | Visual Pill Box | BrowserWindow Bounds | Contents |
|---|---|---|---|
| **Idle (`hairline`)** | **`48 × 8 px`** | `96 × 28 px` | Matte dark `#0f0f12` capsule, `1px solid rgba(255,255,255,0.22)` hairline. Zero text, zero clutter. |
| **Idle (`micro`)** | **`56 × 18 px`** | `96 × 32 px` | `5px` mode status dot + subtle 3-bar static glyph. |
| **Hover Expanded** | **`136 × 32 px`** | `164 × 60 px` *(room for hover tooltip)* | `[ ● Mode ]` · `[ 🎙 Record ]` · `[ ⚙ ]` — crisp `24px` circular hit buttons inside `32px` capsule. |
| **Recording** | **`196 × 36 px`** | `212 × 48 px` | `[ ● red ]` · `12-bar monochrome white waveform` · `0:04` · `[ × ]` |
| **Transcribing** | **`164 × 34 px`** | `180 × 46 px` | `[ spinner ]` · `Transcribing…` (`11.5px` `#e4e4e7`) |
| **Held / Error Card** | **`268 × 124 px`** | `284 × 136 px` | `rounded-xl` (`12px` radius) dark popover (`#111113`, `1px solid rgba(255,255,255,0.14)`): 3-line scrollable text + bottom bar (`Paste`, `Copy`, `Dismiss` or `Retry`, `Reset`, `Dismiss`). |

---

## 5. Distinct App & Tray Icon Specification

Because the owner runs **Centaur** alongside **Centaur Voice**, the two tray icons **must be visually distinct at 16×16 px**:
- Generate crisp PNG + `.ico` (Windows) + `Template.png` (macOS Menu Bar) icons in `build/` & `assets/`:
  - **Design:** Rounded dark obsidian squircle (`#111113` with subtle `#27272a` border) containing **3 clean vertical white equalizer/voice waveform bars** (short–tall–medium, crisp pixel-aligned geometry so it is unmistakable at `16×16` and `32×32` in the Windows tray).
  - While **actively recording**, dynamically swap the tray icon variant to show a crisp coral-red recording badge dot (`tray-recording.png`), reverting to normal on idle!
