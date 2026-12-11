# Session Status Glow

Color-codes each individual session row in Claude's Code sidebar by live status — including idle sessions that still have a background command or loop running — with moving-light, shimmer, pulse, breathing, loading-bar or sparks animations.

## Statuses

- **Running** — actively working turn (`orbit` moving light by default)
- **Background** — idle turn with a background command / task / loop still running (reads `hasBackgroundActivity` / `hasBackgroundWork` / `wakesSoon` from Claude's React session state; purple with gentle breathing + breathing dot by default)
- **Waiting (needs input / approval)** — amber highlight with optional gentle pulse
- **Unread (finished)** — green highlight
- **Failed / Error** — red highlight
- **Idle** — untouched

## Settings

| Setting | Description | Default |
|---|---|---|
| Running animation | `orbit` (流光环绕), `shimmer` (光带扫过), `pulse` (脉冲光晕), `breathe` (呼吸底色), `bar` (底部流光条), `sparks` (星火微粒), `none` | `orbit` |
| Background command animation | `breathe` (柔和呼吸), `pulse` (缓慢脉冲), `bar` (底部细流光), `shimmer` (光带扫过), `orbit` (流光环绕), `none` | `breathe` |
| Row highlight style | `tint-bar`, `tint`, `bar`, `outline` | `tint-bar` |
| Status color palette | `traffic`, `claude`, `neon`, `soft` | `traffic` |
| Color intensity | `subtle`, `medium`, `vivid` | `medium` |
| Pulse sessions waiting for you | Gentle pulsing border on waiting sessions | On |
| Tint session title text | Blends session title text toward its status color | On |

## Troubleshooting DOM / Fiber state

Open DevTools (**⌥⌘I**) and run `__cdmStatusDebug()` in the Console to inspect each sidebar row's detected `state`, React `bg` flags (`hasBackgroundActivity`, `hasBackgroundWork`, `wakesSoon`), and raw status dot attributes.
