# Claude Desktop Mods

[中文](README.md) | **English**

A modular sidebar customization framework and macOS menu bar app for **Claude Desktop**, featuring **per-session status colors & animations, background-command detection, a sticky status summary bar with one-click jump, live in-app previews, and hot reload without restarting Claude**. `Claude.app` itself is never modified.

<p align="center">
  <img src="docs/sidebar-showcase.png" alt="Dark and light sidebar showcase with 6 session states, sticky summary bar, and elapsed timers" width="760">
</p>

> **Unofficial.** Not made, supported, or endorsed by Anthropic. CDM runs through Claude's
> own Developer Mode and DevTools; the Claude app and your conversations stay untouched.

---

## Highlights

### 1. Per-Session Status Colors & Animations ([Session Status Glow](mods/session-status-glow))

Color-codes every individual session row in Claude's Code sidebar across **6 live states** so you can triage a dozen concurrent sessions at a glance:

<p align="center">
  <img src="docs/animations-demo.gif" alt="Animated showcase of 6 motion styles: orbit, shimmer, pulse, breathe, loading bar, sparks" width="680">
</p>

| State | Default Color | Visual & Motion | Detection |
| --- | --- | --- | --- |
| **Running** | Sky Blue `#38BDF8` | Moving light (`orbit`), shimmer, pulsing border, breathing color, loading bar, sparks, or static | `.df-tab-dot-running`, `data-attention`, status labels |
| **Background Command** | Violet `#A855F7` | Independent soft breathing + subtle breathing dot (separates background shell tasks from idle) | Read-only React Fiber scan (`hasBackgroundActivity`, `hasBackgroundWork`, `wakesSoon`, `loops`) |
| **Waiting (Needs You)** | Amber `#F59E0B` | Optional gentle pulsing border so permission cards & questions stand out | `data-attention="waiting"`, `aria-label`, warning dot |
| **Unread (Finished)** | Green `#22C55E` | Soft tint / left accent bar | `data-attention="unread"`, unread dot |
| **Failed / Error** | Red `#EF4444` | Red accent bar + soft red tint | Error class & indicator markers |
| **Idle** | Untouched | Clean native look | Default |

