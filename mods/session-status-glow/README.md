# Session Status Glow

Color-codes each individual session row in Claude's Code sidebar by live status and adds moving-light, shimmer, pulse, breathing, loading-bar or sparks animations to running sessions.

## Statuses

- **Running** — highlighted with your chosen running animation (`orbit` moving light by default)
- **Waiting (needs input / approval)** — amber highlight with optional gentle pulse
- **Unread (finished)** — green highlight
- **Failed / Error** — red highlight
- **Idle** — untouched

## Settings

| Setting | Description | Default |
|---|---|---|
| Running animation | `orbit` (流光环绕), `shimmer` (光带扫过), `pulse` (脉冲光晕), `breathe` (呼吸底色), `bar` (底部流光条), `sparks` (星火微粒), `none` | `orbit` |
| Row highlight style | `tint-bar`, `tint`, `bar`, `outline` | `tint-bar` |
| Status color palette | `traffic`, `claude`, `neon`, `soft` | `traffic` |
| Color intensity | `subtle`, `medium`, `vivid` | `medium` |
| Pulse sessions waiting for you | Gentle pulsing border on waiting sessions | On |
| Tint session title text | Blends session title text toward its status color | On |

## Troubleshooting DOM changes

If a Claude Desktop update changes status dot markup, open DevTools (**⌥⌘I**) and run `__cdmStatusDebug()` in the Console to inspect the detected status and raw dot attributes for each sidebar row.
