// User Message Minimap: Automatically mounts a sleek left/right-dockable minimap and expandable
// outline showing ONLY real human-sent user messages inside every Claude Desktop session.
// Filters out assistant replies, tool_result payloads, and system reminders; supports
// switchable high-contrast color schemes, drag-to-snap edge docking, hover scrub preview,
// live viewport sync, instant filtering, and one-click jump/highlight.
function activate(api) {
  const { sidebar } = api;
  const DEFAULT_MODE = api.settings.defaultMode ?? "drawer";
  const SETTING_DOCK_SIDE = api.settings.dockSide === "left" ? "left" : "right";
  const SETTING_COLOR_SCHEME = api.settings.colorScheme === "indigo" ? "indigo" : "amber";
  const TOGGLE_SHORTCUT = api.settings.toggleShortcut ?? "Alt+KeyM";
  const DEFAULT_SORT = api.settings.sortOrder === "desc" ? "desc" : "asc";
  const MIN_MESSAGES = Math.max(1, Math.min(10, Number(api.settings.minMessages) || 1));
  const SHOW_HOVER_PREVIEW = api.settings.showHoverPreview !== false;
  const SHOW_TIMESTAMPS = api.settings.showTimestamps !== false;
  const CLOSE_ON_JUMP = api.settings.closeDrawerOnJump === true;

  // ---- Shortcut parser ----
  const CODE_LABELS = {
    Backquote: "`", Tab: "Tab", Space: "Space", Minus: "-", Equal: "=",
    BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";",
    Quote: "'", Comma: ",", Period: ".", Slash: "/",
    AltLeft: "左⌥", AltRight: "右⌥", MetaLeft: "左⌘", MetaRight: "右⌘",
    ControlLeft: "左⌃", ControlRight: "右⌃", ShiftLeft: "左⇧", ShiftRight: "右⇧",
  };

  function parseShortcut(raw) {
    if (!raw || raw === "none") return null;
    if (raw.startsWith("Solo:") || raw.startsWith("Double:")) {
      const isDouble = raw.startsWith("Double:");
      const code = raw.slice(isDouble ? 7 : 5).trim();
      const base = CODE_LABELS[code] || code;
      return { kind: isDouble ? "double-mod" : "solo-mod", code, label: isDouble ? `双击${base}` : base };
    }
    const parts = raw.split("+").map((s) => s.trim()).filter(Boolean);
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

  const PARSED_SHORTCUT = parseShortcut(TOGGLE_SHORTCUT);
  const SHORTCUT_LABEL = PARSED_SHORTCUT?.label || "";

  const ICONS = {
    list: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3 4h10M5 8h8M3 12h10"/></svg>',
    up: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"/></svg>',
    down: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>',
    pin: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9.8 2.6l3.6 3.6-1.4 1.4-.9-.3-2.5 2.5.4 1.6-1.2 1.2-2.2-2.2-2.7 2.7-1-1 2.7-2.7-2.2-2.2 1.2-1.2 1.6.4 2.5-2.5-.3-.9z"/></svg>',
    close: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    sort: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3v10M5 13l-2.5-2.5M5 13l2.5-2.5M11 13V3M11 3L8.5 5.5M11 3l2.5 2.5"/></svg>',
    search: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L13.5 13.5"/></svg>',
    dockLeft: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M6 2.5v11"/><path d="M11 8H8.2M9.7 6.5L8.2 8l1.5 1.5"/></svg>',
    dockRight: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M10 2.5v11"/><path d="M5 8h2.8M6.3 6.5L7.8 8l-1.5 1.5"/></svg>',
  };

  // ---- Styles ----
  api.css(`
    [data-umm-root] {
      position: fixed;
      inset: 0;
      z-index: 2147482900;
      pointer-events: none;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", system-ui, sans-serif;
      /* Default: Scheme A (Warm Amber, Dark) */
      --umm-accent: #F59E0B;
      --umm-accent-text: #FBBF24;
      --umm-accent-soft: rgba(245, 158, 11, 0.18);
      --umm-accent-border: rgba(245, 158, 11, 0.48);
      --umm-bg: rgba(41, 40, 36, 0.93);
      --umm-bg-solid: rgba(41, 40, 36, 0.98);
      --umm-head-bg: rgba(49, 47, 42, 0.98);
      --umm-card-bg: rgba(255, 250, 238, 0.042);
      --umm-card-border: rgba(255, 245, 224, 0.09);
      --umm-card-hover-bg: rgba(255, 250, 238, 0.085);
      --umm-active-bg: rgba(245, 158, 11, 0.16);
      --umm-active-border: rgba(245, 158, 11, 0.54);
      --umm-fg: #F6F3EC;
      --umm-muted: #A6A095;
      --umm-border: rgba(236, 225, 200, 0.22);
      --umm-divider: rgba(255, 248, 232, 0.11);
      --umm-tick: rgba(246, 243, 236, 0.50);
      --umm-tick-off: rgba(246, 243, 236, 0.22);
      --umm-tick-hover: #FDE68A;
      --umm-glow: rgba(245, 158, 11, 0.55);
      --umm-shadow: 0 14px 36px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(245, 158, 11, 0.14);
      --umm-toast-bg: rgba(46, 36, 18, 0.96);
      --umm-toast-border: rgba(251, 191, 36, 0.52);
      --umm-toast-fg: #FEF3C7;
      --umm-swatch: #F59E0B;
    }
    [data-umm-root][data-scheme="amber"][data-theme="light"] {
      --umm-accent: #D97706;
      --umm-accent-text: #92400E;
      --umm-accent-soft: rgba(217, 119, 6, 0.14);
      --umm-accent-border: rgba(217, 119, 6, 0.44);
      --umm-bg: rgba(255, 253, 249, 0.95);
      --umm-bg-solid: rgba(255, 253, 249, 0.99);
      --umm-head-bg: #FAF4E8;
      --umm-card-bg: rgba(146, 64, 14, 0.035);
      --umm-card-border: rgba(146, 64, 14, 0.11);
      --umm-card-hover-bg: rgba(146, 64, 14, 0.075);
      --umm-active-bg: rgba(245, 158, 11, 0.15);
      --umm-active-border: rgba(217, 119, 6, 0.50);
      --umm-fg: #231F18;
      --umm-muted: #756B5B;
      --umm-border: rgba(120, 88, 36, 0.24);
      --umm-divider: rgba(120, 88, 36, 0.12);
      --umm-tick: rgba(90, 74, 48, 0.46);
      --umm-tick-off: rgba(90, 74, 48, 0.19);
      --umm-tick-hover: #92400E;
      --umm-glow: rgba(217, 119, 6, 0.42);
      --umm-shadow: 0 12px 30px rgba(60, 42, 12, 0.15), 0 0 0 1px rgba(217, 119, 6, 0.11);
      --umm-toast-bg: rgba(66, 40, 8, 0.95);
      --umm-toast-border: rgba(245, 158, 11, 0.5);
      --umm-toast-fg: #FFFBEB;
      --umm-swatch: #D97706;
    }

    /* Scheme B (Bright Slate Indigo, Dark & Light) */
    [data-umm-root][data-scheme="indigo"] {
      --umm-accent: #818CF8;
      --umm-accent-text: #C7D2FE;
      --umm-accent-soft: rgba(99, 102, 241, 0.25);
      --umm-accent-border: rgba(129, 140, 248, 0.52);
      --umm-bg: rgba(35, 38, 49, 0.93);
      --umm-bg-solid: rgba(35, 38, 49, 0.98);
      --umm-head-bg: rgba(43, 47, 61, 0.98);
      --umm-card-bg: rgba(226, 232, 255, 0.045);
      --umm-card-border: rgba(199, 210, 254, 0.10);
      --umm-card-hover-bg: rgba(226, 232, 255, 0.09);
      --umm-active-bg: rgba(99, 102, 241, 0.23);
      --umm-active-border: rgba(129, 140, 248, 0.60);
      --umm-fg: #F1F3FA;
      --umm-muted: #9AA2BA;
      --umm-border: rgba(165, 180, 252, 0.26);
      --umm-divider: rgba(199, 210, 254, 0.11);
      --umm-tick: rgba(224, 231, 255, 0.48);
      --umm-tick-off: rgba(224, 231, 255, 0.21);
      --umm-tick-hover: #E0E7FF;
      --umm-glow: rgba(129, 140, 248, 0.58);
      --umm-shadow: 0 14px 36px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(129, 140, 248, 0.18);
      --umm-toast-bg: rgba(30, 27, 75, 0.95);
      --umm-toast-border: rgba(165, 180, 252, 0.52);
      --umm-toast-fg: #EEF2FF;
      --umm-swatch: #818CF8;
    }
    [data-umm-root][data-scheme="indigo"][data-theme="light"] {
      --umm-accent: #4F46E5;
      --umm-accent-text: #3730A3;
      --umm-accent-soft: rgba(79, 70, 229, 0.13);
      --umm-accent-border: rgba(79, 70, 229, 0.42);
      --umm-bg: rgba(251, 252, 255, 0.95);
      --umm-bg-solid: rgba(251, 252, 255, 0.99);
      --umm-head-bg: #F2F4FC;
      --umm-card-bg: rgba(79, 70, 229, 0.035);
      --umm-card-border: rgba(79, 70, 229, 0.11);
      --umm-card-hover-bg: rgba(79, 70, 229, 0.075);
      --umm-active-bg: rgba(79, 70, 229, 0.13);
      --umm-active-border: rgba(79, 70, 229, 0.46);
      --umm-fg: #1C2033;
      --umm-muted: #646C88;
      --umm-border: rgba(79, 70, 229, 0.24);
      --umm-divider: rgba(79, 70, 229, 0.12);
      --umm-tick: rgba(55, 48, 163, 0.38);
      --umm-tick-off: rgba(55, 48, 163, 0.17);
      --umm-tick-hover: #3730A3;
      --umm-glow: rgba(79, 70, 229, 0.44);
      --umm-shadow: 0 12px 30px rgba(30, 35, 80, 0.15), 0 0 0 1px rgba(79, 70, 229, 0.11);
      --umm-toast-bg: rgba(30, 27, 75, 0.95);
      --umm-toast-border: rgba(129, 140, 248, 0.5);
      --umm-toast-fg: #EEF2FF;
      --umm-swatch: #4F46E5;
    }

    [data-umm-root][hidden] { display: none !important; }

    /* Snap dock preview guide shown while dragging across left/right edges */
    [data-umm-snap-guide] {
      position: fixed;
      pointer-events: none;
      width: 6px;
      border-radius: 999px;
      background: var(--umm-accent);
      opacity: 0.72;
      box-shadow: 0 0 16px var(--umm-glow);
      transition: left 120ms ease, top 120ms ease, height 120ms ease;
    }
    [data-umm-snap-guide][hidden] { display: none !important; }

    /* Compact edge minimap rail */
    [data-umm-rail] {
      position: fixed;
      pointer-events: auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      padding: 8px 5px 6px;
      border-radius: 14px;
      background: var(--umm-bg);
      color: var(--umm-fg);
      border: 1px solid var(--umm-border);
      box-shadow: var(--umm-shadow), inset 0 2.5px 0 var(--umm-accent);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      opacity: 0.94;
      transition: opacity 160ms ease, border-color 160ms ease;
      user-select: none;
      cursor: grab;
    }
    [data-umm-rail][data-dragging="1"] {
      cursor: grabbing;
      opacity: 1;
      transition: none;
    }
    [data-umm-rail]:hover, [data-umm-rail][data-active-hover="1"] {
      opacity: 1;
      border-color: var(--umm-accent-border);
    }
    [data-umm-rail][hidden] { display: none !important; }

    .umm-rail-badge {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 3px;
      min-width: 26px;
      height: 22px;
      padding: 0 5px;
      border-radius: 8px;
      font-size: 10.5px;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      color: var(--umm-accent-text);
      background: var(--umm-accent-soft);
      border: 1px solid var(--umm-accent-border);
      transition: background-color 120ms ease, transform 100ms ease;
    }
    .umm-rail-badge:hover {
      background: color-mix(in srgb, var(--umm-accent) 28%, transparent);
      transform: scale(1.04);
    }

    .umm-rail-step {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 18px;
      border-radius: 6px;
      color: var(--umm-muted);
      transition: color 120ms ease, background-color 120ms ease;
    }
    [data-umm-rail]:hover .umm-rail-step { color: var(--umm-fg); }
    .umm-rail-step:hover {
      color: var(--umm-fg) !important;
      background: color-mix(in srgb, var(--umm-fg) 10%, transparent);
    }
    .umm-rail-step:disabled {
      opacity: 0.24 !important;
      cursor: default;
      pointer-events: none;
    }

    .umm-ticks {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 2px;
      width: 28px;
      padding: 2px 1px;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: none;
    }
    [data-umm-root][data-dock="left"] .umm-ticks {
      align-items: flex-start;
    }
    .umm-ticks::-webkit-scrollbar { display: none; }

    .umm-tick-btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      width: 26px;
      height: 10px;
      padding: 0 2px;
      flex-shrink: 0;
      border-radius: 4px;
    }
    [data-umm-root][data-dock="left"] .umm-tick-btn {
      justify-content: flex-start;
    }
    .umm-tick-bar {
      display: block;
      height: 3px;
      border-radius: 999px;
      background: var(--umm-tick);
      transition: width 130ms ease, height 130ms ease, background-color 130ms ease, box-shadow 130ms ease;
    }
    .umm-tick-btn[data-in-dom="0"] .umm-tick-bar {
      background: var(--umm-tick-off);
    }
    .umm-tick-btn:hover .umm-tick-bar,
    .umm-tick-btn[data-hovered="1"] .umm-tick-bar {
      width: 22px !important;
      height: 4px;
      background: var(--umm-tick-hover);
    }
    .umm-tick-btn[data-active="1"] .umm-tick-bar {
      width: 23px !important;
      height: 4.5px;
      background: var(--umm-accent);
      box-shadow: 0 0 8px var(--umm-glow);
    }

    /* Compact pill-only mode */
    [data-umm-pill] {
      all: unset;
      box-sizing: border-box;
      position: fixed;
      pointer-events: auto;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 11px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--umm-fg);
      background: var(--umm-bg);
      border: 1px solid var(--umm-accent-border);
      box-shadow: var(--umm-shadow);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      opacity: 0.96;
      transition: opacity 140ms ease, border-color 140ms ease, transform 120ms ease;
      user-select: none;
    }
    [data-umm-pill][data-dragging="1"] {
      cursor: grabbing;
      transition: none;
    }
    [data-umm-pill]:hover {
      opacity: 1;
      border-color: var(--umm-accent);
      transform: translateY(-1px);
    }
    [data-umm-pill] .umm-pill-ico {
      display: inline-flex;
      color: var(--umm-accent);
    }
    [data-umm-pill] .umm-pill-cnt {
      padding: 0 6px;
      border-radius: 999px;
      font-size: 10.5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--umm-accent-text);
      background: var(--umm-accent-soft);
      border: 1px solid var(--umm-accent-border);
    }
    [data-umm-pill][hidden] { display: none !important; }

    /* Floating hover preview card */
    [data-umm-preview] {
      position: fixed;
      pointer-events: none;
      width: 278px;
      max-width: min(278px, 42vw);
      padding: 10px 12px;
      border-radius: 12px;
      background: var(--umm-bg-solid);
      color: var(--umm-fg);
      border: 1px solid var(--umm-accent-border);
      box-shadow: var(--umm-shadow);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      display: flex;
      flex-direction: column;
      gap: 6px;
      animation: umm-pop-left 110ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    [data-umm-root][data-dock="left"] [data-umm-preview] {
      animation: umm-pop-right 110ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    [data-umm-preview][hidden] { display: none !important; }
    @keyframes umm-pop-left {
      from { opacity: 0; transform: translateX(6px) scale(0.985); }
      to   { opacity: 1; transform: translateX(0) scale(1); }
    }
    @keyframes umm-pop-right {
      from { opacity: 0; transform: translateX(-6px) scale(0.985); }
      to   { opacity: 1; transform: translateX(0) scale(1); }
    }
    .umm-prev-head {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      color: var(--umm-muted);
    }
    .umm-idx-chip {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 5px;
      font-size: 10.5px;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      color: var(--umm-accent-text);
      background: var(--umm-accent-soft);
      border: 1px solid color-mix(in srgb, var(--umm-accent) 26%, transparent);
    }
    .umm-prev-time {
      margin-left: auto;
      font-size: 10.5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      color: var(--umm-muted);
    }
    .umm-prev-body {
      font-size: 12.5px;
      line-height: 1.5;
      word-break: break-word;
      display: -webkit-box;
      -webkit-line-clamp: 4;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .umm-prev-hint {
      font-size: 10px;
      color: var(--umm-muted);
    }

    /* Expanded floating drawer */
    [data-umm-drawer] {
      position: fixed;
      pointer-events: auto;
      width: 296px;
      max-width: min(296px, 46vw);
      display: flex;
      flex-direction: column;
      border-radius: 14px;
      overflow: hidden;
      background: var(--umm-bg-solid);
      color: var(--umm-fg);
      border: 1px solid var(--umm-border);
      box-shadow: var(--umm-shadow);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      animation: umm-pop-left 140ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    [data-umm-root][data-dock="left"] [data-umm-drawer] {
      animation: umm-pop-right 140ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    [data-umm-drawer][data-dragging="1"] {
      animation: none;
      opacity: 0.96;
      border-color: var(--umm-accent);
      user-select: none;
    }
    [data-umm-drawer][hidden] { display: none !important; }

    .umm-accent-bar {
      height: 2.5px;
      width: 100%;
      flex-shrink: 0;
      background: var(--umm-accent);
    }

    .umm-drw-head {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 9px 10px 8px;
      background: var(--umm-head-bg);
      border-bottom: 1px solid var(--umm-divider);
      cursor: grab;
      user-select: none;
    }
    [data-umm-drawer][data-dragging="1"] .umm-drw-head {
      cursor: grabbing;
    }
    .umm-drw-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12.5px;
      font-weight: 600;
      min-width: 0;
      white-space: nowrap;
    }
    .umm-drw-ico {
      display: inline-flex;
      color: var(--umm-accent);
      flex-shrink: 0;
    }
    .umm-drw-actions {
      margin-left: auto;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }
    .umm-icon-btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 3px;
      height: 24px;
      min-width: 24px;
      padding: 0 5px;
      border-radius: 6px;
      font-size: 10.5px;
      color: var(--umm-muted);
      transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
    }
    .umm-icon-btn:hover {
      color: var(--umm-fg);
      background: color-mix(in srgb, var(--umm-fg) 10%, transparent);
    }
    .umm-icon-btn[data-on="1"] {
      color: var(--umm-accent-text);
      background: var(--umm-accent-soft);
    }
    [data-umm-drawer][data-compact="1"] .umm-sort-lbl {
      display: none;
    }
    .umm-swatch-dot {
      width: 9px;
      height: 9px;
      border-radius: 999px;
      background: var(--umm-swatch);
      box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--umm-fg) 26%, transparent);
      transition: transform 120ms ease;
    }
    .umm-icon-btn:hover .umm-swatch-dot {
      transform: scale(1.14);
    }

    .umm-search-wrap {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 7px 10px;
      border-bottom: 1px solid var(--umm-divider);
    }
    .umm-search-ico {
      display: inline-flex;
      color: var(--umm-muted);
      flex-shrink: 0;
    }
    .umm-search-input {
      flex: 1;
      min-width: 0;
      border: none;
      outline: none;
      background: transparent;
      color: inherit;
      font-size: 12px;
      line-height: 1.35;
      font-family: inherit;
    }
    .umm-search-input::placeholder {
      color: var(--umm-muted);
      opacity: 0.78;
    }
    .umm-search-clear {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 10px;
      color: var(--umm-muted);
      background: color-mix(in srgb, var(--umm-fg) 9%, transparent);
    }
    .umm-search-clear:hover { color: var(--umm-fg); }
    .umm-search-clear[hidden] { display: none !important; }

    .umm-drw-list {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 7px;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .umm-card {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 4px;
      width: 100%;
      padding: 8px 9px 8px 11px;
      border-radius: 9px;
      background: var(--umm-card-bg);
      border: 1px solid var(--umm-card-border);
      color: inherit;
      text-align: left;
      transition: background-color 110ms ease, border-color 110ms ease;
    }
    .umm-card::before {
      content: "";
      position: absolute;
      left: 3px;
      top: 8px;
      bottom: 8px;
      width: 3px;
      border-radius: 999px;
      background: transparent;
      transition: background-color 120ms ease;
    }
    .umm-card:hover {
      background: var(--umm-card-hover-bg);
      border-color: color-mix(in srgb, var(--umm-accent) 34%, var(--umm-card-border));
    }
    .umm-card[data-active="1"] {
      background: var(--umm-active-bg);
      border-color: var(--umm-active-border);
    }
    .umm-card[data-active="1"]::before {
      background: var(--umm-accent);
    }
    .umm-card-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 10.5px;
    }
    .umm-card-time {
      margin-left: auto;
      font-size: 10px;
      color: var(--umm-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    .umm-card-old {
      font-size: 9.5px;
      padding: 0 4px;
      border-radius: 4px;
      color: var(--umm-muted);
      background: color-mix(in srgb, var(--umm-fg) 9%, transparent);
    }
    .umm-card-text {
      font-size: 12px;
      line-height: 1.46;
      word-break: break-word;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .umm-card-text mark {
      background: color-mix(in srgb, #F59E0B 36%, transparent);
      color: inherit;
      padding: 0 2px;
      border-radius: 3px;
      font-weight: 600;
    }
    .umm-empty {
      padding: 24px 12px;
      text-align: center;
      font-size: 12px;
      color: var(--umm-muted);
    }
    .umm-drw-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      font-size: 10px;
      color: var(--umm-muted);
      background: var(--umm-head-bg);
      border-top: 1px solid var(--umm-divider);
    }
    .umm-drw-foot kbd {
      padding: 0.5px 4px;
      border-radius: 4px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--umm-fg);
      background: color-mix(in srgb, var(--umm-fg) 10%, transparent);
      border: 1px solid var(--umm-divider);
    }

    /* Target user message highlight animation in transcript */
    [data-umm-highlight="amber"] {
      position: relative;
      border-radius: 12px;
      box-shadow: 0 0 0 2px #F59E0B, 0 10px 28px rgba(245, 158, 11, 0.24) !important;
      background: color-mix(in srgb, #F59E0B 11%, transparent) !important;
      animation: umm-target-glow-amber 2.4s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes umm-target-glow-amber {
      0%   { transform: translateY(3px); box-shadow: 0 0 0 2.5px #F59E0B, 0 12px 32px rgba(245, 158, 11, 0.34); }
      18%  { transform: translateY(0);   box-shadow: 0 0 0 2px #F59E0B, 0 8px 22px rgba(245, 158, 11, 0.22); }
      78%  { transform: translateY(0);   box-shadow: 0 0 0 2px color-mix(in srgb, #F59E0B 62%, transparent), 0 4px 12px rgba(245, 158, 11, 0.11); }
      100% { transform: translateY(0);   box-shadow: 0 0 0 0 transparent; }
    }
    [data-umm-highlight="indigo"], [data-umm-highlight="1"] {
      position: relative;
      border-radius: 12px;
      box-shadow: 0 0 0 2px #818CF8, 0 10px 28px rgba(129, 140, 248, 0.26) !important;
      background: color-mix(in srgb, #818CF8 11%, transparent) !important;
      animation: umm-target-glow-indigo 2.4s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes umm-target-glow-indigo {
      0%   { transform: translateY(3px); box-shadow: 0 0 0 2.5px #818CF8, 0 12px 32px rgba(129, 140, 248, 0.34); }
      18%  { transform: translateY(0);   box-shadow: 0 0 0 2px #818CF8, 0 8px 22px rgba(129, 140, 248, 0.22); }
      78%  { transform: translateY(0);   box-shadow: 0 0 0 2px color-mix(in srgb, #818CF8 62%, transparent), 0 4px 12px rgba(129, 140, 248, 0.11); }
      100% { transform: translateY(0);   box-shadow: 0 0 0 0 transparent; }
    }

    /* Subtle floating toast for older-page loading */
    [data-umm-toast] {
      position: fixed;
      top: 18px;
      left: 50%;
      transform: translateX(-50%);
      pointer-events: none;
      padding: 6px 14px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 500;
      color: var(--umm-toast-fg);
      background: var(--umm-toast-bg);
      border: 1px solid var(--umm-toast-border);
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.32);
    }
    [data-umm-toast][hidden] { display: none !important; }
  `);

  // ---- Bridge detection (read-only, optional chaining for future compatibility) ----
  function getLocalSessionsBridge() {
    try {
      return globalThis["claude.web"]?.LocalSessions ?? null;
    } catch {
      return null;
    }
  }

  function getCoworkSessionsBridge() {
    try {
      return globalThis["claude.web"]?.LocalAgentModeSessions ?? null;
    } catch {
      return null;
    }
  }

  // ---- Clean extraction of ONLY real human-sent user messages ----
  const SYSTEM_BLOCK_RE = /<(system-reminder|local-command-caveat|local-command-stdout|command-name|command-message|command-args|task-notification|bash-stdout|bash-stderr|side-sessions-event|ci-monitor-event|antml_[\w-]+)[\s\S]*?<\/\1>/gi;
  const NOISE_ONLY_RE = /^(\[Request interrupted by user.*?\]|The app was quit while you were working\.[\s\S]*|This session is being continued from a previous conversation[\s\S]*|Note:\s+\S+\s+changed on disk[\s\S]*|The following (deferred tools|MCP servers|skills)[\s\S]*|Tool loaded\.?|Base directory for this skill:[\s\S]*|<total_tokens>[\s\S]*<\/total_tokens>)$/i;

  function cleanUserText(raw) {
    if (!raw || typeof raw !== "string") return "";
    let s = raw
      .replace(SYSTEM_BLOCK_RE, " ")
      .replace(/<total_tokens>[\s\S]*?<\/total_tokens>/gi, " ")
      .replace(/<pasted_content[^>]*>([\s\S]*?)<\/pasted_content>/gi, "$1")
      .replace(/<bash-input>([\s\S]*?)<\/bash-input>/gi, "$1")
      .replace(/^(?:You said|你说)[:：]\s*/i, "")
      .replace(/[-]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!s || NOISE_ONLY_RE.test(s)) return "";
    return s;
  }

  function normalizeMatchKey(text) {
    return (text || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);
  }

  function extractPromptFromRecord(rec) {
    if (!rec || typeof rec !== "object") return null;
    if (
      rec.isMeta === true
      || rec.isSidechain === true
      || rec.isCompactSummary === true
      || rec.isVisibleInTranscriptOnly === true
      || rec.isSynthetic === true
    ) return null;
    if (rec.toolUseResult !== undefined || rec.sourceToolAssistantUUID) return null;
    const originKind = typeof rec.origin === "object" && rec.origin ? rec.origin.kind : null;
    if (originKind && originKind !== "human" && originKind !== "unclassified") return null;

    const recType = rec.type ?? rec.role ?? rec.message?.role;
    const msgRole = rec.message?.role ?? rec.role;
    if (recType !== "user" && msgRole !== "user") return null;
    if (rec.type && rec.type !== "user" && rec.type !== "human") return null;

    const content = rec.message?.content ?? rec.content ?? rec.text;
    const parts = [];
    let hasMedia = false;

    if (typeof content === "string") {
      const t = cleanUserText(content);
      if (t) parts.push(t);
    } else if (Array.isArray(content)) {
      let hasNonToolResult = false;
      for (const block of content) {
        if (!block) continue;
        if (typeof block === "string") {
          hasNonToolResult = true;
          const t = cleanUserText(block);
          if (t) parts.push(t);
        } else if (typeof block === "object") {
          if (block.type === "tool_result") continue;
          hasNonToolResult = true;
          if (block.type === "text" && typeof block.text === "string") {
            const t = cleanUserText(block.text);
            if (t) parts.push(t);
          } else if (block.type === "image" || block.type === "document") {
            hasMedia = true;
          }
        }
      }
      if (!hasNonToolResult) return null;
    }

    let text = parts.join(" ").replace(/\s+/g, " ").trim();
    if (!text && hasMedia) text = "[图片 / 附件]";
    if (!text) return null;

    const tsRaw = rec.sentAtMs ?? rec.timestamp ?? rec.createdAt ?? rec.atMs ?? 0;
    let ts = 0;
    if (typeof tsRaw === "number" && Number.isFinite(tsRaw)) {
      ts = tsRaw < 1e12 ? tsRaw * 1000 : tsRaw;
    } else if (typeof tsRaw === "string") {
      const parsed = Date.parse(tsRaw);
      if (Number.isFinite(parsed)) ts = parsed;
    }

    return {
      uuid: rec.uuid ?? rec.turnKey ?? rec.id ?? null,
      text,
      ts,
    };
  }

  function extractUserPromptsFromMessages(messages) {
    if (!Array.isArray(messages)) return [];
    const out = [];
    const seen = new Set();
    for (const rec of messages) {
      const p = extractPromptFromRecord(rec);
      if (!p) continue;
      if (p.uuid && seen.has(p.uuid)) continue;
      if (p.uuid) seen.add(p.uuid);
      out.push(p);
    }
    return out;
  }

  // ---- Read live DOM user messages in the active transcript ----
  function readUserMsgDomText(row) {
    if (!row) return "";
    const el = (row.matches?.('[data-testid="user-message"], [data-cds="UserMessage"]') ? row : null)
      || row.querySelector('[data-testid="user-message"]')
      || row.querySelector('[data-cds="UserMessage"]');
    if (!el) return "";
    let text = "";
    const walk = (node) => {
      if (node.nodeType === 3) {
        text += node.nodeValue || "";
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === "BUTTON" || tag === "TIME" || tag === "SVG") return;
      if (node.getAttribute?.("role") === "toolbar") return;
      const tid = node.getAttribute?.("data-testid") || "";
      const cds = node.getAttribute?.("data-cds") || "";
      if (tid === "user-message-actions" || cds === "MessageActions") return;
      if (typeof node.className === "string" && /\bsr-only\b/.test(node.className)) return;
      for (const child of node.childNodes) walk(child);
      if (tag === "P" || tag === "DIV" || tag === "BR" || tag === "LI") text += " ";
    };
    walk(el);
    const cleaned = cleanUserText(text);
    if (cleaned) return cleaned;
    if (el.querySelector("img, [data-epitaxy-image-label]")) return "[图片 / 附件]";
    return "";
  }

  function extractRowUuid(row) {
    if (!row) return null;
    const entryHost = row.closest?.("[data-epitaxy-entry]") || row.querySelector?.("[data-epitaxy-entry]");
    const turnEl = row.querySelector?.("[data-turn-key]") || row.closest?.("[data-turn-key]");
    const entryKeyHost = row.closest?.("[data-entry-key]") || row.querySelector?.("[data-entry-key]");
    return entryHost?.getAttribute("data-epitaxy-entry")
      || turnEl?.getAttribute("data-turn-key")
      || entryKeyHost?.getAttribute("data-entry-key")
      || null;
  }

  function readCurrentDomUserPrompts() {
    const root = findActiveTranscriptRoot();
    if (!root) return [];
    const seen = new Set();
    const prompts = [];
    const userNodes = root.querySelectorAll('[data-cds="UserMessage"], [data-testid="user-message"]');
    for (const msgEl of userNodes) {
      const row = msgEl.closest?.("[data-epitaxy-entry], [data-transcript-row]") || msgEl;
      if (seen.has(row)) continue;
      seen.add(row);
      const text = readUserMsgDomText(row);
      if (!text) continue;
      prompts.push({ uuid: extractRowUuid(row), text, ts: 0, domRow: row, inDom: true });
    }
    if (!prompts.length) {
      for (const row of root.querySelectorAll("[data-transcript-row]")) {
        if (seen.has(row)) continue;
        const text = readUserMsgDomText(row);
        if (!text) continue;
        prompts.push({ uuid: extractRowUuid(row), text, ts: 0, domRow: row, inDom: true });
      }
    }
    return prompts;
  }

  function mergeIpcAndDomPrompts(ipcList, domList) {
    if (!ipcList.length) {
      return domList.map((d, i) => ({
        index: i + 1,
        uuid: d.uuid,
        text: d.text,
        ts: 0,
        domRow: d.domRow,
        inDom: true,
      }));
    }

    const merged = ipcList.map((p, i) => ({
      index: i + 1,
      uuid: p.uuid,
      text: p.text,
      ts: p.ts || 0,
      domRow: null,
      inDom: false,
    }));

    const byUuid = new Map();
    for (let i = 0; i < merged.length; i++) {
      if (merged[i].uuid) byUuid.set(merged[i].uuid, i);
    }

    const used = new Set();
    let lastMatchedIpcIdx = -1;
    const unmatchedTrailing = [];

    for (const d of domList) {
      let hitIdx = -1;
      if (d.uuid && byUuid.has(d.uuid)) {
        hitIdx = byUuid.get(d.uuid);
      } else {
        const dKey = normalizeMatchKey(d.text);
        if (dKey) {
          for (let i = Math.max(0, lastMatchedIpcIdx + 1); i < merged.length; i++) {
            if (used.has(i)) continue;
            const mKey = normalizeMatchKey(merged[i].text);
            if (mKey === dKey || (dKey.length >= 16 && (mKey.startsWith(dKey.slice(0, 32)) || dKey.startsWith(mKey.slice(0, 32))))) {
              hitIdx = i;
              break;
            }
          }
          if (hitIdx === -1) {
            for (let i = merged.length - 1; i >= 0; i--) {
              if (used.has(i)) continue;
              const mKey = normalizeMatchKey(merged[i].text);
              if (mKey === dKey) {
                hitIdx = i;
                break;
              }
            }
          }
        }
      }

      if (hitIdx !== -1) {
        used.add(hitIdx);
        merged[hitIdx].domRow = d.domRow;
        merged[hitIdx].inDom = true;
        if (!merged[hitIdx].uuid && d.uuid) merged[hitIdx].uuid = d.uuid;
        if (hitIdx > lastMatchedIpcIdx) lastMatchedIpcIdx = hitIdx;
      } else {
        unmatchedTrailing.push(d);
      }
    }

    // Only append brand-new DOM prompts sent after the last flushed IPC record.
    for (const d of unmatchedTrailing) {
      const last = merged[merged.length - 1];
      if (last && normalizeMatchKey(last.text) === normalizeMatchKey(d.text)) {
        last.domRow = d.domRow;
        last.inDom = true;
        continue;
      }
      merged.push({
        index: merged.length + 1,
        uuid: d.uuid,
        text: d.text,
        ts: Date.now(),
        domRow: d.domRow,
        inDom: true,
      });
    }

    return merged;
  }

  // ---- Session & layout helpers ----
  function currentSessionId() {
    const m = location.pathname.match(/\/(?:epitaxy|code|chat|session)\/([^/?#]+)/);
    if (m) return decodeURIComponent(m[1]);
    const selected = sidebar.rows().find((r) =>
      r.getAttribute("data-selected") === "true"
      || r.querySelector('[data-selected="true"], [aria-current="page"]')
    );
    const key = selected?.getAttribute("data-row-key") || "";
    return key.startsWith("code:") ? key.slice(5) : key;
  }

  function isBlockingOverlayOpen() {
    return Boolean(
      document.querySelector('[data-tb-overlay], [data-rs-overlay="full"]')
    );
  }

  function isVisibleRect(r) {
    return Boolean(r && r.width >= 320 && r.height >= 180);
  }

  function findVisibleEl(selector, root = document) {
    if (!root) return null;
    for (const el of root.querySelectorAll(selector)) {
      if (isVisibleRect(el.getBoundingClientRect())) return el;
    }
    return null;
  }

  function findTranscriptRegion() {
    return findVisibleEl("[data-epitaxy-transcript-region]")
      || findVisibleEl('[data-testid="epitaxy-virtual-transcript"]')
      || findVisibleEl("[data-epitaxy-chat-column]")
      || null;
  }

  function findActiveTranscriptRoot() {
    const region = findTranscriptRegion();
    if (region) {
      const virtual = findVisibleEl('[data-testid="epitaxy-virtual-transcript"]', region)
        || region.querySelector('[data-testid="epitaxy-virtual-transcript"]');
      if (virtual) return virtual;
      const list = findVisibleEl("[data-transcript-list]", region)
        || region.querySelector("[data-transcript-list]");
      if (list) return list;
      return region;
    }
    return findVisibleEl('[data-testid="epitaxy-virtual-transcript"]')
      || findVisibleEl("[data-transcript-list]")
      || null;
  }

  function fiberOf(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) return el[key];
    }
    return null;
  }

  function isTranscriptHandle(obj) {
    return Boolean(obj && typeof obj === "object" && typeof obj.scrollToEntry === "function");
  }

  function isFollowController(obj) {
    return Boolean(
      obj && typeof obj === "object"
      && typeof obj.setPinned === "function"
      && typeof obj.isPinned === "function"
    );
  }

  function isVirtualRowsArray(arr) {
    if (!Array.isArray(arr) || !arr.length) return false;
    const isRow = (item) => Boolean(
      item && typeof item === "object"
      && (item.kind === "user" || item.kind === "assistant" || item.kind === "assistantItem" || item.kind === "rendererItem")
      && (item.entry?.id || item.entryId)
    );
    const headEnd = Math.min(arr.length, 24);
    for (let i = 0; i < headEnd; i++) {
      if (isRow(arr[i])) return true;
    }
    const tailStart = Math.max(headEnd, arr.length - 24);
    for (let i = tailStart; i < arr.length; i++) {
      if (isRow(arr[i])) return true;
    }
    return false;
  }

  function findTranscriptFiberApi() {
    const activeRoot = findActiveTranscriptRoot();
    const region = findTranscriptRegion();
    const starts = [];
    const addStart = (el) => {
      if (el && !starts.includes(el)) starts.push(el);
    };
    addStart(activeRoot);
    addStart(region);
    if (region) {
      addStart(region.querySelector('[data-testid="epitaxy-virtual-transcript"]'));
      addStart(region.querySelector("[data-transcript-list]"));
    }

    let handle = null;
    let scrollToEntryFn = null;
    let rows = null;
    let follow = null;
    const visited = new Set();

    const inspectVal = (val) => {
      if (!val || typeof val !== "object") return;
      if (!handle && isTranscriptHandle(val)) handle = val;
      if (!handle && isTranscriptHandle(val.current)) handle = val.current;
      if (!follow && isFollowController(val)) follow = val;
      if (!follow && isFollowController(val.current)) follow = val.current;
      if (!rows && isVirtualRowsArray(val)) rows = val;
      if (!rows && isVirtualRowsArray(val.current)) rows = val.current;
    };

    for (const node of starts) {
      let fiber = fiberOf(node);
      for (let depth = 0; fiber && depth < 42; depth++, fiber = fiber.return) {
        if (visited.has(fiber)) break;
        visited.add(fiber);

        inspectVal(fiber.ref);
        const props = fiber.memoizedProps;
        if (props && typeof props === "object") {
          inspectVal(props.ref);
          inspectVal(props.messagesRef);
          if (!scrollToEntryFn && typeof props.scrollToEntry === "function") {
            scrollToEntryFn = props.scrollToEntry;
          }
          if (props.visibility && typeof props.visibility === "object") {
            inspectVal(props.visibility.messagesRef);
          }
          if (!rows && isVirtualRowsArray(props.rows)) rows = props.rows;
        }

        let hook = fiber.memoizedState;
        for (let h = 0; hook && h < 72; h++, hook = hook.next) {
          const val = hook.memoizedState;
          if (!val || typeof val !== "object") continue;
          inspectVal(val);
          if (val.follow) inspectVal(val.follow);
          if (val.api?.follow) inspectVal(val.api.follow);
        }

        if (handle && rows && follow) break;
      }
      if (handle && rows && follow) break;
    }

    return { handle, scrollToEntryFn, rows, follow };
  }

  function getLoadedFiberUserIds(fiberApi) {
    const ids = new Set();
    const rows = fiberApi?.rows;
    if (!Array.isArray(rows)) return ids;
    for (const r of rows) {
      if (!r || r.kind !== "user") continue;
      if (r.entry?.id) ids.add(r.entry.id);
      if (r.entry?.sourceUuid) ids.add(r.entry.sourceUuid);
    }
    return ids;
  }

  function isPromptOlderUnpaged(prompt, loadedFiberIds) {
    if (!prompt || prompt.inDom) return false;
    if (loadedFiberIds && loadedFiberIds.size > 0) {
      return Boolean(prompt.uuid && !loadedFiberIds.has(prompt.uuid));
    }
    return false;
  }

  function readFiberRowUserText(row) {
    const entry = row?.entry;
    if (!entry) return "";
    const items = entry.items;
    if (Array.isArray(items)) {
      const parts = [];
      for (const it of items) {
        if (!it) continue;
        if (typeof it === "string") {
          const cleaned = cleanUserText(it);
          if (cleaned) parts.push(cleaned);
        } else if (typeof it.text === "string") {
          const cleaned = cleanUserText(it.text);
          if (cleaned) parts.push(cleaned);
        } else if (typeof it.content === "string") {
          const cleaned = cleanUserText(it.content);
          if (cleaned) parts.push(cleaned);
        }
      }
      if (parts.length) return parts.join(" ").replace(/\s+/g, " ").trim();
    }
    if (typeof entry.text === "string") return cleanUserText(entry.text);
    if (typeof entry.content === "string") return cleanUserText(entry.content);
    return "";
  }

  function resolveEntryIdForPrompt(prompt, idx, fiberApi) {
    if (!prompt) return null;
    const rows = fiberApi?.rows;
    if (Array.isArray(rows) && rows.length) {
      const userRows = rows.filter((r) => r && r.kind === "user" && r.entry?.id);
      if (prompt.uuid) {
        const byId = userRows.find((r) => r.entry.id === prompt.uuid || r.entry.sourceUuid === prompt.uuid);
        if (byId) return byId.entry.id;
      }
      const needle = normalizeMatchKey(prompt.text);
      if (needle && userRows.length) {
        // Count how many prompts up to idx share this normalized key so duplicate short replies map accurately.
        let sameBefore = 0;
        let sameTotal = 0;
        for (let i = 0; i < prompts.length; i++) {
          if (normalizeMatchKey(prompts[i].text) === needle) {
            if (i < idx) sameBefore += 1;
            sameTotal += 1;
          }
        }
        const candidates = [];
        for (const r of userRows) {
          const rKey = normalizeMatchKey(readFiberRowUserText(r));
          if (!rKey) continue;
          if (rKey === needle || (needle.length >= 16 && (rKey.startsWith(needle.slice(0, 32)) || needle.startsWith(rKey.slice(0, 32))))) {
            candidates.push(r.entry.id);
          }
        }
        if (candidates.length === 1) return candidates[0];
        if (candidates.length > 1) {
          // If older pages aren't loaded yet, userRows aligns with the tail of prompts[].
          const tailOffset = Math.max(0, sameTotal - candidates.length);
          const pick = Math.max(0, Math.min(candidates.length - 1, sameBefore - tailOffset));
          return candidates[pick];
        }
      }
      // If lengths match 1-to-1, index mapping is exact.
      if (userRows.length === prompts.length && userRows[idx]?.entry?.id) {
        return userRows[idx].entry.id;
      }
    }
    return prompt.uuid || null;
  }

  function findScrollableContainer(fiberApi) {
    const fromHandle = fiberApi?.handle?.getScrollElement?.();
    if (fromHandle && fromHandle.isConnected && isVisibleRect(fromHandle.getBoundingClientRect())) return fromHandle;
    const activeRoot = findActiveTranscriptRoot();
    if (activeRoot && activeRoot.isConnected) {
      const st = getComputedStyle(activeRoot);
      if (activeRoot.getAttribute?.("data-testid") === "epitaxy-virtual-transcript"
        || ((st.overflowY === "auto" || st.overflowY === "scroll" || st.overflowY === "overlay") && activeRoot.scrollHeight > activeRoot.clientHeight + 2)) {
        return activeRoot;
      }
      const row = activeRoot.querySelector("[data-epitaxy-entry], [data-transcript-row]");
      let cur = row?.parentElement || activeRoot;
      while (cur && cur !== document.body) {
        const cst = getComputedStyle(cur);
        if ((cst.overflowY === "auto" || cst.overflowY === "scroll" || cst.overflowY === "overlay") && cur.scrollHeight > cur.clientHeight + 20) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return activeRoot;
    }
    return fromHandle && fromHandle.isConnected ? fromHandle : null;
  }

  function detectDarkMode() {
    const bg = getComputedStyle(document.body).backgroundColor;
    const m = bg && bg.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
    if (m) {
      const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
      return lum < 0.5;
    }
    return matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function formatTime(ts) {
    if (!ts || !SHOW_TIMESTAMPS) return "";
    const now = Date.now();
    const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
    if (diffSec < 60) return "刚刚";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m前`;
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    const today = new Date(now);
    const sameDay = d.getFullYear() === today.getFullYear()
      && d.getMonth() === today.getMonth()
      && d.getDate() === today.getDate();
    if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function escapeHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function tokenizeQuery(q) {
    return q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function matchesTerms(text, terms) {
    if (!terms.length) return true;
    const lower = text.toLowerCase();
    return terms.every((t) => lower.includes(t));
  }

  function highlightTermsHtml(text, terms) {
    const cut = text.length > 220 ? `${text.slice(0, 220)}…` : text;
    if (!terms.length) return escapeHtml(cut);
    const escaped = [...new Set(terms)]
      .sort((a, b) => b.length - a.length)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!escaped.length) return escapeHtml(cut);
    const re = new RegExp(`(${escaped.join("|")})`, "gi");
    return cut.split(re).map((part, i) =>
      i % 2 === 1 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)
    ).join("");
  }

  function tickWidthForText(text) {
    const len = (text || "").length;
    if (len <= 12) return 10;
    if (len <= 32) return 13;
    if (len <= 80) return 16;
    if (len <= 180) return 19;
    return 22;
  }

  // ---- Transcript IPC loader ----
  async function fetchIpcUserPrompts(sid) {
    if (!sid) return [];
    const ls = getLocalSessionsBridge();
    const cw = getCoworkSessionsBridge();
    let messages = null;

    if (ls?.getTranscript) {
      try {
        const res = await ls.getTranscript(sid);
        if (Array.isArray(res) && res.length) messages = res;
        else if (Array.isArray(res?.messages) && res.messages.length) messages = res.messages;
      } catch {
        // Fallback below
      }
    }
    if (!messages && ls?.getTranscriptTail) {
      try {
        const res = await ls.getTranscriptTail(sid, 500);
        if (Array.isArray(res?.messages) && res.messages.length) messages = res.messages;
      } catch {
        // Fallback below
      }
    }
    if (!messages && cw?.getTranscript) {
      try {
        const res = await cw.getTranscript(sid);
        if (Array.isArray(res) && res.length) messages = res;
        else if (Array.isArray(res?.messages) && res.messages.length) messages = res.messages;
      } catch {
        // Ignore
      }
    }

    return messages ? extractUserPromptsFromMessages(messages) : [];
  }

  // ---- State ----
  const storedPinned = api.storage.get("pinned");
  let pinned = typeof storedPinned === "boolean" ? storedPinned : (DEFAULT_MODE === "drawer");
  const storedSort = api.storage.get("sortOrder");
  let sortOrder = (storedSort === "asc" || storedSort === "desc") ? storedSort : DEFAULT_SORT;
  let drawerOpen = pinned || DEFAULT_MODE === "drawer";

  const prevSettingDockSide = api.storage.get("settingDockSide");
  const storedDockSide = api.storage.get("dockSide");
  let dockSide = (prevSettingDockSide !== undefined && prevSettingDockSide !== SETTING_DOCK_SIDE)
    ? SETTING_DOCK_SIDE
    : ((storedDockSide === "left" || storedDockSide === "right") ? storedDockSide : SETTING_DOCK_SIDE);
  api.storage.set("settingDockSide", SETTING_DOCK_SIDE);
  api.storage.set("dockSide", dockSide);

  const prevSettingColorScheme = api.storage.get("settingColorScheme");
  const storedColorScheme = api.storage.get("colorScheme");
  let colorScheme = (prevSettingColorScheme !== undefined && prevSettingColorScheme !== SETTING_COLOR_SCHEME)
    ? SETTING_COLOR_SCHEME
    : ((storedColorScheme === "amber" || storedColorScheme === "indigo") ? storedColorScheme : SETTING_COLOR_SCHEME);
  api.storage.set("settingColorScheme", SETTING_COLOR_SCHEME);
  api.storage.set("colorScheme", colorScheme);

  const storedDrawerTopOffset = api.storage.get("drawerTopOffset");
  let drawerTopOffset = (typeof storedDrawerTopOffset === "number" && Number.isFinite(storedDrawerTopOffset))
    ? storedDrawerTopOffset
    : null;
  const storedRailTopRatio = api.storage.get("railTopRatio");
  let railTopRatio = (typeof storedRailTopRatio === "number" && Number.isFinite(storedRailTopRatio))
    ? Math.max(0.12, Math.min(0.88, storedRailTopRatio))
    : 0.5;
  let isDragging = false;
  let activeDragCleanup = null;
  let suppressClickUntil = 0;

  let curSid = "";
  let ipcPrompts = [];
  let prompts = [];
  let activeIdx = -1; // 0-based index into prompts[]
  let hoveredIdx = -1;
  let filterQuery = "";
  let fetchSeq = 0;
  let lastDomSig = "";
  let lastPromptStructSig = "";
  let ipcRefreshTimer = null;

  let boundScroller = null;
  let scrollRaf = 0;
  let regionObserver = null;
  let observedRegion = null;
  let lastRegionRect = null;

  let activeHighlightEl = null;
  let activeHighlightTimer = null;
  let activeLocateCancel = null;
  let jumpLockUntil = 0;
  let lastJumpDebug = null;
  let toastTimer = null;
  let drawerManualScrollUntil = 0;
  let lastIsAtBottom = false;
  let needInitialDrawerSync = true;
  let drawerSyncRaf = 0;

  // ---- Build static overlay DOM (mounted on document.body, React-safe) ----
  const rootEl = document.createElement("div");
  rootEl.setAttribute("data-umm-root", "");
  rootEl.setAttribute("data-scheme", colorScheme);
  rootEl.setAttribute("data-dock", dockSide);
  rootEl.hidden = true;

  // 0) Drag snap guide
  const snapGuideEl = document.createElement("div");
  snapGuideEl.setAttribute("data-umm-snap-guide", "");
  snapGuideEl.hidden = true;
  rootEl.appendChild(snapGuideEl);

  // 1) Compact Minimap Rail
  const railEl = document.createElement("div");
  railEl.setAttribute("data-umm-rail", "");
  railEl.addEventListener("mouseleave", () => hidePreview());

  const railBadgeBtn = document.createElement("button");
  railBadgeBtn.type = "button";
  railBadgeBtn.className = "umm-rail-badge";
  railBadgeBtn.title = SHORTCUT_LABEL ? `展开我的消息列表 (${SHORTCUT_LABEL}) · 按住可拖动左右停靠` : "展开我的消息列表 · 按住可拖动左右停靠";
  railBadgeBtn.addEventListener("click", () => {
    if (Date.now() < suppressClickUntil) return;
    toggleDrawer();
  });
  railEl.appendChild(railBadgeBtn);

  const stepPrevBtn = document.createElement("button");
  stepPrevBtn.type = "button";
  stepPrevBtn.className = "umm-rail-step";
  stepPrevBtn.title = "上一条我的消息";
  stepPrevBtn.innerHTML = ICONS.up;
  stepPrevBtn.addEventListener("click", () => stepPrompt(-1));
  railEl.appendChild(stepPrevBtn);

  const ticksEl = document.createElement("div");
  ticksEl.className = "umm-ticks";
  ticksEl.addEventListener("mouseleave", () => hidePreview());
  railEl.appendChild(ticksEl);

  const stepNextBtn = document.createElement("button");
  stepNextBtn.type = "button";
  stepNextBtn.className = "umm-rail-step";
  stepNextBtn.title = "下一条我的消息";
  stepNextBtn.innerHTML = ICONS.down;
  stepNextBtn.addEventListener("click", () => stepPrompt(1));
  railEl.appendChild(stepNextBtn);

  rootEl.appendChild(railEl);

  // 2) Pill-only trigger (when defaultMode === "pill" and drawer is closed)
  const pillBtn = document.createElement("button");
  pillBtn.type = "button";
  pillBtn.setAttribute("data-umm-pill", "");
  pillBtn.hidden = true;
  pillBtn.title = SHORTCUT_LABEL ? `展开我的消息列表 (${SHORTCUT_LABEL}) · 按住可拖动左右停靠` : "展开我的消息列表 · 按住可拖动左右停靠";
  pillBtn.addEventListener("click", () => {
    if (Date.now() < suppressClickUntil) return;
    toggleDrawer(true);
  });
  rootEl.appendChild(pillBtn);

  // 3) Hover preview card
  const previewEl = document.createElement("div");
  previewEl.setAttribute("data-umm-preview", "");
  previewEl.hidden = true;
  rootEl.appendChild(previewEl);

  // 4) Expanded Drawer
  const drawerEl = document.createElement("div");
  drawerEl.setAttribute("data-umm-drawer", "");
  drawerEl.hidden = true;
  const markDrawerManualScroll = () => { drawerManualScrollUntil = Date.now() + 1800; };
  drawerEl.addEventListener("wheel", markDrawerManualScroll, { passive: true });
  drawerEl.addEventListener("touchmove", markDrawerManualScroll, { passive: true });

  const drwAccentBar = document.createElement("div");
  drwAccentBar.className = "umm-accent-bar";
  drawerEl.appendChild(drwAccentBar);

  const drwHead = document.createElement("div");
  drwHead.className = "umm-drw-head";
  drwHead.title = "按住可拖动位置并在左右边缘吸附 · 双击恢复默认高度";

  const drwTitle = document.createElement("div");
  drwTitle.className = "umm-drw-title";
  const drwTitleIco = document.createElement("span");
  drwTitleIco.className = "umm-drw-ico";
  drwTitleIco.innerHTML = ICONS.list;
  const drwTitleText = document.createElement("span");
  drwTitleText.textContent = "我的消息";
  const drwCountChip = document.createElement("span");
  drwCountChip.className = "umm-idx-chip";
  drwCountChip.textContent = "0";
  drwTitle.appendChild(drwTitleIco);
  drwTitle.appendChild(drwTitleText);
  drwTitle.appendChild(drwCountChip);
  drwHead.appendChild(drwTitle);

  const drwActions = document.createElement("div");
  drwActions.className = "umm-drw-actions";

  const schemeBtn = document.createElement("button");
  schemeBtn.type = "button";
  schemeBtn.className = "umm-icon-btn";
  schemeBtn.innerHTML = '<span class="umm-swatch-dot"></span>';
  schemeBtn.addEventListener("click", () => {
    colorScheme = colorScheme === "amber" ? "indigo" : "amber";
    api.storage.set("colorScheme", colorScheme);
    applyThemeAndDockAttrs();
    updateSchemeBtn();
  });

  const dockBtn = document.createElement("button");
  dockBtn.type = "button";
  dockBtn.className = "umm-icon-btn";
  dockBtn.addEventListener("click", () => {
    dockSide = dockSide === "right" ? "left" : "right";
    api.storage.set("dockSide", dockSide);
    applyThemeAndDockAttrs();
    updateDockBtn();
    applyVisibilityAndPosition();
  });

  const sortBtn = document.createElement("button");
  sortBtn.type = "button";
  sortBtn.className = "umm-icon-btn";
  sortBtn.title = "切换正序 / 倒序";
  sortBtn.addEventListener("click", () => {
    sortOrder = sortOrder === "asc" ? "desc" : "asc";
    api.storage.set("sortOrder", sortOrder);
    updateSortBtn();
    renderDrawerList();
    scheduleNavigatorScroll(activeIdx, lastIsAtBottom, true);
  });

  const pinBtn = document.createElement("button");
  pinBtn.type = "button";
  pinBtn.className = "umm-icon-btn";
  pinBtn.title = "切换会话时保持展开";
  pinBtn.innerHTML = ICONS.pin;
  pinBtn.addEventListener("click", () => {
    pinned = !pinned;
    api.storage.set("pinned", pinned);
    updatePinBtn();
  });

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "umm-icon-btn";
  closeBtn.title = "收起为缩略图";
  closeBtn.innerHTML = ICONS.close;
  closeBtn.addEventListener("click", () => toggleDrawer(false));

  drwActions.appendChild(schemeBtn);
  drwActions.appendChild(dockBtn);
  drwActions.appendChild(sortBtn);
  drwActions.appendChild(pinBtn);
  drwActions.appendChild(closeBtn);
  drwHead.appendChild(drwActions);
  drawerEl.appendChild(drwHead);

  const searchWrap = document.createElement("div");
  searchWrap.className = "umm-search-wrap";
  const searchIco = document.createElement("span");
  searchIco.className = "umm-search-ico";
  searchIco.innerHTML = ICONS.search;
  const searchInput = document.createElement("input");
  searchInput.type = "text";
  searchInput.className = "umm-search-input";
  searchInput.placeholder = "筛选本会话我的消息…";
  const searchClearBtn = document.createElement("button");
  searchClearBtn.type = "button";
  searchClearBtn.className = "umm-search-clear";
  searchClearBtn.textContent = "清空";
  searchClearBtn.hidden = true;
  searchClearBtn.addEventListener("click", () => {
    filterQuery = "";
    searchInput.value = "";
    searchClearBtn.hidden = true;
    renderDrawerList();
    searchInput.focus();
  });
  searchInput.addEventListener("input", () => {
    filterQuery = searchInput.value;
    searchClearBtn.hidden = !filterQuery;
    renderDrawerList();
  });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (filterQuery) {
        filterQuery = "";
        searchInput.value = "";
        searchClearBtn.hidden = true;
        renderDrawerList();
      } else {
        toggleDrawer(false);
      }
    }
  });
  searchWrap.appendChild(searchIco);
  searchWrap.appendChild(searchInput);
  searchWrap.appendChild(searchClearBtn);
  drawerEl.appendChild(searchWrap);

  const drwListEl = document.createElement("div");
  drwListEl.className = "umm-drw-list";
  drawerEl.appendChild(drwListEl);

  const drwFootEl = document.createElement("div");
  drwFootEl.className = "umm-drw-foot";
  drwFootEl.innerHTML = `<span>仅展示你发送的消息</span><span>${SHORTCUT_LABEL ? `<kbd>${SHORTCUT_LABEL}</kbd> 收起` : "点击定位"}</span>`;
  drawerEl.appendChild(drwFootEl);

  rootEl.appendChild(drawerEl);

  // 5) Toast
  const toastEl = document.createElement("div");
  toastEl.setAttribute("data-umm-toast", "");
  toastEl.hidden = true;
  rootEl.appendChild(toastEl);

  document.body.appendChild(rootEl);

  function applyThemeAndDockAttrs() {
    rootEl.setAttribute("data-theme", detectDarkMode() ? "dark" : "light");
    rootEl.setAttribute("data-scheme", colorScheme);
    rootEl.setAttribute("data-dock", dockSide);
  }

  function updateSchemeBtn() {
    const label = colorScheme === "amber" ? "暖琥珀金" : "提亮冷靛蓝";
    const nextLabel = colorScheme === "amber" ? "提亮冷靛蓝" : "暖琥珀金";
    schemeBtn.title = `当前配色：${label}（点击切换为${nextLabel}）`;
    schemeBtn.setAttribute("aria-label", schemeBtn.title);
  }

  function updateDockBtn() {
    dockBtn.innerHTML = dockSide === "right" ? ICONS.dockLeft : ICONS.dockRight;
    dockBtn.title = dockSide === "right" ? "移至页面左侧停靠" : "移至页面右侧停靠";
    dockBtn.setAttribute("aria-label", dockBtn.title);
  }

  function updateSortBtn() {
    sortBtn.innerHTML = `${ICONS.sort}<span class="umm-sort-lbl">${sortOrder === "asc" ? "正序" : "倒序"}</span>`;
    sortBtn.setAttribute("data-on", sortOrder === "desc" ? "1" : "0");
  }

  function updatePinBtn() {
    pinBtn.setAttribute("data-on", pinned ? "1" : "0");
    pinBtn.title = pinned ? "已固定展开（点击取消固定）" : "固定展开（切换会话保持展开）";
  }

  applyThemeAndDockAttrs();
  updateSchemeBtn();
  updateDockBtn();
  updateSortBtn();
  updatePinBtn();

  // ---- Drag to reposition vertically and snap to left/right edge ----
  function updateSnapGuide(side, rect) {
    if (!rect) {
      snapGuideEl.hidden = true;
      return;
    }
    const pad = 16;
    const h = Math.max(80, Math.round(rect.height) - pad * 2);
    const top = Math.max(54, Math.round(rect.top) + pad);
    const left = side === "left"
      ? Math.max(6, Math.round(rect.left) + 6)
      : Math.min(window.innerWidth - 12, Math.round(rect.right) - 12);
    snapGuideEl.style.left = `${left}px`;
    snapGuideEl.style.top = `${top}px`;
    snapGuideEl.style.height = `${h}px`;
    snapGuideEl.hidden = false;
  }

  function attachEdgeDrag(handleEl, targetEl, kind, ignoreSelector) {
    handleEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (ignoreSelector && e.target.closest?.(ignoreSelector)) return;
      const region = findTranscriptRegion();
      if (!region) return;
      const regRect = region.getBoundingClientRect();
      const startRect = targetEl.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      let moved = false;
      let currentLeft = startRect.left;
      let currentTop = startRect.top;
      let previewSide = dockSide;

      const finish = (commit) => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onCancel, true);
        activeDragCleanup = null;
        if (!moved) return;
        isDragging = false;
        targetEl.removeAttribute("data-dragging");
        snapGuideEl.hidden = true;
        suppressClickUntil = Date.now() + 260;

        if (commit) {
          dockSide = previewSide;
          api.storage.set("dockSide", dockSide);
          const freshRegion = findTranscriptRegion();
          const r = freshRegion ? freshRegion.getBoundingClientRect() : regRect;
          if (kind === "rail") {
            const centerY = currentTop + startRect.height * 0.5;
            const ratio = r.height > 40 ? (centerY - r.top) / r.height : 0.5;
            railTopRatio = Math.max(0.14, Math.min(0.86, Number(ratio.toFixed(3))));
            api.storage.set("railTopRatio", railTopRatio);
          } else {
            const offset = Math.max(8, Math.round(currentTop - r.top));
            drawerTopOffset = offset;
            api.storage.set("drawerTopOffset", drawerTopOffset);
          }
          applyThemeAndDockAttrs();
          updateDockBtn();
        }
        applyVisibilityAndPosition();
      };

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 6) return;
        if (!moved) {
          moved = true;
          isDragging = true;
          hidePreview();
          targetEl.setAttribute("data-dragging", "1");
          if (kind === "rail") targetEl.style.transform = "none";
          targetEl.style.right = "";
        }
        ev.preventDefault();
        const freshRegion = findTranscriptRegion();
        const r = freshRegion ? freshRegion.getBoundingClientRect() : regRect;
        const minL = Math.max(8, Math.round(r.left) + 8);
        const maxL = Math.max(minL, Math.round(r.right - startRect.width) - 8);
        const minT = Math.max(50, Math.round(r.top) + 8);
        const maxT = Math.max(minT, Math.round(window.innerHeight - Math.min(startRect.height, 140) - 12));
        currentLeft = Math.max(minL, Math.min(maxL, Math.round(startRect.left + dx)));
        currentTop = Math.max(minT, Math.min(maxT, Math.round(startRect.top + dy)));
        targetEl.style.left = `${currentLeft}px`;
        targetEl.style.top = `${currentTop}px`;
        const centerX = currentLeft + startRect.width * 0.5;
        previewSide = centerX < (r.left + r.width * 0.5) ? "left" : "right";
        updateSnapGuide(previewSide, r);
      };

      const onUp = () => finish(true);
      const onCancel = () => finish(false);

      if (activeDragCleanup) activeDragCleanup();
      activeDragCleanup = () => finish(false);
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onCancel, true);
    });
  }

  attachEdgeDrag(drwHead, drawerEl, "drawer", "button, input");
  attachEdgeDrag(railEl, railEl, "rail", ".umm-tick-btn, .umm-rail-step");
  attachEdgeDrag(pillBtn, pillBtn, "pill", null);

  drwHead.addEventListener("dblclick", (e) => {
    if (e.target.closest?.("button, input")) return;
    drawerTopOffset = null;
    api.storage.set("drawerTopOffset", null);
    applyVisibilityAndPosition();
  });

  // ---- Toast & target highlight ----
  function showToast(msg, durationMs = 2200) {
    if (toastTimer) clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.hidden = false;
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, durationMs);
  }

  function clearHighlight() {
    if (activeHighlightTimer) clearTimeout(activeHighlightTimer);
    activeHighlightTimer = null;
    if (activeHighlightEl) {
      activeHighlightEl.removeAttribute("data-umm-highlight");
      activeHighlightEl.style.removeProperty("scroll-margin-top");
      activeHighlightEl = null;
    }
  }

  function computeStickyOffset(row) {
    const reg = row.closest("[data-epitaxy-transcript-region]") || findTranscriptRegion();
    const raw = reg ? Number.parseFloat(reg.style.getPropertyValue("--epitaxy-sticky-prompt-end")) : 0;
    const stickyPx = Number.isFinite(raw) && raw > 0 ? raw : 0;
    return Math.round(stickyPx + 28);
  }

  function releaseTranscriptFollow(fiberApi) {
    try {
      fiberApi?.handle?.releaseFollow?.();
    } catch {
      // Ignore
    }
    try {
      if (fiberApi?.follow?.isPinned?.()) fiberApi.follow.setPinned(false);
    } catch {
      // Ignore
    }
  }

  function highlightRowTarget(row) {
    if (!row || !row.isConnected) return;
    clearHighlight();
    const bubble = row.querySelector(".cds-user-message-body")?.closest?.('[data-cds="UserMessage"] > div');
    const target = bubble
      || row.querySelector('[data-testid="user-message"], [data-cds="UserMessage"]')
      || row;
    void target.offsetWidth;
    target.setAttribute("data-umm-highlight", colorScheme);
    activeHighlightEl = target;
    activeHighlightTimer = setTimeout(() => {
      row.style.removeProperty("scroll-margin-top");
      clearHighlight();
    }, 2450);
  }

  function scrollAndHighlightRow(row, scroller, fiberApi) {
    if (!row || !row.isConnected) return;
    releaseTranscriptFollow(fiberApi);
    const marginTop = computeStickyOffset(row);
    const sc = scroller && scroller.isConnected ? scroller : findScrollableContainer(fiberApi);
    if (sc && sc.scrollHeight > sc.clientHeight + 2) {
      const sRect = sc.getBoundingClientRect();
      const rRect = row.getBoundingClientRect();
      const maxScroll = Math.max(0, sc.scrollHeight - sc.clientHeight);
      const targetTop = Math.max(0, Math.min(maxScroll, Math.round(sc.scrollTop + rRect.top - sRect.top - marginTop)));
      if (typeof sc.scrollTo === "function") {
        sc.scrollTo({ top: targetTop, behavior: "smooth" });
      } else {
        sc.scrollTop = targetTop;
      }
    } else {
      row.style.scrollMarginTop = `${marginTop}px`;
      row.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    highlightRowTarget(row);
  }

  function findRowInLiveDom(prompt, entryId) {
    if (!prompt) return null;
    if (prompt.domRow && prompt.domRow.isConnected && prompt.domRow.getBoundingClientRect().height > 0) {
      return prompt.domRow;
    }
    const col = findActiveTranscriptRoot() || findTranscriptRegion() || document;

    const ids = [];
    if (entryId) ids.push(entryId);
    if (prompt.uuid && prompt.uuid !== entryId) ids.push(prompt.uuid);

    for (const id of ids) {
      const esc = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/"/g, '\\"');
      const byEntry = col.querySelector(`[data-epitaxy-entry="${esc}"]`);
      if (byEntry) return byEntry;
      const byTurn = col.querySelector(`[data-turn-key="${esc}"]`);
      if (byTurn) return byTurn.closest("[data-epitaxy-entry], [data-transcript-row]") || byTurn;
      const byKey = col.querySelector(`[data-entry-key="${esc}"]`);
      if (byKey) return byKey.closest("[data-epitaxy-entry], [data-transcript-row]") || byKey;
    }

    const needle = normalizeMatchKey(prompt.text);
    if (!needle) return null;
    for (const m of readCurrentDomUserPrompts()) {
      const cleaned = normalizeMatchKey(m.text);
      if (!cleaned) continue;
      if (cleaned === needle || (needle.length >= 16 && (cleaned.startsWith(needle.slice(0, 32)) || needle.startsWith(cleaned.slice(0, 32))))) {
        return m.domRow;
      }
    }
    return null;
  }

  function mapDomPromptToIndex(domPrompt, byUuid) {
    if (domPrompt.uuid && byUuid.has(domPrompt.uuid)) return byUuid.get(domPrompt.uuid);
    const dKey = normalizeMatchKey(domPrompt.text);
    if (!dKey) return -1;
    for (let i = 0; i < prompts.length; i++) {
      const mKey = normalizeMatchKey(prompts[i].text);
      if (mKey === dKey || (dKey.length >= 16 && (mKey.startsWith(dKey.slice(0, 32)) || dKey.startsWith(mKey.slice(0, 32))))) {
        return i;
      }
    }
    return -1;
  }

  function jumpToPrompt(idx) {
    const prompt = prompts[idx];
    if (!prompt) return;
    if (activeLocateCancel) activeLocateCancel();

    setActiveIndex(idx, true);
    jumpLockUntil = Date.now() + 950;
    hidePreview();

    if (drawerOpen && !pinned && CLOSE_ON_JUMP) {
      toggleDrawer(false);
    }

    const targetSid = curSid;
    const fiberApi = findTranscriptFiberApi();
    const scroller = findScrollableContainer(fiberApi);
    const entryId = resolveEntryIdForPrompt(prompt, idx, fiberApi);

    lastJumpDebug = {
      at: Date.now(),
      idx,
      index: prompt.index,
      uuid: prompt.uuid,
      entryId,
      hasHandle: Boolean(fiberApi.handle),
      hasScrollFn: Boolean(fiberApi.scrollToEntryFn),
      fiberRows: fiberApi.rows?.length || 0,
      beforeScrollTop: scroller ? Math.round(scroller.scrollTop) : null,
      mode: "init",
      status: null,
      highlighted: false,
    };

    let canceled = false;
    let userInterrupted = false;
    const timers = [];
    const onInterrupt = () => {
      userInterrupted = true;
      jumpLockUntil = 0;
    };
    window.addEventListener("wheel", onInterrupt, { passive: true, capture: true });
    window.addEventListener("touchmove", onInterrupt, { passive: true, capture: true });

    const finish = () => {
      canceled = true;
      for (const t of timers) clearTimeout(t);
      timers.length = 0;
      window.removeEventListener("wheel", onInterrupt, { capture: true });
      window.removeEventListener("touchmove", onInterrupt, { capture: true });
      if (activeLocateCancel === finish) activeLocateCancel = null;
    };
    activeLocateCancel = finish;

    const schedule = (fn, ms) => {
      const t = setTimeout(() => {
        if (canceled || userInterrupted || curSid !== targetSid) {
          finish();
          return;
        }
        fn();
      }, ms);
      timers.push(t);
    };

    const waitAndHighlight = (targetEntryId) => {
      let checks = 0;
      const poll = () => {
        const hit = findRowInLiveDom(prompt, targetEntryId);
        if (hit) {
          prompt.domRow = hit;
          prompt.inDom = true;
          refreshDomFlags();
          highlightRowTarget(hit);
          if (lastJumpDebug) lastJumpDebug.highlighted = true;
          finish();
          return;
        }
        checks += 1;
        if (checks >= 20) {
          finish();
          return;
        }
        schedule(poll, 90);
      };
      schedule(poll, 80);
    };

    // Tier 1: Claude Desktop's native virtualized transcript handle (scrollToEntry).
    // Works seamlessly for off-screen / virtualized messages and handles sticky header offset + follow unpinning.
    const canUseHandle = Boolean(fiberApi.handle && entryId);
    const canUsePropFn = Boolean(
      !canUseHandle && fiberApi.scrollToEntryFn && entryId
      && (!fiberApi.rows || fiberApi.rows.some((r) => r && (r.entry?.id === entryId || r.entryId === entryId)))
    );

    if (canUseHandle || canUsePropFn) {
      let reported = null;
      try {
        if (canUseHandle) {
          fiberApi.handle.scrollToEntry(entryId, "smooth", {
            flash: true,
            report: (st) => { reported = st; },
          });
        } else {
          fiberApi.scrollToEntryFn(entryId, "smooth", {
            flash: true,
            report: (st) => { reported = st; },
          });
        }
      } catch {
        reported = "error";
      }

      if (reported !== "missing" && reported !== "error") {
        lastJumpDebug.mode = canUseHandle ? "native-handle" : "native-prop";
        lastJumpDebug.status = reported || "gliding";
        waitAndHighlight(entryId);
        return;
      }

      if (reported === "missing") {
        // Entry is older than the currently paged-in window of a very long session.
        lastJumpDebug.mode = "native-load-older";
        lastJumpDebug.status = "loading-older";
        showToast(`正在加载较早消息 (#${prompt.index})…`, 3400);
        releaseTranscriptFollow(fiberApi);

        let attempts = 0;
        const maxAttempts = 16;
        const loadStep = () => {
          const api2 = findTranscriptFiberApi();
          const sc2 = findScrollableContainer(api2);
          const eid2 = resolveEntryIdForPrompt(prompt, idx, api2) || entryId;

          if (api2.handle && eid2) {
            let rep2 = null;
            try {
              api2.handle.scrollToEntry(eid2, "smooth", {
                flash: true,
                report: (st) => { rep2 = st; },
              });
            } catch {
              rep2 = "error";
            }
            if (rep2 !== "missing" && rep2 !== "error") {
              toastEl.hidden = true;
              lastJumpDebug.status = rep2 || "loaded-and-gliding";
              waitAndHighlight(eid2);
              return;
            }
          }

          const domHit = findRowInLiveDom(prompt, eid2);
          if (domHit) {
            prompt.domRow = domHit;
            prompt.inDom = true;
            toastEl.hidden = true;
            lastJumpDebug.status = "loaded-in-dom";
            scrollAndHighlightRow(domHit, sc2, api2);
            refreshDomFlags();
            finish();
            return;
          }

          attempts += 1;
          if (attempts >= maxAttempts) {
            lastJumpDebug.status = "older-timeout";
            showToast(`#${prompt.index} 较早，已滚到当前顶部，请继续向上滑加载`, 2800);
            finish();
            return;
          }

          if (api2.handle?.scrollToTop) {
            try { api2.handle.scrollToTop("instant"); } catch { /* ignore */ }
          } else if (sc2 && sc2.scrollTop > 0) {
            sc2.scrollTop = 0;
          }
          schedule(loadStep, 280);
        };
        schedule(loadStep, 40);
        return;
      }
    }

    // Tier 2: Target row is already mounted in live DOM.
    const immediate = findRowInLiveDom(prompt, entryId);
    if (immediate) {
      prompt.domRow = immediate;
      prompt.inDom = true;
      lastJumpDebug.mode = "live-dom";
      lastJumpDebug.status = "scrolled";
      scrollAndHighlightRow(immediate, scroller, fiberApi);
      finish();
      return;
    }

    // Tier 3: Virtualized directional / binary-search fallback when Fiber handle is unavailable.
    if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 2) {
      lastJumpDebug.mode = "fallback-no-scroller";
      lastJumpDebug.status = "no-scroller";
      showToast(`暂无法定位 #${prompt.index}`, 2200);
      finish();
      return;
    }

    releaseTranscriptFollow(fiberApi);
    lastJumpDebug.mode = "virtual-scan";
    lastJumpDebug.status = "scanning";
    showToast(`正在定位消息 #${prompt.index}…`, 2600);

    const byUuid = new Map();
    for (let i = 0; i < prompts.length; i++) {
      if (prompts[i].uuid) byUuid.set(prompts[i].uuid, i);
    }

    let maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    let lowTop = 0;
    let highTop = maxScroll;
    const ratio = prompts.length > 1 ? idx / (prompts.length - 1) : 0;
    let nextProbeTop = Math.round(ratio * maxScroll);
    let attempts = 0;
    const maxAttempts = 18;

    const scanStep = () => {
      const hit = findRowInLiveDom(prompt, entryId);
      if (hit) {
        prompt.domRow = hit;
        prompt.inDom = true;
        toastEl.hidden = true;
        lastJumpDebug.status = `found-in-${attempts}-steps`;
        scrollAndHighlightRow(hit, scroller, fiberApi);
        refreshDomFlags();
        finish();
        return;
      }

      attempts += 1;
      if (attempts >= maxAttempts) {
        lastJumpDebug.status = "scan-timeout";
        showToast(`未能在当前窗口找到 #${prompt.index}，请手动滑动查看`, 2600);
        finish();
        return;
      }

      maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      if (highTop > maxScroll) highTop = maxScroll;

      if (attempts === 1) {
        scroller.scrollTop = Math.max(0, Math.min(maxScroll, nextProbeTop));
        schedule(scanStep, 130);
        return;
      }

      const mounted = readCurrentDomUserPrompts();
      let minIdx = Infinity;
      let maxIdx = -1;
      for (const m of mounted) {
        const mi = mapDomPromptToIndex(m, byUuid);
        if (mi >= 0) {
          if (mi < minIdx) minIdx = mi;
          if (mi > maxIdx) maxIdx = mi;
        }
      }

      const curTop = scroller.scrollTop;
      const stepPx = Math.max(220, Math.round(scroller.clientHeight * 0.65));

      if (maxIdx >= 0 && idx < minIdx) {
        highTop = Math.max(0, curTop - 20);
        nextProbeTop = lowTop < highTop ? Math.round((lowTop + highTop) * 0.5) : Math.max(0, curTop - stepPx);
      } else if (maxIdx >= 0 && idx > maxIdx) {
        lowTop = Math.min(maxScroll, curTop + 20);
        nextProbeTop = lowTop < highTop ? Math.round((lowTop + highTop) * 0.5) : Math.min(maxScroll, curTop + stepPx);
      } else {
        const targetApprox = Math.round(ratio * maxScroll);
        const dir = targetApprox >= curTop ? 1 : -1;
        nextProbeTop = Math.max(0, Math.min(maxScroll, curTop + dir * stepPx));
      }

      scroller.scrollTop = Math.max(0, Math.min(maxScroll, nextProbeTop));
      schedule(scanStep, 140);
    };

    schedule(scanStep, 20);
  }

  function stepPrompt(delta) {
    if (!prompts.length) return;
    const base = activeIdx >= 0 ? activeIdx : prompts.length - 1;
    const next = Math.max(0, Math.min(prompts.length - 1, base + delta));
    jumpToPrompt(next);
  }

  // ---- Hover preview positioning ----
  function showPreview(idx, anchorEl) {
    if (!SHOW_HOVER_PREVIEW || drawerOpen) return;
    const p = prompts[idx];
    if (!p || !anchorEl || !anchorEl.isConnected) return;
    hoveredIdx = idx;
    railEl.setAttribute("data-active-hover", "1");

    const timeStr = formatTime(p.ts);
    const loadedIds = getLoadedFiberUserIds(findTranscriptFiberApi());
    const oldNote = isPromptOlderUnpaged(p, loadedIds) ? ' <span class="umm-card-old">较早</span>' : "";
    previewEl.innerHTML =
      `<div class="umm-prev-head">`
      + `<span class="umm-idx-chip">#${p.index} / ${prompts.length}</span>`
      + oldNote
      + (timeStr ? `<span class="umm-prev-time">${escapeHtml(timeStr)}</span>` : "")
      + `</div>`
      + `<div class="umm-prev-body">${escapeHtml(p.text.slice(0, 260))}${p.text.length > 260 ? "…" : ""}</div>`
      + `<div class="umm-prev-hint">点击定位该条消息</div>`;

    previewEl.hidden = false;
    const aRect = anchorEl.getBoundingClientRect();
    const rRect = railEl.getBoundingClientRect();
    const pRect = previewEl.getBoundingClientRect();
    const idealTop = Math.round(aRect.top + aRect.height * 0.5 - pRect.height * 0.5);
    const minTop = lastRegionRect ? Math.max(54, Math.round(lastRegionRect.top) + 10) : 54;
    const maxTop = Math.max(minTop, Math.round(window.innerHeight - pRect.height - 16));
    const clampedTop = Math.max(minTop, Math.min(maxTop, idealTop));

    if (dockSide === "left") {
      const leftPx = Math.min(window.innerWidth - pRect.width - 16, Math.round(rRect.right + 10));
      previewEl.style.left = `${Math.max(16, leftPx)}px`;
      previewEl.style.right = "";
    } else {
      const rightPx = Math.round(window.innerWidth - rRect.left + 10);
      previewEl.style.right = `${Math.max(16, rightPx)}px`;
      previewEl.style.left = "";
    }
    previewEl.style.top = `${clampedTop}px`;
  }

  function hidePreview() {
    hoveredIdx = -1;
    railEl.removeAttribute("data-active-hover");
    previewEl.hidden = true;
  }

  // ---- Active highlight (cheap attribute flip, zero DOM rebuild) ----
  function updateStepButtons() {
    const idx = activeIdx >= 0 ? activeIdx : prompts.length - 1;
    stepPrevBtn.disabled = prompts.length <= 1 || idx <= 0;
    stepNextBtn.disabled = prompts.length <= 1 || idx >= prompts.length - 1;
  }

  function scrollChildIntoBox(box, child) {
    if (!box || !child) return;
    const viewH = box.clientHeight;
    if (viewH <= 0 || box.scrollHeight <= viewH + 1) return;
    const pad = 6;
    const childTop = child.offsetTop;
    const childBottom = childTop + child.offsetHeight;
    const curTop = box.scrollTop;
    if (childTop < curTop + pad) {
      box.scrollTop = Math.max(0, childTop - pad);
    } else if (childBottom > curTop + viewH - pad) {
      box.scrollTop = Math.max(0, childBottom - viewH + pad);
    }
  }

  function syncNavigatorScroll(idx, atBottom = false, force = false) {
    if (rootEl.hidden) return;

    if (!railEl.hidden) {
      if (atBottom && ticksEl.scrollHeight > ticksEl.clientHeight + 1) {
        ticksEl.scrollTop = Math.max(0, ticksEl.scrollHeight - ticksEl.clientHeight);
      } else if (idx >= 0) {
        const tick = ticksEl.querySelector(`.umm-tick-btn[data-idx="${idx}"]`);
        if (tick) scrollChildIntoBox(ticksEl, tick);
      }
    }

    if (drawerOpen && !drawerEl.hidden) {
      if (!force && (Date.now() < drawerManualScrollUntil || filterQuery.trim())) return;
      if (atBottom && !filterQuery.trim()) {
        if (sortOrder === "asc") {
          drwListEl.scrollTop = Math.max(0, drwListEl.scrollHeight - drwListEl.clientHeight);
        } else {
          drwListEl.scrollTop = 0;
        }
        return;
      }
      if (idx >= 0) {
        const card = drwListEl.querySelector(`.umm-card[data-idx="${idx}"]`);
        if (card) scrollChildIntoBox(drwListEl, card);
      }
    }
  }

  function scheduleNavigatorScroll(idx, atBottom = false, force = false) {
    syncNavigatorScroll(idx, atBottom, force);
    if (drawerSyncRaf) cancelAnimationFrame(drawerSyncRaf);
    drawerSyncRaf = requestAnimationFrame(() => {
      drawerSyncRaf = 0;
      syncNavigatorScroll(activeIdx >= 0 ? activeIdx : idx, atBottom, force);
    });
  }

  function setActiveIndex(nextIdx, keepTickCentered = false, atBottom = false) {
    if (nextIdx !== activeIdx) {
      const prev = activeIdx;
      activeIdx = nextIdx;

      if (prev >= 0) {
        ticksEl.querySelector(`.umm-tick-btn[data-idx="${prev}"]`)?.removeAttribute("data-active");
        drwListEl.querySelector(`.umm-card[data-idx="${prev}"]`)?.removeAttribute("data-active");
      }
      if (nextIdx >= 0) {
        ticksEl.querySelector(`.umm-tick-btn[data-idx="${nextIdx}"]`)?.setAttribute("data-active", "1");
        drwListEl.querySelector(`.umm-card[data-idx="${nextIdx}"]`)?.setAttribute("data-active", "1");
      }
      updateStepButtons();
    }
    if (keepTickCentered) {
      syncNavigatorScroll(nextIdx, atBottom, false);
    }
  }

  function refreshDomFlags() {
    const loadedIds = getLoadedFiberUserIds(findTranscriptFiberApi());
    ticksEl.querySelectorAll(".umm-tick-btn").forEach((btn) => {
      const i = Number(btn.getAttribute("data-idx"));
      const p = prompts[i];
      if (p) btn.setAttribute("data-in-dom", p.inDom ? "1" : "0");
    });
    if (drawerOpen) {
      drwListEl.querySelectorAll(".umm-card").forEach((card) => {
        const i = Number(card.getAttribute("data-idx"));
        const p = prompts[i];
        if (!p) return;
        const needsLoad = isPromptOlderUnpaged(p, loadedIds);
        const oldBadge = card.querySelector(".umm-card-old");
        if (!needsLoad && oldBadge) {
          oldBadge.remove();
        } else if (needsLoad && !oldBadge) {
          const meta = card.querySelector(".umm-card-meta");
          const chip = meta?.querySelector(".umm-idx-chip");
          if (meta && chip) {
            const badge = document.createElement("span");
            badge.className = "umm-card-old";
            badge.textContent = "较早";
            chip.after(badge);
          }
        }
      });
    }
  }

  // ---- Render rail ticks & drawer list ----
  function renderRail() {
    const count = prompts.length;
    railBadgeBtn.textContent = String(count);
    pillBtn.innerHTML = `<span class="umm-pill-ico">${ICONS.list}</span><span>我的消息</span><span class="umm-pill-cnt">${count}</span>`;

    ticksEl.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const p = prompts[i];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "umm-tick-btn";
      btn.setAttribute("data-idx", String(i));
      btn.setAttribute("data-in-dom", p.inDom ? "1" : "0");
      if (i === activeIdx) btn.setAttribute("data-active", "1");
      btn.setAttribute("aria-label", `#${p.index}: ${p.text.slice(0, 60)}`);

      const bar = document.createElement("span");
      bar.className = "umm-tick-bar";
      bar.style.width = `${tickWidthForText(p.text)}px`;
      btn.appendChild(bar);

      btn.addEventListener("mouseenter", () => showPreview(i, btn));
      btn.addEventListener("click", () => jumpToPrompt(i));
      frag.appendChild(btn);
    }
    ticksEl.appendChild(frag);
    updateStepButtons();
  }

  function renderDrawerList() {
    drwCountChip.textContent = String(prompts.length);
    const terms = tokenizeQuery(filterQuery);
    const ordered = sortOrder === "desc" ? prompts.slice().reverse() : prompts;
    const matched = ordered.filter((p) => matchesTerms(p.text, terms));

    drwListEl.innerHTML = "";
    if (!matched.length) {
      const empty = document.createElement("div");
      empty.className = "umm-empty";
      empty.textContent = filterQuery.trim()
        ? `没有包含「${filterQuery.trim()}」的用户消息`
        : "当前会话暂无用户发送的消息";
      drwListEl.appendChild(empty);
      return;
    }

    const loadedIds = getLoadedFiberUserIds(findTranscriptFiberApi());
    const frag = document.createDocumentFragment();
    for (const p of matched) {
      const idx = p.index - 1;
      const card = document.createElement("button");
      card.type = "button";
      card.className = "umm-card";
      card.setAttribute("data-idx", String(idx));
      if (idx === activeIdx) card.setAttribute("data-active", "1");

      const meta = document.createElement("div");
      meta.className = "umm-card-meta";

      const chip = document.createElement("span");
      chip.className = "umm-idx-chip";
      chip.textContent = `#${p.index}`;
      meta.appendChild(chip);

      if (isPromptOlderUnpaged(p, loadedIds)) {
        const old = document.createElement("span");
        old.className = "umm-card-old";
        old.textContent = "较早";
        meta.appendChild(old);
      }

      const timeStr = formatTime(p.ts);
      if (timeStr) {
        const tm = document.createElement("span");
        tm.className = "umm-card-time";
        tm.textContent = timeStr;
        meta.appendChild(tm);
      }

      const body = document.createElement("div");
      body.className = "umm-card-text";
      body.innerHTML = highlightTermsHtml(p.text, terms);

      card.appendChild(meta);
      card.appendChild(body);
      card.addEventListener("click", () => jumpToPrompt(idx));
      frag.appendChild(card);
    }
    drwListEl.appendChild(frag);
  }

  function applyVisibilityAndPosition() {
    if (isDragging) return;
    const sid = currentSessionId();
    const region = findTranscriptRegion();
    const shouldShow = Boolean(
      sid
      && region
      && !isBlockingOverlayOpen()
      && prompts.length >= MIN_MESSAGES
    );

    applyThemeAndDockAttrs();

    if (!shouldShow) {
      rootEl.hidden = true;
      hidePreview();
      lastRegionRect = null;
      return;
    }

    rootEl.hidden = false;
    const rect = region.getBoundingClientRect();
    lastRegionRect = rect;
    const rightPx = Math.max(12, Math.round(window.innerWidth - rect.right) + 12);
    const leftPx = Math.max(12, Math.round(rect.left) + 12);
    const applyEdgeX = (el) => {
      if (dockSide === "left") {
        el.style.left = `${leftPx}px`;
        el.style.right = "";
      } else {
        el.style.right = `${rightPx}px`;
        el.style.left = "";
      }
    };

    // Watch region resize so opening/closing right-side Files/Diff/Terminal panes shifts smoothly.
    if (observedRegion !== region) {
      if (regionObserver) regionObserver.disconnect();
      observedRegion = region;
      if (typeof ResizeObserver === "function") {
        regionObserver = new ResizeObserver(() => applyVisibilityAndPosition());
        regionObserver.observe(region);
      }
    }

    if (drawerOpen) {
      railEl.hidden = true;
      pillBtn.hidden = true;
      hidePreview();
      drawerEl.hidden = false;
      const preferredW = dockSide === "left" && rect.width < 1080
        ? (rect.width < 900 ? 236 : 260)
        : 296;
      const drawerW = Math.min(preferredW, Math.max(216, Math.round(rect.width * 0.44)));
      drawerEl.style.width = `${drawerW}px`;
      drawerEl.setAttribute("data-compact", drawerW < 268 ? "1" : "0");

      const defaultTop = Math.max(54, Math.round(rect.top) + 14);
      const maxTop = Math.max(defaultTop, Math.round(window.innerHeight - 230));
      const topPx = drawerTopOffset !== null
        ? Math.max(54, Math.min(maxTop, Math.round(rect.top) + drawerTopOffset))
        : defaultTop;
      const availH = Math.max(210, Math.round(Math.min(rect.bottom, window.innerHeight) - topPx - 14));
      const maxH = Math.min(600, availH);
      applyEdgeX(drawerEl);
      drawerEl.style.top = `${topPx}px`;
      drawerEl.style.maxHeight = `${maxH}px`;
    } else if (DEFAULT_MODE === "pill") {
      drawerEl.hidden = true;
      railEl.hidden = true;
      hidePreview();
      pillBtn.hidden = false;
      const defaultTop = Math.max(56, Math.round(rect.top) + 14);
      const pillTop = drawerTopOffset !== null
        ? Math.max(56, Math.min(Math.round(window.innerHeight - 48), Math.round(rect.top) + drawerTopOffset))
        : defaultTop;
      applyEdgeX(pillBtn);
      pillBtn.style.top = `${pillTop}px`;
    } else {
      drawerEl.hidden = true;
      pillBtn.hidden = true;
      railEl.hidden = false;
      const rawCenter = Math.round(rect.top + rect.height * railTopRatio);
      const minCenter = Math.round(rect.top + Math.min(110, rect.height * 0.3));
      const maxCenter = Math.max(minCenter, Math.round(rect.bottom - Math.min(110, rect.height * 0.3)));
      const centerTop = Math.max(minCenter, Math.min(maxCenter, rawCenter));
      const maxRailH = Math.max(160, Math.min(Math.round(window.innerHeight * 0.62), Math.round(rect.height) - 90));
      applyEdgeX(railEl);
      railEl.style.top = `${centerTop}px`;
      railEl.style.transform = "translateY(-50%)";
      railEl.style.maxHeight = `${maxRailH}px`;
      ticksEl.style.maxHeight = `${Math.max(72, maxRailH - 76)}px`;
    }
  }

  function toggleDrawer(forceState) {
    const next = typeof forceState === "boolean" ? forceState : !drawerOpen;
    drawerOpen = next;
    hidePreview();
    if (drawerOpen) {
      renderDrawerList();
      applyVisibilityAndPosition();
      syncActiveFromScroll(true);
      scheduleNavigatorScroll(activeIdx, lastIsAtBottom, true);
    } else {
      applyVisibilityAndPosition();
    }
  }

  function isScrollerAtBottom(scroller, fiberApi) {
    if (!scroller) return false;
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (maxScroll <= 4) return true;
    if (maxScroll - scroller.scrollTop <= 36) return true;
    try {
      if (fiberApi?.handle?.isPinned?.()) return true;
    } catch {
      // Ignore
    }
    return false;
  }

  // ---- Active viewport sync on transcript scroll ----
  function syncActiveFromScroll(forceNavSync = false) {
    scrollRaf = 0;
    if (!prompts.length || rootEl.hidden) return;
    const fiberApi = findTranscriptFiberApi();
    const scroller = boundScroller && boundScroller.isConnected ? boundScroller : findScrollableContainer(fiberApi);
    if (!scroller) return;
    const sRect = scroller.getBoundingClientRect();
    const anchorY = sRect.top + Math.min(180, sRect.height * 0.28);

    // Map currently mounted virtualized DOM rows back to prompts[] so scrolling keeps domRow & inDom fresh.
    const mounted = readCurrentDomUserPrompts();
    const byUuid = new Map();
    for (let i = 0; i < prompts.length; i++) {
      if (prompts[i].uuid) byUuid.set(prompts[i].uuid, i);
      prompts[i].domRow = null;
      prompts[i].inDom = false;
    }

    let bestIdx = -1;
    let firstVisibleIdx = -1;

    for (const m of mounted) {
      const idx = mapDomPromptToIndex(m, byUuid);
      if (idx < 0 || idx >= prompts.length) continue;
      prompts[idx].domRow = m.domRow;
      prompts[idx].inDom = true;
      const r = m.domRow.getBoundingClientRect();
      if (r.height <= 0) continue;
      if (firstVisibleIdx === -1 && r.bottom >= sRect.top && r.top <= sRect.bottom) {
        firstVisibleIdx = idx;
      }
      if (r.top <= anchorY) {
        bestIdx = idx;
      }
    }

    refreshDomFlags();

    if (Date.now() < jumpLockUntil) return;

    const atBottom = isScrollerAtBottom(scroller, fiberApi);
    lastIsAtBottom = atBottom;
    const atTop = scroller.scrollTop <= 12 && firstVisibleIdx === 0;
    const chosen = atBottom
      ? prompts.length - 1
      : (atTop ? 0 : (bestIdx !== -1 ? bestIdx : (firstVisibleIdx !== -1 ? firstVisibleIdx : (activeIdx >= 0 ? activeIdx : prompts.length - 1))));

    setActiveIndex(chosen, false, atBottom);
    const shouldForce = forceNavSync === true || needInitialDrawerSync;
    if (shouldForce) {
      needInitialDrawerSync = false;
      scheduleNavigatorScroll(chosen, atBottom, true);
    } else {
      syncNavigatorScroll(chosen, atBottom, false);
    }
  }

  function onTranscriptScroll() {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => syncActiveFromScroll(false));
  }

  function onScrollerUserInput() {
    drawerManualScrollUntil = 0;
  }

  function bindScrollerIfNeeded() {
    const scroller = findScrollableContainer();
    if (scroller === boundScroller) return;
    if (boundScroller) {
      boundScroller.removeEventListener("scroll", onTranscriptScroll);
      boundScroller.removeEventListener("wheel", onScrollerUserInput);
      boundScroller.removeEventListener("pointerdown", onScrollerUserInput);
    }
    boundScroller = scroller;
    if (boundScroller) {
      boundScroller.addEventListener("scroll", onTranscriptScroll, { passive: true });
      boundScroller.addEventListener("wheel", onScrollerUserInput, { passive: true });
      boundScroller.addEventListener("pointerdown", onScrollerUserInput, { passive: true });
    }
  }

  // ---- Data sync (session switch + live new-message watch) ----
  function computePromptStructSig(list) {
    if (!list.length) return "0";
    return `${list.length}|${list.map((p) => `${p.uuid || ""}:${p.text.slice(0, 24)}:${p.ts || 0}`).join("\u001f")}`;
  }

  function rebuildMergedPrompts() {
    const domList = readCurrentDomUserPrompts();
    const prevCount = prompts.length;
    prompts = mergeIpcAndDomPrompts(ipcPrompts, domList);
    if (activeIdx >= prompts.length) activeIdx = prompts.length - 1;

    const structSig = computePromptStructSig(prompts);
    let countChanged = false;
    if (structSig !== lastPromptStructSig) {
      lastPromptStructSig = structSig;
      countChanged = prompts.length !== prevCount;
      renderRail();
      if (drawerOpen) {
        const prevScroll = drwListEl.scrollTop;
        renderDrawerList();
        if (!countChanged) drwListEl.scrollTop = prevScroll;
      }
    } else {
      refreshDomFlags();
    }

    applyVisibilityAndPosition();
    bindScrollerIfNeeded();
    syncActiveFromScroll(countChanged || needInitialDrawerSync);
  }

  async function loadSessionPrompts(sid) {
    const seq = ++fetchSeq;
    const list = await fetchIpcUserPrompts(sid);
    if (seq !== fetchSeq || sid !== curSid) return;
    ipcPrompts = list;
    rebuildMergedPrompts();
  }

  function computeDomUserSig() {
    const col = findActiveTranscriptRoot();
    if (!col) return "";
    const userNodes = col.querySelectorAll('[data-cds="UserMessage"], [data-testid="user-message"]');
    const n = userNodes.length;
    if (!n) return "0";
    const first = userNodes[0];
    const last = userNodes[n - 1];
    const firstRow = first.closest("[data-epitaxy-entry], [data-transcript-row]") || first;
    const lastRow = last.closest("[data-epitaxy-entry], [data-transcript-row]") || last;
    const firstKey = extractRowUuid(firstRow) || "";
    const lastKey = extractRowUuid(lastRow) || "";
    const head = (last.textContent || "").trim().slice(0, 32);
    return `${n}:${firstKey}:${lastKey}:${head}`;
  }

  function hasNewUnmatchedDomPrompt() {
    if (!ipcPrompts.length) return true;
    const domList = readCurrentDomUserPrompts();
    if (!domList.length) return false;
    const ipcUuids = new Set();
    const ipcKeys = new Set();
    for (const p of ipcPrompts) {
      if (p.uuid) ipcUuids.add(p.uuid);
      const k = normalizeMatchKey(p.text);
      if (k) ipcKeys.add(k);
    }
    for (const d of domList) {
      if (d.uuid && ipcUuids.has(d.uuid)) continue;
      const k = normalizeMatchKey(d.text);
      if (k && ipcKeys.has(k)) continue;
      return true;
    }
    return false;
  }

  function syncSessionAndDom() {
    const sid = currentSessionId();
    if (sid !== curSid) {
      curSid = sid;
      ipcPrompts = [];
      prompts = [];
      activeIdx = -1;
      lastDomSig = "";
      lastPromptStructSig = "";
      jumpLockUntil = 0;
      lastIsAtBottom = false;
      needInitialDrawerSync = true;
      filterQuery = "";
      searchInput.value = "";
      searchClearBtn.hidden = true;
      drawerOpen = pinned || DEFAULT_MODE === "drawer";
      hidePreview();
      if (activeLocateCancel) activeLocateCancel();
      if (ipcRefreshTimer) {
        clearTimeout(ipcRefreshTimer);
        ipcRefreshTimer = null;
      }

      if (!sid) {
        applyVisibilityAndPosition();
        return;
      }
      applyVisibilityAndPosition();
      loadSessionPrompts(sid);
      requestAnimationFrame(() => {
        if (curSid !== sid) return;
        lastDomSig = computeDomUserSig();
        rebuildMergedPrompts();
      });
      return;
    }

    if (!sid) {
      applyVisibilityAndPosition();
      return;
    }

    bindScrollerIfNeeded();

    const sig = computeDomUserSig();
    if (sig !== lastDomSig) {
      lastDomSig = sig;
      rebuildMergedPrompts();
      // Only refresh IPC when a brand-new user message appears in DOM (not on routine virtual scroll).
      if (hasNewUnmatchedDomPrompt()) {
        if (ipcRefreshTimer) clearTimeout(ipcRefreshTimer);
        ipcRefreshTimer = setTimeout(() => {
          ipcRefreshTimer = null;
          if (curSid === sid) loadSessionPrompts(sid);
        }, 900);
      }
    } else {
      applyVisibilityAndPosition();
    }
  }

  // ---- Keyboard shortcut ----
  let lastSoloTapAt = 0;
  let soloDownCode = null;
  let soloCanceled = false;

  function onKeyDown(e) {
    if (e.key === "Escape" && drawerOpen && !pinned) {
      e.preventDefault();
      toggleDrawer(false);
      return;
    }
    if (!PARSED_SHORTCUT) return;
    if (PARSED_SHORTCUT.kind === "combo") {
      if (
        e.code === PARSED_SHORTCUT.code
        && e.metaKey === PARSED_SHORTCUT.meta
        && e.ctrlKey === PARSED_SHORTCUT.ctrl
        && e.altKey === PARSED_SHORTCUT.alt
        && e.shiftKey === PARSED_SHORTCUT.shift
      ) {
        if (!currentSessionId()) return;
        e.preventDefault();
        e.stopPropagation();
        toggleDrawer();
      }
    } else if (e.code === PARSED_SHORTCUT.code && !e.repeat) {
      soloDownCode = e.code;
      soloCanceled = false;
    } else if (soloDownCode) {
      soloCanceled = true;
    }
  }

  function onKeyUp(e) {
    if (!PARSED_SHORTCUT || PARSED_SHORTCUT.kind === "combo") return;
    if (e.code === soloDownCode && !soloCanceled && currentSessionId()) {
      const now = Date.now();
      if (PARSED_SHORTCUT.kind === "solo-mod") toggleDrawer();
      else if (PARSED_SHORTCUT.kind === "double-mod") {
        if (now - lastSoloTapAt < 380) {
          lastSoloTapAt = 0;
          toggleDrawer();
        } else {
          lastSoloTapAt = now;
        }
      }
    }
    if (e.code === soloDownCode) {
      soloDownCode = null;
      soloCanceled = false;
    }
  }

  function onWindowResize() {
    applyVisibilityAndPosition();
  }

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("resize", onWindowResize, { passive: true });

  syncSessionAndDom();
  api.watch(syncSessionAndDom);

  // ---- Debug helper ----
  window.__cdmMinimapDebug = () => {
    const reg = findTranscriptRegion();
    const r = reg?.getBoundingClientRect();
    const railR = railEl.getBoundingClientRect();
    const drawerR = drawerEl.getBoundingClientRect();
    const fiberApi = findTranscriptFiberApi();
    const scroller = findScrollableContainer(fiberApi);
    const fiberUserRows = Array.isArray(fiberApi.rows)
      ? fiberApi.rows.filter((row) => row && row.kind === "user" && row.entry?.id)
      : [];
    return {
      ok: true,
      version: api.version,
      sessionId: curSid,
      defaultMode: DEFAULT_MODE,
      dockSide,
      colorScheme,
      drawerTopOffset,
      railTopRatio,
      drawerOpen,
      pinned,
      sortOrder,
      visible: !rootEl.hidden,
      railVisible: !rootEl.hidden && !railEl.hidden,
      promptCount: prompts.length,
      ipcCount: ipcPrompts.length,
      inDomCount: prompts.filter((p) => p.inDom).length,
      activeIndex: activeIdx,
      hasNativeHandle: Boolean(fiberApi.handle),
      hasScrollToEntryFn: Boolean(fiberApi.scrollToEntryFn),
      hasFollowController: Boolean(fiberApi.follow),
      fiberRowCount: fiberApi.rows?.length || 0,
      fiberUserRowCount: fiberUserRows.length,
      scroller: scroller ? {
        testId: scroller.getAttribute?.("data-testid") || null,
        scrollTop: Math.round(scroller.scrollTop),
        scrollHeight: Math.round(scroller.scrollHeight),
        clientHeight: Math.round(scroller.clientHeight),
        isAtBottom: isScrollerAtBottom(scroller, fiberApi),
      } : null,
      drawerScroll: {
        scrollTop: Math.round(drwListEl.scrollTop),
        scrollHeight: Math.round(drwListEl.scrollHeight),
        clientHeight: Math.round(drwListEl.clientHeight),
      },
      lastJumpDebug,
      regionRect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) } : null,
      drawerRect: !drawerEl.hidden ? { x: Math.round(drawerR.x), y: Math.round(drawerR.y), w: Math.round(drawerR.width), h: Math.round(drawerR.height), right: Math.round(drawerR.right) } : null,
      railRect: !railEl.hidden ? { x: Math.round(railR.x), y: Math.round(railR.y), w: Math.round(railR.width), h: Math.round(railR.height), right: Math.round(railR.right) } : null,
      samplePrompts: prompts.slice(-5).map((p) => ({
        index: p.index,
        uuid: p.uuid,
        inDom: p.inDom,
        ts: p.ts,
        text: p.text.slice(0, 60),
      })),
    };
  };

  api.onCleanup(() => {
    fetchSeq += 1;
    if (activeDragCleanup) activeDragCleanup();
    if (activeLocateCancel) activeLocateCancel();
    if (ipcRefreshTimer) clearTimeout(ipcRefreshTimer);
    if (toastTimer) clearTimeout(toastTimer);
    if (scrollRaf) cancelAnimationFrame(scrollRaf);
    if (drawerSyncRaf) cancelAnimationFrame(drawerSyncRaf);
    clearHighlight();
    if (boundScroller) {
      boundScroller.removeEventListener("scroll", onTranscriptScroll);
      boundScroller.removeEventListener("wheel", onScrollerUserInput);
      boundScroller.removeEventListener("pointerdown", onScrollerUserInput);
    }
    if (regionObserver) regionObserver.disconnect();
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("resize", onWindowResize);
    rootEl.remove();
    delete window.__cdmMinimapDebug;
  });
}