- **Priority inbox shortcut + reading-anchor float highlight (default ``⌥` ``, customizable key recorder)**: Press the shortcut (or click `⚡ 下一条` in the top bar) to cycle through active sessions in **`Failed → Waiting → Unread → Running → Background`** order. Click the shortcut field in **Claude Desktop Mods** to record any custom modifier+key combo, a **solo modifier tap** (e.g. Left `⌥`, ignoring combos/drags/holds), or a **double-tap modifier** (e.g. 2× Left `⌥`). Upon switching, it auto-expands collapsed groups and scrolls directly to where you should look — error card for failed, approval/question card for waiting, the start of the final assistant reply for unread, or the latest progress row for running/background — lifting the target block with a smooth **float + status color wash + light sweep** animation and a compact HUD toast.
- **Sticky top status summary bar + one-click jump**: Appears at the top of the sidebar only when active sessions exist (`⚡ Next` plus `Failed → Waiting → Running → Background → Unread` pills). Click any pill to cycle through matching sessions and auto-expand collapsed sections or Color Tabs' "Show more".
- **Elapsed duration badge + stale alert**: Compact monospace timer chip (`45s`, `3m`, `18m`) on running, background, and waiting rows, positioned cleanly to the left of Claude's native status dot with zero overlap. Entry timestamps persist in `localStorage` across hot reloads, auto-fade on row hover so native controls stay clear, and highlight amber (`18m!`) once a running/background session exceeds your configured threshold (default `15 min`).
- **Customizable look**: 4 palettes (`Classic`, `Warm Claude`, `Vivid`, `Soft pastel`), 4 row styles (`tint-bar`, `tint`, `bar`, `outline`), and 3 intensity levels.

<p align="center">
  <img src="docs/palettes-styles.png" alt="4 status color palettes and 4 row highlight styles" width="700">
</p>

### 2. Bubble-Style Topic Workspace ([Topic Board](mods/topic-board))

Adds a native-feeling **`Topics`** button at the top of the sidebar (default shortcut `⌥T`) that opens a full-page Topic focus board right inside Claude Desktop:

- **Upper area · Proportional Bubble Treemap (or Bento Grid)**: 9 soft semantic nature palettes (`Work`, `Creation`, `Tools`, `Exploration`, `Learning`, `Expression`, `Relationship`, `Care`, `Mixed`). Tile area scales smoothly with your attention weight and assigned session count; create, edit, adjust weight (`−`/`+`), or delete Topics anytime, with live status badges per Topic.
- **Lower area · Unassigned Sessions Pool + Two-Way Drag & Drop**: Lists every unassigned sidebar session with instant search and `All / Active` filtering. Drag sessions into any Topic, between Topics, or back out to the unassigned pool — or use the quick `+` button. Click any session to jump straight to it.
- **Surface styles**: `Auto`, `Herbarium` (warm light paper), or `Night` (deep slate).

### 3. Colored Project Blocks ([Color Tabs](mods/color-tabs))

Turns each project section and scheduled routines group into an Arc-style colored block:

- Pick from **2,000+ Lucide icons** and custom colors per project right inside Claude;
- Limit visible rows per block with an expandable "Show more";
- Choose from 8 block-level running animations (`orbit`, `pulse`, `shimmer`, `breathe`, `bar`, `spinner`, `sparks`, `dot`) or `none` when pairing with per-session animations.

### 3. Live Animated Preview in the Mac App

Expand **Session Status Glow** or **Color Tabs** settings to preview all 6 session states, summary pills, elapsed/stale timers, animations, palettes, and light/dark sidebar backgrounds at 60 fps before clicking **Apply**.

<p align="center">
  <img src="docs/app-live-preview.png" alt="Menu bar app with live animated preview card and no-restart hot reload bar" width="720">
</p>

### 4. Hot Reload Without Restarting Claude + Closed-Loop Verification

- **Hot reload**: Click **Hot reload** in the bottom bar, Settings, or menu bar to rebuild and inject updated mod code straight into the running Claude window without killing active sessions or background tasks.
  - **CSP-safe & fast**: Large static JSON assets (such as Lucide icons) are primed once via lock-step `copy()` chunks + `JSON.parse` into `window.__cdmAssets` (zero `eval`, never trips page `unsafe-eval` CSP). Subsequent reloads inject only the compact ~68 KB JS bundle directly at DevTools Console top level.
  - **Clipboard-safe & focus-locked**: Snapshots and restores `NSPasteboard.general` around every reload and strictly verifies `CFEqual(focusedWindow, devTools)` before sending keystrokes.
  - **Auto-persist on quit**: When you eventually quit Claude Desktop naturally, the menu bar app silently runs `install.py --write-only` so your next cold launch loads the latest bundle automatically.
- **Closed-loop CLI (`dev_loop.py`)**: Trigger hot reload and read live sidebar DOM & React state back as JSON from Terminal:

```bash
python3 dev_loop.py all      # Hot-reload and verify live DOM/Fiber state
python3 dev_loop.py reload   # Hot-reload only
python3 dev_loop.py verify   # Read current live DOM/state JSON only
```

### 5. Automatic `Claude` & `Claude-3p` Support

Automatically detects whether your active Claude Desktop profile is standard `Claude` (`~/Library/Application Support/Claude`, `https://claude.ai`) or custom-3p `Claude-3p` (`~/Library/Application Support/Claude-3p`, `app://localhost`).

---

## Mods

| Mod | What it does | Preview |
| --- | --- | --- |
| [Session Status Glow](mods/session-status-glow) | Per-session 6-state color coding (including background commands), priority inbox shortcut with float highlight, sticky summary bar, elapsed timers & animations. | <img src="mods/session-status-glow/preview.png" alt="Session Status Glow preview" width="200"> |
| [Topic Board](mods/topic-board) | Bubble-style full-page Topic focus board inside Claude Desktop with proportional treemap tiles, unassigned session pool, and two-way drag-and-drop. | Live preview in app |
| [Color Tabs](mods/color-tabs) | Turns each project in the sidebar into a colored block with its own Lucide icon, row limit, and optional running animation. | <img src="mods/color-tabs/preview.png" alt="Color Tabs in Claude's sidebar" width="200"> |

Want to build your own mod? See [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Requirements

- macOS 14 or later, with the Claude desktop app (standard `Claude` or `Claude-3p`)
- Python 3 and git
- Xcode command line tools: `xcode-select --install`

## Install

**1. Clone and build the menu bar app**

```bash
git clone https://github.com/imfangs/claude-desktop-mods ~/Documents/GitHub/claude-desktop-mods
python3 ~/Documents/GitHub/claude-desktop-mods/app/build.py
open ~/Applications/"Claude Desktop Mods.app"
```

**2. Allow Accessibility**

Open **System Settings → Privacy & Security → Accessibility** and enable **Claude Desktop Mods** so it can drive DevTools shortcuts for you.

<p align="center">
  <img src="docs/app-permission.png" alt="Accessibility permission prompt" width="400">
</p>

**3. Enable mods & complete one-time setup**

Enable your mods under **Catalog** / **Installed**, tune your look with the live preview, and click **Restart Claude** once to enable Developer Mode and save the initial snippet. After that, settings (**Apply**) and code/mod changes (**Hot reload**) apply without restarting Claude. Turn on **Open at login** in **Settings** so the app stays ready in the menu bar.

<p align="center">
  <img src="docs/app-catalog.png" alt="The Catalog page" width="400">
  &nbsp;
  <img src="docs/app-settings.png" alt="The Settings page" width="400">
</p>

---

## How it works

1. **Developer Mode**: Turns on Claude's built-in Developer Mode (`developer_settings.json`), the same setting as `Help → Enable Developer Mode…`.
2. **DevTools snippet**: `install.py` bundles `runtime/runtime.js` and enabled mods into a `cdm` snippet in `Preferences` (backing up `Preferences` to `Preferences.cdm-backup` first).
3. **Auto-run on launch & reload**: Watches Claude launches and `main.log` page loads, briefly opens DevTools tucked off-screen to run `!cdm`, then closes it.
4. **No-restart updates**: Setting changes call `__cdm.configure(…)` live; code or toggle changes use **Hot reload** and silently persist when Claude quits.

## Without the app

```bash
python3 install.py
```

Quit Claude (`⌘Q`) when prompted; the script writes the snippet and reopens Claude. After launch, click in the sidebar and press **⌥⌘I → ⌘P → `!cdm` → Enter**.

## Uninstall

1. Click **Settings → Uninstall…** in the app (or run `python3 uninstall.py` and delete `~/Applications/Claude Desktop Mods.app`).
2. Remove **Claude Desktop Mods** from **System Settings → Privacy & Security → Accessibility**.
3. Optionally delete the local repository folder.

Uninstalling only removes the `cdm` snippet and backup file, restoring Developer Mode to its original state.

## Troubleshooting

- **Accessibility stays "Not allowed"**: Remove `Claude Desktop Mods` with `−` in System Settings, re-add `~/Applications/Claude Desktop Mods.app` with `+`, then click **Relaunch**.
- **Menu bar icon hidden**: Hold `⌘` and drag icons clear of the notch, or hide unused items in System Settings → Menu Bar.
- **A session state isn't detected after a Claude update**: Open DevTools Console (**⌥⌘I**) and run `__cdmStatusDebug()`, or run `python3 dev_loop.py verify` from Terminal to inspect detected states, timers, React background flags, and raw dot markup.
- **Mods disappear after a page reload**: Click **Hot reload mods (no restart)** or **Run saved snippet** in the menu bar.

## Credits & License

- Built upon [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods).
- MIT License. Lucide icons are under the ISC license — see [`mods/color-tabs/LUCIDE-LICENSE`](mods/color-tabs/LUCIDE-LICENSE).
