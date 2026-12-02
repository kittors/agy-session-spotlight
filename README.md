# Session Spotlight (`agy-session-spotlight`)

<p align="left">
  <a href="https://github.com/kittors/agy-session-spotlight/actions/workflows/ci.yml"><img src="https://github.com/kittors/agy-session-spotlight/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/kittors/agy-session-spotlight/releases"><img src="https://img.shields.io/github/v/release/kittors/agy-session-spotlight" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/dependencies-0-brightgreen.svg" alt="Zero Dependencies" />
</p>

**English** | [简体中文](./README_ZH.md)

A lightweight, zero-dependency Antigravity 2.0 plugin that makes **running conversations immediately stand out** in the sidebar and shows **token usage, cache hit rate, estimated cost, average throughput, and task duration on hover** — designed to match Antigravity's native light and dark UI.

## Preview

| Light Mode · Active Highlight & Hover Telemetry Card | Dark Mode · Background Task (`>_`) & Sidecar Controls |
| :---: | :---: |
| ![Light mode sidebar highlight and hover telemetry card](./docs/images/preview-light-hover.png) | ![Dark mode background task highlight and sidecar settings](./docs/images/preview-dark.png) |

## Features

- **Native-Matched Sidebar Highlighting & Three-State Semantics**
  - Uses Antigravity's native CSS custom properties (`--background`, `--sidebar`, `--popover`, `--border`, `--primary`, `--muted-foreground`) and resolves the true opaque sidebar base color so light/dark themes and hover action bars blend seamlessly without text bleed-through.
  - Three subtle, high-clarity highlight presets: **Accent Bar** (default), **Aurora**, and **Minimal Pill**.
  - Clear three-color lifecycle: **Brand Blue** (running / background tasks with live `05:13` timer), **Amber** (waiting for input/confirmation with paused timer), and **Emerald Green** (just-finished conversations showing `✓ 02:14` until opened, automatically muting native relative age to prevent double timestamps).
- **Collapsible Active Session Dock (One-Click Jump)**
  - Mounts cleanly above the native Projects list with matching `32px` nav alignment, `15px` crisp SVG icon, smooth Grid expand/collapse motion, and minimal native rows (`6px` status dot + plain tabular timer + subtle `1px` tree guide).
  - Aggregates all active and newly completed conversations across collapsed/scrolled projects (sorted **Waiting → Running → Completed**), jumps without full page reload on click, shows a quick-jump popover when hovered while collapsed, and hides automatically when idle.
- **Hover Telemetry & Duration Card**
  - Hover over any running, waiting, or finished conversation to inspect a native-styled 2×2 telemetry card aligned with `agy-powertools` metrics:
    - **Total Tokens** (with new input / output breakdown)
    - **Cache Hit Rate** (with cached read tokens)
    - **Estimated Cost** (USD reference pricing; automatically reuses local `agy-powertools/pricing.json` if present)
    - **Average Throughput** (`tok/s` with average TTFT)
  - Displays a compact inline duration line below the grid (`Elapsed …` ticking every second for active tasks; `Paused …` for waiting; `Last turn …` for completed conversations).
- **Accurate Active-State Tracking**
  - Combines the official local `ConversationService` API with incremental byte-offset `transcript.jsonl` parsing (millisecond updates even on multi-megabyte session logs).
  - Recognizes primary running turns (2×2 dot spinner), **waiting-for-background-task** sessions (`>_` terminal indicator / `1 task running`), **subagents** (including automatic receipt cleanup and subagent transcript verification on errors/restarts), and **waiting-for-input / confirmation** sessions (`ask_question` & approval prompts — pauses the timer and deducts idle wait time upon resume), while excluding persistent `IsDaemon: true` dev servers and recurring crons.
- **Plays Nicely with `agy-powertools`**
  - All injected DOM nodes are isolated with `data-agy-ext-root="agy-session-spotlight"`.
  - Synchronously suppresses competing overlapping tooltips and hover cards on native sidebar rows while leaving `agy-powertools`'s own groups and button tooltips intact; zero modifications to Antigravity app binaries (never triggers update-restart dialogs).
