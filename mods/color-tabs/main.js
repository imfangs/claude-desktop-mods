// Color Tabs: turns each project in Claude's sidebar into a colored block, like tab
// groups in Arc, with a Lucide icon picker, a session limit with "Show more", and an
// animation while a session runs. Scheduled routines can get a block of their own.
//
// Rows read the app's own --df-row-* and --df-hover / --df-selected variables,
// so each section overrides those instead of restyling rows one by one.
function activate(api) {
  const { sidebar } = api;
  const icons = api.assets.icons;
  const VISIBLE_ROWS = api.settings.visibleRows;
  const ANIMATION = api.settings.runningAnimation;
  const ORBIT_DASH = 84;
  const ORBIT_SPEED = 210; // px per second
  const ORBIT_RADIUS = 11.25;
  const HEX_RE = /^#[0-9a-f]{6}$/i;
  const normalizeHex = (value, fallback) => (typeof value === "string" && HEX_RE.test(value.trim()) ? value.trim() : fallback);
  const RECENTS_BLOCK = api.settings.recentsBlock !== false;
  const RECENTS_SOFT = (api.settings.recentsStyle ?? "soft") !== "standard";
  const PROJECT_LOOK = { color: normalizeHex(api.settings.defaultProjectColor, "#9AA3AE"), icon: "folder" };
  // Clay, Claude's own color, for what Claude runs on its own.
  const ROUTINES_LOOK = { color: normalizeHex(api.settings.routinesColor, "#D97757"), icon: "calendar-clock" };
  // Soft sage-mint green for Recents so it stands out gently as its own workspace.
  const RECENTS_LOOK = { color: normalizeHex(api.settings.recentsColor, "#6CC49B"), icon: "clock-3" };
  const PALETTE = [
    "#6CC49B", "#81C784", "#3DBE7A", "#6FC2B4",
    "#5BC0F8", "#4F86F7", "#A07CF0", "#C084FC",
    "#F0609E", "#E5484D", "#D97757", "#F08A3C",
    "#F5B83D", "#D4D96A", "#C8915F", "#9AA3AE",
  ];
  const QUICK_SWATCHES = [
    "#6CC49B", "#3DBE7A", "#5BC0F8", "#4F86F7",
    "#A07CF0", "#F0609E", "#F08A3C", "#F5B83D",
  ];
  const ATTRIBUTES = [
    "data-ct-section", "data-ct-expanded", "data-ct-title", "data-ct-name", "data-ct-rows",
    "data-ct-running", "data-ct-routines", "data-ct-recents", "data-ct-soft", "data-ct-caption",
    "data-ct-key", "data-ct-display", "data-ct-status",
  ];
  const STATUS_PALETTES = {
    traffic: { running: "#38BDF8", background: "#9E8FB8", waiting: "#F59E0B", unread: "#22C55E", failed: "#EF4444" },
    claude:  { running: "#D97757", background: "#B48EAD", waiting: "#EAB308", unread: "#4ADE80", failed: "#E05252" },
    neon:    { running: "#00D4FF", background: "#C084FC", waiting: "#FFD60A", unread: "#00E676", failed: "#FF3B6B" },
    soft:    { running: "#60A5FA", background: "#C4B5FD", waiting: "#FBBF24", unread: "#6EE7B7", failed: "#F87171" },
  };
  const ACTIVE_PRIORITY = ["failed", "waiting", "running", "background"];
  const STATUS_LABELS = {
    failed: "出错",
    waiting: "等你",
    running: "运行中",
    background: "后台运行",
    unread: "已完成",
  };
  const DONE_CHECK_SVG = `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M2.4 6.3 4.9 8.8 9.6 3.5"/></svg>`;
  const DEFAULT_COLOR_BTN_TITLE = "修改工作区颜色与图标 · 管理全部工作区配色";

  function readStatusColors(themeOverride) {
    const liveTheme = themeOverride || window.__cdmSsgTheme;
    if (liveTheme && liveTheme.colors && typeof liveTheme.colors === "object") {
      return { ...STATUS_PALETTES.traffic, ...liveTheme.colors };
    }
    try {
      const raw = JSON.parse(localStorage.getItem("cdm:session-status-glow:live-settings") || "null");
      const s = raw?.settings || {};
      const paletteName = s.palette && STATUS_PALETTES[s.palette] ? s.palette : "traffic";
      const colors = { ...STATUS_PALETTES[paletteName] };
      const rawBg = String(s.backgroundColor ?? "").trim();
      if (HEX_RE.test(rawBg)) colors.background = rawBg;
      return colors;
    } catch {
      return { ...STATUS_PALETTES.traffic };
    }
  }
  let statusColors = readStatusColors();
  const LEADING_EMOJI = /^[^\p{L}\p{N}]+/u;
  const displayName = (label) => String(label || "").replace(LEADING_EMOJI, "").trim();
  const keyOf = (label) => displayName(label).toLowerCase();
  const isRecentsLabel = (label) => {
    const k = keyOf(label);
    return k === "recents" || k === "最近";
  };

  // Picker choices win over the settings, project by project. Before it was a mod,
  // Claude Colors kept them under its own key.
  const legacy = JSON.parse(localStorage.getItem("claude-colors") || "null")?.projects;
  const saved = api.storage.get("projects") ?? legacy ?? {};
  const projects = new Map(
    Object.entries({ ...api.settings.projects, ...saved }).map(([name, project]) => [keyOf(name), { ...project, name }])
  );
  const expanded = new Set();
  let picker = null;

  // How a block shows a running session. "orbit", the moving light, is drawn by
  // stepOrbits below, and "sparks" adds its embers in updateSparks; the rest is CSS
  // on [data-ct-running].
  const RUNNING_CSS = {
    pulse: `
      @keyframes ct-pulse {
        50% { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ct-accent) 75%, transparent),
                          0 0 12px color-mix(in srgb, var(--ct-accent) 30%, transparent); }
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ct-section][data-ct-running] { animation: ct-pulse 2.4s ease-in-out infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ct-section][data-ct-running] { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ct-accent) 60%, transparent); }
      }`,
    dot: `
      @keyframes ct-ping { to { box-shadow: 0 0 0 6px transparent; } }
      [data-ct-running] [data-ct-badge] { position: relative; }
      [data-ct-running] [data-ct-badge]::after {
        content: ""; position: absolute; top: -2px; right: -2px; width: 7px; height: 7px; border-radius: 50%;
        background: var(--ct-accent); box-shadow: 0 0 0 0 color-mix(in srgb, var(--ct-accent) 60%, transparent);
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ct-running] [data-ct-badge]::after { animation: ct-ping 1.4s ease-out infinite; }
      }`,
    // A band of light sweeps across the block, left to right.
    shimmer: `
      @keyframes ct-shimmer { from { background-position: 150% 0, 0 0; } to { background-position: -50% 0, 0 0; } }
      [data-ct-section][data-ct-running] {
        background:
          linear-gradient(105deg, transparent 35%, color-mix(in srgb, var(--ct-accent) 24%, transparent) 50%, transparent 65%)
            150% 0 / 250% 100% no-repeat,
          color-mix(in srgb, var(--ct-accent) 11%, transparent);
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ct-section][data-ct-running] { animation: ct-shimmer 2.2s linear infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ct-section][data-ct-running] { background: color-mix(in srgb, var(--ct-accent) 20%, transparent); }
      }`,
    breathe: `
      @keyframes ct-breathe { 50% { background-color: color-mix(in srgb, var(--ct-accent) 24%, transparent); } }
      @media (prefers-reduced-motion: no-preference) {
        [data-ct-section][data-ct-running] { animation: ct-breathe 2.8s ease-in-out infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ct-section][data-ct-running] { background: color-mix(in srgb, var(--ct-accent) 20%, transparent); }
      }`,
    // A short line slides along the bottom edge, like an indeterminate progress bar.
    bar: `
      @keyframes ct-bar { from { background-position: -70% 100%, 0 0; } to { background-position: 170% 100%, 0 0; } }
      [data-ct-section][data-ct-running] {
        background:
          linear-gradient(90deg, transparent, var(--ct-accent), transparent) -70% 100% / 40% 2px no-repeat,
          color-mix(in srgb, var(--ct-accent) 11%, transparent);
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ct-section][data-ct-running] { animation: ct-bar 1.6s ease-in-out infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ct-section][data-ct-running] {
          background:
            linear-gradient(var(--ct-accent), var(--ct-accent)) 0 100% / 100% 2px no-repeat,
            color-mix(in srgb, var(--ct-accent) 11%, transparent);
        }
      }`,
    // An arc with a fading tail runs around a ring the badge's shape: a conic gradient, turned
    // by animating its angle and masked to the ring, follows the corners where a border can't.
    spinner: `
      @property --ct-spin { syntax: "<angle>"; inherits: false; initial-value: 0deg; }
      @keyframes ct-spin { to { --ct-spin: 1turn; } }
      [data-ct-running] [data-ct-badge] { position: relative; }
      [data-ct-running] [data-ct-badge]::after {
        content: ""; position: absolute; inset: -3px; padding: 1.5px; pointer-events: none;
        border-radius: calc(var(--ct-inner-radius) - var(--ct-padding) + 3px);
        background: conic-gradient(from var(--ct-spin),
          color-mix(in srgb, var(--ct-accent) 18%, transparent), var(--ct-accent) 35%,
          color-mix(in srgb, var(--ct-accent) 18%, transparent) 35%);
        mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
        mask-composite: exclude;
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ct-running] [data-ct-badge]::after { animation: ct-spin 1.1s linear infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ct-running] [data-ct-badge]::after { background: color-mix(in srgb, var(--ct-accent) 60%, transparent); }
      }`,
    // Embers rise from the bottom and drift, behind the rows, while the icon glows.
    sparks: `
      @keyframes ct-ember {
        0% { bottom: -4px; transform: translateX(0) scale(1); opacity: 0; }
        15% { opacity: 0.9; }
        100% { bottom: var(--rise); transform: translateX(var(--drift)) scale(0.3); opacity: 0; }
      }
      @keyframes ct-glow {
        50% { box-shadow: 0 0 6px color-mix(in srgb, var(--ct-accent) 30%, transparent); }
      }
      [data-ct-section][data-ct-running] { position: relative; isolation: isolate; }
      [data-ct-sparks] {
        position: absolute; inset: 0; z-index: -1; overflow: hidden; border-radius: inherit; pointer-events: none;
      }
      [data-ct-sparks] i {
        position: absolute; left: var(--x); width: var(--size); height: var(--size); border-radius: 50%;
        background: var(--ct-accent); box-shadow: 0 0 6px var(--ct-accent); opacity: 0;
        animation: ct-ember var(--duration) ease-out var(--delay) infinite;
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ct-running] [data-ct-badge] { animation: ct-glow 1.8s ease-in-out infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ct-sparks] { display: none; }
        [data-ct-section][data-ct-running] { background: color-mix(in srgb, var(--ct-accent) 20%, transparent); }
      }`,
  };

  api.css(`
    .df-sortable-section:has(> [data-ct-section]) { margin: 0 0 6px !important; }

    [data-ct-section] {
      --ct-text: color-mix(in oklab, var(--ct-accent) 72%, currentColor);
      --ct-soft-text: color-mix(in oklab, var(--ct-accent) 28%, currentColor);
      --df-row-font: 13px;
      --df-row-h: 28px;
      --df-group-pt: 0px;
      --df-hover: color-mix(in srgb, var(--ct-accent) 16%, transparent);
      --df-selected: color-mix(in srgb, var(--ct-accent) 26%, transparent);
      /* Concentric corners: an inner radius is the outer one minus the gap between them. */
      --ct-radius: 12px;
      --ct-padding: 3px;
      --ct-inner-radius: calc(var(--ct-radius) - var(--ct-padding));
      --df-radius-pill: var(--ct-inner-radius);
      gap: 1px !important; margin: 0 !important; padding: var(--ct-padding);
      border-radius: var(--ct-radius);
      background: color-mix(in srgb, var(--ct-accent) 11%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ct-accent) 14%, transparent);
    }
    [data-ct-section] [data-gap-after] { margin-top: 0 !important; }
    /* Routines & Recents aren't in a .df-sortable-section, so their blocks space themselves. */
    [data-ct-section][data-ct-routines],
    [data-ct-section][data-ct-recents] { margin: 0 0 6px !important; }
    /* Soft pastel tint for Recents so its light-green workspace mark stays airy and subtle. */
    [data-ct-section][data-ct-recents][data-ct-soft] {
      --df-hover: color-mix(in srgb, var(--ct-accent) 12%, transparent);
      --df-selected: color-mix(in srgb, var(--ct-accent) 20%, transparent);
      background: color-mix(in srgb, var(--ct-accent) 7%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ct-accent) 18%, transparent);
    }
    [data-ct-section][data-ct-recents][data-ct-soft] [data-ct-badge] {
      background: color-mix(in srgb, var(--ct-accent) 20%, transparent);
    }
    [data-ct-section][data-ct-recents][data-ct-soft]:has([data-row][data-selected="focused"]) {
      box-shadow: inset 0 0 0 1.25px color-mix(in srgb, var(--ct-accent) 38%, transparent);
    }
    /* Claude keeps custom groups above the projects, and drags only within each part, so each part gets a caption. */
    [data-ct-section][data-ct-caption] { position: relative; margin-top: 20px !important; }
    [data-ct-caption]::before {
      content: attr(data-ct-caption); position: absolute; bottom: calc(100% + 4px); left: 6px;
      font-size: 11px; font-weight: 500; opacity: 0.55; pointer-events: none;
    }

    ${RUNNING_CSS[ANIMATION] ?? ""}
    [data-ct-orbit] {
      position: absolute; inset: 0; width: 100%; height: 100%; z-index: 1;
      pointer-events: none; overflow: visible;
      filter: drop-shadow(0 0 3px var(--ct-accent));
    }
    [data-ct-orbit] rect {
      x: 0.75px; y: 0.75px; width: calc(100% - 1.5px); height: calc(100% - 1.5px); rx: calc(var(--ct-radius) - 0.75px);
      fill: none; stroke: var(--ct-accent); stroke-width: 1.5px; stroke-linecap: round;
      stroke-dasharray: 0 100000;
    }
    @media (prefers-reduced-motion: reduce) {
      [data-ct-orbit] rect { stroke-dasharray: none; opacity: 0.6; }
    }
    [data-ct-section] [data-sidebar-group-label] {
      min-height: 32px; margin-block: 0 !important; padding-block: 0 !important; padding-inline-start: var(--ct-padding); border-radius: var(--ct-inner-radius);
    }
    [data-ct-section] [data-sidebar-group-label]:hover { background: var(--df-hover); }

    [data-ct-title] {
      display: inline-flex !important; align-items: center; gap: 8px; min-width: 0;
      font-size: 13px !important; font-weight: 600 !important; color: var(--ct-text) !important;
    }
    [data-ct-title] > :not([data-ct-badge]) { display: none !important; }
    [data-ct-title]::after { content: attr(data-ct-name); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    [data-ct-badge] {
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      width: 22px; height: 22px; border-radius: calc(var(--ct-inner-radius) - var(--ct-padding)); cursor: pointer;
      color: var(--ct-text);
      background: color-mix(in srgb, var(--ct-accent) 26%, transparent);
    }
    [data-ct-badge]:hover { background: color-mix(in srgb, var(--ct-accent) 40%, transparent); box-shadow: 0 0 0 1px color-mix(in srgb, var(--ct-accent) 50%, transparent); }
    [data-ct-badge] svg { width: 14px; height: 14px; }

    /* Per-workspace header right indicator & hover color button:
       - Hidden completely when idle and not hovered.
       - Shows status-synced blinking dot (running/waiting/failed/background) and/or steady green check (completed/unread) at rest.
       - Transforms into crisp "配色" pill on header hover so workspace colors remain 1-click editable. */
    @keyframes ct-btn-in {
      from { opacity: 0; transform: translateX(2px); }
      to   { opacity: 1; transform: translateX(0); }
    }
    @keyframes ct-status-blink {
      0%, 100% {
        opacity: 1;
        transform: scale(1);
        box-shadow: 0 0 0 0 color-mix(in srgb, var(--ct-active-color) 62%, transparent),
                    0 0 7px color-mix(in srgb, var(--ct-active-color) 75%, transparent);
      }
      45% {
        opacity: 0.22;
        transform: scale(0.76);
        box-shadow: 0 0 0 4.5px color-mix(in srgb, var(--ct-active-color) 0%, transparent),
                    0 0 2px color-mix(in srgb, var(--ct-active-color) 18%, transparent);
      }
      62% {
        opacity: 0.3;
        transform: scale(0.82);
        box-shadow: 0 0 0 0 color-mix(in srgb, var(--ct-active-color) 0%, transparent);
      }
    }
    @keyframes ct-status-blink-soft {
      0%, 100% {
        opacity: 0.95;
        transform: scale(1);
        box-shadow: 0 0 0 0 color-mix(in srgb, var(--ct-active-color) 46%, transparent),
                    0 0 5px color-mix(in srgb, var(--ct-active-color) 52%, transparent);
      }
      50% {
        opacity: 0.28;
        transform: scale(0.8);
        box-shadow: 0 0 0 3.5px color-mix(in srgb, var(--ct-active-color) 0%, transparent);
      }
    }
    [data-ct-color-btn] {
      all: unset; box-sizing: border-box;
      display: none; align-items: center; justify-content: center; gap: 4px; flex-shrink: 0;
      height: 20px; min-width: 20px; padding: 0 3px; margin-inline: 2px;
      border-radius: 999px; cursor: pointer;
      color: var(--ct-text); font-size: 11px; font-weight: 500; line-height: 1;
      transition: opacity 0.14s ease, background-color 0.14s ease, padding 0.14s ease, box-shadow 0.14s ease;
    }
    [data-ct-color-btn][data-ct-has-status] {
      display: inline-flex;
      opacity: 1;
    }
    [data-ct-color-btn] [data-ct-status-wrap] {
      display: inline-flex; align-items: center; justify-content: center; gap: 4px; flex-shrink: 0;
    }
    [data-ct-color-btn] [data-ct-live-dot] {
      display: none;
      width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0;
      background: var(--ct-active-color, #38BDF8);
      box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--ct-active-color, #38BDF8) 32%, transparent);
    }
    [data-ct-color-btn][data-ct-active-state] [data-ct-live-dot] {
      display: inline-block;
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ct-color-btn][data-ct-active-state="running"] [data-ct-live-dot] {
        animation: ct-status-blink 1.25s ease-in-out infinite;
      }
      [data-ct-color-btn][data-ct-active-state="failed"] [data-ct-live-dot] {
        animation: ct-status-blink 1.05s ease-in-out infinite;
      }
      [data-ct-color-btn][data-ct-active-state="waiting"] [data-ct-live-dot] {
        animation: ct-status-blink 1.35s ease-in-out infinite;
      }
      [data-ct-color-btn][data-ct-active-state="background"] [data-ct-live-dot] {
        animation: ct-status-blink-soft 1.75s ease-in-out infinite;
      }
    }
    [data-ct-color-btn] [data-ct-done-mark] {
      display: none; align-items: center; justify-content: center; flex-shrink: 0;
      width: 15px; height: 15px; border-radius: 50%;
      color: var(--ct-done-color, #22C55E);
      background: color-mix(in srgb, var(--ct-done-color, #22C55E) 18%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ct-done-color, #22C55E) 52%, transparent),
                  0 0 5px color-mix(in srgb, var(--ct-done-color, #22C55E) 22%, transparent);
    }
    [data-ct-color-btn] [data-ct-done-mark] svg { width: 10px; height: 10px; }
    [data-ct-color-btn][data-ct-has-done] [data-ct-done-mark] {
      display: inline-flex;
    }
    [data-ct-color-btn] [data-ct-dot] {
      display: none;
      width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0;
      background: var(--ct-accent);
      box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--ct-accent) 34%, transparent);
    }
    [data-ct-color-btn] [data-ct-btn-label] { display: none; white-space: nowrap; }
    [data-ct-section] [data-sidebar-group-label]:hover [data-ct-color-btn],
    [data-ct-color-btn]:hover,
    [data-ct-color-btn]:focus-visible {
      display: inline-flex;
      opacity: 1;
      padding: 0 7px 0 5px;
      background: color-mix(in srgb, var(--ct-accent) 18%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ct-accent) 36%, transparent);
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ct-section] [data-sidebar-group-label]:hover [data-ct-color-btn],
      [data-ct-color-btn]:hover,
      [data-ct-color-btn]:focus-visible {
        animation: ct-btn-in 120ms ease-out;
      }
    }
    [data-ct-section] [data-sidebar-group-label]:hover [data-ct-color-btn] [data-ct-status-wrap],
    [data-ct-color-btn]:hover [data-ct-status-wrap],
    [data-ct-color-btn]:focus-visible [data-ct-status-wrap] { display: none; }
    [data-ct-section] [data-sidebar-group-label]:hover [data-ct-color-btn] [data-ct-dot],
    [data-ct-color-btn]:hover [data-ct-dot],
    [data-ct-color-btn]:focus-visible [data-ct-dot] { display: inline-block; }
    [data-ct-section] [data-sidebar-group-label]:hover [data-ct-color-btn] [data-ct-btn-label],
    [data-ct-color-btn]:hover [data-ct-btn-label],
    [data-ct-color-btn]:focus-visible [data-ct-btn-label] { display: inline; }
    [data-ct-color-btn]:hover {
      background: color-mix(in srgb, var(--ct-accent) 28%, transparent);
    }

    /* The app spaces rows with a margin below each; above each keeps the last row flush with the block's padding. */
    [data-ct-section] [data-row] { border-radius: var(--ct-inner-radius) !important; margin: 2px 0 0 !important; }
    [data-ct-section] [data-row-main-button] { color: var(--ct-soft-text) !important; font-weight: 400 !important; }
    [data-ct-section] [data-row][data-selected] [data-row-main-button],
    [data-ct-section] [data-row-main-button]:hover { color: var(--ct-text) !important; }
    [data-ct-section] [data-row][data-selected="focused"] [data-row-main-button] { font-weight: 600 !important; }
    [data-ct-section]:has([data-row][data-selected="focused"]) {
      box-shadow: inset 0 0 0 1.25px color-mix(in srgb, var(--ct-accent) 44%, transparent);
    }
    /* Pure CSS, so rows the app adds while unfolding a block are hidden before they're painted,
       while keeping the currently viewed session visible even past VISIBLE_ROWS. */
    [data-ct-section]:not([data-ct-expanded]) [data-ct-rows] > :nth-child(n + ${VISIBLE_ROWS + 1}):not([data-ct-more]):not([data-selected]):not(:has([data-selected])) {
      display: none !important;
    }

    [data-ct-more] {
      all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: 100%;
      height: 26px; margin-top: 2px; padding: 0 var(--df-row-px, 10px); border-radius: var(--ct-inner-radius); cursor: pointer;
      font-size: 12px; color: var(--ct-soft-text); opacity: 0.75;
    }
    [data-ct-more]:hover { opacity: 1; background: var(--df-hover); }
    [data-ct-more] svg { width: 13px; height: 13px; }

    [data-ct-picker] {
      position: fixed; z-index: 2147483647; width: 344px; max-width: calc(100vw - 16px);
      padding: 12px; box-sizing: border-box;
      border-radius: 13px; font: 13px system-ui, -apple-system, sans-serif;
      background: var(--cds-surface-2, var(--cds-surface-1, #262624)); color: var(--cds-text-primary, #ecebe4);
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.38);
    }
    [data-ct-picker] button {
      all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; border-radius: 7px;
    }
    [data-ct-picker-head] {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      margin-bottom: 10px; padding-bottom: 8px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent);
    }
    [data-ct-picker-target] {
      display: inline-flex; align-items: center; gap: 7px; min-width: 0; font-weight: 600; font-size: 13px;
    }
    [data-ct-picker-target] > span:last-child {
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    [data-ct-picker-ico] {
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      width: 22px; height: 22px; border-radius: 6px;
      color: var(--ct-pick); background: color-mix(in srgb, var(--ct-pick) 22%, transparent);
    }
    [data-ct-picker-ico] svg { width: 13px; height: 13px; }
    [data-ct-picker-tabs] { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
    [data-ct-picker-tabs] button {
      height: 24px; padding: 0 8px; font-size: 11.5px; font-weight: 500;
      color: color-mix(in srgb, currentColor 72%, transparent);
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
    [data-ct-picker-tabs] button[data-active] {
      color: inherit; font-weight: 600;
      background: color-mix(in srgb, var(--ct-pick, #6CC49B) 24%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ct-pick, #6CC49B) 40%, transparent);
    }
    [data-ct-picker-tabs] button[data-ct-close] {
      width: 24px; padding: 0; background: transparent; opacity: 0.65;
    }
    [data-ct-picker-tabs] button[data-ct-close]:hover { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
    [data-ct-sec-label] {
      display: flex; align-items: center; justify-content: space-between;
      font-size: 11.5px; font-weight: 600; opacity: 0.72; margin: 0 0 6px;
    }
    [data-ct-hex] {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; font-weight: 500;
      padding: 1px 6px; border-radius: 5px;
      background: color-mix(in srgb, var(--ct-pick) 18%, transparent);
      color: color-mix(in oklab, var(--ct-pick) 75%, currentColor);
    }
    [data-ct-picker] input[type=search] {
      width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 8px; font: 12.5px inherit; color: inherit;
      background: color-mix(in srgb, currentColor 7%, transparent); border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
    }
    [data-ct-picker] [data-ct-grid] {
      display: grid; grid-template-columns: repeat(8, 1fr); gap: 4px; margin: 8px 0 4px;
      max-height: 176px; overflow-y: auto;
    }
    [data-ct-grid] button { height: 32px; color: var(--ct-pick); }
    [data-ct-grid] button:hover, [data-ct-grid] button[data-selected] { background: color-mix(in srgb, var(--ct-pick) 22%, transparent); }
    [data-ct-grid] svg { width: 17px; height: 17px; }
    [data-ct-swatches] { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 10px; }
    [data-ct-swatches] button { width: 20px; height: 20px; border-radius: 50%; }
    [data-ct-swatches] button[data-selected] { box-shadow: 0 0 0 2px var(--cds-surface-1, #1f1f1e), 0 0 0 4px currentColor; }
    [data-ct-swatches] input[type=color] {
      width: 22px; height: 22px; padding: 0; border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      border-radius: 50%; background: none; cursor: pointer; overflow: hidden;
    }
    [data-ct-ws-list] {
      display: flex; flex-direction: column; gap: 5px;
      max-height: 310px; overflow-y: auto; margin-top: 8px; padding-right: 2px;
    }
    [data-ct-ws-row] {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 6px 8px; border-radius: 9px;
      background: color-mix(in srgb, var(--ct-row-accent) 9%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ct-row-accent) 18%, transparent);
    }
    [data-ct-ws-info] {
      display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex: 1;
    }
    [data-ct-ws-edit] {
      width: 22px; height: 22px; border-radius: 6px; flex-shrink: 0;
      color: color-mix(in oklab, var(--ct-row-accent) 78%, currentColor);
      background: color-mix(in srgb, var(--ct-row-accent) 22%, transparent);
    }
    [data-ct-ws-edit]:hover { background: color-mix(in srgb, var(--ct-row-accent) 36%, transparent); }
    [data-ct-ws-edit] svg { width: 13px; height: 13px; }
    [data-ct-ws-name] {
      font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    [data-ct-ws-tag] {
      font-size: 10px; padding: 1px 5px; border-radius: 4px; flex-shrink: 0;
      opacity: 0.72; background: color-mix(in srgb, currentColor 10%, transparent);
    }
    [data-ct-ws-dots] { display: inline-flex; align-items: center; gap: 3.5px; flex-shrink: 0; }
    [data-ct-ws-dots] button[data-ct-qdot] { width: 13px; height: 13px; border-radius: 50%; }
    [data-ct-ws-dots] button[data-ct-qdot][data-selected] {
      box-shadow: 0 0 0 1.5px var(--cds-surface-1, #1f1f1e), 0 0 0 3px currentColor;
    }
    [data-ct-ws-dots] input[type=color] {
      width: 16px; height: 16px; padding: 0; border: none; background: none; cursor: pointer;
    }
    [data-ct-ws-dots] button[data-ct-qreset] {
      width: 18px; height: 18px; font-size: 11px; opacity: 0.7;
    }
    [data-ct-ws-dots] button[data-ct-qreset]:hover { opacity: 1; background: color-mix(in srgb, currentColor 12%, transparent); }
    [data-ct-footer] {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      margin-top: 10px; padding-top: 8px;
      border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent);
      font-size: 11.5px; opacity: 0.78;
    }
    [data-ct-footer] button { padding: 2px 6px; font-size: 11.5px; }
    [data-ct-footer] button:hover { text-decoration: underline; opacity: 1; }
  `);

  function iconMarkup(icon) {
    const lucide = icons[icon];
    if (!lucide) return `<span style="font-size: 0.95em">${icon.replace(/[<&]/g, "")}</span>`;
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${lucide.svg}</svg>`;
  }

  function save(name, project) {
    const key = keyOf(name);
    for (const existingKey of Object.keys(saved)) {
      if (keyOf(existingKey) === key && existingKey !== name) delete saved[existingKey];
    }
    if (project) {
      projects.set(key, { ...project, name });
      saved[name] = project;
    } else {
      projects.delete(key);
      delete saved[name];
    }
    api.storage.set("projects", saved);
    apply();
  }

  function resetAll() {
    for (const key of Object.keys(saved)) delete saved[key];
    projects.clear();
    for (const [name, project] of Object.entries(api.settings.projects || {})) {
      projects.set(keyOf(name), { ...project, name });
    }
    api.storage.set("projects", saved);
    apply();
  }

  function bindPickerTrigger(el, section) {
    for (const type of ["pointerdown", "mousedown", "click"]) {
      el.addEventListener(type, (event) => {
        event.stopPropagation();
        event.preventDefault();
        if (type === "click") openPicker(section, el);
      });
    }
  }

  function decorateTitle(section, icon, label) {
    const title = sidebar.title(section);
    if (!title) return;
    title.setAttribute("data-ct-title", "");
    title.setAttribute("data-ct-name", displayName(label));
    let badge = title.querySelector(":scope > [data-ct-badge]");
    if (!badge) {
      badge = document.createElement("span");
      badge.setAttribute("data-ct-badge", "");
      badge.title = "点击修改此工作区的图标与颜色";
      bindPickerTrigger(badge, section);
      title.prepend(badge);
    }
    if (badge.dataset.icon !== icon) {
      badge.dataset.icon = icon;
      badge.innerHTML = iconMarkup(icon);
    }
    const headerRow = title.closest("[data-sidebar-group-label]") || title.parentElement;
    if (headerRow) {
      // Check anywhere inside the header row so nested button structures never duplicate the trigger.
      let colorBtn = headerRow.querySelector("[data-ct-color-btn]");
      if (!colorBtn) {
        colorBtn = document.createElement("button");
        colorBtn.type = "button";
        colorBtn.setAttribute("data-ct-color-btn", "");
        colorBtn.title = DEFAULT_COLOR_BTN_TITLE;
        colorBtn.innerHTML = `<span data-ct-status-wrap aria-hidden="true"><span data-ct-live-dot></span><span data-ct-done-mark>${DONE_CHECK_SVG}</span></span><span data-ct-dot></span><span data-ct-btn-label>配色</span>`;
        bindPickerTrigger(colorBtn, section);
        // Place as a direct child of headerRow (never inside <button data-group-toggle>) before trailing actions.
        const toggleBtn = title.closest("button");
        const directAnchor = (toggleBtn && toggleBtn.parentElement === headerRow)
          ? toggleBtn
          : (title.parentElement === headerRow ? title : null);
        if (directAnchor) {
          directAnchor.insertAdjacentElement("afterend", colorBtn);
        } else {
          headerRow.appendChild(colorBtn);
        }
      }
    }
  }

  function computeSectionStatus(section) {
    const counts = { failed: 0, waiting: 0, running: 0, background: 0, unread: 0 };
    const rows = sidebar.rows(section);
    if (rows.length > 0) {
      for (const row of rows) {
        const st = sidebar.rowState(row);
        if (st && st in counts) counts[st] += 1;
      }
    } else {
      // Fallback when a section is collapsed and React unmounts its child rows,
      // while keeping Claude's native attention / tab-dot marker on the header.
      for (const el of section.querySelectorAll('[data-attention], [class*="df-tab-dot-"]')) {
        let st = null;
        const att = el.getAttribute("data-attention");
        if (att === "failed" || att === "error") st = "failed";
        else if (att === "needs_input" || att === "waiting" || att === "approval" || att === "question") st = "waiting";
        else if (att === "working" || att === "running") st = "running";
        else if (att === "unread") st = "unread";
        if (!st) {
          const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
          if (/df-tab-dot-(?:error|failed)/.test(cls)) st = "failed";
          else if (/df-tab-dot-(?:waiting|attention|needs-input)/.test(cls)) st = "waiting";
          else if (cls.includes("df-tab-dot-running")) st = "running";
          else if (cls.includes("df-tab-dot-unread")) st = "unread";
        }
        if (st) counts[st] += 1;
      }
    }
    const activeState = ACTIVE_PRIORITY.find((st) => counts[st] > 0) || "";
    const hasUnread = counts.unread > 0;
    return { counts, activeState, hasUnread, hasAny: Boolean(activeState || hasUnread) };
  }

  function formatStatusTitle(counts) {
    const parts = [];
    for (const key of ["failed", "waiting", "running", "background", "unread"]) {
      if (counts[key] > 0) parts.push(`${STATUS_LABELS[key]} ${counts[key]}`);
    }
    return parts.length ? `${parts.join(" · ")} · 点击修改工作区配色` : DEFAULT_COLOR_BTN_TITLE;
  }

  function updateSectionStatus(section) {
    if (!section) return;
    const status = computeSectionStatus(section);
    const activeColor = status.activeState ? (statusColors[status.activeState] || STATUS_PALETTES.traffic[status.activeState]) : "";
    const doneColor = statusColors.unread || STATUS_PALETTES.traffic.unread;
    const summaryState = status.activeState || (status.hasUnread ? "unread" : "");
    if (summaryState) section.setAttribute("data-ct-status", summaryState);
    else section.removeAttribute("data-ct-status");

    const colorBtn = section.querySelector("[data-ct-color-btn]");
    if (!colorBtn) return;
    const sig = `${status.activeState}|${status.hasUnread ? 1 : 0}|${status.counts.failed},${status.counts.waiting},${status.counts.running},${status.counts.background},${status.counts.unread}|${activeColor}|${doneColor}`;
    if (colorBtn.dataset.ctStatusSig === sig) return;
    colorBtn.dataset.ctStatusSig = sig;

    colorBtn.toggleAttribute("data-ct-has-status", status.hasAny);
    if (status.activeState) {
      colorBtn.setAttribute("data-ct-active-state", status.activeState);
      colorBtn.style.setProperty("--ct-active-color", activeColor);
    } else {
      colorBtn.removeAttribute("data-ct-active-state");
      colorBtn.style.removeProperty("--ct-active-color");
    }
    colorBtn.toggleAttribute("data-ct-has-done", status.hasUnread);
    if (status.hasUnread) {
      colorBtn.style.setProperty("--ct-done-color", doneColor);
    } else {
      colorBtn.style.removeProperty("--ct-done-color");
    }
    colorBtn.title = formatStatusTitle(status.counts);
  }

  function refreshStatuses() {
    if (document.hidden) return;
    for (const section of document.querySelectorAll("[data-ct-section]")) {
      updateSectionStatus(section);
    }
  }

  // Items are the row list's children: a session, or a session followed by its
  // sub-sessions. They come sorted by recency, so the first VISIBLE_ROWS are the latest.
  // The app's own "Show more" comes after the items: it loads sessions it hasn't
  // rendered yet, so the CSS hides it along with the extra items until the block expands.
  function limitRows(section, storageName) {
    const rowList = sidebar.rowList(section);
    let more = section.querySelector("[data-ct-more]");
    if (!rowList) {
      more?.remove();
      return;
    }
    rowList.setAttribute("data-ct-rows", "");
    const nativeMore = sidebar.nativeShowMore(rowList);
    const items = [...rowList.children].filter((item) => item !== nativeMore && item !== more);
    const unrendered = Number(nativeMore?.querySelector("[aria-label]")?.getAttribute("aria-label").match(/\d+/)?.[0] || 0);
    const hiddenCount = Math.max(items.length - VISIBLE_ROWS, 0);
    if (hiddenCount === 0) {
      more?.remove();
      return;
    }
    if (!more) {
      more = document.createElement("button");
      more.setAttribute("data-ct-more", "");
      more.addEventListener("click", () => {
        const key = keyOf(section.getAttribute("data-ct-key") || sidebar.label(section));
        expanded.has(key) ? expanded.delete(key) : expanded.add(key);
        apply();
      });
    }
    const isOpen = expanded.has(keyOf(storageName));
    const text = isOpen ? "Show less" : `Show ${hiddenCount + unrendered} more`;
    if (more.dataset.text !== text) {
      more.dataset.text = text;
      more.innerHTML = iconMarkup(isOpen ? "chevron-up" : "chevron-down");
      more.append(text);
    }
    // Inside the rows' own container, so collapsing the section hides it too.
    if (rowList.lastElementChild !== more) rowList.appendChild(more);
  }

  function decorate(section, storageName, fallback, displayLabel = storageName) {
    const key = keyOf(storageName);
    const look = { ...fallback, ...projects.get(key) };
    section.setAttribute("data-ct-section", "");
    section.setAttribute("data-ct-key", storageName);
    section.setAttribute("data-ct-display", displayName(displayLabel) || storageName);
    section.toggleAttribute("data-ct-expanded", expanded.has(key));
    section.toggleAttribute("data-ct-running", sidebar.isRunning(section));
    section.style.setProperty("--ct-accent", look.color);
    decorateTitle(section, look.icon, displayLabel);
    updateSectionStatus(section);
    limitRows(section, storageName);
    if (ANIMATION === "orbit") updateOrbit(section, storageName);
    if (ANIMATION === "sparks") updateSparks(section);
  }

  function fallbackFor(section) {
    if (section.hasAttribute("data-ct-recents")) return RECENTS_LOOK;
    if (section.hasAttribute("data-ct-routines")) return ROUTINES_LOOK;
    return PROJECT_LOOK;
  }

  function kindFor(section) {
    if (section.hasAttribute("data-ct-recents")) return "recents";
    if (section.hasAttribute("data-ct-routines")) return "routines";
    if (sidebar.isCustomGroup(section)) return "group";
    return "project";
  }

  function kindTagText(kind) {
    if (kind === "recents") return "最近";
    if (kind === "routines") return "定时";
    if (kind === "group") return "分组";
    return "项目";
  }

  function collectWorkspaces() {
    const list = [];
    const seen = new Set();
    const pushSection = (section) => {
      if (!section) return;
      const storageName = section.getAttribute("data-ct-key") || sidebar.label(section);
      if (!storageName) return;
      const key = keyOf(storageName);
      if (seen.has(key)) return;
      seen.add(key);
      const fallback = fallbackFor(section);
      const custom = projects.get(key);
      list.push({
        section,
        storageName,
        displayLabel: section.getAttribute("data-ct-display") || displayName(storageName) || storageName,
        kind: kindFor(section),
        fallback,
        color: custom?.color || fallback.color,
        icon: custom?.icon || fallback.icon,
        customized: Boolean(custom),
      });
    };
    const recentsEl = document.querySelector("[data-ct-section][data-ct-recents]");
    if (recentsEl) pushSection(recentsEl);
    const routinesEl = document.querySelector("[data-ct-section][data-ct-routines]");
    if (routinesEl) pushSection(routinesEl);
    for (const section of document.querySelectorAll("[data-ct-section]")) {
      pushSection(section);
    }
    return list;
  }

  function apply(hint) {
    if (hint && !hint.sidebarChanged && !hint.urlChanged) return;

    let decoratedRecents = null;
    for (const section of sidebar.sections()) {
      const label = sidebar.label(section);
      if (!label) continue;
      if (RECENTS_BLOCK && isRecentsLabel(label)) {
        section.setAttribute("data-ct-recents", "");
        section.toggleAttribute("data-ct-soft", RECENTS_SOFT);
        decoratedRecents = section;
        decorate(section, "Recents", RECENTS_LOOK, label);
      } else {
        section.removeAttribute("data-ct-recents");
        section.removeAttribute("data-ct-soft");
        decorate(section, label, PROJECT_LOOK, label);
      }
    }

    const standaloneRecents = RECENTS_BLOCK && !decoratedRecents && sidebar.recents?.();
    if (standaloneRecents) {
      standaloneRecents.setAttribute("data-ct-recents", "");
      standaloneRecents.toggleAttribute("data-ct-soft", RECENTS_SOFT);
      decoratedRecents = standaloneRecents;
      const rawLabel = sidebar.label(standaloneRecents) || "Recents";
      decorate(standaloneRecents, "Recents", RECENTS_LOOK, rawLabel);
    }
    for (const stale of document.querySelectorAll("[data-ct-recents]")) {
      if (stale !== decoratedRecents) {
        stale.removeAttribute("data-ct-recents");
        stale.removeAttribute("data-ct-soft");
        if (!stale.hasAttribute("data-group-section") && !stale.hasAttribute("data-ct-routines")) {
          stale.removeAttribute("data-ct-section");
          stale.removeAttribute("data-ct-key");
          stale.removeAttribute("data-ct-display");
          stale.removeAttribute("data-ct-status");
          stale.style.removeProperty("--ct-accent");
          stale.querySelectorAll("[data-ct-badge], [data-ct-color-btn], [data-ct-more], [data-ct-orbit], [data-ct-sparks]").forEach((el) => el.remove());
        }
      }
    }

    const routines = api.settings.routinesBlock && sidebar.routines();
    if (routines) {
      routines.setAttribute("data-ct-routines", "");
      const rawLabel = sidebar.label(routines) || "Routines";
      decorate(routines, "Routines", ROUTINES_LOOK, rawLabel);
    }
    const sections = sidebar.sections();
    const firstGroup = sections.find(sidebar.isCustomGroup);
    const firstProject = sections.find((section) => !sidebar.isCustomGroup(section));
    const captions = firstGroup && firstProject ? new Map([[firstGroup, "Groups"], [firstProject, "Projects"]]) : new Map();
    for (const section of document.querySelectorAll("[data-ct-caption]")) {
      if (!captions.has(section)) section.removeAttribute("data-ct-caption");
    }
    for (const [section, caption] of captions) section.setAttribute("data-ct-caption", caption);
  }

  // Each light keeps its place as a fraction of the lap, per section. When a block
  // grows or shrinks, the light stays at the same relative spot instead of jumping,
  // and a block the app re-renders picks up where its light was.
  const orbitPhases = new Map();
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let orbitFrame = null;
  let lastFrameTime = null;

  function stepOrbits(now) {
    const elapsed = lastFrameTime === null ? 0 : Math.min((now - lastFrameTime) / 1000, 0.1);
    lastFrameTime = now;
    const orbits = [...document.querySelectorAll("[data-ct-orbit]")].map((orbit) => ({
      orbit,
      perimeter: 2 * (orbit.parentElement.offsetWidth + orbit.parentElement.offsetHeight - 3) - (8 - 2 * Math.PI) * ORBIT_RADIUS,
    }));
    for (const { orbit, perimeter } of orbits) {
      const phase = ((orbitPhases.get(orbit.dataset.key) || 0) + (ORBIT_SPEED * elapsed) / perimeter) % 1;
      orbitPhases.set(orbit.dataset.key, phase);
      orbit.firstChild.style.strokeDasharray = `${ORBIT_DASH} ${perimeter - ORBIT_DASH}`;
      orbit.firstChild.style.strokeDashoffset = String(-phase * perimeter);
    }
    orbitFrame = orbits.length ? requestAnimationFrame(stepOrbits) : null;
    if (!orbitFrame) lastFrameTime = null;
  }

  function updateOrbit(section, label) {
    let orbit = section.querySelector(":scope > [data-ct-orbit]");
    if (!sidebar.isRunning(section)) {
      orbit?.remove();
      return;
    }
    if (!orbit) {
      orbit = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      orbit.setAttribute("data-ct-orbit", "");
      orbit.setAttribute("aria-hidden", "true");
      orbit.dataset.key = keyOf(label);
      orbit.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "rect"));
      section.appendChild(orbit);
    }
    if (!orbitFrame && !reducedMotion.matches) orbitFrame = requestAnimationFrame(stepOrbits);
  }

  const SPARK_COUNT = 24;
  const between = (min, max) => (min + Math.random() * (max - min)).toFixed(2);

  function updateSparks(section) {
    let sparks = section.querySelector(":scope > [data-ct-sparks]");
    if (!sidebar.isRunning(section)) {
      sparks?.remove();
      return;
    }
    if (sparks) return;
    sparks = document.createElement("span");
    sparks.setAttribute("data-ct-sparks", "");
    sparks.setAttribute("aria-hidden", "true");
    for (let i = 0; i < SPARK_COUNT; i++) {
      const spark = document.createElement("i");
      // Each ember gets its own lane, size, height and pace, so they never move in step.
      spark.style.cssText = `--x: ${between(2, 96)}%; --size: ${between(2, 4)}px; --rise: ${between(45, 105)}%;
        --drift: ${between(-14, 14)}px; --duration: ${between(1.6, 3.2)}s; --delay: -${between(0, 3.2)}s;`;
      sparks.appendChild(spark);
    }
    section.appendChild(sparks);
  }

  function closePicker() {
    picker?.remove();
    picker = null;
    document.removeEventListener("mousedown", onOutsideClick, true);
  }

  function onOutsideClick(event) {
    if (picker && !picker.contains(event.target)) closePicker();
  }

  function openPicker(section, anchor, initialTab = "single") {
    closePicker();
    let activeSection = section;
    let tab = initialTab;
    let iconQuery = "";
    let wsQuery = "";
    let confirmResetAll = false;

    const resolveTarget = (sec) => {
      const storageName = sec?.getAttribute("data-ct-key")
        || (sec?.hasAttribute("data-ct-recents") ? "Recents" : sec?.hasAttribute("data-ct-routines") ? "Routines" : sidebar.label(sec))
        || "Workspace";
      const fallback = fallbackFor(sec);
      const existing = projects.get(keyOf(storageName));
      const name = existing?.name || displayName(storageName) || storageName;
      const shown = sec?.getAttribute("data-ct-display") || name;
      return {
        name,
        shown,
        fallback,
        customized: Boolean(existing),
        choice: { color: existing?.color || fallback.color, icon: existing?.icon || fallback.icon },
      };
    };

    picker = document.createElement("div");
    picker.setAttribute("data-ct-picker", "");

    const positionPicker = () => {
      if (!picker || !picker.isConnected) return;
      const rect = anchor?.getBoundingClientRect?.() ?? { left: 16, bottom: 80 };
      const maxLeft = Math.max(8, window.innerWidth - picker.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - picker.offsetHeight - 8);
      picker.style.left = `${Math.max(8, Math.min(rect.left, maxLeft))}px`;
      picker.style.top = `${Math.max(8, Math.min(rect.bottom + 6, maxTop))}px`;
    };

    function render() {
      const workspaces = collectWorkspaces();
      const target = resolveTarget(activeSection);
      picker.style.setProperty("--ct-pick", target.choice.color);
      picker.innerHTML = "";

      const head = document.createElement("div");
      head.setAttribute("data-ct-picker-head", "");
      const targetEl = document.createElement("div");
      targetEl.setAttribute("data-ct-picker-target", "");
      const icoEl = document.createElement("span");
      icoEl.setAttribute("data-ct-picker-ico", "");
      icoEl.innerHTML = iconMarkup(tab === "all" ? "palette" : target.choice.icon);
      const titleSpan = document.createElement("span");
      titleSpan.textContent = tab === "all" ? "全部工作区配色" : target.shown;
      targetEl.append(icoEl, titleSpan);

      const tabsEl = document.createElement("div");
      tabsEl.setAttribute("data-ct-picker-tabs", "");
      const singleBtn = document.createElement("button");
      singleBtn.type = "button";
      singleBtn.textContent = "当前";
      singleBtn.toggleAttribute("data-active", tab === "single");
      singleBtn.addEventListener("click", () => {
        tab = "single";
        confirmResetAll = false;
        render();
      });

      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.textContent = `全部 (${workspaces.length})`;
      allBtn.toggleAttribute("data-active", tab === "all");
      allBtn.addEventListener("click", () => {
        tab = "all";
        confirmResetAll = false;
        render();
      });

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.setAttribute("data-ct-close", "");
      closeBtn.title = "关闭 (Esc)";
      closeBtn.innerHTML = iconMarkup("x");
      closeBtn.addEventListener("click", closePicker);

      tabsEl.append(singleBtn, allBtn, closeBtn);
      head.append(targetEl, tabsEl);
      picker.appendChild(head);

      if (tab === "single") {
        const colorHeader = document.createElement("div");
        colorHeader.setAttribute("data-ct-sec-label", "");
        const colorTitle = document.createElement("span");
        colorTitle.textContent = "工作区颜色";
        const hexBadge = document.createElement("span");
        hexBadge.setAttribute("data-ct-hex", "");
        hexBadge.textContent = target.choice.color.toUpperCase();
        colorHeader.append(colorTitle, hexBadge);
        picker.appendChild(colorHeader);

        const swatches = document.createElement("div");
        swatches.setAttribute("data-ct-swatches", "");
        for (const color of PALETTE) {
          const button = document.createElement("button");
          button.type = "button";
          button.title = color;
          button.style.background = color;
          button.style.color = color;
          button.toggleAttribute("data-selected", color.toLowerCase() === target.choice.color.toLowerCase());
          button.addEventListener("click", () => {
            save(target.name, { ...target.choice, color });
            render();
          });
          swatches.appendChild(button);
        }
        const custom = document.createElement("input");
        custom.type = "color";
        custom.value = HEX_RE.test(target.choice.color) ? target.choice.color : "#6CC49B";
        custom.title = "自定义颜色";
        custom.addEventListener("change", () => {
          save(target.name, { ...target.choice, color: custom.value });
          render();
        });
        swatches.appendChild(custom);
        picker.appendChild(swatches);

        const iconHeader = document.createElement("div");
        iconHeader.setAttribute("data-ct-sec-label", "");
        const iconTitle = document.createElement("span");
        iconTitle.textContent = "工作区图标";
        iconHeader.appendChild(iconTitle);
        picker.appendChild(iconHeader);

        const search = document.createElement("input");
        search.type = "search";
        search.placeholder = `搜索 ${Object.keys(icons).length} 个图标…`;
        search.value = iconQuery;
        picker.appendChild(search);

        const grid = document.createElement("div");
        grid.setAttribute("data-ct-grid", "");
        picker.appendChild(grid);

        const renderIcons = () => {
          const query = iconQuery.trim().toLowerCase();
          const matches = Object.entries(icons)
            .filter(([iconName, { tags }]) => !query || iconName.includes(query) || tags.some((tag) => tag.includes(query)))
            .slice(0, 160);
          grid.innerHTML = "";
          for (const [iconName] of matches) {
            const button = document.createElement("button");
            button.type = "button";
            button.title = iconName;
            button.innerHTML = iconMarkup(iconName);
            button.toggleAttribute("data-selected", iconName === target.choice.icon);
            button.addEventListener("click", () => {
              save(target.name, { ...target.choice, icon: iconName });
              render();
            });
            grid.appendChild(button);
          }
        };
        search.addEventListener("input", () => {
          iconQuery = search.value;
          renderIcons();
        });
        renderIcons();

        const footer = document.createElement("div");
        footer.setAttribute("data-ct-footer", "");
        const hintSpan = document.createElement("span");
        hintSpan.textContent = "默认色也可在菜单栏 Color Tabs 修改";
        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.textContent = "恢复默认";
        resetBtn.addEventListener("click", () => {
          save(target.name, null);
          render();
        });
        footer.append(hintSpan, resetBtn);
        picker.appendChild(footer);
      } else {
        if (workspaces.length > 6) {
          const filter = document.createElement("input");
          filter.type = "search";
          filter.placeholder = "筛选工作区名称…";
          filter.value = wsQuery;
          filter.addEventListener("input", () => {
            wsQuery = filter.value;
            renderWorkspaceList();
          });
          picker.appendChild(filter);
        }

        const listEl = document.createElement("div");
        listEl.setAttribute("data-ct-ws-list", "");
        picker.appendChild(listEl);

        const renderWorkspaceList = () => {
          const q = wsQuery.trim().toLowerCase();
          const rows = collectWorkspaces().filter((w) => !q || w.displayLabel.toLowerCase().includes(q) || w.storageName.toLowerCase().includes(q));
          listEl.innerHTML = "";
          for (const ws of rows) {
            const row = document.createElement("div");
            row.setAttribute("data-ct-ws-row", "");
            row.style.setProperty("--ct-row-accent", ws.color);

            const info = document.createElement("div");
            info.setAttribute("data-ct-ws-info", "");
            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.setAttribute("data-ct-ws-edit", "");
            editBtn.title = `编辑「${ws.displayLabel}」图标与更多颜色`;
            editBtn.innerHTML = iconMarkup(ws.icon);
            editBtn.addEventListener("click", () => {
              activeSection = ws.section;
              tab = "single";
              iconQuery = "";
              render();
            });
            const nameEl = document.createElement("span");
            nameEl.setAttribute("data-ct-ws-name", "");
            nameEl.textContent = ws.displayLabel;
            nameEl.title = ws.displayLabel;
            const tagEl = document.createElement("span");
            tagEl.setAttribute("data-ct-ws-tag", "");
            tagEl.textContent = kindTagText(ws.kind);
            info.append(editBtn, nameEl, tagEl);

            const dots = document.createElement("div");
            dots.setAttribute("data-ct-ws-dots", "");
            for (const color of QUICK_SWATCHES) {
              const dot = document.createElement("button");
              dot.type = "button";
              dot.setAttribute("data-ct-qdot", "");
              dot.title = color;
              dot.style.background = color;
              dot.style.color = color;
              dot.toggleAttribute("data-selected", color.toLowerCase() === ws.color.toLowerCase());
              dot.addEventListener("click", () => {
                save(ws.storageName, { color, icon: ws.icon });
                renderWorkspaceList();
                updateAllFooter();
              });
              dots.appendChild(dot);
            }
            const custom = document.createElement("input");
            custom.type = "color";
            custom.value = HEX_RE.test(ws.color) ? ws.color : "#6CC49B";
            custom.title = "自定义颜色";
            custom.addEventListener("change", () => {
              save(ws.storageName, { color: custom.value, icon: ws.icon });
              renderWorkspaceList();
              updateAllFooter();
            });
            dots.appendChild(custom);

            if (ws.customized) {
              const rBtn = document.createElement("button");
              rBtn.type = "button";
              rBtn.setAttribute("data-ct-qreset", "");
              rBtn.title = "恢复默认色";
              rBtn.textContent = "↺";
              rBtn.addEventListener("click", () => {
                save(ws.storageName, null);
                renderWorkspaceList();
                updateAllFooter();
              });
              dots.appendChild(rBtn);
            }

            row.append(info, dots);
            listEl.appendChild(row);
          }
        };

        const footer = document.createElement("div");
        footer.setAttribute("data-ct-footer", "");
        const countSpan = document.createElement("span");
        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        const updateAllFooter = () => {
          const all = collectWorkspaces();
          const customCount = all.filter((w) => w.customized).length;
          countSpan.textContent = `已自定义 ${customCount} / ${all.length} 个工作区`;
          clearBtn.textContent = confirmResetAll ? "再次点击确认清空" : "全部恢复默认";
          clearBtn.style.visibility = customCount > 0 ? "visible" : "hidden";
        };
        clearBtn.addEventListener("click", () => {
          if (!confirmResetAll) {
            confirmResetAll = true;
            updateAllFooter();
            return;
          }
          confirmResetAll = false;
          resetAll();
          renderWorkspaceList();
          updateAllFooter();
        });
        footer.append(countSpan, clearBtn);
        picker.appendChild(footer);

        renderWorkspaceList();
        updateAllFooter();
      }

      positionPicker();
    }

    picker.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") closePicker();
    });

    document.body.appendChild(picker);
    render();
    document.addEventListener("mousedown", onOutsideClick, true);
  }

  window.__cdmColorTabsDebug = () => {
    const recentsEl = document.querySelector("[data-ct-section][data-ct-recents]");
    const workspaces = collectWorkspaces();
    return {
      ok: true,
      version: "1.6.1",
      recentsEnabled: RECENTS_BLOCK,
      recentsSoft: RECENTS_SOFT,
      defaultProjectColor: PROJECT_LOOK.color,
      recentsDefaultColor: RECENTS_LOOK.color,
      routinesDefaultColor: ROUTINES_LOOK.color,
      statusColors: { ...statusColors },
      totalBlocks: document.querySelectorAll("[data-ct-section]").length,
      colorBtnCount: document.querySelectorAll("[data-ct-color-btn]").length,
      activeStatusCount: document.querySelectorAll("[data-ct-color-btn][data-ct-has-status]").length,
      hasRecentsBlock: Boolean(recentsEl),
      recentsAccent: recentsEl?.style.getPropertyValue("--ct-accent") || null,
      recentsTitle: recentsEl?.getAttribute("data-ct-display") || null,
      recentsRows: recentsEl ? sidebar.rows(recentsEl).length : 0,
      customizedCount: workspaces.filter((w) => w.customized).length,
      workspaces: workspaces.map((w) => {
        const st = computeSectionStatus(w.section);
        return {
          name: w.storageName,
          display: w.displayLabel,
          kind: w.kind,
          color: w.color,
          icon: w.icon,
          customized: w.customized,
          activeState: st.activeState || null,
          hasUnread: st.hasUnread,
          counts: st.counts,
        };
      }),
    };
  };

  function onSsgThemeChanged(event) {
    statusColors = readStatusColors(event?.detail);
    refreshStatuses();
  }
  window.addEventListener("cdm:ssg-theme-changed", onSsgThemeChanged);
  const statusPoll = setInterval(refreshStatuses, 2000);

  api.watch(apply);
  api.onCleanup(() => {
    clearInterval(statusPoll);
    window.removeEventListener("cdm:ssg-theme-changed", onSsgThemeChanged);
    cancelAnimationFrame(orbitFrame);
    closePicker();
    delete window.__cdmColorTabsDebug;
    document.querySelectorAll("[data-ct-badge], [data-ct-color-btn], [data-ct-more], [data-ct-orbit], [data-ct-sparks]").forEach((el) => el.remove());
    document.querySelectorAll("[data-ct-section]").forEach((el) => el.style.removeProperty("--ct-accent"));
    for (const attribute of ATTRIBUTES) {
      document.querySelectorAll(`[${attribute}]`).forEach((el) => el.removeAttribute(attribute));
    }
  });
  apply();
}
