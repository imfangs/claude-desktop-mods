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

- **Multi-shortcut strict priority triage + latest-query reading anchor (default ``⌥` ``, up to 3 active shortcuts)**: Press any bound shortcut (or click `⚡ 下一条`) to cycle active sessions strictly in **`Failed → Waiting → Unread → Running → Background`** order with 5-minute round-robin memory (no premature snap-back, instant preemption on state transitions, and collapsed parent child-rollup dots ignored). Click `+` in the Mac app to bind up to **3 simultaneous shortcuts** mixing combos, solo left/right modifier taps, or double-tap modifiers. Jumping into `waiting` / `unread` sessions anchors your **latest user query** at the top of the viewport with a **2.6s float + status tint + sweep** animation (plus anti-auto-scroll settle guard; configurable to `latest-reply`).
- **Sticky top status summary bar + hover session popover**: Appears at the top of the sidebar only when active sessions exist (`⚡ Next` plus `Failed → Waiting → Running → Background → Unread` pills), with hover popovers listing matching sessions & projects and one-click jump.
- **Zero-overlap `在看` / elapsed timer / last-active tags**: Clean single-border focus frame on the currently viewed session, elapsed timers (`45s`, `3m`, `18m!`) and last-active age tags dynamically offset `6px` clear of any native right-side status dots or nested-session count pills, auto-fading on hover.
- **Customizable look**: 4 palettes (`Classic`, `Warm Claude`, `Vivid`, `Soft pastel`), 4 row styles (`tint-bar`, `tint`, `bar`, `outline`), 3 intensity levels, plus custom colors & softer brightness for focused/background rows.

<p align="center">
  <img src="docs/palettes-styles.png" alt="4 status color palettes and 4 row highlight styles" width="700">
</p>

### 2. Enhanced Search & Message History Timeline ([Smart Search](mods/smart-search))

Takes over native **`⌘K`** (plus **`⌥K`** / **`⌥H`**) for fast recall across long histories and scheduled tasks:

- **Real backend time windows + incremental caching**: Pushes `sinceMs` directly to Claude's search backend (`1d / 2d / 3d / 7d / 30d / All`);
- **Clean user-only scope**: Filters out AI response & tool noise by default, alongside `All messages`, `Title & project`, and Scheduled Tasks filters;
- **Cross-session Message History timeline (`⌥H`)**: Reverse-chronological stream of your sent prompts with project filters, copy, and highlight-on-jump.

### 3. Recent Sessions, Project Header Tag, Message Minimap & Tab Localization

- **[Recent Sessions](mods/recent-sessions) (`⌥R`)**: Codex-style flat chronological sidebar view (`Today / 3d / 7d / All`) backed by real React Fiber activity timestamps and Color Tabs project pills.
- **[Session Project Tag](mods/session-project-tag)**: Shows a colored project tag before the session title in the header bar with a one-click sidebar locate flash.
- **[User Message Minimap](mods/user-message-minimap) (`⌥M`)**: Edge-dockable minimap rail & outline drawer for your own sent messages with drag-to-snap, hover preview, and amber/indigo themes.
- **[Tab 汉化](mods/tab-zh-cn)**: Crash-proof in-place leaf text Chinese localization for tabs & sidebar chrome (conversation prose, code, terminal, and project/session names excluded).

### 4. Bubble-Style Topic Workspace ([Topic Board](mods/topic-board))

Adds a native-feeling **`Topics`** button at the top of the sidebar (default shortcut `⌥T`) that opens a full-page Topic focus board right inside Claude Desktop:

- **Upper area · Proportional Bubble Treemap (or Bento Grid)**: 9 soft semantic nature palettes (`Work`, `Creation`, `Tools`, `Exploration`, `Learning`, `Expression`, `Relationship`, `Care`, `Mixed`). Tile area scales smoothly with your attention weight and assigned session count; create, edit, adjust weight (`−`/`+`), or delete Topics anytime, with live status badges per Topic.
- **Lower area · Unassigned Sessions Pool + Two-Way Drag & Drop**: Lists every unassigned sidebar session with instant search and `All / Active` filtering. Drag sessions into any Topic, between Topics, or back out to the unassigned pool — or use the quick `+` button. Clicking any sidebar session or triggering a triage jump automatically closes the board with zero Esc lock-in.
- **Surface styles**: `Auto`, `Herbarium` (warm light paper), or `Night` (deep slate).

### 5. Colored Project Blocks ([Color Tabs](mods/color-tabs))

Turns each project section, Recents block, and scheduled routines group into an Arc-style colored block:

- Pick from **2,000+ Lucide icons** and workspace colors right inside Claude;
- Limit visible rows per block with an expandable "Show more";
- Status-synced running/completed marks and 8 block-level running animations (`orbit`, `pulse`, `shimmer`, `breathe`, `bar`, `spinner`, `sparks`, `dot`).

### 6. Live Animated Preview in the Mac App

Expand **Session Status Glow**, **Color Tabs**, or **Topic Board** settings to preview effects at 60 fps across light/dark surfaces before clicking **Apply**.

<p align="center">
  <img src="docs/app-live-preview.png" alt="Menu bar app with live animated preview card and no-restart hot reload bar" width="720">
</p>

### 7. Runtime v3 Incremental Hot Reload + Live Telemetry

- **Hot reload**: Supports both full and **single-mod incremental hot reload** straight into the running Claude window without interrupting active sessions or background tasks.
  - **CSP-safe & asset-cached**: Large static JSON assets prime once via lock-step `copy()` chunks + `JSON.parse` into `window.__cdmAssets` (zero `eval`).
  - **Clipboard-safe, focus-locked & auto-persisted**: Snapshots/restores `NSPasteboard.general`, guards `CFEqual(focusedWindow, devTools)`, and persists into `Preferences` when Claude quits naturally.
- **Closed-loop CLI (`dev_loop.py`)**:

```bash
python3 dev_loop.py all [mod-id]    # Hot-reload (all or single mod) and verify live DOM/Fiber state
python3 dev_loop.py reload [mod-id] # Hot-reload only
python3 dev_loop.py verify          # Read current live DOM/state JSON only
python3 dev_loop.py stats           # Report host RSS + Runtime v3 per-mod CPU/DOM/CSS/storage stats
```

### 8. Automatic `Claude` & `Claude-3p` Support

Automatically detects whether your active Claude Desktop profile is standard `Claude` (`~/Library/Application Support/Claude`, `https://claude.ai`) or custom-3p `Claude-3p` (`~/Library/Application Support/Claude-3p`, `app://localhost`).

---

## Mods (8 Built-in)

| Mod | Default Shortcut | What it does | Preview |
| --- | --- | --- | --- |
| [Session Status Glow](mods/session-status-glow) | ``⌥` `` (up to 3) | Per-session 6-state color coding, strict priority multi-shortcut triage with latest-query anchor, sticky summary bar + hover popover, dynamic zero-overlap badges & animations. | <img src="mods/session-status-glow/preview.png" alt="Session Status Glow preview" width="180"> |
| [Smart Search](mods/smart-search) | `⌘K` / `⌥K`, `⌥H` | Backend time-window search (`1d–30d/All`), user-only mode, Scheduled Tasks search, and cross-session Message History timeline. | Instant modal |
| [Recent Sessions](mods/recent-sessions) | `⌥R` | Codex-style flat recent chats timeline (`Today / 3d / 7d / All`) with colored project pills and relative times. | Inline sidebar view |
| [Session Project Tag](mods/session-project-tag) | — | Colored project tag pill before the session title in the header bar with quick sidebar locate flash. | Header bar pill |
| [User Message Minimap](mods/user-message-minimap) | `⌥M` | Dockable edge minimap rail & outline drawer for your sent messages with hover previews and jump. | Edge rail / drawer |
| [Topic Board](mods/topic-board) | `⌥T` | Bubble-style full-page Topic focus board inside Claude Desktop with proportional treemap tiles, unassigned session pool, and two-way drag-and-drop. | Live preview in app |
| [Color Tabs](mods/color-tabs) | — | Turns each project, Recents, and routines group into a colored block with Lucide icons, row limits, and running animations. | <img src="mods/color-tabs/preview.png" alt="Color Tabs in Claude's sidebar" width="180"> |
| [Tab 汉化](mods/tab-zh-cn) | — | Crash-proof in-place Chinese localization for tabs and sidebar chrome, isolating prose, code, and names. | In-place UI labels |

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

- Built upon [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods), with major contributions from [@hangvlog](https://github.com/hangvlog) (`Smart Search`, `Recent Sessions`, `Session Project Tag`, `User Message Minimap`, `Tab 汉化`, and Runtime v3 telemetry).
- MIT License. Lucide icons are under the ISC license — see [`mods/color-tabs/LUCIDE-LICENSE`](mods/color-tabs/LUCIDE-LICENSE).
