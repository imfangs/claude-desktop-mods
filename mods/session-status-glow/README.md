# Session Status Glow

Color-codes each individual session row in Claude's Code sidebar by live status — including idle sessions that still have a background command or loop running — with a sticky top status summary bar, one-click jump, elapsed duration timers, and moving-light / shimmer / pulse / breathing / loading-bar / sparks animations.

<p align="center">
  <img src="preview.png" alt="Session Status Glow in Claude's sidebar" width="360">
</p>

<p align="center">
  <img src="../../docs/animations-demo.gif" alt="6 animation styles preview" width="640">
</p>

## Features

- **6 live states**
  - **Running** — actively working turn (`orbit` moving light by default)
  - **Background** — idle turn with a background command / task / loop still running (reads `hasBackgroundActivity` / `hasBackgroundWork` / `wakesSoon` from Claude's React session state; purple with gentle breathing + breathing dot by default)
  - **Waiting (needs input / approval)** — amber highlight with optional gentle pulse
  - **Unread (finished)** — green highlight
  - **Failed / Error** — red highlight
  - **Idle** — untouched
- **Priority inbox triage shortcut + reading-anchor float highlight**
  - Press ``⌥` `` (forward) / ``⌥⇧` `` (back) — or bind up to **3 simultaneous shortcuts** in the Mac app (combos, solo left/right modifier taps, or double-tap modifiers) — or click `⚡ 下一条` in the sticky summary bar, to cycle through active sessions strictly in **`Failed → Waiting → Unread → Running → Background`** order with 5-minute round-robin memory and instant state-change preemption.
  - Automatically locates where to start reading: by default (`latest-query`), jumps straight to your **latest user query** at the top of the viewport for `waiting` and `unread` sessions (and for `failed` when the error sits on the same screen) so you immediately recall the context and read straight down into Claude's reply without scrolling back up; can be switched to `latest-reply` in settings. Also re-settles against Claude's post-switch auto-scroll-to-bottom unless you manually scroll.
  - Gently lifts the target block (`translateY(-5px)`) with a status-tinted background wash and shimmer sweep, accompanied by a compact top HUD toast.
- **Sticky top status summary bar + hover popover & one-click jump**
  - Appears at the top of the sidebar only when active sessions exist (`等你` / `出错` / `运行` / `后台` / `未读`).
  - Hovering any status pill (e.g. `运行`) or `⚡ 下一条` opens a live-updating floating popover listing the matching sessions with their project color badge, custom group / git branch (when present), elapsed duration & stale alert; clicking any item jumps directly to that session.
  - Clicking a pill cycles through every session in that state, auto-expands collapsed groups or Color Tabs' "Show more", smoothly scrolls, flashes a highlight ring, and jumps directly to the session.
- **Dynamic zero-overlap `在看`, elapsed timer & last-active badges**
  - Renders a clean single-border focus frame + `在看` badge on the currently viewed session, persists state entry timestamps in `localStorage` across hot reloads, and displays compact monospace durations (`45s`, `3m`, `18m`) or last-active age tags.
  - Dynamically measures any visible native trailing controls (status dots, nested child-count pills like `8`, PR icons) to keep a clean `6px` gap with zero overlap, and auto-hides on row hover so native controls stay clear.
  - Highlights long-running `running` / `background` timers (e.g. `18m!`) once they exceed your configured threshold.
- **Live preview in the Mac app**
  - Preview all 6 states, summary pills, timers, animations, palettes, intensities and light/dark sidebar backgrounds directly inside **Claude Desktop Mods** before applying.

## Settings

| Setting | Description | Default |
|---|---|---|
| Running animation | `orbit` (流光环绕), `shimmer` (光带扫过), `pulse` (脉冲光晕), `breathe` (呼吸底色), `bar` (底部流光条), `sparks` (星火微粒), `none` | `orbit` |
| Background command animation | `breathe` (柔和呼吸), `pulse` (缓慢脉冲), `bar` (底部细流光), `shimmer` (光带扫过), `orbit` (流光环绕), `none` | `breathe` |
| Next inbox session shortcuts | Up to 3 simultaneous shortcuts (1 active by default; add up to 2 more). Supports combos, solo modifier tap, or double-tap modifier | ``⌥` `` |
| Reading anchor when jumping | `latest-query` (最新提问，推荐) or `latest-reply` (最新回复/确认卡) | `latest-query` |
| Row highlight style | `tint-bar`, `tint`, `bar`, `outline` | `tint-bar` |
| Status color palette | `traffic`, `claude`, `neon`, `soft` | `traffic` |
| Color intensity | `subtle`, `medium`, `vivid` | `medium` |
| Top status summary bar | Sticky status count pills with one-click jump | On |
| Show elapsed timer | Compact duration badge on running, background and waiting sessions | On |
| Long-running alert threshold | Stale timer highlight threshold (`0`, `5`, `10`, `15`, `30`, `60` min) | `15` min |
| Pulse sessions waiting for you | Gentle pulsing border on waiting sessions | On |
| Tint session title text | Blends session title text toward its status color | On |

## Troubleshooting DOM / Fiber state

Open DevTools (**⌥⌘I**) and run `__cdmStatusDebug()` in the Console to inspect each sidebar row's detected `state`, elapsed time (`sinceMs`), React `bg` flags (`hasBackgroundActivity`, `hasBackgroundWork`, `wakesSoon`), and raw status dot attributes.