- **Dual-Mode Architecture (+ Pure CSS Fallback)**
  1. **Official Sidecar Auxiliary Panel**: Always available in Antigravity's auxiliary pane with live session grouping, one-click conversation switching, and instant appearance controls.
  2. **Native Sidebar Sync (Optional)**: Automatically enhances the left native sidebar when the desktop client has `DevToolsActivePort` enabled; silently falls back to Sidecar-only mode otherwise without touching app shortcuts.
  3. **Zero-Injection CSS Preset**: Ships [`styles/powertools-custom.css`](./styles/powertools-custom.css) for users who prefer pure Custom CSS highlighting.

## Requirements

- **Antigravity 2.0**
- **Node.js `>= 20.0.0`** (Node `>= 22.5` is recommended for built-in `node:sqlite` throughput/TTFT metrics; older Node versions gracefully fall back to `transcript.jsonl` token & cost estimation).

## Installation

### Option 1: Antigravity CLI (Recommended)

```bash
agy plugin install https://github.com/kittors/agy-session-spotlight
```

### Option 2: macOS / Linux Script

Download and extract the latest archive from [Releases](https://github.com/kittors/agy-session-spotlight/releases) (or clone this repository), then run:

```bash
# Copy install to ~/.gemini/config/plugins/agy-session-spotlight
./install.sh

# Or symlink install for local development
./install.sh --link
```

### Option 3: Windows (PowerShell)

```powershell
# Copy install to %USERPROFILE%\.gemini\config\plugins\agy-session-spotlight
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1

# Or symlink install
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Link
```

Antigravity automatically discovers plugins placed under `~/.gemini/config/plugins/` — no manual `config.json` edits or client restarts are required. You can enable or disable **Session Spotlight** anytime from **Customizations**.

### Uninstall

```bash
# macOS / Linux (add --keep-settings to preserve preferences)
./uninstall.sh
```

```powershell
# Windows (add -KeepSettings to preserve preferences)
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

## Local Interactive Preview & Development

Preview both the simulated native Antigravity sidebar and the official Sidecar auxiliary panel locally in your browser:

```bash
npm run preview
# Open http://127.0.0.1:4177
```

Run manifest validation, syntax checks, and unit tests:

```bash
npm run check
npm test
```

Build clean release archives (`.zip`, `.tar.gz`, and `SHA256SUMS.txt` under `dist/`):

```bash
npm run package
```

## Project Structure

```text
agy-session-spotlight/
├── plugin.json                     # Antigravity plugin manifest
├── assets/logo.svg                 # Dual-theme plugin icon
├── sidecars/spotlight/
│   ├── sidecar.json                # Official Sidecar AUX_PANE manifest
│   └── main.mjs                    # Sidecar runtime entrypoint
├── lib/
│   ├── format.mjs                  # Duration and clock formatting helpers
│   ├── settings.mjs                # Atomic persistent settings store
│   ├── telemetry.mjs               # SQLite + transcript telemetry & cost reader
│   ├── session-tracker.mjs         # ConversationService + incremental log tracker
│   ├── panel-ui.mjs                # Official Sidecar auxiliary panel UI
│   ├── native-sidebar-enhancer.js  # Native sidebar highlight & hover telemetry card
│   └── native-bridge.mjs           # Optional local window sync bridge
├── styles/
│   └── powertools-custom.css       # Pure CSS fallback for Powertools Custom CSS
├── scripts/
│   ├── dev-preview.mjs             # Local 3-column Antigravity UI preview sandbox
│   ├── verify-release.mjs          # Manifest, version sync, and syntax verifier
│   └── package-release.mjs         # Clean archive + SHA-256 checksum packager
├── test/                           # Zero-dependency Node.js test suite
├── install.sh / uninstall.sh       # macOS / Linux installer scripts
└── install.ps1 / uninstall.ps1     # Windows PowerShell installer scripts
```

## License

[MIT](./LICENSE)
