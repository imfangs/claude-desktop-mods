// Session Status Glow: color-codes individual sidebar session rows by live state
// (running, background command, waiting/needs-input, unread, failed), adds a priority
// triage shortcut (failed -> waiting -> unread) that jumps directly to the reading anchor
// with a floating + color-wash highlight animation, a sticky top status summary bar,
// subtle elapsed duration badges with stale alerts, and running/background animations.
function activate(api) {
  const { sidebar } = api;
  const ANIMATION = api.settings.runningAnimation;
  const BG_ANIMATION = api.settings.backgroundAnimation ?? "breathe";
  const SHORTCUT = api.settings.triageShortcut ?? "Alt+Backquote";
  const READING_ANCHOR = api.settings.readingAnchor ?? "latest-query";
  const FOCUS_HIGHLIGHT = api.settings.focusHighlight !== false;
  const ROW_STYLE = api.settings.rowStyle;
  const PALETTE_KEY = api.settings.palette;
  const INTENSITY_KEY = api.settings.intensity;
  const SHOW_SUMMARY = api.settings.showSummaryBar !== false;
  const SHOW_ELAPSED = api.settings.showElapsed !== false;
  const STALE_MINUTES = Number(api.settings.staleMinutes ?? 15);
  const WAITING_PULSE = api.settings.waitingPulse;
  const TINT_TITLE = api.settings.tintTitle;

  const PALETTES = {
    traffic: {
      running: "#38BDF8",
      background: "#A855F7",
      waiting: "#F59E0B",
      unread: "#22C55E",
      failed: "#EF4444",
    },
    claude: {
      running: "#D97757",
      background: "#B48EAD",
      waiting: "#EAB308",
      unread: "#4ADE80",
      failed: "#E05252",
    },
    neon: {
      running: "#00D4FF",
      background: "#C084FC",
      waiting: "#FFD60A",
      unread: "#00E676",
      failed: "#FF3B6B",
    },
    soft: {
      running: "#60A5FA",
      background: "#C4B5FD",
      waiting: "#FBBF24",
      unread: "#6EE7B7",
      failed: "#F87171",
    },
  };

  const INTENSITIES = {
    subtle: { bg: 8, bgSelected: 16, bgBreathe: 18, border: 26, glow: 20, shimmer: 20, text: 22 },
    medium: { bg: 13, bgSelected: 22, bgBreathe: 28, border: 38, glow: 34, shimmer: 30, text: 32 },
    vivid: { bg: 20, bgSelected: 30, bgBreathe: 38, border: 55, glow: 48, shimmer: 42, text: 44 },
  };

  // Priority order for inbox triage:
  // 1) failed, 2) waiting, 3) unread, 4) running, 5) background
  const TRIAGE_ORDER = ["failed", "waiting", "unread", "running", "background"];
  const STATE_META = {
    failed: { label: "报错", hint: "定位到异常位置" },
    waiting: { label: "待输入", hint: READING_ANCHOR === "latest-query" ? "定位到最新提问" : "定位到待处理卡片" },
    unread: { label: "未读", hint: READING_ANCHOR === "latest-query" ? "定位到最新提问" : "从这里开始阅读" },
    running: { label: "运行中", hint: "定位到最新进展" },
    background: { label: "后台", hint: "后台命令运行中" },
  };

  const SUMMARY_ORDER = [
    { key: "failed", label: "出错" },
    { key: "waiting", label: "等你" },
    { key: "running", label: "运行" },
    { key: "background", label: "后台" },
    { key: "unread", label: "未读" },
  ];

  const CODE_LABELS = {
    Backquote: "`", Tab: "Tab", Space: "Space", Minus: "-", Equal: "=",
    BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";",
    Quote: "'", Comma: ",", Period: ".", Slash: "/",
    ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
    AltLeft: "左⌥", AltRight: "右⌥", MetaLeft: "左⌘", MetaRight: "右⌘",
    ControlLeft: "左⌃", ControlRight: "右⌃", ShiftLeft: "左⇧", ShiftRight: "右⇧",
  };

  function parseShortcutSpec(raw) {
    if (!raw || raw === "none") return null;
    if (raw.startsWith("Solo:") || raw.startsWith("Double:")) {
      const isDouble = raw.startsWith("Double:");
      const code = raw.slice(isDouble ? 7 : 5).trim();
      if (!code) return null;
      const base = CODE_LABELS[code] || code;
      return {
        kind: isDouble ? "double-mod" : "solo-mod",
        code,
        label: isDouble ? `双击${base}` : base,
      };
    }
    const legacy = {
      "alt+backquote": "Alt+Backquote",
      "alt+tab": "Alt+Tab",
      "alt+bracket": "Alt+BracketRight",
      "cmd+shift+j": "Meta+Shift+KeyJ",
      "ctrl+period": "Control+Period",
      "alt+shift+j": "Alt+Shift+KeyJ",
    };
    const norm = legacy[raw] || raw;
    const parts = norm.split("+").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return null;
    const code = parts[parts.length - 1];
    const mods = new Set(parts.slice(0, -1).map((m) => m.toLowerCase()));
    const spec = {
      kind: "combo",
      meta: mods.has("meta") || mods.has("cmd") || mods.has("command"),
      ctrl: mods.has("control") || mods.has("ctrl"),
      alt: mods.has("alt") || mods.has("option"),
      shift: mods.has("shift"),
      code,
    };
    const sym = (spec.ctrl ? "⌃" : "") + (spec.alt ? "⌥" : "") + (spec.shift ? "⇧" : "") + (spec.meta ? "⌘" : "");
    const keyLbl = CODE_LABELS[code]
      || (code.startsWith("Key") ? code.slice(3) : (code.startsWith("Digit") ? code.slice(5) : code));
    spec.label = sym + keyLbl;
    return spec;
  }

  function parseShortcutList(raw, maxCount = 3) {
    const tokens = Array.isArray(raw)
      ? raw.map((s) => String(s || "").trim())
      : String(raw || "").split(",").map((s) => s.trim());
    const list = [];
    const seen = new Set();
    for (const token of tokens) {
      const spec = parseShortcutSpec(token);
      if (!spec) continue;
      const canon = spec.kind === "combo"
        ? `combo:${spec.ctrl ? 1 : 0}${spec.alt ? 1 : 0}${spec.shift ? 1 : 0}${spec.meta ? 1 : 0}:${spec.code}`
        : `${spec.kind}:${spec.code}`;
      if (seen.has(canon)) continue;
      seen.add(canon);
      list.push(spec);
      if (list.length >= maxCount) break;
    }
    return list;
  }

  const PARSED_SHORTCUTS = parseShortcutList(SHORTCUT, 3);
  const SOLO_OR_DOUBLE_MODS = PARSED_SHORTCUTS.filter((s) => s.kind === "solo-mod" || s.kind === "double-mod");
  const COMBO_SHORTCUTS = PARSED_SHORTCUTS.filter((s) => s.kind === "combo");
  const SHORTCUT_LABELS = PARSED_SHORTCUTS.map((s) => s.label);
  const SHORTCUT_LABEL = SHORTCUT_LABELS[0] || "";
  const ALL_SHORTCUTS_LABEL = SHORTCUT_LABELS.join(" / ");
  const NEXT_BTN_SHORTCUT_LABEL = SHORTCUT_LABELS.length <= 1
    ? SHORTCUT_LABEL
    : (ALL_SHORTCUTS_LABEL.length <= 10 ? ALL_SHORTCUTS_LABEL : `${SHORTCUT_LABELS[0]} +${SHORTCUT_LABELS.length - 1}`);

  const TIMED_STATES = new Set(["running", "background", "waiting"]);

  const colors = PALETTES[PALETTE_KEY] ?? PALETTES.traffic;
  const level = INTENSITIES[INTENSITY_KEY] ?? INTENSITIES.medium;

  const ORBIT_DASH = 56;
  const ORBIT_SPEED = 165; // px per second
  const SPARK_COUNT = 10;

  // Persist state entry timestamps across hot reloads: { [rowKey]: { state, since } }
  const stateSince = new Map();
  const savedSince = api.storage.get("stateSince");
  if (savedSince && typeof savedSince === "object") {
    const cutoff = Date.now() - 24 * 3600 * 1000;
    for (const [k, v] of Object.entries(savedSince)) {
      if (v && typeof v.state === "string" && typeof v.since === "number" && v.since > cutoff) {
        stateSince.set(k, { state: v.state, since: v.since });
      }
    }
  }
  let sinceDirty = false;
  function flushSince() {
    if (!sinceDirty) return;
    sinceDirty = false;
    api.storage.set("stateSince", Object.fromEntries(stateSince));
  }

  const ROW_STYLE_CSS = {
    "tint-bar": `
      [data-ssg-state] {
        background-color: color-mix(in srgb, var(--ssg-color) ${level.bg}%, transparent) !important;
        box-shadow: inset 3px 0 0 0 var(--ssg-color),
                    inset 0 0 0 1px color-mix(in srgb, var(--ssg-color) ${Math.round(level.border * 0.6)}%, transparent);
      }
      [data-ssg-state][data-selected] {
        background-color: color-mix(in srgb, var(--ssg-color) ${level.bgSelected}%, transparent) !important;
      }`,
    tint: `
      [data-ssg-state] {
        background-color: color-mix(in srgb, var(--ssg-color) ${level.bg}%, transparent) !important;
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ssg-color) ${Math.round(level.border * 0.55)}%, transparent);
      }
      [data-ssg-state][data-selected] {
        background-color: color-mix(in srgb, var(--ssg-color) ${level.bgSelected}%, transparent) !important;
      }`,
    bar: `
      [data-ssg-state] {
        box-shadow: inset 3px 0 0 0 var(--ssg-color);
      }
      [data-ssg-state]:hover, [data-ssg-state][data-selected] {
        background-color: color-mix(in srgb, var(--ssg-color) ${level.bg}%, transparent) !important;
      }`,
    outline: `
      [data-ssg-state] {
        background-color: color-mix(in srgb, var(--ssg-color) ${Math.round(level.bg * 0.5)}%, transparent) !important;
        box-shadow: inset 0 0 0 1.25px color-mix(in srgb, var(--ssg-color) ${level.border}%, transparent);
      }
      [data-ssg-state][data-selected] {
        background-color: color-mix(in srgb, var(--ssg-color) ${level.bgSelected}%, transparent) !important;
      }`,
  };

  function animCss(stateName, kind, slow) {
    const sel = `[data-ssg-state="${stateName}"]`;
    const durPulse = slow ? "2.8s" : "2.0s";
    const durShimmer = slow ? "2.8s" : "2.1s";
    const durBreathe = slow ? "3.2s" : "2.4s";
    const durBar = slow ? "2.2s" : "1.5s";
    switch (kind) {
      case "pulse":
        return `
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-pulse ${durPulse} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ssg-color) 70%, transparent); }
          }`;
      case "shimmer":
        return `
          ${sel} {
            background-image: linear-gradient(
              105deg,
              transparent 32%,
              color-mix(in srgb, var(--ssg-color) ${level.shimmer}%, transparent) 50%,
              transparent 68%
            ) !important;
            background-size: 240% 100% !important;
            background-repeat: no-repeat !important;
          }
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-shimmer ${durShimmer} linear infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { background-color: color-mix(in srgb, var(--ssg-color) ${level.bgBreathe}%, transparent) !important; }
          }`;
      case "breathe":
        return `
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-breathe ${durBreathe} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { background-color: color-mix(in srgb, var(--ssg-color) ${level.bgBreathe}%, transparent) !important; }
          }`;
      case "bar":
        return `
          ${sel} {
            background-image: linear-gradient(90deg, transparent, var(--ssg-color), transparent) !important;
            background-size: 42% 2px !important;
            background-position: -70% 100% !important;
            background-repeat: no-repeat !important;
          }
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-bar ${durBar} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} {
              background-image: linear-gradient(var(--ssg-color), var(--ssg-color)) !important;
              background-size: 100% 2px !important;
              background-position: 0 100% !important;
            }
          }`;
      case "sparks":
        return `
          ${sel} { isolation: isolate; }
          @media (prefers-reduced-motion: reduce) {
            ${sel} [data-ssg-sparks] { display: none; }
          }`;
      default:
        return "";
    }
  }

  const WAITING_CSS = WAITING_PULSE
    ? `
      @keyframes ssg-wait-pulse {
        50% {
          box-shadow: inset 3px 0 0 0 var(--ssg-color),
                      inset 0 0 0 1.25px color-mix(in srgb, var(--ssg-color) 75%, transparent),
                      0 0 8px color-mix(in srgb, var(--ssg-color) ${Math.round(level.glow * 0.8)}%, transparent);
        }
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ssg-state="waiting"] { animation: ssg-wait-pulse 2.6s ease-in-out infinite; }
      }`
    : "";

  const TITLE_TINT_CSS = TINT_TITLE
    ? `
      [data-row-key][data-ssg-state] [data-row-main-button],
      [data-row-key] [data-ssg-state] [data-row-main-button] {
        color: color-mix(in oklab, var(--ssg-color) ${level.text}%, currentColor) !important;
      }
      [data-row-key][data-ssg-state="running"] [data-row-main-button],
      [data-row-key] [data-ssg-state="running"] [data-row-main-button],
      [data-row-key][data-ssg-state="background"] [data-row-main-button],
      [data-row-key] [data-ssg-state="background"] [data-row-main-button],
      [data-row-key][data-ssg-state="waiting"] [data-row-main-button],
      [data-row-key] [data-ssg-state="waiting"] [data-row-main-button],
      [data-row-key][data-ssg-state="failed"] [data-row-main-button],
      [data-row-key] [data-ssg-state="failed"] [data-row-main-button] {
        font-weight: 500 !important;
      }`
    : "";

  api.css(`
    @keyframes ssg-pulse {
      50% {
        box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ssg-color) 85%, transparent),
                    0 0 10px color-mix(in srgb, var(--ssg-color) ${level.glow}%, transparent);
      }
    }
    @keyframes ssg-shimmer {
      from { background-position: 160% 0; }
      to { background-position: -60% 0; }
    }
    @keyframes ssg-breathe {
      50% {
        background-color: color-mix(in srgb, var(--ssg-color) ${level.bgBreathe}%, transparent);
        box-shadow: inset 3px 0 0 0 var(--ssg-color),
                    0 0 8px color-mix(in srgb, var(--ssg-color) ${Math.round(level.glow * 0.75)}%, transparent);
      }
    }
    @keyframes ssg-bar {
      from { background-position: -70% 100%; }
      to { background-position: 170% 100%; }
    }
    @keyframes ssg-ember {
      0% { bottom: -3px; transform: translateX(0) scale(1); opacity: 0; }
      20% { opacity: 0.95; }
      100% { bottom: var(--rise); transform: translateX(var(--drift)) scale(0.3); opacity: 0; }
    }
    @keyframes ssg-bg-dot {
      0%, 100% { opacity: 0.45; transform: scale(0.85); }
      50% { opacity: 1; transform: scale(1.15); }
    }
    @keyframes ssg-stale-blink {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.55; }
    }
    @keyframes ssg-jump-flash {
      0% { box-shadow: 0 0 0 2px var(--ssg-color, #38BDF8), 0 0 16px color-mix(in srgb, var(--ssg-color, #38BDF8) 70%, transparent); }
      100% { box-shadow: 0 0 0 0 transparent; }
    }
    @keyframes ssg-focus-float {
      0% {
        transform: translateY(0) scale(1);
        background-color: color-mix(in srgb, var(--ssg-focus-color) 0%, transparent);
        box-shadow: inset 3px 0 0 0 transparent, 0 0 0 0 transparent;
      }
      14% {
        transform: translateY(-5px) scale(1.006);
        background-color: color-mix(in srgb, var(--ssg-focus-color) 18%, transparent);
        box-shadow: inset 3.5px 0 0 0 var(--ssg-focus-color),
                    inset 0 0 0 1px color-mix(in srgb, var(--ssg-focus-color) 42%, transparent),
                    0 14px 32px -6px color-mix(in srgb, var(--ssg-focus-color) 32%, rgba(0,0,0,0.28));
      }
      42% {
        transform: translateY(-3px) scale(1.003);
        background-color: color-mix(in srgb, var(--ssg-focus-color) 12%, transparent);
        box-shadow: inset 3.5px 0 0 0 var(--ssg-focus-color),
                    inset 0 0 0 1px color-mix(in srgb, var(--ssg-focus-color) 30%, transparent),
                    0 10px 24px -6px color-mix(in srgb, var(--ssg-focus-color) 22%, rgba(0,0,0,0.20));
      }
      68% {
        transform: translateY(-4px) scale(1.004);
        background-color: color-mix(in srgb, var(--ssg-focus-color) 16%, transparent);
        box-shadow: inset 3.5px 0 0 0 var(--ssg-focus-color),
                    inset 0 0 0 1px color-mix(in srgb, var(--ssg-focus-color) 36%, transparent),
                    0 12px 26px -6px color-mix(in srgb, var(--ssg-focus-color) 26%, rgba(0,0,0,0.22));
      }
      100% {
        transform: translateY(0) scale(1);
        background-color: color-mix(in srgb, var(--ssg-focus-color) 0%, transparent);
        box-shadow: inset 3px 0 0 0 transparent, 0 0 0 0 transparent;
      }
    }
    @keyframes ssg-focus-sweep {
      0% { background-position: 140% 0; }
      100% { background-position: -60% 0; }
    }
    @keyframes ssg-focus-reduced {
      0% { background-color: color-mix(in srgb, var(--ssg-focus-color) 20%, transparent); box-shadow: inset 3.5px 0 0 0 var(--ssg-focus-color); }
      75% { background-color: color-mix(in srgb, var(--ssg-focus-color) 12%, transparent); box-shadow: inset 3.5px 0 0 0 var(--ssg-focus-color); }
      100% { background-color: transparent; box-shadow: inset 3.5px 0 0 0 transparent; }
    }
    @keyframes ssg-toast-in {
      0% { opacity: 0; transform: translate(-50%, -8px) scale(0.96); }
      100% { opacity: 1; transform: translate(-50%, 0) scale(1); }
    }

    [data-ssg-state] {
      position: relative;
      border-radius: var(--df-radius-pill, 8px);
      transition: background-color 180ms ease, box-shadow 180ms ease;
    }
    [data-ssg-state="running"]    { --ssg-color: ${colors.running}; }
    [data-ssg-state="background"] { --ssg-color: ${colors.background}; }
    [data-ssg-state="waiting"]    { --ssg-color: ${colors.waiting}; }
    [data-ssg-state="unread"]     { --ssg-color: ${colors.unread}; }
    [data-ssg-state="failed"]     { --ssg-color: ${colors.failed}; }

    [data-ssg-flash] {
      animation: ssg-jump-flash 1.1s ease-out !important;
    }

    /* Target reading block float + color-wash highlight inside transcript */
    [data-ssg-focus-block] {
      position: relative;
      border-radius: 12px !important;
      padding: 10px 14px !important;
      margin-left: -14px !important;
      margin-right: -14px !important;
      scroll-margin-top: 34px !important;
      will-change: transform, background-color, box-shadow;
      background-image: linear-gradient(
        105deg,
        transparent 30%,
        color-mix(in srgb, var(--ssg-focus-color) 20%, transparent) 50%,
        transparent 70%
      );
      background-size: 240% 100%;
      background-repeat: no-repeat;
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ssg-focus-block] {
        animation: ssg-focus-float 2.6s cubic-bezier(0.22, 1, 0.36, 1) forwards,
                   ssg-focus-sweep 1.5s ease-out 0.12s 1;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      [data-ssg-focus-block] {
        background-image: none;
        animation: ssg-focus-reduced 2.2s ease-out forwards;
      }
    }

    /* Compact floating HUD toast when cycling inbox via shortcut */
    [data-ssg-toast] {
      position: fixed; top: 14px; left: 50%; transform: translateX(-50%); z-index: 2147483646;
      display: inline-flex; align-items: center; gap: 8px;
      padding: 7px 13px; border-radius: 999px; pointer-events: none;
      font: 500 12px/1.2 -apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif;
      color: var(--cds-text-primary, #F2F0E9);
      background: color-mix(in srgb, var(--cds-surface-2, #232321) 92%, transparent);
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
      border: 1px solid color-mix(in srgb, var(--toast-color, #38BDF8) 46%, transparent);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.34), 0 0 0 1px rgba(255, 255, 255, 0.05) inset;
      animation: ssg-toast-in 180ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
      transition: opacity 260ms ease, transform 260ms ease;
    }
    [data-ssg-toast][data-hiding="1"] {
      opacity: 0; transform: translate(-50%, -6px) scale(0.97);
    }
    [data-ssg-toast] .ssg-t-dot {
      width: 7px; height: 7px; border-radius: 50%;
      background: var(--toast-color, #38BDF8);
      box-shadow: 0 0 8px var(--toast-color, #38BDF8);
      flex-shrink: 0;
    }
    [data-ssg-toast] .ssg-t-badge {
      font-size: 11px; font-weight: 600;
      color: var(--toast-color, #38BDF8);
    }
    [data-ssg-toast] .ssg-t-sub {
      opacity: 0.72; font-size: 11.5px;
      max-width: 240px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    [data-ssg-toast] .ssg-t-kbd {
      font: 500 10px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
      padding: 2.5px 5px; border-radius: 5px; opacity: 0.72;
      background: color-mix(in srgb, currentColor 10%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
    }

    /* Right-side compact meta container (elapsed timer + background breathing dot). */
    [data-ssg-meta] {
      position: absolute; right: 10px; top: 50%; transform: translateY(-50%);
      display: inline-flex; align-items: center; gap: 5px;
      pointer-events: none; z-index: 3;
      transition: opacity 140ms ease;
    }
    /* When the row has Claude's native right-side status dot ([data-row-decoration]), sit cleanly to its left. */
    [data-ssg-state="running"] > [data-ssg-meta],
    [data-ssg-state="waiting"] > [data-ssg-meta],
    [data-ssg-state]:has([data-row-decoration]) > [data-ssg-meta] {
      right: 30px;
    }
    /* Reserve room on the main title button so long titles ellipsize cleanly before the timer chip. */
    [data-ssg-has-meta="1"] [data-row-main-button] {
      padding-right: 52px !important;
    }
    [data-ssg-has-meta="1"]:is([data-ssg-state="running"], [data-ssg-state="waiting"], :has([data-row-decoration])) [data-row-main-button] {
      padding-right: 72px !important;
    }
    /* Hide meta on row hover so native more-options/archive controls stay unobstructed. */
    [data-ssg-state]:hover > [data-ssg-meta],
    [data-ssg-state]:focus-within > [data-ssg-meta] {
      opacity: 0;
    }
    [data-ssg-bg-dot] {
      width: 6px; height: 6px; border-radius: 50%;
      background: var(--ssg-color);
      box-shadow: 0 0 6px color-mix(in srgb, var(--ssg-color) 70%, transparent);
      flex-shrink: 0;
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ssg-bg-dot] { animation: ssg-bg-dot 2.2s ease-in-out infinite; }
    }
    [data-ssg-timer] {
      font: 500 10px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      padding: 2px 5px; border-radius: 5px;
      color: color-mix(in oklab, var(--ssg-color) 80%, currentColor);
      background: color-mix(in srgb, var(--ssg-color) 16%, transparent);
      border: 1px solid color-mix(in srgb, var(--ssg-color) 24%, transparent);
      letter-spacing: -0.01em;
    }
    [data-ssg-timer][data-ssg-stale="1"] {
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 20%, transparent);
      border-color: color-mix(in srgb, #F59E0B 50%, transparent);
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ssg-timer][data-ssg-stale="1"] { animation: ssg-stale-blink 2.0s ease-in-out infinite; }
    }

    /* Sticky top summary pill bar */
    [data-ssg-summary] {
      position: sticky; top: 0; z-index: 20;
      display: flex; flex-wrap: wrap; align-items: center; gap: 5px;
      padding: 6px 8px; margin: 0 0 6px;
      border-radius: 10px;
      background: color-mix(in srgb, var(--cds-surface-1, #1e1e1c) 84%, transparent);
      backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
      border: 1px solid color-mix(in srgb, currentColor 10%, transparent);
    }
    [data-ssg-summary][hidden] { display: none !important; }
    [data-ssg-pill], [data-ssg-next-btn] {
      all: unset; box-sizing: border-box;
      display: inline-flex; align-items: center; gap: 4px;
      padding: 3px 7px; border-radius: 999px; cursor: pointer;
      font: 500 11px/1.2 system-ui, -apple-system, sans-serif;
      font-variant-numeric: tabular-nums;
      color: color-mix(in oklab, var(--pill-color) 75%, currentColor);
      background: color-mix(in srgb, var(--pill-color) 14%, transparent);
      border: 1px solid color-mix(in srgb, var(--pill-color) 28%, transparent);
      transition: background-color 120ms ease, transform 100ms ease, border-color 120ms ease;
    }
    [data-ssg-next-btn] {
      --pill-color: var(--next-color, #F59E0B);
      font-weight: 600;
      background: color-mix(in srgb, var(--pill-color) 20%, transparent);
      border-color: color-mix(in srgb, var(--pill-color) 42%, transparent);
    }
    [data-ssg-pill]:hover, [data-ssg-next-btn]:hover {
      background: color-mix(in srgb, var(--pill-color) 26%, transparent);
      border-color: color-mix(in srgb, var(--pill-color) 56%, transparent);
    }
    [data-ssg-pill]:active, [data-ssg-next-btn]:active { transform: scale(0.96); }
    [data-ssg-pill] i {
      width: 6px; height: 6px; border-radius: 50%;
      background: var(--pill-color); flex-shrink: 0;
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ssg-pill="running"] i, [data-ssg-pill="background"] i {
        animation: ssg-bg-dot 1.8s ease-in-out infinite;
      }
    }

    [data-ssg-sparks] {
      position: absolute; inset: 0; z-index: 0; overflow: hidden; border-radius: inherit; pointer-events: none;
    }
    [data-ssg-sparks] i {
      position: absolute; left: var(--x); width: var(--size); height: var(--size); border-radius: 50%;
      background: var(--ssg-color); box-shadow: 0 0 5px var(--ssg-color); opacity: 0;
      animation: ssg-ember var(--duration) ease-out var(--delay) infinite;
    }

    ${ROW_STYLE_CSS[ROW_STYLE] ?? ROW_STYLE_CSS["tint-bar"]}
    ${TITLE_TINT_CSS}
    ${animCss("running", ANIMATION, false)}
    ${animCss("background", BG_ANIMATION, true)}
    ${WAITING_CSS}

    [data-ssg-orbit] {
      position: absolute; inset: 0; width: 100%; height: 100%; z-index: 2;
      pointer-events: none; overflow: visible;
      filter: drop-shadow(0 0 3px var(--ssg-color));
    }
    [data-ssg-orbit] rect {
      x: 0.75px; y: 0.75px;
      width: calc(100% - 1.5px); height: calc(100% - 1.5px);
      rx: calc(var(--ssg-radius, 8px) - 0.75px);
      fill: none; stroke: var(--ssg-color); stroke-width: 1.5px; stroke-linecap: round;
      stroke-dasharray: 0 100000;
    }
    @media (prefers-reduced-motion: reduce) {
      [data-ssg-orbit] rect { stroke-dasharray: none; opacity: 0.65; }
    }
  `);

  const orbitPhases = new Map();
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let orbitFrame = null;
  let lastFrameTime = null;

  function rowRadius(row) {
    const parsed = parseFloat(getComputedStyle(row).borderTopLeftRadius);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 8;
  }

  function stepOrbits(now) {
    const elapsed = lastFrameTime === null ? 0 : Math.min((now - lastFrameTime) / 1000, 0.1);
    lastFrameTime = now;
    const orbits = [...document.querySelectorAll("[data-ssg-orbit]")].filter((orbit) => orbit.parentElement);
    for (const orbit of orbits) {
      const parent = orbit.parentElement;
      const w = parent.offsetWidth;
      const h = parent.offsetHeight;
      if (w <= 0 || h <= 0) continue;
      const r = Math.min(rowRadius(parent), h / 2);
      const perimeter = Math.max(2 * (w + h - 3) - (8 - 2 * Math.PI) * r, 40);
      const dash = Math.min(ORBIT_DASH, perimeter * 0.32);
      const speed = orbit.dataset.slow === "1" ? ORBIT_SPEED * 0.65 : ORBIT_SPEED;
      const phase = ((orbitPhases.get(orbit.dataset.key) || 0) + (speed * elapsed) / perimeter) % 1;
      orbitPhases.set(orbit.dataset.key, phase);
      orbit.style.setProperty("--ssg-radius", `${r}px`);
      orbit.firstChild.style.strokeDasharray = `${dash} ${Math.max(perimeter - dash, 1)}`;
      orbit.firstChild.style.strokeDashoffset = String(-phase * perimeter);
    }
    orbitFrame = orbits.length ? requestAnimationFrame(stepOrbits) : null;
    if (!orbitFrame) lastFrameTime = null;
  }

  function updateOrbit(row, active, rowKey, slow) {
    let orbit = row.querySelector(":scope > [data-ssg-orbit]");
    if (!active) {
      orbit?.remove();
      return;
    }
    if (!orbit) {
      orbit = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      orbit.setAttribute("data-ssg-orbit", "");
      orbit.setAttribute("aria-hidden", "true");
      orbit.dataset.key = rowKey;
      orbit.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "rect"));
      row.appendChild(orbit);
    }
    orbit.dataset.slow = slow ? "1" : "0";
    if (!orbitFrame && !reducedMotion.matches) orbitFrame = requestAnimationFrame(stepOrbits);
  }

  const between = (min, max) => (min + Math.random() * (max - min)).toFixed(2);

  function updateSparks(row, active) {
    let sparks = row.querySelector(":scope > [data-ssg-sparks]");
    if (!active) {
      sparks?.remove();
      return;
    }
    if (sparks) return;
    sparks = document.createElement("span");
    sparks.setAttribute("data-ssg-sparks", "");
    sparks.setAttribute("aria-hidden", "true");
    for (let i = 0; i < SPARK_COUNT; i++) {
      const spark = document.createElement("i");
      spark.style.cssText = `--x: ${between(3, 95)}%; --size: ${between(1.8, 3.2)}px; --rise: ${between(55, 110)}%;
        --drift: ${between(-10, 10)}px; --duration: ${between(1.4, 2.8)}s; --delay: -${between(0, 2.8)}s;`;
      sparks.appendChild(spark);
    }
    row.appendChild(sparks);
  }

  function formatDuration(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    if (sec < 10) return "";
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m`;
    const hr = Math.floor(min / 60);
    const rem = min % 60;
    return rem > 0 ? `${hr}h${rem}m` : `${hr}h`;
  }

  function updateMeta(row, state, rowKey, now) {
    const wantDot = state === "background";
    let timerText = "";
    let isStale = false;
    if (SHOW_ELAPSED && TIMED_STATES.has(state) && rowKey) {
      const rec = stateSince.get(rowKey);
      if (rec && rec.state === state) {
        const elapsedMs = now - rec.since;
        timerText = formatDuration(elapsedMs);
        if (STALE_MINUTES > 0 && (state === "running" || state === "background") && elapsedMs >= STALE_MINUTES * 60_000) {
          isStale = true;
          if (timerText) timerText += "!";
        }
      }
    }

    let meta = row.querySelector(":scope > [data-ssg-meta]");
    if (!wantDot && !timerText) {
      meta?.remove();
      row.removeAttribute("data-ssg-has-meta");
      return;
    }
    row.setAttribute("data-ssg-has-meta", "1");
    if (!meta) {
      meta = document.createElement("span");
      meta.setAttribute("data-ssg-meta", "");
      meta.setAttribute("aria-hidden", "true");
      row.appendChild(meta);
    }

    let dot = meta.querySelector(":scope > [data-ssg-bg-dot]");
    if (wantDot && !dot) {
      dot = document.createElement("span");
      dot.setAttribute("data-ssg-bg-dot", "");
      dot.title = "Background command running";
      meta.prepend(dot);
    } else if (!wantDot && dot) {
      dot.remove();
    }

    let timer = meta.querySelector(":scope > [data-ssg-timer]");
    if (timerText) {
      if (!timer) {
        timer = document.createElement("span");
        timer.setAttribute("data-ssg-timer", "");
        meta.appendChild(timer);
      }
      if (timer.textContent !== timerText) timer.textContent = timerText;
      const staleVal = isStale ? "1" : "0";
      if (timer.getAttribute("data-ssg-stale") !== staleVal) timer.setAttribute("data-ssg-stale", staleVal);
    } else if (timer) {
      timer.remove();
    }
  }

  // ---- Floating Toast Feedback ----
  let toastEl = null;
  let toastTimer = null;
  let toastRemoveTimer = null;

  function showToast({ color, badge, title, hint }) {
    clearTimeout(toastTimer);
    clearTimeout(toastRemoveTimer);
    toastEl?.remove();
    toastEl = document.createElement("div");
    toastEl.setAttribute("data-ssg-toast", "");
    toastEl.style.setProperty("--toast-color", color || colors.running);
    const dot = document.createElement("span");
    dot.className = "ssg-t-dot";
    toastEl.appendChild(dot);
    if (badge) {
      const b = document.createElement("span");
      b.className = "ssg-t-badge";
      b.textContent = badge;
      toastEl.appendChild(b);
    }
    if (title) {
      const t = document.createElement("span");
      t.className = "ssg-t-sub";
      t.textContent = title;
      toastEl.appendChild(t);
    }
    if (hint) {
      const h = document.createElement("span");
      h.className = "ssg-t-kbd";
      h.textContent = hint;
      toastEl.appendChild(h);
    }
    document.body.appendChild(toastEl);
    toastTimer = setTimeout(() => {
      if (!toastEl) return;
      toastEl.setAttribute("data-hiding", "1");
      toastRemoveTimer = setTimeout(() => {
        toastEl?.remove();
        toastEl = null;
      }, 280);
    }, 2200);
  }

  // ---- Reading Anchor Locator & Float + Color-Wash Highlight ----
  let focusClearTimer = null;
  let pendingLocateTimer = null;
  let settleTimers = [];
  let userScrolledDuringSettle = false;

  function clearSettleGuards() {
    for (const id of settleTimers) clearTimeout(id);
    settleTimers = [];
  }

  function onUserManualScroll() {
    userScrolledDuringSettle = true;
    clearSettleGuards();
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 12 && rect.height > 10;
  }

  function isUserQueryRow(row) {
    const el = row?.querySelector?.('[data-cds="UserMessage"], [data-testid="user-message"]');
    return Boolean(el && (el.innerText || "").trim().length > 0);
  }

  function isAssistantContentRow(row) {
    return Boolean(row?.querySelector?.('[data-cds="AssistantMessage"], [data-testid="assistant-message"], [data-cds="AskUserQuestion"], [data-cds="Prose"]'));
  }

  function findLatestUserQueryRow(tRows, preferWithReply = false) {
    const userIndices = [];
    for (let i = 0; i < tRows.length; i++) {
      if (isUserQueryRow(tRows[i])) userIndices.push(i);
    }
    if (!userIndices.length) return null;
    if (preferWithReply && userIndices.length > 1) {
      const lastIdx = userIndices[userIndices.length - 1];
      const hasReplyAfterLast = tRows.slice(lastIdx + 1).some(isAssistantContentRow);
      if (!hasReplyAfterLast) {
        for (let k = userIndices.length - 2; k >= 0; k--) {
          const idx = userIndices[k];
          if (tRows.slice(idx + 1, userIndices[k + 1]).some(isAssistantContentRow)) {
            return { el: tRows[idx], index: idx };
          }
        }
      }
    }
    const idx = userIndices[userIndices.length - 1];
    return { el: tRows[idx], index: idx };
  }

  function findLatestTurnStartRow(tRows) {
    if (!tRows.length) return null;
    const lastRow = tRows[tRows.length - 1];
    const lastTurnKey = lastRow.querySelector("[data-turn-key]")?.getAttribute("data-turn-key");
    if (lastTurnKey) {
      const firstOfTurn = tRows.find((r) => r.querySelector("[data-turn-key]")?.getAttribute("data-turn-key") === lastTurnKey);
      if (firstOfTurn) return firstOfTurn;
    }
    const firstAssistant = tRows.find(isAssistantContentRow);
    return firstAssistant || tRows[0];
  }

  function findReadingTarget(state) {
    const col = document.querySelector("[data-epitaxy-chat-column]");
    let scope = col || document;
    let tRows = [...scope.querySelectorAll("[data-transcript-row]")].filter(isVisible);
    if (!tRows.length && scope !== document) {
      scope = document;
      tRows = [...document.querySelectorAll("[data-transcript-row]")].filter(isVisible);
    }

    const latestUser = findLatestUserQueryRow(tRows, state === "unread");

    // 1. Failed: prefer error banner / alert / retry block; if it sits in the same screen as
    // the latest user query in latest-query mode, anchor at the query so both are visible together.
    if (state === "failed") {
      const errCandidates = [
        ...scope.querySelectorAll('[data-testid*="error"], [data-testid="failed-send-retry"], [role="alert"], [data-cds="Banner"]'),
      ].filter(isVisible);
      if (errCandidates.length) {
        const lastErr = errCandidates[errCandidates.length - 1];
        const errRow = lastErr.closest("[data-transcript-row]") || lastErr;
        if (READING_ANCHOR === "latest-query" && latestUser) {
          const span = errRow.getBoundingClientRect().bottom - latestUser.el.getBoundingClientRect().top;
          if (span > 0 && span <= window.innerHeight * 0.78) {
            return { el: latestUser.el, block: "start", kind: "user-query-with-error" };
          }
        }
        return { el: errRow, block: "center", kind: "error-card" };
      }
      if (READING_ANCHOR === "latest-query" && latestUser) {
        return { el: latestUser.el, block: "start", kind: "user-query" };
      }
      if (tRows.length) return { el: tRows[tRows.length - 1], block: "center", kind: "last-row" };
      return null;
    }

    // 2. Running / background: jump straight to the latest live progress row at the bottom
    if (state === "running" || state === "background") {
      if (tRows.length) {
        const latest = tRows[tRows.length - 1];
        return { el: latest, block: "end", kind: "latest-progress" };
      }
      return null;
    }

    // 3. Waiting & Unread (default "latest-query" mode):
    // Anchor at the user's latest query (block: "start") so you instantly recall what you asked
    // and read straight down into Claude's reply without scrolling back up.
    if (READING_ANCHOR === "latest-query" && (state === "waiting" || state === "unread")) {
      if (latestUser) {
        return { el: latestUser.el, block: "start", kind: "user-query" };
      }
      // Fallback if the latest user message was virtualized above a very long turn:
      // land at the top of the latest turn rather than the bottom.
      const turnStart = findLatestTurnStartRow(tRows);
      if (turnStart) {
        return { el: turnStart, block: "start", kind: "turn-start" };
      }
    }

    // 4. Waiting fallback / "latest-reply" mode: interactive AskUserQuestion / approval dock / next-step box
    if (state === "waiting") {
      const ask = [...document.querySelectorAll('[data-cds="AskUserQuestion"]')].filter(isVisible).pop();
      if (ask) return { el: ask, block: "center", kind: "ask-question" };

      const approval = [...document.querySelectorAll('[class*="approval-dock"], [data-testid="approval-app-view"], [data-testid="approval-chip"]')]
        .filter(isVisible).pop();
      if (approval) return { el: approval.closest('[class*="approval-dock"]') || approval, block: "center", kind: "approval-dock" };

      const nextStep = [...document.querySelectorAll('[data-testid="next-step-chip"], [data-testid="turn-box-dismiss"]')]
        .filter(isVisible).pop();
      if (nextStep) return { el: nextStep.closest('[data-transcript-row], [data-turn-box], section, div') || nextStep, block: "center", kind: "next-step" };
    }

    // 5. Unread fallback / "latest-reply" mode: find the final substantial assistant Prose
    // after the last user message, else latest visible AssistantMessage.
    const lastUserIdx = latestUser ? latestUser.index : -1;
    const newRows = lastUserIdx >= 0 ? tRows.slice(lastUserIdx + 1) : tRows.slice(-4);
    let candidateRows = newRows.filter((r) => r.querySelector('[data-cds="AssistantMessage"], [data-testid="assistant-message"]'));
    if (!candidateRows.length) {
      const allAssistants = tRows.filter((r) => r.querySelector('[data-cds="AssistantMessage"], [data-testid="assistant-message"]'));
      candidateRows = allAssistants.length ? allAssistants.slice(-2) : (newRows.length ? newRows : tRows.slice(-1));
    }

    const proses = [];
    for (const r of candidateRows) {
      for (const p of r.querySelectorAll('[data-cds="Prose"]')) {
        if (isVisible(p)) proses.push(p);
      }
    }
    if (proses.length) {
      const substantial = proses.filter((p) => (p.innerText || "").trim().length >= 28);
      const chosen = substantial.length ? substantial[substantial.length - 1] : proses[proses.length - 1];
      const h = chosen.getBoundingClientRect().height;
      return { el: chosen, block: h > window.innerHeight * 0.55 ? "start" : "center", kind: "assistant-prose" };
    }

    if (candidateRows.length) {
      const lastRow = candidateRows[candidateRows.length - 1];
      const h = lastRow.getBoundingClientRect().height;
      return { el: lastRow, block: h > window.innerHeight * 0.55 ? "start" : "center", kind: "assistant-row" };
    }
    return null;
  }

  function scrollTargetIntoPlace(el, block) {
    if (!el || !el.isConnected) return;
    if (block === "start") el.style.scrollMarginTop = "28px";
    el.scrollIntoView({ behavior: "smooth", block });
  }

  function applyFocusHighlight(targetInfo, state) {
    if (!targetInfo || !targetInfo.el) return false;
    const { el, block } = targetInfo;
    clearTimeout(focusClearTimer);
    clearSettleGuards();
    document.querySelectorAll("[data-ssg-focus-block]").forEach((old) => {
      old.removeAttribute("data-ssg-focus-block");
      old.style.removeProperty("--ssg-focus-color");
      old.style.removeProperty("scroll-margin-top");
    });

    if (FOCUS_HIGHLIGHT) {
      const accent = colors[state] || colors.unread;
      el.style.setProperty("--ssg-focus-color", accent);
      void el.offsetWidth;
      el.setAttribute("data-ssg-focus-block", state);
      focusClearTimer = setTimeout(() => {
        el.removeAttribute("data-ssg-focus-block");
        el.style.removeProperty("--ssg-focus-color");
        el.style.removeProperty("scroll-margin-top");
      }, 2800);
    }

    scrollTargetIntoPlace(el, block);

    // Claude Desktop's own transcript mount effect often auto-scrolls to the bottom 150-500ms
    // after switching sessions. Re-check twice unless the user manually scrolls first.
    if (block === "start") {
      userScrolledDuringSettle = false;
      for (const delayMs of [320, 720]) {
        const tid = setTimeout(() => {
          if (userScrolledDuringSettle || !el.isConnected) return;
          const rect = el.getBoundingClientRect();
          if (rect.top < -16 || rect.top > window.innerHeight * 0.48) {
            scrollTargetIntoPlace(el, "start");
          }
        }, delayMs);
        settleTimers.push(tid);
      }
    }

    return true;
  }

  function snapshotTranscript() {
    const rows = document.querySelectorAll("[data-transcript-row]");
    return {
      url: location.href,
      lastRow: rows.length ? rows[rows.length - 1] : null,
    };
  }

  function scheduleLocateAndHighlight(expectedSessionId, state, prevSnap = null) {
    clearTimeout(pendingLocateTimer);
    clearSettleGuards();
    const started = Date.now();
    const switchingSession = Boolean(
      expectedSessionId && prevSnap && !prevSnap.url.includes(expectedSessionId)
    );
    const attempt = () => {
      const urlMatches = !expectedSessionId || location.href.includes(expectedSessionId);
      const curRows = document.querySelectorAll("[data-transcript-row]");
      const curLastRow = curRows.length ? curRows[curRows.length - 1] : null;
      const domChanged = !switchingSession
        || !prevSnap?.lastRow
        || !prevSnap.lastRow.isConnected
        || curLastRow !== prevSnap.lastRow
        || Date.now() - started >= 420;
      const target = (urlMatches && domChanged) ? findReadingTarget(state) : null;
      if (urlMatches && domChanged && target) {
        // Wait one extra paint after transcript mount so scroll container height settles
        requestAnimationFrame(() => applyFocusHighlight(target, state));
        return;
      }
      if (Date.now() - started < 2200) {
        pendingLocateTimer = setTimeout(attempt, 90);
      } else {
        const fallback = findReadingTarget(state);
        if (fallback) applyFocusHighlight(fallback, state);
      }
    };
    pendingLocateTimer = setTimeout(attempt, switchingSession ? 160 : 80);
  }

  // ---- Navigation & Priority Inbox Queue ----
  const jumpCursor = new Map();
  const triageHistory = [];
  let lastTriageKey = null;
  let lastTriageAt = 0;
  const triageCycleVisited = new Set();
  const TRIAGE_CYCLE_WINDOW_MS = 6000;
  let summaryEl = null;

  function cleanRowTitle(row) {
    const raw = row.querySelector("[data-row-main-button]")?.textContent?.trim() || "";
    return raw.replace(/\s*(Running|Awaiting input|Unread response|Waiting)\b.*$/i, "").replace(/[-]/g, "").trim();
  }

  function sessionIdFromRow(row) {
    const key = row.getAttribute("data-row-key") || "";
    return key.startsWith("code:") ? key.slice(5) : key;
  }

  function revealRow(row, state, shouldLocate = true) {
    const section = row.closest("[data-group-section]");
    if (section) {
      const toggle = section.querySelector("[data-group-toggle]");
      if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
      if (section.hasAttribute("data-ct-section") && !section.hasAttribute("data-ct-expanded")) {
        const more = section.querySelector("[data-ct-more]");
        if (more && getComputedStyle(row).display === "none") more.click();
      }
    }
    const target = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
    const sid = sessionIdFromRow(row);
    const prevSnap = snapshotTranscript();
    requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.removeAttribute("data-ssg-flash");
      void target.offsetWidth;
      target.setAttribute("data-ssg-flash", "");
      setTimeout(() => target.removeAttribute("data-ssg-flash"), 1200);
      const mainBtn = row.querySelector("[data-row-main-button]");
      if (mainBtn && !target.hasAttribute("data-selected")) mainBtn.click();
      if (shouldLocate) scheduleLocateAndHighlight(sid, state, prevSnap);
    });
  }

  function jumpToState(stateKey) {
    const matches = sidebar.rows().filter((row) => sidebar.rowState(row) === stateKey);
    if (!matches.length) return;
    let idx = (jumpCursor.get(stateKey) ?? -1) + 1;
    if (idx >= matches.length) idx = 0;
    if (matches.length > 1) {
      const candidate = matches[idx];
      const target = candidate.matches("[data-row]") ? candidate : (candidate.querySelector(":scope > [data-row]") ?? candidate);
      if (target.hasAttribute("data-selected")) idx = (idx + 1) % matches.length;
    }
    jumpCursor.set(stateKey, idx);
    const chosen = matches[idx];
    const meta = STATE_META[stateKey] || { label: stateKey, hint: "" };
    showToast({
      color: colors[stateKey],
      badge: `${meta.label} · ${idx + 1}/${matches.length}`,
      title: cleanRowTitle(chosen),
      hint: meta.hint,
    });
    revealRow(chosen, stateKey, TRIAGE_ORDER.includes(stateKey));
  }

  function buildTriageQueue() {
    const byState = { failed: [], waiting: [], unread: [], running: [], background: [] };
    for (const row of sidebar.rows()) {
      const st = sidebar.rowState(row);
      if (st in byState) byState[st].push({ row, state: st, key: row.getAttribute("data-row-key") || "" });
    }
    return [...byState.failed, ...byState.waiting, ...byState.unread, ...byState.running, ...byState.background];
  }

  function pickNextTriageItem(queue, currentSelectedKey, now) {
    if (!queue.length) return -1;
    if (queue.length === 1) return 0;

    // Reset skip-visited memory when starting a fresh triage pass (>6s since last press)
    if (now - lastTriageAt > TRIAGE_CYCLE_WINDOW_MS) {
      triageCycleVisited.clear();
    }
    if (currentSelectedKey) {
      triageCycleVisited.add(currentSelectedKey);
    }

    const currentItem = currentSelectedKey ? queue.find((it) => it.key === currentSelectedKey) : null;
    const currentRank = currentItem ? TRIAGE_ORDER.indexOf(currentItem.state) : 99;

    // 1. Strict priority first: if any unvisited session has a HIGHER priority than the currently
    //    selected session (e.g. you're on a `running` or `idle` session while `failed`/`waiting`/`unread` exist),
    //    always jump directly to the highest-priority unvisited session!
    const higherUnvisitedIdx = queue.findIndex((it) =>
      it.key !== currentSelectedKey
      && !triageCycleVisited.has(it.key)
      && TRIAGE_ORDER.indexOf(it.state) < currentRank
    );
    if (higherUnvisitedIdx >= 0) return higherUnvisitedIdx;

    // 2. Otherwise, pick the highest-priority group that still has an unvisited item other than current.
    const bestUnvisited = queue.find((it) => it.key !== currentSelectedKey && !triageCycleVisited.has(it.key));
    if (bestUnvisited) {
      const targetState = bestUnvisited.state;
      // If we're already sitting inside this same priority group, continue smoothly after current row.
      if (currentItem && currentItem.state === targetState) {
        const curIdx = queue.findIndex((it) => it.key === currentSelectedKey);
        for (let offset = 1; offset < queue.length; offset++) {
          const idx = (curIdx + offset) % queue.length;
          if (queue[idx].state === targetState && !triageCycleVisited.has(queue[idx].key)) {
            return idx;
          }
        }
      }
      return queue.indexOf(bestUnvisited);
    }

    // 3. All items have been visited in this rapid cycle: start a fresh cycle from the top priority,
    //    avoiding staying on the exact same row if another row exists.
    triageCycleVisited.clear();
    const freshIdx = queue.findIndex((it) => it.key !== currentSelectedKey);
    return freshIdx >= 0 ? freshIdx : 0;
  }

  function triageStep(direction = 1, triggeredLabel = SHORTCUT_LABEL) {
    const activeKbd = triggeredLabel || SHORTCUT_LABEL;
    if (direction < 0 && triageHistory.length > 1) {
      triageHistory.pop();
      const prevKey = triageHistory[triageHistory.length - 1];
      const prevRow = sidebar.rows().find((r) => r.getAttribute("data-row-key") === prevKey);
      if (prevRow) {
        const st = sidebar.rowState(prevRow);
        const effState = st === "idle" ? "unread" : st;
        showToast({
          color: colors[effState] || colors.unread,
          badge: "返回上一条",
          title: cleanRowTitle(prevRow),
          hint: activeKbd,
        });
        revealRow(prevRow, effState, true);
        return { jumped: true, key: prevKey, state: effState };
      }
    }

    const queue = buildTriageQueue();
    if (!queue.length) {
      showToast({
        color: colors.unread,
        badge: "✓ 当前无活跃会话",
        title: "没有报错、待输入、未读或运行中的会话",
        hint: "",
      });
      return { jumped: false, queueLength: 0 };
    }

    const now = Date.now();
    const currentSelectedItem = queue.find(({ row }) => {
      const t = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
      return t.hasAttribute("data-selected");
    });
    const currentSelectedKey = currentSelectedItem?.key || null;

    const pickIdx = pickNextTriageItem(queue, currentSelectedKey, now);
    const chosen = queue[pickIdx];
    lastTriageKey = chosen.key;
    lastTriageAt = now;
    triageCycleVisited.add(chosen.key);
    if (triageHistory[triageHistory.length - 1] !== chosen.key) {
      triageHistory.push(chosen.key);
      if (triageHistory.length > 20) triageHistory.shift();
    }

    const sameStateItems = queue.filter((it) => it.state === chosen.state);
    const groupPos = sameStateItems.findIndex((it) => it.key === chosen.key) + 1;
    const meta = STATE_META[chosen.state] || { label: chosen.state, hint: "" };
    const kbdHint = activeKbd ? `${meta.hint} · ${activeKbd}` : meta.hint;
    showToast({
      color: colors[chosen.state],
      badge: `${meta.label} · ${groupPos}/${sameStateItems.length}`,
      title: cleanRowTitle(chosen.row),
      hint: kbdHint,
    });
    revealRow(chosen.row, chosen.state, true);
    return {
      jumped: true,
      key: chosen.key,
      state: chosen.state,
      groupIndex: groupPos,
      groupTotal: sameStateItems.length,
      index: pickIdx + 1,
      total: queue.length,
    };
  }

  function matchComboShortcut(event, spec) {
    if (!spec || spec.kind !== "combo") return 0;
    if (event.metaKey !== spec.meta || event.ctrlKey !== spec.ctrl || event.altKey !== spec.alt) return 0;
    if (event.code === spec.code && event.shiftKey === spec.shift) return 1;
    if (!spec.shift && event.shiftKey && event.code === spec.code) return -1;
    const pairs = { BracketRight: "BracketLeft", Period: "Comma", KeyJ: "KeyK", ArrowRight: "ArrowLeft", ArrowDown: "ArrowUp" };
    if (event.shiftKey === spec.shift && pairs[spec.code] && event.code === pairs[spec.code]) return -1;
    return 0;
  }

  // Solo / double-tap modifier state machine (supports multiple modifier bindings + combos at once;
  // ignores holds >= 280ms, key combos and mouse drags)
  let modTap = null;
  const lastModTapByCode = new Map();

  function onPointerDown() {
    if (modTap) modTap.dirty = true;
  }

  function onKeyDown(event) {
    if (!PARSED_SHORTCUTS.length) return;

    if (SOLO_OR_DOUBLE_MODS.length) {
      const matchedMod = SOLO_OR_DOUBLE_MODS.find((s) => s.code === event.code);
      if (matchedMod) {
        if (event.repeat) {
          if (modTap) modTap.dirty = true;
          return;
        }
        const otherMods =
          (event.metaKey && !matchedMod.code.startsWith("Meta")) ||
          (event.ctrlKey && !matchedMod.code.startsWith("Control")) ||
          (event.altKey && !matchedMod.code.startsWith("Alt")) ||
          (event.shiftKey && !matchedMod.code.startsWith("Shift"));
        modTap = { code: event.code, at: Date.now(), dirty: otherMods };
        return;
      }
      if (modTap) modTap.dirty = true;
    }

    if (event.repeat || !COMBO_SHORTCUTS.length) return;
    for (const spec of COMBO_SHORTCUTS) {
      const dir = matchComboShortcut(event, spec);
      if (!dir) continue;
      if (event.isComposing && !event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      triageStep(dir, spec.label);
      return;
    }
  }

  function onKeyUp(event) {
    if (!SOLO_OR_DOUBLE_MODS.length || !modTap) return;
    if (event.code !== modTap.code) return;
    const tap = modTap;
    modTap = null;
    const heldMs = Date.now() - tap.at;
    if (tap.dirty || heldMs > 280) return;

    const specs = SOLO_OR_DOUBLE_MODS.filter((s) => s.code === tap.code);
    const dblSpec = specs.find((s) => s.kind === "double-mod");
    if (dblSpec) {
      const now = Date.now();
      const prev = lastModTapByCode.get(tap.code) || 0;
      if (now - prev <= 340) {
        lastModTapByCode.delete(tap.code);
        triageStep(1, dblSpec.label);
        return;
      }
      lastModTapByCode.set(tap.code, now);
    }
    const soloSpec = specs.find((s) => s.kind === "solo-mod");
    if (soloSpec) {
      triageStep(1, soloSpec.label);
    }
  }

  function onWindowBlur() {
    modTap = null;
  }

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("wheel", onUserManualScroll, { capture: true, passive: true });
  window.addEventListener("touchmove", onUserManualScroll, { capture: true, passive: true });
  window.addEventListener("blur", onWindowBlur);

  function summaryMountHost() {
    const navScroll = document.querySelector(".dframe-nav-scroll");
    if (navScroll) return navScroll;
    const firstSection = sidebar.sections()[0];
    return firstSection?.parentElement?.parentElement ?? firstSection?.parentElement ?? null;
  }

  function updateSummaryBar(counts) {
    if (!SHOW_SUMMARY) {
      summaryEl?.remove();
      summaryEl = null;
      return;
    }
    const host = summaryMountHost();
    if (!host) return;
    if (!summaryEl || !summaryEl.isConnected) {
      summaryEl = document.createElement("div");
      summaryEl.setAttribute("data-ssg-summary", "");
      summaryEl.setAttribute("role", "toolbar");
      summaryEl.setAttribute("aria-label", "Session status summary");
      host.prepend(summaryEl);
    } else if (summaryEl.parentElement !== host) {
      host.prepend(summaryEl);
    }

    const activeItems = SUMMARY_ORDER.filter((item) => (counts[item.key] || 0) > 0);
    if (!activeItems.length) {
      summaryEl.hidden = true;
      return;
    }
    summaryEl.hidden = false;

    const inboxCount = (counts.failed || 0) + (counts.waiting || 0) + (counts.unread || 0)
      + (counts.running || 0) + (counts.background || 0);
    const topPriority = TRIAGE_ORDER.find((st) => (counts[st] || 0) > 0) || null;
    const sig = `${inboxCount}|${topPriority || ""}|` + activeItems.map((it) => `${it.key}:${counts[it.key]}`).join(",");
    if (summaryEl.dataset.sig === sig) return;
    summaryEl.dataset.sig = sig;
    summaryEl.innerHTML = "";

    if (inboxCount > 0 && topPriority) {
      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.setAttribute("data-ssg-next-btn", "");
      nextBtn.style.setProperty("--next-color", colors[topPriority]);
      nextBtn.title = `按优先级（报错→待输入→未读→运行中→后台）切到下一条${ALL_SHORTCUTS_LABEL ? ` (${ALL_SHORTCUTS_LABEL})` : ""}`;
      nextBtn.textContent = NEXT_BTN_SHORTCUT_LABEL ? `⚡ 下一条 ${NEXT_BTN_SHORTCUT_LABEL}` : "⚡ 下一条";
      nextBtn.addEventListener("click", () => triageStep(1));
      summaryEl.appendChild(nextBtn);
    }

    for (const item of activeItems) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-ssg-pill", item.key);
      btn.style.setProperty("--pill-color", colors[item.key]);
      btn.title = `点击跳转到下一条「${item.label}」会话`;
      const dot = document.createElement("i");
      btn.appendChild(dot);
      btn.append(`${counts[item.key]} ${item.label}`);
      btn.addEventListener("click", () => jumpToState(item.key));
      summaryEl.appendChild(btn);
    }
  }

  function apply() {
    const now = Date.now();
    const activeRows = new Set();
    const counts = { running: 0, background: 0, waiting: 0, unread: 0, failed: 0 };

    for (const row of sidebar.rows()) {
      const rowKey = row.getAttribute("data-row-key") || "";
      const target = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
      activeRows.add(target);
      const state = sidebar.rowState(row);

      if (state in counts) counts[state] += 1;

      if (rowKey) {
        if (TIMED_STATES.has(state)) {
          const prev = stateSince.get(rowKey);
          if (!prev || prev.state !== state) {
            stateSince.set(rowKey, { state, since: now });
            sinceDirty = true;
          }
        } else if (stateSince.delete(rowKey)) {
          sinceDirty = true;
        }
      }

      if (state === "idle") {
        if (target.hasAttribute("data-ssg-state")) target.removeAttribute("data-ssg-state");
      } else if (target.getAttribute("data-ssg-state") !== state) {
        target.setAttribute("data-ssg-state", state);
      }

      const wantOrbit = (state === "running" && ANIMATION === "orbit")
        || (state === "background" && BG_ANIMATION === "orbit");
      updateOrbit(target, wantOrbit, rowKey, state === "background");

      const wantSparks = state === "running" && ANIMATION === "sparks";
      updateSparks(target, wantSparks);

      updateMeta(target, state, rowKey, now);
    }

    for (const stale of document.querySelectorAll("[data-ssg-state]")) {
      if (!activeRows.has(stale)) {
        stale.removeAttribute("data-ssg-state");
        stale.removeAttribute("data-ssg-has-meta");
        stale.querySelector(":scope > [data-ssg-orbit]")?.remove();
        stale.querySelector(":scope > [data-ssg-sparks]")?.remove();
        stale.querySelector(":scope > [data-ssg-meta]")?.remove();
      }
    }

    updateSummaryBar(counts);
    flushSince();
  }

  // Diagnostic & verification helpers for DevTools Console / dev_loop.py
  window.__cdmTriageNext = () => triageStep(1);
  window.__cdmShortcuts = () => PARSED_SHORTCUTS.map((s) => ({ kind: s.kind, code: s.code, label: s.label }));
  window.__cdmFocusCurrent = (state = "unread") => {
    const target = findReadingTarget(state);
    if (!target) return { ok: false, reason: "no-target" };
    applyFocusHighlight(target, state);
    const innerCds = target.el.getAttribute("data-cds")
      || target.el.querySelector?.('[data-cds="UserMessage"], [data-cds="Prose"], [data-cds="AskUserQuestion"]')?.getAttribute("data-cds")
      || null;
    return {
      ok: true,
      state,
      anchor: READING_ANCHOR,
      kind: target.kind || null,
      block: target.block,
      tag: target.el.tagName,
      cds: innerCds,
      text: (target.el.innerText || "").trim().slice(0, 60),
    };
  };
  window.__cdmStatusDebug = () => sidebar.rows().map((row) => {
    const key = row.getAttribute("data-row-key");
    const rec = key ? stateSince.get(key) : null;
    return {
      key,
      title: row.querySelector("[data-row-main-button]")?.textContent?.trim()?.slice(0, 40) || "",
      state: sidebar.rowState(row),
      sinceMs: rec ? Date.now() - rec.since : null,
      bg: sidebar.rowBackground(row),
      dots: [...row.querySelectorAll('[role="status"], [role="img"], .status-dot, [data-cds="Pulse"], [class*="df-tab-dot"], [data-attention]')].map((el) => ({
        tag: el.tagName,
        cls: typeof el.className === "string" ? el.className : "",
        attention: el.getAttribute("data-attention"),
        ariaLabel: el.getAttribute("aria-label"),
        bg: getComputedStyle(el).backgroundColor,
      })),
    };
  });

  // Poll every 2s to catch React-only background state flips and tick elapsed duration badges.
  const bgPoll = setInterval(apply, 2000);

  api.watch(apply);
  api.onCleanup(() => {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("wheel", onUserManualScroll, true);
    window.removeEventListener("touchmove", onUserManualScroll, true);
    window.removeEventListener("blur", onWindowBlur);
    clearInterval(bgPoll);
    clearTimeout(focusClearTimer);
    clearTimeout(pendingLocateTimer);
    clearSettleGuards();
    clearTimeout(toastTimer);
    clearTimeout(toastRemoveTimer);
    cancelAnimationFrame(orbitFrame);
    delete window.__cdmStatusDebug;
    delete window.__cdmTriageNext;
    delete window.__cdmShortcuts;
    delete window.__cdmFocusCurrent;
    summaryEl?.remove();
    summaryEl = null;
    toastEl?.remove();
    toastEl = null;
    document.querySelectorAll("[data-ssg-summary], [data-ssg-toast], [data-ssg-orbit], [data-ssg-sparks], [data-ssg-meta]").forEach((el) => el.remove());
    document.querySelectorAll("[data-ssg-state]").forEach((el) => el.removeAttribute("data-ssg-state"));
    document.querySelectorAll("[data-ssg-has-meta]").forEach((el) => el.removeAttribute("data-ssg-has-meta"));
    document.querySelectorAll("[data-ssg-flash]").forEach((el) => el.removeAttribute("data-ssg-flash"));
    document.querySelectorAll("[data-ssg-focus-block]").forEach((el) => {
      el.removeAttribute("data-ssg-focus-block");
      el.style.removeProperty("--ssg-focus-color");
    });
  });
  apply();
}
