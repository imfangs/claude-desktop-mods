// Smart Search: Enhanced conversation search for Claude Code with real backend sinceMs
// time-window pushdown, clean human-only user-message search (filtering assistant replies,
// tool_result payloads & system reminders), LRU transcript caching, multi-hit expansion,
// and one-click jump + highlight to the exact matched user message.
function activate(api) {
  const { sidebar } = api;

  const SCOPES = [
    { id: "user-only", label: "仅用户消息", short: "用户消息" },
    { id: "all", label: "全部消息", short: "全部消息" },
    { id: "title-only", label: "仅标题", short: "仅标题" },
  ];

  const TIME_RANGES = [
    { id: "1d", label: "近1天", days: 1 },
    { id: "2d", label: "近2天", days: 2 },
    { id: "3d", label: "近3天", days: 3 },
    { id: "7d", label: "近7天", days: 7 },
    { id: "30d", label: "近30天", days: 30 },
    { id: "all", label: "全部", days: Infinity },
  ];

  function normalizeTimeRangeId(val, fallback = "3d") {
    if (val === "today") return "1d";
    return TIME_RANGES.some((r) => r.id === val) ? val : fallback;
  }

  function nextLargerTimeRange(rangeId) {
    const idx = TIME_RANGES.findIndex((r) => r.id === rangeId);
    if (idx === -1 || idx >= TIME_RANGES.length - 1) return "all";
    return TIME_RANGES[idx + 1].id;
  }

  const VIEWS = [
    { id: "search", label: "搜索" },
    { id: "timeline", label: "消息历史" },
  ];

  const SCHEDULED_MODES = [
    { id: "include", label: "含定时", desc: "普通对话 + 定时任务" },
    { id: "only", label: "仅定时", desc: "仅定时任务会话" },
    { id: "exclude", label: "不含定时", desc: "仅普通对话" },
  ];

  const DEFAULT_VIEW = VIEWS.some((v) => v.id === api.settings.defaultView)
    ? api.settings.defaultView
    : "search";
  const DEFAULT_SCOPE = SCOPES.some((s) => s.id === api.settings.defaultScope)
    ? api.settings.defaultScope
    : "user-only";
  const DEFAULT_TIME_RANGE = normalizeTimeRangeId(api.settings.defaultTimeRange, "3d");
  const DEFAULT_SCHEDULED_MODE = SCHEDULED_MODES.some((m) => m.id === api.settings.defaultScheduledMode)
    ? api.settings.defaultScheduledMode
    : "include";
  const REMEMBER_FILTERS = api.settings.rememberFilters !== false;
  const DEFAULT_INCLUDE_ARCHIVED = api.settings.includeArchived === true;
  const TOGGLE_SHORTCUT = api.settings.toggleShortcut ?? "Alt+KeyK";
  const TIMELINE_SHORTCUT = api.settings.timelineShortcut ?? "Alt+KeyH";
  const OVERRIDE_CMD_K = api.settings.overrideCmdK !== false;
  const HIDE_NATIVE_SEARCH = api.settings.hideNativeSearch !== false;
  const SHOW_SIDEBAR_ENTRY = api.settings.showSidebarEntry !== false;
  const JUMP_TO_MATCHED = api.settings.jumpToMatchedMessage !== false;
  const MAX_RESULTS = Math.max(10, Math.min(100, Number(api.settings.maxResults) || 40));

  const FALLBACK_PALETTE = [
    "#38BDF8", "#A855F7", "#F59E0B", "#10B981", "#F43F5E",
    "#6366F1", "#14B8A6", "#EC4899", "#84CC16", "#FB923C",
  ];
  const GENERIC_SECTION_LABELS = new Set([
    "recents", "recent", "pinned", "sessions", "all", "ungrouped",
    "everything else", "no folder", "other", "others", "today", "yesterday", "older",
    "最近", "置顶", "会话", "全部", "无分组", "其他", "无文件夹", "今天", "昨天", "更早",
  ]);
  const LEADING_EMOJI = /^[^\p{L}\p{N}]+/u;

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
  const PARSED_TIMELINE_SHORTCUT = parseShortcut(TIMELINE_SHORTCUT);
  const ENTRY_SHORTCUT_LABEL = OVERRIDE_CMD_K ? "⌘K" : (PARSED_SHORTCUT?.label || "");
  const TIMELINE_SHORTCUT_LABEL = PARSED_TIMELINE_SHORTCUT?.label || "";

  const ICONS = {
    search: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="7.1" cy="7.1" r="4.6"/><path d="M10.8 10.8L14 14"/></svg>',
    searchSm: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="7.1" cy="7.1" r="4.6"/><path d="M10.8 10.8L14 14"/></svg>',
    clock: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.5"/><path d="M8 4.8v3.4l2.2 1.4"/></svg>',
    copy: '<svg viewBox="0 0 16 16" width="11.5" height="11.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="7.8" height="7.8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>',
    check: '<svg viewBox="0 0 16 16" width="11.5" height="11.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>',
    close: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    user: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="5.2" r="2.6"/><path d="M3.2 13.4c.7-2.2 2.5-3.4 4.8-3.4s4.1 1.2 4.8 3.4"/></svg>',
    scheduled: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 5.2A5.2 5.2 0 1 0 13.2 8"/><path d="M12.5 2.5v2.7H9.8"/><path d="M8 5.2v2.9l1.8 1.2"/></svg>',
    archive: '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="2.8" width="11.6" height="3" rx="0.8"/><path d="M3.2 5.8v6.6a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V5.8"/><path d="M6.4 8.8h3.2"/></svg>',
    arrow: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5L11.5 4.5M6.2 4.5h5.3v5.3"/></svg>',
  };

  // ---- Styles ----
  api.css(`
    /* Hide Claude's native sidebar default search rows & buttons (React-safe: CSS only, collapses outer ul/row height) */
    html[data-ss-hide-native-search="1"] .dframe-sidebar [data-action="search"],
    html[data-ss-hide-native-search="1"] aside [data-action="search"],
    html[data-ss-hide-native-search="1"] .dframe-sidebar [data-row]:has([data-action="search"]),
    html[data-ss-hide-native-search="1"] aside [data-row]:has([data-action="search"]),
    html[data-ss-hide-native-search="1"] .dframe-sidebar .sb-row-lines:has([data-action="search"]),
    html[data-ss-hide-native-search="1"] aside .sb-row-lines:has([data-action="search"]),
    html[data-ss-hide-native-search="1"] .dframe-sidebar ul[data-look]:has(> [data-row] [data-action="search"]),
    html[data-ss-hide-native-search="1"] aside ul[data-look]:has(> [data-row] [data-action="search"]),
    html[data-ss-hide-native-search="1"] .dframe-sidebar [data-row]:has([data-ss-hidden-native="1"]),
    html[data-ss-hide-native-search="1"] aside [data-row]:has([data-ss-hidden-native="1"]),
    html[data-ss-hide-native-search="1"] .dframe-sidebar .sb-row-lines:has([data-ss-hidden-native="1"]),
    html[data-ss-hide-native-search="1"] aside .sb-row-lines:has([data-ss-hidden-native="1"]),
    html[data-ss-hide-native-search="1"] .dframe-sidebar ul[data-look]:has(> [data-row][data-ss-hidden-native="1"]),
    html[data-ss-hide-native-search="1"] aside ul[data-look]:has(> [data-row][data-ss-hidden-native="1"]),
    html[data-ss-hide-native-search="1"] .dframe-sidebar .min-w-0.flex-1:has([data-action="search"]),
    html[data-ss-hide-native-search="1"] .dframe-sidebar [data-testid="sidebar-search-button"],
    html[data-ss-hide-native-search="1"] aside [data-testid="sidebar-search-button"],
    html[data-ss-hide-native-search="1"] .dframe-sidebar [data-nav-item="search"],
    html[data-ss-hide-native-search="1"] .dframe-sidebar [data-tab-section]:has([data-action="search"]),
    html[data-ss-hide-native-search="1"] .dframe-sidebar [data-ss-hidden-native="1"],
    html[data-ss-hide-native-search="1"] aside [data-ss-hidden-native="1"] {
      display: none !important;
    }
    /* Tighten the extra 18px top gap above Pinned so hiding the native Search row leaves no awkward empty band */
    html[data-ss-hide-native-search="1"] .dframe-sidebar [data-testid="sidebar-pinned"] {
      --df-group-pt: 2px;
      --df-own-pt: 2px;
      --df-group-band-mt: 2px;
      --df-own-mt: 2px;
    }

    /* Sidebar entry button */
    [data-ss-entry] {
      all: unset;
      box-sizing: border-box;
      display: flex;
      align-items: center;
      gap: 7px;
      width: calc(100% - 16px);
      margin: 4px 8px 4px;
      padding: 6px 9px;
      border-radius: 9px;
      cursor: pointer;
      font-size: 12.5px;
      font-weight: 500;
      color: inherit;
      background: color-mix(in srgb, currentColor 5%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 9%, transparent);
      transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
      user-select: none;
    }
    [data-ss-entry]:hover {
      background: color-mix(in srgb, #0EA5E9 12%, transparent);
      border-color: color-mix(in srgb, #0EA5E9 34%, transparent);
    }
    [data-ss-entry][data-open="1"] {
      background: color-mix(in srgb, #0EA5E9 16%, transparent);
      border-color: color-mix(in srgb, #0EA5E9 46%, transparent);
    }
    .ss-e-ico {
      display: inline-flex;
      align-items: center;
      color: #0EA5E9;
      flex-shrink: 0;
    }
    .ss-e-title {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ss-e-badge {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: 5px;
      color: #0EA5E9;
      background: color-mix(in srgb, #0EA5E9 14%, transparent);
      white-space: nowrap;
    }
    .ss-e-kbd {
      font-size: 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      opacity: 0.56;
      padding: 1px 4px;
      border-radius: 4px;
      background: color-mix(in srgb, currentColor 8%, transparent);
      white-space: nowrap;
    }

    /* Modal root & backdrop */
    [data-ss-root] {
      position: fixed;
      inset: 0;
      z-index: 2147483100;
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: 9vh 18px 24px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", system-ui, sans-serif;
      --ss-accent: #0EA5E9;
      --ss-accent-soft: rgba(14, 165, 233, 0.16);
      --ss-accent-border: rgba(14, 165, 233, 0.42);
      --ss-backdrop: rgba(8, 10, 14, 0.56);
      --ss-bg: rgba(26, 26, 25, 0.96);
      --ss-surface: rgba(255, 255, 255, 0.045);
      --ss-surface-hover: rgba(255, 255, 255, 0.08);
      --ss-fg: #F3F2EE;
      --ss-fg-muted: rgba(243, 242, 238, 0.62);
      --ss-fg-dim: rgba(243, 242, 238, 0.42);
      --ss-border: rgba(255, 255, 255, 0.11);
      --ss-mark-bg: rgba(14, 165, 233, 0.30);
      --ss-mark-fg: #E0F2FE;
      --ss-shadow: 0 24px 70px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.08);
    }
    [data-ss-root][data-theme="light"] {
      --ss-accent: #0284C7;
      --ss-accent-soft: rgba(2, 132, 199, 0.12);
      --ss-accent-border: rgba(2, 132, 199, 0.38);
      --ss-backdrop: rgba(15, 23, 42, 0.28);
      --ss-bg: rgba(251, 250, 247, 0.98);
      --ss-surface: rgba(20, 20, 19, 0.04);
      --ss-surface-hover: rgba(20, 20, 19, 0.075);
      --ss-fg: #1C1B18;
      --ss-fg-muted: rgba(28, 27, 24, 0.64);
      --ss-fg-dim: rgba(28, 27, 24, 0.44);
      --ss-border: rgba(28, 27, 24, 0.11);
      --ss-mark-bg: rgba(2, 132, 199, 0.18);
      --ss-mark-fg: #0369A1;
      --ss-shadow: 0 22px 60px rgba(15, 23, 42, 0.20), 0 0 0 1px rgba(28, 27, 24, 0.08);
    }
    [data-ss-root][hidden] { display: none !important; }

    .ss-backdrop {
      position: fixed;
      inset: 0;
      background: var(--ss-backdrop);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
    }

    .ss-modal {
      position: relative;
      z-index: 1;
      width: 100%;
      max-width: 710px;
      max-height: 78vh;
      display: flex;
      flex-direction: column;
      border-radius: 16px;
      background: var(--ss-bg);
      color: var(--ss-fg);
      border: 1px solid var(--ss-border);
      box-shadow: var(--ss-shadow);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      overflow: hidden;
      animation: ss-pop-in 130ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    @keyframes ss-pop-in {
      from { opacity: 0; transform: translateY(-8px) scale(0.985); }
      to   { opacity: 1; transform: translateY(0) scale(1); }
    }

    /* Search input header */
    .ss-input-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 13px 15px 11px;
      border-bottom: 1px solid var(--ss-border);
    }
    .ss-input-ico {
      display: inline-flex;
      color: var(--ss-accent);
      flex-shrink: 0;
    }
    .ss-input {
      flex: 1;
      min-width: 0;
      border: none;
      outline: none;
      background: transparent;
      color: var(--ss-fg);
      font-size: 15px;
      line-height: 1.4;
      font-family: inherit;
    }
    .ss-input::placeholder {
      color: var(--ss-fg-dim);
    }
    .ss-clear-btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border-radius: 6px;
      color: var(--ss-fg-muted);
      background: var(--ss-surface);
      transition: background-color 110ms ease, color 110ms ease;
    }
    .ss-clear-btn:hover { background: var(--ss-surface-hover); color: var(--ss-fg); }
    .ss-clear-btn[hidden] { display: none !important; }

    .ss-native-btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 8px;
      border-radius: 7px;
      font-size: 11px;
      font-weight: 500;
      color: var(--ss-fg-muted);
      background: var(--ss-surface);
      border: 1px solid var(--ss-border);
      white-space: nowrap;
      transition: background-color 110ms ease, color 110ms ease, border-color 110ms ease;
    }
    .ss-native-btn:hover {
      background: var(--ss-surface-hover);
      color: var(--ss-fg);
    }

    /* Filter strip */
    .ss-filters {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-bottom: 1px solid var(--ss-border);
      background: color-mix(in srgb, var(--ss-surface) 75%, transparent);
    }
    .ss-seg {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border-radius: 9px;
      background: var(--ss-surface);
      border: 1px solid var(--ss-border);
    }
    .ss-seg-btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      padding: 3px 8px;
      border-radius: 7px;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--ss-fg-muted);
      white-space: nowrap;
      transition: background-color 110ms ease, color 110ms ease;
    }
    .ss-seg-btn:hover { color: var(--ss-fg); }
    .ss-seg-btn[data-active="1"] {
      color: var(--ss-accent);
      background: var(--ss-accent-soft);
      font-weight: 600;
    }
    .ss-toggle-pill {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      margin-left: auto;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 8px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 500;
      color: var(--ss-fg-muted);
      background: var(--ss-surface);
      border: 1px solid var(--ss-border);
      white-space: nowrap;
      transition: all 110ms ease;
    }
    .ss-toggle-pill:hover { color: var(--ss-fg); }
    .ss-toggle-pill[data-active="1"] {
      color: var(--ss-accent);
      background: var(--ss-accent-soft);
      border-color: var(--ss-accent-border);
      font-weight: 600;
    }

    /* Status bar */
    .ss-status-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 6px 15px;
      font-size: 11px;
      color: var(--ss-fg-muted);
      border-bottom: 1px solid color-mix(in srgb, var(--ss-border) 60%, transparent);
    }
    .ss-status-left {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .ss-spinner {
      width: 11px;
      height: 11px;
      border-radius: 50%;
      border: 1.8px solid color-mix(in srgb, var(--ss-accent) 26%, transparent);
      border-top-color: var(--ss-accent);
      animation: ss-spin 700ms linear infinite;
      flex-shrink: 0;
    }
    .ss-spinner[hidden] { display: none !important; }
    @keyframes ss-spin { to { transform: rotate(360deg); } }

    .ss-status-meta {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      opacity: 0.78;
      white-space: nowrap;
    }

    /* Command passthrough banner (when typing '>') */
    .ss-cmd-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin: 8px 12px 0;
      padding: 8px 12px;
      border-radius: 10px;
      font-size: 12px;
      color: var(--ss-fg);
      background: var(--ss-accent-soft);
      border: 1px solid var(--ss-accent-border);
      cursor: pointer;
    }
    .ss-cmd-banner[hidden] { display: none !important; }

    /* Results list */
    .ss-list {
      flex: 1;
      min-height: 180px;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .ss-card {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 100%;
      padding: 9px 11px;
      border-radius: 11px;
      border: 1px solid transparent;
      background: transparent;
      color: inherit;
      cursor: pointer;
      text-align: left;
      transition: background-color 100ms ease, border-color 100ms ease;
    }
    .ss-card:hover {
      background: var(--ss-surface);
      border-color: var(--ss-border);
    }
    .ss-card[data-selected="1"] {
      background: color-mix(in srgb, var(--ss-accent) 11%, var(--ss-surface));
      border-color: var(--ss-accent-border);
    }

    .ss-card-head {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .ss-card-title {
      flex: 1;
      min-width: 0;
      font-size: 13px;
      font-weight: 600;
      line-height: 1.35;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ss-card-title mark, .ss-hit-text mark {
      background: var(--ss-mark-bg);
      color: var(--ss-mark-fg);
      border-radius: 3px;
      padding: 0 2px;
      font-weight: 600;
    }
    .ss-proj-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 145px;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 500;
      color: color-mix(in oklab, var(--ss-proj-color, #94A3B8) 85%, currentColor);
      background: color-mix(in srgb, var(--ss-proj-color, #94A3B8) 15%, transparent);
      border: 1px solid color-mix(in srgb, var(--ss-proj-color, #94A3B8) 32%, transparent);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ss-proj-dot {
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: var(--ss-proj-color, #94A3B8);
      flex-shrink: 0;
    }
    .ss-arch-tag {
      padding: 1px 5px;
      border-radius: 5px;
      font-size: 10px;
      color: var(--ss-fg-muted);
      background: var(--ss-surface);
      border: 1px solid var(--ss-border);
      flex-shrink: 0;
    }
    .ss-hit-count {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--ss-accent);
      background: var(--ss-accent-soft);
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ss-time {
      font-size: 10.5px;
      color: var(--ss-fg-dim);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .ss-hits {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .ss-hit-row {
      display: flex;
      align-items: flex-start;
      gap: 7px;
      padding: 5px 8px;
      border-radius: 8px;
      background: var(--ss-surface);
      border: 1px solid transparent;
      transition: background-color 100ms ease, border-color 100ms ease;
    }
    .ss-hit-row:hover {
      background: var(--ss-surface-hover);
      border-color: var(--ss-accent-border);
    }
    .ss-hit-role {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      margin-top: 1px;
      padding: 1px 5px;
      border-radius: 5px;
      font-size: 10px;
      font-weight: 600;
      color: var(--ss-accent);
      background: var(--ss-accent-soft);
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ss-hit-role[data-kind="any"] {
      color: var(--ss-fg-muted);
      background: color-mix(in srgb, currentColor 10%, transparent);
    }
    .ss-hit-text {
      flex: 1;
      min-width: 0;
      font-size: 12px;
      line-height: 1.48;
      color: var(--ss-fg-muted);
      word-break: break-word;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .ss-hit-ts {
      font-size: 10px;
      color: var(--ss-fg-dim);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      white-space: nowrap;
      flex-shrink: 0;
      margin-top: 2px;
    }
    .ss-expand-btn {
      all: unset;
      box-sizing: border-box;
      align-self: flex-start;
      cursor: pointer;
      padding: 2px 7px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 500;
      color: var(--ss-accent);
      background: transparent;
    }
    .ss-expand-btn:hover {
      background: var(--ss-accent-soft);
    }

    .ss-empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 36px 20px;
      text-align: center;
      color: var(--ss-fg-muted);
      font-size: 12.5px;
    }
    .ss-empty-sub {
      font-size: 11.5px;
      color: var(--ss-fg-dim);
    }
    .ss-empty-actions {
      display: flex;
      gap: 8px;
      margin-top: 4px;
    }
    .ss-empty-btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      padding: 5px 11px;
      border-radius: 8px;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--ss-accent);
      background: var(--ss-accent-soft);
      border: 1px solid var(--ss-accent-border);
    }
    .ss-empty-btn:hover {
      filter: brightness(1.08);
    }

    /* Footer */
    .ss-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 7px 14px;
      border-top: 1px solid var(--ss-border);
      font-size: 10.5px;
      color: var(--ss-fg-dim);
      background: color-mix(in srgb, var(--ss-surface) 60%, transparent);
    }
    .ss-hints {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .ss-hints kbd {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      padding: 1px 4px;
      border-radius: 4px;
      background: var(--ss-surface);
      border: 1px solid var(--ss-border);
      color: var(--ss-fg-muted);
    }

    /* Target user message highlight after jump */
    [data-ss-highlight="1"] {
      position: relative;
      border-radius: 12px;
      animation: ss-msg-glow 2.6s ease-out forwards;
    }
    @keyframes ss-msg-glow {
      0%   { box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.82), 0 0 24px rgba(14, 165, 233, 0.34); background-color: rgba(14, 165, 233, 0.14); }
      35%  { box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.62), 0 0 18px rgba(14, 165, 233, 0.22); background-color: rgba(14, 165, 233, 0.10); }
      100% { box-shadow: 0 0 0 0 rgba(14, 165, 233, 0), 0 0 0 rgba(14, 165, 233, 0); background-color: transparent; }
    }

    /* Sidebar inline history quick button */
    .ss-e-hist {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px 6px;
      border-radius: 6px;
      font-size: 10.5px;
      font-weight: 500;
      color: inherit;
      opacity: 0.72;
      background: color-mix(in srgb, currentColor 7%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 9%, transparent);
      transition: opacity 110ms ease, background-color 110ms ease, color 110ms ease, border-color 110ms ease;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ss-e-hist:hover, .ss-e-hist[data-active="1"] {
      opacity: 1;
      color: #0EA5E9;
      background: color-mix(in srgb, #0EA5E9 14%, transparent);
      border-color: color-mix(in srgb, #0EA5E9 36%, transparent);
    }

    /* Top view tabs (Search vs Message History Timeline) */
    .ss-view-tabs {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border-radius: 9px;
      background: var(--ss-surface);
      border: 1px solid var(--ss-border);
      flex-shrink: 0;
    }
    .ss-view-tab {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3.5px 9px;
      border-radius: 7px;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--ss-fg-muted);
      white-space: nowrap;
      transition: background-color 110ms ease, color 110ms ease;
    }
    .ss-view-tab:hover { color: var(--ss-fg); }
    .ss-view-tab[data-active="1"] {
      color: var(--ss-accent);
      background: var(--ss-accent-soft);
      font-weight: 600;
    }

    /* Timeline project filter strip */
    .ss-proj-bar {
      display: flex;
      align-items: center;
      gap: 5px;
      padding: 6px 14px;
      border-bottom: 1px solid color-mix(in srgb, var(--ss-border) 65%, transparent);
      overflow-x: auto;
      scrollbar-width: none;
    }
    .ss-proj-bar::-webkit-scrollbar { display: none; }
    .ss-proj-bar[hidden] { display: none !important; }
    .ss-proj-chip {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2.5px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 500;
      color: var(--ss-fg-muted);
      background: var(--ss-surface);
      border: 1px solid var(--ss-border);
      white-space: nowrap;
      flex-shrink: 0;
      transition: all 100ms ease;
    }
    .ss-proj-chip:hover { color: var(--ss-fg); background: var(--ss-surface-hover); }
    .ss-proj-chip[data-active="1"] {
      color: var(--ss-accent);
      background: var(--ss-accent-soft);
      border-color: var(--ss-accent-border);
      font-weight: 600;
    }
    .ss-proj-chip-cnt {
      font-size: 10px;
      opacity: 0.65;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }

    /* Timeline day group header */
    .ss-day-head {
      position: sticky;
      top: -8px;
      z-index: 2;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 5px 10px 4px;
      margin: 4px 0 2px;
      font-size: 11px;
      font-weight: 600;
      color: var(--ss-fg-muted);
      background: color-mix(in srgb, var(--ss-bg) 92%, transparent);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      border-bottom: 1px solid color-mix(in srgb, var(--ss-border) 55%, transparent);
    }
    .ss-day-head:first-child { margin-top: 0; }
    .ss-day-cnt {
      font-weight: 500;
      font-size: 10.5px;
      color: var(--ss-fg-dim);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }

    /* Timeline message card */
    .ss-tl-card {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 5px;
      width: 100%;
      padding: 8px 11px;
      border-radius: 10px;
      border: 1px solid transparent;
      background: transparent;
      color: inherit;
      cursor: pointer;
      text-align: left;
      transition: background-color 100ms ease, border-color 100ms ease;
    }
    .ss-tl-card:hover {
      background: var(--ss-surface);
      border-color: var(--ss-border);
    }
    .ss-tl-card[data-selected="1"] {
      background: color-mix(in srgb, var(--ss-accent) 11%, var(--ss-surface));
      border-color: var(--ss-accent-border);
    }
    .ss-tl-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .ss-tl-clock {
      font-size: 11px;
      font-weight: 600;
      color: var(--ss-accent);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ss-tl-session {
      flex: 1;
      min-width: 0;
      font-size: 11.5px;
      color: var(--ss-fg-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ss-tl-session mark, .ss-tl-body mark {
      background: var(--ss-mark-bg);
      color: var(--ss-mark-fg);
      border-radius: 3px;
      padding: 0 2px;
      font-weight: 600;
    }
    .ss-tl-body {
      font-size: 12.8px;
      line-height: 1.48;
      color: var(--ss-fg);
      word-break: break-word;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .ss-copy-btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px 6px;
      border-radius: 6px;
      font-size: 10.5px;
      color: var(--ss-fg-muted);
      background: var(--ss-surface);
      border: 1px solid var(--ss-border);
      opacity: 0;
      transition: opacity 100ms ease, background-color 100ms ease, color 100ms ease;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ss-tl-card:hover .ss-copy-btn,
    .ss-tl-card[data-selected="1"] .ss-copy-btn,
    .ss-copy-btn[data-copied="1"] {
      opacity: 1;
    }
    .ss-copy-btn:hover {
      background: var(--ss-surface-hover);
      color: var(--ss-fg);
    }
    .ss-copy-btn[data-copied="1"] {
      color: #22C55E;
      border-color: rgba(34, 197, 94, 0.42);
      background: rgba(34, 197, 94, 0.14);
    }

    .ss-load-more {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: block;
      width: 100%;
      margin-top: 4px;
      padding: 8px 12px;
      border-radius: 9px;
      text-align: center;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--ss-accent);
      background: var(--ss-accent-soft);
      border: 1px solid var(--ss-accent-border);
      transition: filter 110ms ease;
    }
    .ss-load-more:hover { filter: brightness(1.08); }

    /* Scheduled task filter pill & badges */
    .ss-right-pills {
      margin-left: auto;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .ss-right-pills .ss-toggle-pill {
      margin-left: 0;
    }
    .ss-toggle-pill[data-mode="only"] {
      color: #F59E0B;
      background: rgba(245, 158, 11, 0.16);
      border-color: rgba(245, 158, 11, 0.45);
      font-weight: 600;
    }
    .ss-sched-tag {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      max-width: 150px;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      color: #F59E0B;
      background: rgba(245, 158, 11, 0.15);
      border: 1px solid rgba(245, 158, 11, 0.36);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      flex-shrink: 0;
    }
    [data-ss-root][data-theme="light"] .ss-sched-tag,
    [data-ss-root][data-theme="light"] .ss-toggle-pill[data-mode="only"] {
      color: #B45309;
      background: rgba(245, 158, 11, 0.14);
      border-color: rgba(217, 119, 6, 0.36);
    }
    .ss-hit-role[data-kind="scheduled"] {
      color: #F59E0B;
      background: rgba(245, 158, 11, 0.16);
    }
    [data-ss-root][data-theme="light"] .ss-hit-role[data-kind="scheduled"] {
      color: #B45309;
    }
  `);

  // ---- Bridge helpers ----
  function getLocalSessionsBridge() {
    try {
      return globalThis["claude.web"]?.LocalSessions ?? null;
    } catch {
      return null;
    }
  }

  function getScheduledTasksBridge() {
    try {
      return globalThis["claude.web"]?.CCDScheduledTasks
        ?? globalThis["claude.web"]?.CoworkScheduledTasks
        ?? null;
    } catch {
      return null;
    }
  }

  // ---- Clean human & scheduled-task message extraction ----
  const SYSTEM_BLOCK_RE = /<(system-reminder|local-command-caveat|local-command-stdout|command-name|command-message|command-args|task-notification|bash-stdout|bash-stderr|side-sessions-event|ci-monitor-event|antml_[\w-]+)[\s\S]*?<\/\1>/gi;
  const SCHEDULED_TAG_RE = /<scheduled-task\b([^>]*)>([\s\S]*?)<\/scheduled-task>/i;
  const SCHEDULED_BOILERPLATE_RE = /^This is an automated run of a scheduled task\.[\s\S]*?(?:producing a report of what you found is the correct output\.|clarifying questions[^.\n]*\.)\s*/i;
  const NOISE_ONLY_RE = /^(\[Request interrupted by user.*?\]|The app was quit while you were working\.[\s\S]*|This session is being continued from a previous conversation[\s\S]*|Note:\s+\S+\s+changed on disk[\s\S]*|The following (deferred tools|MCP servers|skills)[\s\S]*|Tool loaded\.?|Base directory for this skill:[\s\S]*|<total_tokens>[\s\S]*<\/total_tokens>)$/i;

  function cleanUserText(raw) {
    if (!raw || typeof raw !== "string") return "";
    const s = raw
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

  function cleanScheduledTriggerText(raw) {
    if (!raw || typeof raw !== "string") return { text: "", taskName: "" };
    let taskName = "";
    let body = raw;
    const tagMatch = raw.match(SCHEDULED_TAG_RE);
    if (tagMatch) {
      const attrs = tagMatch[1] || "";
      const nameMatch = attrs.match(/\bname=["']([^"']+)["']/i);
      if (nameMatch) taskName = nameMatch[1].trim();
      body = tagMatch[2] || "";
    }
    body = body
      .replace(SYSTEM_BLOCK_RE, " ")
      .replace(/<total_tokens>[\s\S]*?<\/total_tokens>/gi, " ")
      .trim()
      .replace(SCHEDULED_BOILERPLATE_RE, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!body && taskName) body = `定时任务「${taskName}」自动触发运行`;
    return { text: body, taskName };
  }

  function extractAssistantTextFromRecord(rec) {
    if (!rec || typeof rec !== "object") return null;
    if (rec.isSidechain === true || rec.isMeta === true || rec.isSynthetic === true) return null;
    const recType = rec.type ?? rec.role ?? rec.message?.role;
    const msgRole = rec.message?.role ?? rec.role;
    if (recType !== "assistant" && msgRole !== "assistant") return null;
    const content = rec.message?.content ?? rec.content ?? rec.text;
    const parts = [];
    if (typeof content === "string") {
      const t = content.replace(/\s+/g, " ").trim();
      if (t) parts.push(t);
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (!block) continue;
        if (typeof block === "string") {
          const t = block.replace(/\s+/g, " ").trim();
          if (t) parts.push(t);
        } else if (typeof block === "object" && block.type === "text" && typeof block.text === "string") {
          const t = block.text.replace(/\s+/g, " ").trim();
          if (t) parts.push(t);
        }
      }
    }
    const text = parts.join(" ").replace(/\s+/g, " ").trim();
    if (!text) return null;
    const ts = parseEpochMs(rec.sentAtMs ?? rec.timestamp ?? rec.createdAt ?? rec.atMs);
    return {
      uuid: rec.uuid ?? rec.id ?? null,
      text,
      ts,
      role: "assistant",
    };
  }

  function normalizeMatchKey(text) {
    return (text || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);
  }

  function parseEpochMs(val) {
    if (typeof val === "number" && Number.isFinite(val)) {
      if (val > 1_000_000_000 && val < 100_000_000_000) return val * 1000;
      if (val >= 1_000_000_000_000 && val < 4_102_444_800_000) return val;
      return 0;
    }
    if (typeof val === "string" && val.length >= 8) {
      const n = Number(val);
      if (Number.isFinite(n)) return parseEpochMs(n);
      const parsed = Date.parse(val);
      if (Number.isFinite(parsed) && parsed >= 1_000_000_000_000 && parsed < 4_102_444_800_000) return parsed;
    }
    return 0;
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

    const recType = rec.type ?? rec.role ?? rec.message?.role;
    const msgRole = rec.message?.role ?? rec.role;
    if (recType !== "user" && msgRole !== "user") return null;
    if (rec.type && rec.type !== "user" && rec.type !== "human") return null;

    const originObj = typeof rec.origin === "object" && rec.origin ? rec.origin : null;
    const originKind = originObj?.kind || null;
    const originSubkind = originObj?.subkind || null;
    const content = rec.message?.content ?? rec.content ?? rec.text;

    const rawStr = typeof content === "string" ? content : "";
    const isScheduledTrigger = Boolean(
      originSubkind === "scheduled-trigger"
      || originObj?.fireReason === "scheduled"
      || (rawStr && SCHEDULED_TAG_RE.test(rawStr))
    );

    if (isScheduledTrigger) {
      let trigRaw = rawStr;
      if (!trigRaw && Array.isArray(content)) {
        trigRaw = content
          .map((b) => (typeof b === "string" ? b : (b?.type === "text" && typeof b.text === "string" ? b.text : "")))
          .filter(Boolean)
          .join("\n");
      }
      const { text, taskName } = cleanScheduledTriggerText(trigRaw);
      if (!text) return null;
      const ts = parseEpochMs(rec.sentAtMs ?? rec.timestamp ?? rec.createdAt ?? rec.atMs);
      return {
        uuid: rec.uuid ?? rec.turnKey ?? rec.id ?? null,
        text,
        ts,
        isScheduledTrigger: true,
        taskName,
      };
    }

    if (originKind && originKind !== "human" && originKind !== "unclassified") return null;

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

    const ts = parseEpochMs(rec.sentAtMs ?? rec.timestamp ?? rec.createdAt ?? rec.atMs);
    return {
      uuid: rec.uuid ?? rec.turnKey ?? rec.id ?? null,
      text,
      ts,
      isScheduledTrigger: false,
      taskName: "",
    };
  }

  function extractTranscriptData(messages) {
    const humanPrompts = [];
    const scheduledPrompts = [];
    const assistantMsgs = [];
    let detectedTaskName = "";
    if (!Array.isArray(messages)) {
      return { humanPrompts, scheduledPrompts, assistantMsgs, detectedTaskName };
    }
    const seenPrompt = new Set();
    const seenAssistant = new Set();
    let assistantChars = 0;
    const MAX_ASSISTANT_CHARS = 240_000;

    for (const rec of messages) {
      const p = extractPromptFromRecord(rec);
      if (p) {
        if (p.uuid && seenPrompt.has(p.uuid)) continue;
        if (p.uuid) seenPrompt.add(p.uuid);
        if (p.isScheduledTrigger) {
          if (!detectedTaskName && p.taskName) detectedTaskName = p.taskName;
          scheduledPrompts.push(p);
        } else {
          humanPrompts.push(p);
        }
        continue;
      }
      if (assistantChars < MAX_ASSISTANT_CHARS) {
        const a = extractAssistantTextFromRecord(rec);
        if (a) {
          if (a.uuid && seenAssistant.has(a.uuid)) continue;
          if (a.uuid) seenAssistant.add(a.uuid);
          assistantChars += a.text.length;
          assistantMsgs.push(a);
        }
      }
    }
    return { humanPrompts, scheduledPrompts, assistantMsgs, detectedTaskName };
  }

  function getPromptsFromEntry(entry, includeScheduledTriggers) {
    if (!entry) return [];
    const base = includeScheduledTriggers && entry.scheduledPrompts?.length
      ? [...entry.scheduledPrompts, ...entry.humanPrompts].sort((a, b) => (a.ts || 0) - (b.ts || 0))
      : (entry.humanPrompts || []);
    return base.map((p, i) => ({ ...p, index: i + 1 }));
  }

  // ---- Time & formatting helpers ----
  function computeSinceMs(rangeId, now = Date.now()) {
    const normalized = normalizeTimeRangeId(rangeId, "all");
    const entry = TIME_RANGES.find((r) => r.id === normalized);
    if (!entry || !Number.isFinite(entry.days)) return undefined;
    return now - entry.days * 24 * 3600_000;
  }

  function formatRelativeTime(ts, now = Date.now()) {
    if (!ts) return "";
    const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
    if (diffSec < 60) return "刚刚";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m前`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h前`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}天前`;
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  function formatPromptTime(ts, now = Date.now()) {
    if (!ts) return "";
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    const today = new Date(now);
    const sameDay = d.getFullYear() === today.getFullYear()
      && d.getMonth() === today.getMonth()
      && d.getDate() === today.getDate();
    if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function tokenizeQuery(q) {
    return String(q || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function matchesTerms(text, terms) {
    if (!terms.length) return true;
    const lower = String(text || "").toLowerCase();
    return terms.every((t) => lower.includes(t));
  }

  function buildSnippet(text, terms, maxLen = 190) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (clean.length <= maxLen || !terms.length) {
      return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
    }
    const lower = clean.toLowerCase();
    const anchor = terms.reduce((a, b) => (b.length > a.length ? b : a), terms[0]);
    let pos = lower.indexOf(anchor);
    if (pos < 0) {
      for (const t of terms) {
        pos = lower.indexOf(t);
        if (pos >= 0) break;
      }
    }
    if (pos < 0) return `${clean.slice(0, maxLen)}…`;
    const before = Math.floor(maxLen * 0.34);
    const start = Math.max(0, pos - before);
    const end = Math.min(clean.length, start + maxLen);
    return `${start > 0 ? "…" : ""}${clean.slice(start, end)}${end < clean.length ? "…" : ""}`;
  }

  function highlightHtml(text, terms) {
    const str = String(text || "");
    if (!terms.length) return escapeHtml(str);
    const escaped = [...new Set(terms)]
      .sort((a, b) => b.length - a.length)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!escaped.length) return escapeHtml(str);
    const re = new RegExp(`(${escaped.join("|")})`, "gi");
    return str.split(re).map((part, i) =>
      i % 2 === 1 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)
    ).join("");
  }

  // ---- Project color & metadata helpers ----
  function normalizeLabelKey(label) {
    return String(label || "").replace(LEADING_EMOJI, "").trim().toLowerCase();
  }

  function isGenericSectionLabel(label) {
    const norm = normalizeLabelKey(label);
    return !norm || GENERIC_SECTION_LABELS.has(norm);
  }

  function projectNameFromCwd(cwd) {
    if (!cwd) return "";
    const stripped = String(cwd)
      .replace(/[\\/]\.claude[\\/]worktrees[\\/][^\\/]+.*$/, "")
      .replace(/[\\/]+$/, "");
    const parts = stripped.split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : "";
  }

  function hashColor(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
    return FALLBACK_PALETTE[Math.abs(h) % FALLBACK_PALETTE.length];
  }

  function buildColorTabsMap() {
    const map = new Map();
    try {
      const saved = JSON.parse(localStorage.getItem("cdm:color-tabs:projects") || "null");
      if (saved && typeof saved === "object") {
        for (const [name, cfg] of Object.entries(saved)) {
          if (cfg && typeof cfg.color === "string" && cfg.color) {
            map.set(normalizeLabelKey(name), cfg.color);
          }
        }
      }
    } catch {
      // ignore
    }
    for (const sec of document.querySelectorAll("[data-ct-section]")) {
      const lbl = sidebar.label(sec);
      if (!lbl) continue;
      const color = sec.style?.getPropertyValue("--ct-accent")?.trim()
        || getComputedStyle(sec).getPropertyValue("--ct-accent").trim();
      if (color) map.set(normalizeLabelKey(lbl), color);
    }
    return map;
  }

  function readSidebarTitleMap() {
    const map = new Map();
    const ctColors = buildColorTabsMap();
    for (const row of sidebar.rows()) {
      const key = row.getAttribute("data-row-key") || "";
      if (!key.startsWith("code:")) continue;
      const sid = key.slice(5);
      const btn = row.querySelector("[data-row-main-button]");
      const domTitle = (btn?.textContent || "").replace(/\s+/g, " ").trim();
      const sec = row.closest("[data-group-section]");
      const secLabel = sec ? sidebar.label(sec).trim() : "";
      let project = "";
      let projectColor = "";
      if (!isGenericSectionLabel(secLabel)) {
        project = secLabel;
        projectColor = sec.style?.getPropertyValue("--ct-accent")?.trim()
          || getComputedStyle(sec).getPropertyValue("--ct-accent").trim()
          || ctColors.get(normalizeLabelKey(secLabel))
          || hashColor(secLabel);
      }
      map.set(sid, { domTitle, project, projectColor });
    }
    return { map, ctColors };
  }

  function normalizeSessionArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === "object") {
      if (Array.isArray(raw.sessions)) return raw.sessions;
      if (Array.isArray(raw.items)) return raw.items;
      if (Array.isArray(raw.data)) return raw.data;
      const vals = Object.values(raw);
      if (vals.length && vals.every((v) => v && typeof v === "object" && (v.sessionId || v.id))) {
        return vals;
      }
    }
    return [];
  }

  // ---- Session metadata, LRU transcript cache & incremental query caches ----
  const PROMPT_CACHE_MAX = 400;
  const WORKER_CACHE_MAX = 48;
  const QUERY_EVAL_CACHE_MAX = 48;
  const DELTA_DIRECT_SCAN_MAX = 24;
  const promptCache = new Map(); // sid -> { lastActivityAt, humanPrompts, scheduledPrompts, assistantMsgs, detectedTaskName }
  const workerSearchCache = new Map(); // `${lowerQuery}\0${includeArchived?1:0}` -> { hitsBySid: Map, coveredBySid: Map, updatedAt }
  const queryEvalCache = new Map(); // `${lowerQuery}\0${scope}\0${includeSched?1:0}` -> { bySid: Map, updatedAt }
  let sessionsById = new Map(); // sid -> normalized session meta
  let sessionsList = [];
  let sessionsLoadedAt = 0;
  let archivedLoadedOnce = false;

  function touchLruMap(map, key, val, maxSize) {
    map.delete(key);
    map.set(key, val);
    if (map.size > maxSize) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
    return val;
  }

  function touchPromptCache(sid, entry) {
    touchLruMap(promptCache, sid, entry, PROMPT_CACHE_MAX);
  }

  function getOrCreateWorkerCache(lowerQuery, withArchived) {
    const key = `${lowerQuery}\0${withArchived ? 1 : 0}`;
    let entry = workerSearchCache.get(key);
    if (!entry) {
      entry = { hitsBySid: new Map(), coveredBySid: new Map(), updatedAt: Date.now() };
    } else {
      entry.updatedAt = Date.now();
    }
    return touchLruMap(workerSearchCache, key, entry, WORKER_CACHE_MAX);
  }

  function getOrCreateQueryEvalCache(lowerQuery, scopeId, includeSchedTriggers) {
    const key = `${lowerQuery}\0${scopeId}\0${includeSchedTriggers ? 1 : 0}`;
    let entry = queryEvalCache.get(key);
    if (!entry) {
      entry = { bySid: new Map(), updatedAt: Date.now() };
    } else {
      entry.updatedAt = Date.now();
    }
    return touchLruMap(queryEvalCache, key, entry, QUERY_EVAL_CACHE_MAX);
  }

  function matchTranscriptDataForAll(data, terms, includeSchedTriggers = true) {
    if (!data) return null;
    const prompts = getPromptsFromEntry(data, includeSchedTriggers);
    const matchedPrompt = [...prompts].reverse().find((p) => matchesTerms(p.text, terms)) || null;
    if (matchedPrompt) {
      return {
        snippet: matchedPrompt.text,
        snippetKind: matchedPrompt.isScheduledTrigger ? "trigger" : "user",
        locatePrompt: matchedPrompt,
        detectedTaskName: data.detectedTaskName || "",
      };
    }
    const matchedAssistant = [...(data.assistantMsgs || [])].reverse().find((a) => matchesTerms(a.text, terms)) || null;
    if (matchedAssistant) {
      return {
        snippet: matchedAssistant.text,
        snippetKind: "assistant",
        locatePrompt: null,
        detectedTaskName: data.detectedTaskName || "",
      };
    }
    return null;
  }

  async function refreshSessionIndex(force = false, wantArchived = false) {
    const now = Date.now();
    if (!force && sessionsList.length > 0 && now - sessionsLoadedAt < 8_000 && (!wantArchived || archivedLoadedOnce)) {
      return sessionsList;
    }

    const ls = getLocalSessionsBridge();
    if (wantArchived && !archivedLoadedOnce && ls?.loadArchivedSessions) {
      try {
        await ls.loadArchivedSessions();
        archivedLoadedOnce = true;
      } catch {
        // ignore
      }
    }

    let rawSessions = [];
    if (ls?.getSessionList) {
      try {
        const res = await ls.getSessionList();
        if (wantArchived && res?.archivedPending && ls.loadArchivedSessions) {
          await ls.loadArchivedSessions();
          archivedLoadedOnce = true;
          rawSessions = normalizeSessionArray(await ls.getSessionList());
        } else {
          rawSessions = normalizeSessionArray(res);
        }
      } catch {
        // fallback below
      }
    }
    if (!rawSessions.length && ls?.getAll) {
      try {
        rawSessions = normalizeSessionArray(await ls.getAll());
      } catch {
        // ignore
      }
    }

    const scheduledNameById = new Map();
    const stBridge = getScheduledTasksBridge();
    if (stBridge?.getAllScheduledTasks) {
      try {
        const rawTasks = await stBridge.getAllScheduledTasks();
        const taskList = Array.isArray(rawTasks)
          ? rawTasks
          : (Array.isArray(rawTasks?.tasks) ? rawTasks.tasks : (Array.isArray(rawTasks?.items) ? rawTasks.items : []));
        for (const t of taskList) {
          if (!t || typeof t !== "object") continue;
          const id = String(t.id ?? t.taskId ?? t.slug ?? "");
          const name = String(t.name ?? t.title ?? t.displayName ?? id).trim();
          if (id) scheduledNameById.set(id, name || id);
        }
      } catch {
        // ignore
      }
    }

    const { map: domMap, ctColors } = readSidebarTitleMap();
    const nextMap = new Map();

    for (const s of rawSessions) {
      if (!s || typeof s !== "object") continue;
      const sid = String(s.sessionId ?? s.id ?? "");
      if (!sid) continue;
      const domInfo = domMap.get(sid);
      const rawTitle = s.title || s.postTurnSummary?.title || s.taskSummary || domInfo?.domTitle || s.initialMessage || "";
      const title = String(rawTitle).replace(/\s+/g, " ").trim() || "未命名会话";
      const cwd = String(s.cwd || s.originCwd || s.harnessCwd || "");
      const branch = String(s.branch || "");
      const isArchived = Boolean(s.isArchived === true || s.lifecycleState === "archived" || s.sessionStatus === "archived");
      const scheduledTaskId = String(s.scheduledTaskId || "");
      const isScheduled = Boolean(scheduledTaskId);
      const scheduledTaskName = isScheduled
        ? (scheduledNameById.get(scheduledTaskId) || scheduledTaskId)
        : "";
      const lastActivityAt = parseEpochMs(
        s.lastActivityAt ?? s.updatedAtMs ?? s.lastMessageAt ?? s.updatedAt ?? s.updated_at ?? s.createdAt
      );

      let project = domInfo?.project || "";
      let projectColor = domInfo?.projectColor || "";
      if (!project) {
        const repoName = s.repoInfo?.name || s.repo || "";
        const candidate = (!isGenericSectionLabel(repoName) ? repoName : "")
          || (!s.isScratchWorkspace ? projectNameFromCwd(cwd) : "");
        if (candidate && !isGenericSectionLabel(candidate)) {
          project = candidate;
          projectColor = ctColors.get(normalizeLabelKey(candidate)) || hashColor(candidate);
        } else if (s.isScratchWorkspace) {
          project = "临时";
          projectColor = "#94A3B8";
        }
      }

      nextMap.set(sid, {
        sessionId: sid,
        title,
        cwd,
        branch,
        project,
        projectColor: projectColor || "#94A3B8",
        lastActivityAt,
        isArchived,
        isScheduled,
        scheduledTaskId,
        scheduledTaskName,
        searchHaystack: `${title} ${scheduledTaskName} ${scheduledTaskId} ${project} ${branch} ${cwd}`.toLowerCase(),
      });
    }

    // Merge any visible sidebar rows missing from IPC payload
    for (const [sid, info] of domMap.entries()) {
      if (nextMap.has(sid)) continue;
      const title = info.domTitle || "未命名会话";
      nextMap.set(sid, {
        sessionId: sid,
        title,
        cwd: "",
        branch: "",
        project: info.project || "",
        projectColor: info.projectColor || "#94A3B8",
        lastActivityAt: 0,
        isArchived: false,
        isScheduled: false,
        scheduledTaskId: "",
        scheduledTaskName: "",
        searchHaystack: `${title} ${info.project || ""}`.toLowerCase(),
      });
    }

    sessionsById = nextMap;
    sessionsList = [...nextMap.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    sessionsLoadedAt = Date.now();
    return sessionsList;
  }

  async function loadSessionTranscriptData(sid, lastActivityAt) {
    const cached = promptCache.get(sid);
    if (cached && cached.lastActivityAt === lastActivityAt) {
      touchPromptCache(sid, cached);
      return { data: cached, fromCache: true };
    }

    const ls = getLocalSessionsBridge();
    let messages = null;
    if (ls?.getTranscript) {
      try {
        const res = await ls.getTranscript(sid);
        if (Array.isArray(res) && res.length) messages = res;
        else if (Array.isArray(res?.messages) && res.messages.length) messages = res.messages;
      } catch {
        // fallback below
      }
    }
    if (!messages && ls?.getTranscriptTail) {
      try {
        const res = await ls.getTranscriptTail(sid, 500);
        if (Array.isArray(res?.messages) && res.messages.length) messages = res.messages;
      } catch {
        // ignore
      }
    }

    const extracted = extractTranscriptData(messages);
    const entry = {
      lastActivityAt,
      ...extracted,
    };
    touchPromptCache(sid, entry);
    return { data: entry, fromCache: false };
  }

  // ---- Jump to session & exact matched user message ----
  function currentSessionId() {
    const m = (location.pathname || "").match(/\/(?:epitaxy|code|chat|session)\/([^/?#]+)/);
    if (m) return decodeURIComponent(m[1]);
    const selected = sidebar.rows().find((r) =>
      r.getAttribute("data-selected") === "true"
      || r.querySelector('[data-selected="true"], [aria-current="page"]')
    );
    const key = selected?.getAttribute("data-row-key") || "";
    return key.startsWith("code:") ? key.slice(5) : key;
  }

  function fiberOf(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) return el[key];
    }
    return null;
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

  function isVirtualRowsArray(arr) {
    if (!Array.isArray(arr) || !arr.length) return false;
    const isRow = (item) => Boolean(
      item && typeof item === "object"
      && (item.kind === "user" || item.kind === "assistant" || item.kind === "assistantItem" || item.kind === "rendererItem")
      && (item.entry?.id || item.entryId)
    );
    const headEnd = Math.min(arr.length, 24);
    for (let i = 0; i < headEnd; i++) if (isRow(arr[i])) return true;
    const tailStart = Math.max(headEnd, arr.length - 24);
    for (let i = tailStart; i < arr.length; i++) if (isRow(arr[i])) return true;
    return false;
  }

  function findTranscriptFiberApi() {
    const activeRoot = findActiveTranscriptRoot();
    const region = findTranscriptRegion();
    const starts = [];
    const addStart = (el) => { if (el && !starts.includes(el)) starts.push(el); };
    addStart(activeRoot);
    addStart(region);
    if (region) {
      addStart(region.querySelector('[data-testid="epitaxy-virtual-transcript"]'));
      addStart(region.querySelector("[data-transcript-list]"));
    }

    let handle = null;
    let rows = null;
    let follow = null;
    const visited = new Set();

    const inspectVal = (val) => {
      if (!val || typeof val !== "object") return;
      if (!handle && typeof val.scrollToEntry === "function") handle = val;
      if (!handle && typeof val.current?.scrollToEntry === "function") handle = val.current;
      if (!follow && typeof val.setPinned === "function" && typeof val.isPinned === "function") follow = val;
      if (!follow && typeof val.current?.setPinned === "function" && typeof val.current?.isPinned === "function") follow = val.current;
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
          if (props.visibility && typeof props.visibility === "object") inspectVal(props.visibility.messagesRef);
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
    return { handle, rows, follow };
  }

  function readFiberRowUserText(row) {
    const entry = row?.entry;
    if (!entry) return "";
    if (Array.isArray(entry.items)) {
      const parts = [];
      for (const it of entry.items) {
        if (!it) continue;
        if (typeof it === "string") {
          const t = cleanUserText(it);
          if (t) parts.push(t);
        } else if (typeof it.text === "string") {
          const t = cleanUserText(it.text);
          if (t) parts.push(t);
        } else if (typeof it.content === "string") {
          const t = cleanUserText(it.content);
          if (t) parts.push(t);
        }
      }
      if (parts.length) return parts.join(" ").replace(/\s+/g, " ").trim();
    }
    if (typeof entry.text === "string") return cleanUserText(entry.text);
    if (typeof entry.content === "string") return cleanUserText(entry.content);
    return "";
  }

  function resolveEntryId(targetPrompt, fiberApi) {
    const rows = fiberApi?.rows;
    if (Array.isArray(rows) && rows.length) {
      const userRows = rows.filter((r) => r && r.kind === "user" && r.entry?.id);
      if (targetPrompt.uuid) {
        const byId = userRows.find((r) => r.entry.id === targetPrompt.uuid || r.entry.sourceUuid === targetPrompt.uuid);
        if (byId) return byId.entry.id;
      }
      const needle = normalizeMatchKey(targetPrompt.text);
      if (needle) {
        for (const r of userRows) {
          const rKey = normalizeMatchKey(readFiberRowUserText(r));
          if (!rKey) continue;
          if (rKey === needle || (needle.length >= 16 && (rKey.startsWith(needle.slice(0, 32)) || needle.startsWith(rKey.slice(0, 32))))) {
            return r.entry.id;
          }
        }
      }
    }
    return targetPrompt.uuid || null;
  }

  function findRowInLiveDom(targetPrompt, entryId) {
    const col = findActiveTranscriptRoot() || findTranscriptRegion() || document;
    const ids = [];
    if (entryId) ids.push(entryId);
    if (targetPrompt.uuid && targetPrompt.uuid !== entryId) ids.push(targetPrompt.uuid);
    for (const id of ids) {
      const esc = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/"/g, '\\"');
      const byEntry = col.querySelector(`[data-epitaxy-entry="${esc}"]`);
      if (byEntry) return byEntry;
      const byTurn = col.querySelector(`[data-turn-key="${esc}"]`);
      if (byTurn) return byTurn.closest("[data-epitaxy-entry], [data-transcript-row]") || byTurn;
      const byKey = col.querySelector(`[data-entry-key="${esc}"]`);
      if (byKey) return byKey.closest("[data-epitaxy-entry], [data-transcript-row]") || byKey;
    }

    const needle = normalizeMatchKey(targetPrompt.text);
    if (!needle) return null;
    for (const el of col.querySelectorAll('[data-cds="UserMessage"], [data-testid="user-message"]')) {
      const row = el.closest("[data-epitaxy-entry], [data-transcript-row]") || el;
      const cleaned = normalizeMatchKey(cleanUserText(el.textContent || ""));
      if (!cleaned) continue;
      if (cleaned === needle || (needle.length >= 16 && (cleaned.startsWith(needle.slice(0, 32)) || needle.startsWith(cleaned.slice(0, 32))))) {
        return row;
      }
    }
    return null;
  }

  let activeHighlightEl = null;
  let activeHighlightTimer = null;
  let activeLocateCancel = null;

  function clearHighlight() {
    if (activeHighlightTimer) clearTimeout(activeHighlightTimer);
    activeHighlightTimer = null;
    if (activeHighlightEl) {
      activeHighlightEl.removeAttribute("data-ss-highlight");
      activeHighlightEl = null;
    }
  }

  function highlightAndAlignRow(row, fiberApi) {
    if (!row || !row.isConnected) return;
    try { fiberApi?.handle?.releaseFollow?.(); } catch { /* ignore */ }
    try { if (fiberApi?.follow?.isPinned?.()) fiberApi.follow.setPinned(false); } catch { /* ignore */ }

    const reg = row.closest("[data-epitaxy-transcript-region]") || findTranscriptRegion();
    const stickyRaw = reg ? Number.parseFloat(reg.style.getPropertyValue("--epitaxy-sticky-prompt-end")) : 0;
    const marginTop = Math.round((Number.isFinite(stickyRaw) && stickyRaw > 0 ? stickyRaw : 0) + 28);

    const sc = fiberApi?.handle?.getScrollElement?.() || findActiveTranscriptRoot();
    if (sc && sc.isConnected && sc.scrollHeight > sc.clientHeight + 2) {
      const sRect = sc.getBoundingClientRect();
      const rRect = row.getBoundingClientRect();
      const maxScroll = Math.max(0, sc.scrollHeight - sc.clientHeight);
      const targetTop = Math.max(0, Math.min(maxScroll, Math.round(sc.scrollTop + rRect.top - sRect.top - marginTop)));
      if (typeof sc.scrollTo === "function") sc.scrollTo({ top: targetTop, behavior: "smooth" });
      else sc.scrollTop = targetTop;
    } else {
      row.style.scrollMarginTop = `${marginTop}px`;
      row.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    clearHighlight();
    const bubble = row.querySelector(".cds-user-message-body")?.closest?.('[data-cds="UserMessage"] > div')
      || row.querySelector('[data-testid="user-message"], [data-cds="UserMessage"]')
      || row;
    void bubble.offsetWidth;
    bubble.setAttribute("data-ss-highlight", "1");
    activeHighlightEl = bubble;
    activeHighlightTimer = setTimeout(() => {
      row.style.removeProperty("scroll-margin-top");
      clearHighlight();
    }, 2650);
  }

  function scheduleLocatePrompt(targetSid, targetPrompt) {
    if (!JUMP_TO_MATCHED || !targetPrompt) return;
    if (activeLocateCancel) activeLocateCancel();

    let canceled = false;
    let pollTimer = null;
    const recheckTimers = [];
    const deadline = Date.now() + 4_800;
    let scrolledViaHandle = false;

    const onUserInteract = () => cancel();
    window.addEventListener("wheel", onUserInteract, { capture: true, passive: true });
    window.addEventListener("pointerdown", onUserInteract, { capture: true, passive: true });

    const cancel = () => {
      if (canceled) return;
      canceled = true;
      if (pollTimer) clearTimeout(pollTimer);
      for (const t of recheckTimers) clearTimeout(t);
      window.removeEventListener("wheel", onUserInteract, true);
      window.removeEventListener("pointerdown", onUserInteract, true);
      if (activeLocateCancel === cancel) activeLocateCancel = null;
    };
    activeLocateCancel = cancel;

    const tryLocate = () => {
      if (canceled) return;
      if (Date.now() > deadline) {
        cancel();
        return;
      }
      const cur = currentSessionId();
      if (cur && cur !== targetSid) {
        pollTimer = setTimeout(tryLocate, 110);
        return;
      }

      const fiberApi = findTranscriptFiberApi();
      const entryId = resolveEntryId(targetPrompt, fiberApi);
      const liveRow = findRowInLiveDom(targetPrompt, entryId);
      if (liveRow) {
        highlightAndAlignRow(liveRow, fiberApi);
        // Guard against Claude's post-switch auto-scroll-to-bottom without fighting user scroll.
        for (const delay of [340, 780]) {
          recheckTimers.push(setTimeout(() => {
            if (canceled) return;
            const latestFiber = findTranscriptFiberApi();
            const r = findRowInLiveDom(targetPrompt, resolveEntryId(targetPrompt, latestFiber));
            if (r) highlightAndAlignRow(r, latestFiber);
          }, delay));
        }
        recheckTimers.push(setTimeout(cancel, 1050));
        return;
      }

      if (!scrolledViaHandle && entryId && fiberApi?.handle?.scrollToEntry) {
        scrolledViaHandle = true;
        try {
          fiberApi.handle.releaseFollow?.();
          if (fiberApi.follow?.isPinned?.()) fiberApi.follow.setPinned(false);
          fiberApi.handle.scrollToEntry(entryId, { align: "start" });
        } catch {
          // ignore
        }
      }

      pollTimer = setTimeout(tryLocate, 130);
    };

    pollTimer = setTimeout(tryLocate, 120);
  }

  function navigateToSession(sid) {
    if (!sid) return;
    if (currentSessionId() === sid) return;

    // 1. Prefer clicking the live sidebar row if present (regular or scheduled routine row)
    const liveRow = sidebar.rows().find((r) => r.getAttribute("data-row-key") === `code:${sid}`)
      || document.querySelector(`[data-row-key="scheduled-task:${sid}"]`);
    if (liveRow) {
      const section = liveRow.closest("[data-group-section]");
      if (section && !sidebar.isOpen(section)) {
        section.querySelector("[data-group-toggle]")?.click();
      }
      const mainBtn = liveRow.querySelector("[data-row-main-button]") || liveRow;
      mainBtn.click();
      return;
    }

    // 2. Fallback for archived or off-screen sessions: SPA route navigation preserving active route prefix
    const prefixMatch = (location.pathname || "").match(/^\/(epitaxy|code)\//);
    const routePrefix = prefixMatch ? `/${prefixMatch[1]}` : "/code";
    const targetPath = `${routePrefix}/${encodeURIComponent(sid)}`;
    try {
      window.history.pushState(window.history.state, "", targetPath);
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    } catch {
      location.href = targetPath;
    }
    try {
      getLocalSessionsBridge()?.setFocusedSession?.(sid);
    } catch {
      // ignore
    }
  }

  function openResult(item, specificPrompt = null) {
    const promptToLocate = specificPrompt || item.userHits?.[0] || null;
    closeModal();
    navigateToSession(item.sessionId);
    if (promptToLocate) {
      scheduleLocatePrompt(item.sessionId, promptToLocate);
    }
  }

  // ---- Native ⌘K passthrough ----
  let bypassCmdKOnce = false;
  function openNativeCommandPalette() {
    closeModal();
    bypassCmdKOnce = true;
    setTimeout(() => {
      try {
        const nativeSearchBtn = document.querySelector(
          '[data-testid="sidebar-search-button"], [aria-label*="Search sessions"], [aria-label*="Search conversations"], [aria-label*="搜索"]'
        );
        if (nativeSearchBtn && !nativeSearchBtn.hasAttribute("data-ss-entry")) {
          nativeSearchBtn.click();
        } else {
          const ev = new KeyboardEvent("keydown", {
            key: "k",
            code: "KeyK",
            metaKey: true,
            bubbles: true,
            cancelable: true,
          });
          (document.activeElement || document.body || window).dispatchEvent(ev);
        }
      } finally {
        setTimeout(() => { bypassCmdKOnce = false; }, 120);
      }
    }, 30);
  }

  // ---- Modal state ----
  function loadInitialFilter(key, fallback, validSet) {
    if (!REMEMBER_FILTERS) return fallback;
    const saved = api.storage.get(key);
    if (validSet && validSet.has(saved)) return saved;
    if (!validSet && typeof saved === "boolean") return saved;
    return fallback;
  }

  let isOpen = false;
  let activeView = DEFAULT_VIEW; // "search" | "timeline"
  let scope = loadInitialFilter("scope", DEFAULT_SCOPE, new Set(SCOPES.map((s) => s.id)));
  let timeRange = normalizeTimeRangeId(
    REMEMBER_FILTERS ? api.storage.get("timeRange") : DEFAULT_TIME_RANGE,
    DEFAULT_TIME_RANGE
  );
  let scheduledMode = loadInitialFilter("scheduledMode", DEFAULT_SCHEDULED_MODE, new Set(SCHEDULED_MODES.map((m) => m.id)));
  let includeArchived = loadInitialFilter("includeArchived", DEFAULT_INCLUDE_ARCHIVED, null);
  let query = "";
  let isComposing = false;
  let selectedIdx = 0;
  let expandedSessions = new Set();

  function matchesScheduledMode(sess) {
    if (scheduledMode === "exclude") return !sess.isScheduled;
    if (scheduledMode === "only") return Boolean(sess.isScheduled);
    return true;
  }

  // Timeline state
  const TIMELINE_BATCH_SESSIONS = 80;
  const TIMELINE_PAGE_MESSAGES = 60;
  const SCHEDULED_SCAN_CAP = 60;
  let timelineProjectFilter = ""; // "" means all projects
  let timelineAllMessages = []; // flat reverse-chronological list of all loaded prompts within timeRange
  let timelineVisibleList = []; // after project & keyword filter, capped by timelineDisplayLimit
  let timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
  let timelineSessionsPool = []; // eligible sessions in current timeRange
  let timelineScannedCount = 0;
  let timelineCacheHits = 0;
  let timelineNeedsSort = false;
  let lastTimelineStats = {
    timeRange,
    scheduledMode,
    includeArchived,
    projectFilter: "",
    query: "",
    sinceMs: null,
    eligibleSessions: 0,
    scannedSessions: 0,
    cacheHits: 0,
    totalMessages: 0,
    filteredMessages: 0,
    elapsedMs: 0,
  };

  let searchSeq = 0;
  let debounceTimer = null;
  let renderRaf = 0;
  let currentResults = [];
  let statusText = "";
  let statusMeta = "";
  let isSearching = false;
  let lastSearchStats = {
    query: "",
    scope,
    timeRange,
    scheduledMode,
    includeArchived,
    sinceMs: null,
    workerCandidates: 0,
    scheduledScanned: 0,
    refinedCount: 0,
    cacheHits: 0,
    resultCount: 0,
    elapsedMs: 0,
  };

  // ---- Build modal DOM (mounted on document.body, React-safe) ----
  const rootEl = document.createElement("div");
  rootEl.setAttribute("data-ss-root", "");
  rootEl.hidden = true;

  const backdropEl = document.createElement("div");
  backdropEl.className = "ss-backdrop";
  backdropEl.addEventListener("click", () => closeModal());
  rootEl.appendChild(backdropEl);

  const modalEl = document.createElement("div");
  modalEl.className = "ss-modal";
  modalEl.setAttribute("role", "dialog");
  modalEl.setAttribute("aria-modal", "true");
  modalEl.setAttribute("aria-label", "增强搜索与消息历史");

  // Input row
  const inputRow = document.createElement("div");
  inputRow.className = "ss-input-row";

  const inputIco = document.createElement("span");
  inputIco.className = "ss-input-ico";
  inputIco.innerHTML = ICONS.search;

  const inputEl = document.createElement("input");
  inputEl.type = "text";
  inputEl.className = "ss-input";
  inputEl.placeholder = "搜索对话历史…（支持空格多关键词，输入 > 打开原生命令）";
  inputEl.autocomplete = "off";
  inputEl.spellcheck = false;

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "ss-clear-btn";
  clearBtn.title = "清空关键词";
  clearBtn.innerHTML = ICONS.close;
  clearBtn.hidden = true;
  clearBtn.addEventListener("click", () => {
    inputEl.value = "";
    query = "";
    clearBtn.hidden = true;
    inputEl.focus();
    triggerActiveView(true);
  });

  const viewTabs = document.createElement("div");
  viewTabs.className = "ss-view-tabs";
  const viewTabBtns = new Map();
  for (const v of VIEWS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ss-view-tab";
    b.innerHTML = (v.id === "timeline" ? `${ICONS.clock}` : `${ICONS.searchSm}`) + `<span>${v.label}</span>`;
    b.title = v.id === "search" ? "搜索模式 (⌘1)" : `消息历史时间线 (⌘2${TIMELINE_SHORTCUT_LABEL ? ` / ${TIMELINE_SHORTCUT_LABEL}` : ""})`;
    b.addEventListener("click", () => setView(v.id));
    viewTabs.appendChild(b);
    viewTabBtns.set(v.id, b);
  }

  const nativeBtn = document.createElement("button");
  nativeBtn.type = "button";
  nativeBtn.className = "ss-native-btn";
  nativeBtn.textContent = "原生 ⌘K";
  nativeBtn.title = "打开 Claude 原生命令面板（或按 ⇧⌘K）";
  nativeBtn.hidden = HIDE_NATIVE_SEARCH;
  nativeBtn.addEventListener("click", openNativeCommandPalette);

  inputRow.appendChild(inputIco);
  inputRow.appendChild(inputEl);
  inputRow.appendChild(clearBtn);
  inputRow.appendChild(viewTabs);
  inputRow.appendChild(nativeBtn);
  modalEl.appendChild(inputRow);

  // Filter strip
  const filterRow = document.createElement("div");
  filterRow.className = "ss-filters";

  const scopeSeg = document.createElement("div");
  scopeSeg.className = "ss-seg";
  const scopeBtns = new Map();
  for (const s of SCOPES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ss-seg-btn";
    b.textContent = s.label;
    b.addEventListener("click", () => setScope(s.id));
    scopeSeg.appendChild(b);
    scopeBtns.set(s.id, b);
  }
  filterRow.appendChild(scopeSeg);

  const rangeSeg = document.createElement("div");
  rangeSeg.className = "ss-seg";
  const rangeBtns = new Map();
  for (const r of TIME_RANGES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ss-seg-btn";
    b.textContent = r.label;
    b.addEventListener("click", () => setTimeRange(r.id));
    rangeSeg.appendChild(b);
    rangeBtns.set(r.id, b);
  }
  filterRow.appendChild(rangeSeg);

  const rightPills = document.createElement("div");
  rightPills.className = "ss-right-pills";

  const scheduledBtn = document.createElement("button");
  scheduledBtn.type = "button";
  scheduledBtn.className = "ss-toggle-pill";
  scheduledBtn.addEventListener("click", () => cycleScheduledMode());
  rightPills.appendChild(scheduledBtn);

  const archivedBtn = document.createElement("button");
  archivedBtn.type = "button";
  archivedBtn.className = "ss-toggle-pill";
  archivedBtn.innerHTML = `${ICONS.archive}<span>含归档</span>`;
  archivedBtn.addEventListener("click", () => {
    includeArchived = !includeArchived;
    if (REMEMBER_FILTERS) api.storage.set("includeArchived", includeArchived);
    syncFilterControls();
    triggerActiveView(true);
  });
  rightPills.appendChild(archivedBtn);
  filterRow.appendChild(rightPills);
  modalEl.appendChild(filterRow);

  // Timeline project filter strip (shown only in timeline view when >= 2 projects exist)
  const projBarEl = document.createElement("div");
  projBarEl.className = "ss-proj-bar";
  projBarEl.hidden = true;
  modalEl.appendChild(projBarEl);

  // Status bar
  const statusBar = document.createElement("div");
  statusBar.className = "ss-status-bar";
  const statusLeft = document.createElement("div");
  statusLeft.className = "ss-status-left";
  const spinnerEl = document.createElement("span");
  spinnerEl.className = "ss-spinner";
  spinnerEl.hidden = true;
  const statusTextEl = document.createElement("span");
  statusLeft.appendChild(spinnerEl);
  statusLeft.appendChild(statusTextEl);
  const statusMetaEl = document.createElement("span");
  statusMetaEl.className = "ss-status-meta";
  statusBar.appendChild(statusLeft);
  statusBar.appendChild(statusMetaEl);
  modalEl.appendChild(statusBar);

  // Command passthrough banner (for '>')
  const cmdBanner = document.createElement("div");
  cmdBanner.className = "ss-cmd-banner";
  cmdBanner.hidden = true;
  cmdBanner.innerHTML = `<span>按 <b>Enter</b> 打开 Claude 原生命令面板执行操作</span><span>${ICONS.arrow}</span>`;
  cmdBanner.addEventListener("click", openNativeCommandPalette);
  modalEl.appendChild(cmdBanner);

  // Results list
  const listEl = document.createElement("div");
  listEl.className = "ss-list";
  modalEl.appendChild(listEl);

  // Footer
  const footerEl = document.createElement("div");
  footerEl.className = "ss-footer";
  modalEl.appendChild(footerEl);

  rootEl.appendChild(modalEl);
  document.body.appendChild(rootEl);

  function updateFooterHints() {
    if (activeView === "timeline") {
      footerEl.innerHTML = `<div class="ss-hints">`
        + `<span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>`
        + `<span><kbd>↵</kbd> 跳转定位</span>`
        + `<span><kbd>⌘1</kbd><kbd>⌘2</kbd> 切视图</span>`
        + `<span><kbd>⌥1~6</kbd> 时间窗</span>`
        + `<span><kbd>⌥S</kbd> 定时任务</span>`
        + `<span><kbd>Esc</kbd> 关闭</span>`
        + `</div>`
        + `<span>Message History</span>`;
    } else {
      footerEl.innerHTML = `<div class="ss-hints">`
        + `<span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>`
        + `<span><kbd>↵</kbd> 打开${JUMP_TO_MATCHED ? "并定位" : ""}</span>`
        + `<span><kbd>Tab</kbd> 切范围</span>`
        + `<span><kbd>⌥1~6</kbd> 时间窗</span>`
        + `<span><kbd>⌥S</kbd> 定时任务</span>`
        + `<span><kbd>Esc</kbd> 关闭</span>`
        + `</div>`
        + `<span>Smart Search</span>`;
    }
  }

  function syncFilterControls() {
    for (const [id, btn] of viewTabBtns) {
      btn.setAttribute("data-active", id === activeView ? "1" : "0");
    }
    scopeSeg.style.display = activeView === "search" ? "" : "none";
    inputIco.innerHTML = activeView === "timeline" ? ICONS.clock : ICONS.search;
    inputEl.placeholder = activeView === "timeline"
      ? "在消息历史中即时过滤关键词、定时任务名、会话标题或项目…"
      : (HIDE_NATIVE_SEARCH
        ? "搜索对话与定时任务历史…（支持空格多关键词）"
        : "搜索对话与定时任务历史…（支持空格多关键词，输入 > 打开原生命令）");
    nativeBtn.hidden = HIDE_NATIVE_SEARCH;
    if (activeView !== "timeline") projBarEl.hidden = true;

    for (const [id, btn] of scopeBtns) {
      btn.setAttribute("data-active", id === scope ? "1" : "0");
    }
    for (const [id, btn] of rangeBtns) {
      btn.setAttribute("data-active", id === timeRange ? "1" : "0");
    }
    const schedMeta = SCHEDULED_MODES.find((m) => m.id === scheduledMode) || SCHEDULED_MODES[0];
    scheduledBtn.innerHTML = `${ICONS.scheduled}<span>${schedMeta.label}</span>`;
    scheduledBtn.setAttribute("data-active", scheduledMode === "include" ? "1" : "0");
    scheduledBtn.setAttribute("data-mode", scheduledMode);
    scheduledBtn.title = `定时任务过滤：${schedMeta.desc}（点击或按 ⌥S 切换：含定时 → 仅定时 → 不含定时）`;

    archivedBtn.setAttribute("data-active", includeArchived ? "1" : "0");
    updateFooterHints();
    updateSidebarEntry();
  }

  function setScheduledMode(nextMode) {
    if (!SCHEDULED_MODES.some((m) => m.id === nextMode) || scheduledMode === nextMode) return;
    scheduledMode = nextMode;
    if (REMEMBER_FILTERS) api.storage.set("scheduledMode", scheduledMode);
    timelineProjectFilter = "";
    timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
    syncFilterControls();
    triggerActiveView(true);
    inputEl.focus();
  }

  function cycleScheduledMode() {
    const idx = SCHEDULED_MODES.findIndex((m) => m.id === scheduledMode);
    const next = SCHEDULED_MODES[(idx + 1) % SCHEDULED_MODES.length];
    setScheduledMode(next.id);
  }

  function setView(nextView) {
    if (!VIEWS.some((v) => v.id === nextView) || activeView === nextView) return;
    activeView = nextView;
    selectedIdx = 0;
    timelineProjectFilter = "";
    timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
    syncFilterControls();
    triggerActiveView(true);
    inputEl.focus();
  }

  function setScope(nextScope) {
    if (scope === nextScope) return;
    scope = nextScope;
    if (REMEMBER_FILTERS) api.storage.set("scope", scope);
    syncFilterControls();
    if (activeView === "search") triggerSearch(true);
    inputEl.focus();
  }

  function setTimeRange(nextRange) {
    if (timeRange === nextRange) return;
    timeRange = nextRange;
    if (REMEMBER_FILTERS) api.storage.set("timeRange", timeRange);
    timelineProjectFilter = "";
    timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
    syncFilterControls();
    triggerActiveView(true);
    inputEl.focus();
  }

  function updateStatusBar() {
    spinnerEl.hidden = !isSearching;
    statusTextEl.textContent = statusText;
    statusMetaEl.textContent = statusMeta;
  }

  function renderActiveView() {
    if (activeView === "timeline") {
      sortTimelineMessages();
      renderTimeline();
    } else {
      renderResults();
    }
  }

  function scheduleRenderList() {
    if (renderRaf) return;
    renderRaf = requestAnimationFrame(() => {
      renderRaf = 0;
      renderActiveView();
    });
  }

  function renderResults() {
    updateStatusBar();
    const terms = tokenizeQuery(query);
    const now = Date.now();
    listEl.innerHTML = "";

    if (!currentResults.length) {
      const empty = document.createElement("div");
      empty.className = "ss-empty";
      const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || timeRange;
      const scopeLabel = SCOPES.find((s) => s.id === scope)?.label || scope;
      if (isSearching) {
        empty.innerHTML = `<div>正在${rangeLabel}内检索「${escapeHtml(query.trim())}」…</div>`
          + `<div class="ss-empty-sub">范围：${scopeLabel}</div>`;
      } else if (!query.trim()) {
        empty.innerHTML = `<div>${rangeLabel}内暂无对话记录</div>`
          + `<div class="ss-empty-sub">可扩大时间范围或勾选「含归档」</div>`;
      } else {
        empty.innerHTML = `<div>未在${rangeLabel}找到匹配「${escapeHtml(query.trim())}」的${scopeLabel}</div>`
          + `<div class="ss-empty-sub">可以放宽时间范围、切换到「全部消息」或包含已归档会话</div>`;
        const actions = document.createElement("div");
        actions.className = "ss-empty-actions";
        if (timeRange !== "all") {
          const nextR = nextLargerTimeRange(timeRange);
          const nextLbl = TIME_RANGES.find((r) => r.id === nextR)?.label || "全部";
          const b = document.createElement("button");
          b.type = "button";
          b.className = "ss-empty-btn";
          b.textContent = `扩大到${nextLbl}`;
          b.addEventListener("click", () => setTimeRange(nextR));
          actions.appendChild(b);
        }
        if (scope === "user-only") {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "ss-empty-btn";
          b.textContent = scheduledMode === "only" ? "改搜全部消息（含 AI 执行报告）" : "改搜全部消息";
          b.addEventListener("click", () => setScope("all"));
          actions.appendChild(b);
        }
        if (scheduledMode === "exclude") {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "ss-empty-btn";
          b.textContent = "包含定时任务";
          b.addEventListener("click", () => setScheduledMode("include"));
          actions.appendChild(b);
        }
        if (!includeArchived) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "ss-empty-btn";
          b.textContent = "包含已归档";
          b.addEventListener("click", () => {
            includeArchived = true;
            if (REMEMBER_FILTERS) api.storage.set("includeArchived", true);
            syncFilterControls();
            triggerSearch(true);
          });
          actions.appendChild(b);
        }
        if (actions.childNodes.length) empty.appendChild(actions);
      }
      listEl.appendChild(empty);
      return;
    }

    if (selectedIdx >= currentResults.length) selectedIdx = currentResults.length - 1;
    if (selectedIdx < 0) selectedIdx = 0;

    const frag = document.createDocumentFragment();
    currentResults.forEach((item, idx) => {
      const card = document.createElement("div");
      card.className = "ss-card";
      card.setAttribute("data-idx", String(idx));
      if (idx === selectedIdx) card.setAttribute("data-selected", "1");

      card.addEventListener("mouseenter", () => {
        if (selectedIdx === idx) return;
        const prev = listEl.querySelector('.ss-card[data-selected="1"]');
        if (prev) prev.removeAttribute("data-selected");
        selectedIdx = idx;
        card.setAttribute("data-selected", "1");
      });

      card.addEventListener("click", (e) => {
        if (e.target instanceof Element && e.target.closest(".ss-expand-btn, .ss-hit-row")) return;
        openResult(item, item.userHits?.[0] || null);
      });

      const head = document.createElement("div");
      head.className = "ss-card-head";

      const titleEl = document.createElement("div");
      titleEl.className = "ss-card-title";
      titleEl.innerHTML = highlightHtml(item.title, terms);
      titleEl.title = item.title;
      head.appendChild(titleEl);

      if (item.isScheduled) {
        const sched = document.createElement("span");
        sched.className = "ss-sched-tag";
        const schedName = item.scheduledTaskName || item.scheduledTaskId || "定时任务";
        sched.title = `定时任务：${schedName}`;
        sched.innerHTML = `${ICONS.scheduled}<span>${escapeHtml(schedName)}</span>`;
        head.appendChild(sched);
      }

      if (item.project) {
        const proj = document.createElement("span");
        proj.className = "ss-proj-pill";
        proj.style.setProperty("--ss-proj-color", item.projectColor || "#94A3B8");
        proj.innerHTML = `<span class="ss-proj-dot"></span><span>${escapeHtml(item.project)}</span>`;
        head.appendChild(proj);
      }

      if (item.isArchived) {
        const arch = document.createElement("span");
        arch.className = "ss-arch-tag";
        arch.textContent = "归档";
        head.appendChild(arch);
      }

      if (item.userHits && item.userHits.length > 0) {
        const badge = document.createElement("span");
        badge.className = "ss-hit-count";
        badge.innerHTML = `${ICONS.user}<span>${item.userHits.length} 条</span>`;
        head.appendChild(badge);
      }

      const relTime = formatRelativeTime(item.lastActivityAt, now);
      if (relTime) {
        const timeEl = document.createElement("span");
        timeEl.className = "ss-time";
        timeEl.textContent = relTime;
        head.appendChild(timeEl);
      }
      card.appendChild(head);

      // Render hits (multi-hit for user-only, or worker/scheduled snippet for all-messages)
      if (item.userHits && item.userHits.length > 0) {
        const hitsBox = document.createElement("div");
        hitsBox.className = "ss-hits";
        const isExpanded = expandedSessions.has(item.sessionId);
        const visibleHits = isExpanded ? item.userHits.slice(0, 8) : item.userHits.slice(0, 1);

        for (const hit of visibleHits) {
          const row = document.createElement("div");
          row.className = "ss-hit-row";
          row.title = JUMP_TO_MATCHED ? "点击打开会话并定位到该条消息" : "点击打开会话";
          row.addEventListener("click", (e) => {
            e.stopPropagation();
            openResult(item, hit);
          });

          const role = document.createElement("span");
          role.className = "ss-hit-role";
          if (hit.isScheduledTrigger) {
            role.setAttribute("data-kind", "scheduled");
            role.innerHTML = `${ICONS.scheduled}<span>定时触发</span>`;
          } else {
            role.innerHTML = `${ICONS.user}<span>#${hit.index}</span>`;
          }
          row.appendChild(role);

          const textEl = document.createElement("div");
          textEl.className = "ss-hit-text";
          textEl.innerHTML = highlightHtml(buildSnippet(hit.text, terms, 195), terms);
          row.appendChild(textEl);

          const tsText = formatPromptTime(hit.ts, now);
          if (tsText) {
            const tsEl = document.createElement("span");
            tsEl.className = "ss-hit-ts";
            tsEl.textContent = tsText;
            row.appendChild(tsEl);
          }
          hitsBox.appendChild(row);
        }

        if (item.userHits.length > 1) {
          const moreBtn = document.createElement("button");
          moreBtn.type = "button";
          moreBtn.className = "ss-expand-btn";
          const extra = item.userHits.length - 1;
          moreBtn.textContent = isExpanded
            ? "收起其余命中"
            : `展开其余 ${extra} 条命中${item.userHits.length > 8 ? "（最多显示 8 条）" : ""}`;
          moreBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (isExpanded) expandedSessions.delete(item.sessionId);
            else expandedSessions.add(item.sessionId);
            renderResults();
          });
          hitsBox.appendChild(moreBtn);
        }
        card.appendChild(hitsBox);
      } else if (item.snippet) {
        const hitsBox = document.createElement("div");
        hitsBox.className = "ss-hits";
        const row = document.createElement("div");
        row.className = "ss-hit-row";
        row.addEventListener("click", (e) => {
          e.stopPropagation();
          openResult(item, item.locatePrompt || null);
        });
        const role = document.createElement("span");
        role.className = "ss-hit-role";
        if (item.snippetKind === "trigger") {
          role.setAttribute("data-kind", "scheduled");
          role.innerHTML = `${ICONS.scheduled}<span>定时触发</span>`;
        } else if (item.snippetKind === "assistant") {
          role.setAttribute("data-kind", "any");
          role.textContent = item.isScheduled ? "定时报告" : "AI 回复";
        } else {
          role.setAttribute("data-kind", "any");
          role.textContent = "正文";
        }
        row.appendChild(role);

        const textEl = document.createElement("div");
        textEl.className = "ss-hit-text";
        textEl.innerHTML = highlightHtml(buildSnippet(item.snippet, terms, 195), terms);
        row.appendChild(textEl);
        hitsBox.appendChild(row);
        card.appendChild(hitsBox);
      } else if (item.matchKind === "title" && terms.length > 0) {
        const hitsBox = document.createElement("div");
        hitsBox.className = "ss-hits";
        const row = document.createElement("div");
        row.className = "ss-hit-row";
        row.addEventListener("click", (e) => {
          e.stopPropagation();
          openResult(item, null);
        });
        const role = document.createElement("span");
        role.className = "ss-hit-role";
        role.setAttribute("data-kind", "any");
        role.textContent = "标题";
        row.appendChild(role);

        const textEl = document.createElement("div");
        textEl.className = "ss-hit-text";
        const metaLine = [item.branch ? `分支 ${item.branch}` : "", item.cwd].filter(Boolean).join(" · ");
        textEl.innerHTML = metaLine ? highlightHtml(metaLine, terms) : "匹配会话标题或项目";
        row.appendChild(textEl);
        hitsBox.appendChild(row);
        card.appendChild(hitsBox);
      }

      frag.appendChild(card);
    });

    listEl.appendChild(frag);
    ensureSelectedVisible();
  }

  function ensureSelectedVisible() {
    const sel = listEl.querySelector('.ss-card[data-selected="1"], .ss-tl-card[data-selected="1"]');
    if (sel) sel.scrollIntoView({ block: "nearest" });
  }

  // ---- Cross-session Message History Timeline ----
  function dayKeyAndLabel(ts, now = Date.now()) {
    if (!ts) return { key: "unknown", label: "未知日期" };
    const d = new Date(ts);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const today = new Date(now);
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const msgDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((todayStart - msgDayStart) / 86_400_000);
    const dateStr = `${d.getMonth() + 1}月${d.getDate()}日`;
    if (diffDays === 0) return { key, label: `今天 · ${dateStr}` };
    if (diffDays === 1) return { key, label: `昨天 · ${dateStr}` };
    if (diffDays === 2) return { key, label: `前天 · ${dateStr}` };
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return { key, label: `${dateStr} ${weekdays[d.getDay()]}` };
  }

  function formatClockHm(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  async function copyTextToClipboard(text, btn) {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // fallback below
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch {
        ok = false;
      }
    }
    if (ok && btn && btn.isConnected) {
      btn.setAttribute("data-copied", "1");
      btn.innerHTML = `${ICONS.check}<span>已复制</span>`;
      setTimeout(() => {
        if (!btn.isConnected) return;
        btn.removeAttribute("data-copied");
        btn.innerHTML = `${ICONS.copy}<span>复制</span>`;
      }, 1500);
    }
  }

  function getFilteredTimelineMessages() {
    const terms = tokenizeQuery(query);
    return timelineAllMessages.filter((m) => {
      if (timelineProjectFilter && m.project !== timelineProjectFilter) return false;
      if (terms.length && !matchesTerms(m.searchHaystack, terms)) return false;
      return true;
    });
  }

  function renderTimelineProjectBar() {
    if (activeView !== "timeline" || !timelineAllMessages.length) {
      projBarEl.hidden = true;
      return;
    }
    const counts = new Map(); // project -> { count, color }
    for (const m of timelineAllMessages) {
      if (!m.project) continue;
      const cur = counts.get(m.project);
      if (cur) cur.count += 1;
      else counts.set(m.project, { count: 1, color: m.projectColor || "#94A3B8" });
    }
    if (counts.size < 2) {
      projBarEl.hidden = true;
      return;
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 12);
    projBarEl.innerHTML = "";
    projBarEl.hidden = false;

    const allChip = document.createElement("button");
    allChip.type = "button";
    allChip.className = "ss-proj-chip";
    allChip.setAttribute("data-active", timelineProjectFilter === "" ? "1" : "0");
    allChip.innerHTML = `<span>全部项目</span><span class="ss-proj-chip-cnt">${timelineAllMessages.length}</span>`;
    allChip.addEventListener("click", () => {
      timelineProjectFilter = "";
      selectedIdx = 0;
      timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
      renderTimeline();
      inputEl.focus();
    });
    projBarEl.appendChild(allChip);

    for (const [projName, info] of sorted) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "ss-proj-chip";
      chip.setAttribute("data-active", timelineProjectFilter === projName ? "1" : "0");
      chip.innerHTML = `<span class="ss-proj-dot" style="background:${escapeHtml(info.color)}"></span>`
        + `<span>${escapeHtml(projName)}</span>`
        + `<span class="ss-proj-chip-cnt">${info.count}</span>`;
      chip.addEventListener("click", () => {
        timelineProjectFilter = timelineProjectFilter === projName ? "" : projName;
        selectedIdx = 0;
        timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
        renderTimeline();
        inputEl.focus();
      });
      projBarEl.appendChild(chip);
    }
  }

  function renderTimeline() {
    updateStatusBar();
    renderTimelineProjectBar();
    const terms = tokenizeQuery(query);
    const now = Date.now();
    const filtered = getFilteredTimelineMessages();
    const visible = filtered.slice(0, timelineDisplayLimit);
    timelineVisibleList = visible;
    listEl.innerHTML = "";

    const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || timeRange;

    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "ss-empty";
      if (isSearching) {
        empty.innerHTML = `<div>正在汇总${rangeLabel}的用户消息历史…</div>`
          + `<div class="ss-empty-sub">已扫描 ${timelineScannedCount}/${timelineSessionsPool.length} 个会话</div>`;
      } else if (query.trim() || timelineProjectFilter) {
        empty.innerHTML = `<div>当前筛选下暂无匹配的历史消息</div>`
          + `<div class="ss-empty-sub">已加载 ${timelineAllMessages.length} 条用户消息，可清空筛选或扩大时间范围</div>`;
      } else {
        empty.innerHTML = `<div>${rangeLabel}内暂无用户消息记录</div>`
          + `<div class="ss-empty-sub">可扩大时间范围或勾选「含归档」</div>`;
        const actions = document.createElement("div");
        actions.className = "ss-empty-actions";
        if (timeRange !== "all") {
          const nextR = nextLargerTimeRange(timeRange);
          const nextLbl = TIME_RANGES.find((r) => r.id === nextR)?.label || "全部";
          const b = document.createElement("button");
          b.type = "button";
          b.className = "ss-empty-btn";
          b.textContent = `查看${nextLbl}`;
          b.addEventListener("click", () => setTimeRange(nextR));
          actions.appendChild(b);
        }
        if (actions.childNodes.length) empty.appendChild(actions);
      }
      listEl.appendChild(empty);
      return;
    }

    if (selectedIdx >= visible.length) selectedIdx = visible.length - 1;
    if (selectedIdx < 0) selectedIdx = 0;

    // Count messages per day across full filtered set for accurate day headers
    const dayCounts = new Map();
    for (const m of filtered) {
      const { key } = dayKeyAndLabel(m.msgTs, now);
      dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
    }

    const frag = document.createDocumentFragment();
    let lastDayKey = "";

    visible.forEach((item, idx) => {
      const day = dayKeyAndLabel(item.msgTs, now);
      if (day.key !== lastDayKey) {
        lastDayKey = day.key;
        const head = document.createElement("div");
        head.className = "ss-day-head";
        head.innerHTML = `<span>${escapeHtml(day.label)}</span>`
          + `<span class="ss-day-cnt">${dayCounts.get(day.key) || 0} 条</span>`;
        frag.appendChild(head);
      }

      const card = document.createElement("div");
      card.className = "ss-tl-card";
      card.setAttribute("data-idx", String(idx));
      if (idx === selectedIdx) card.setAttribute("data-selected", "1");

      card.addEventListener("mouseenter", () => {
        if (selectedIdx === idx) return;
        const prev = listEl.querySelector('.ss-tl-card[data-selected="1"]');
        if (prev) prev.removeAttribute("data-selected");
        selectedIdx = idx;
        card.setAttribute("data-selected", "1");
      });

      card.addEventListener("click", (e) => {
        if (e.target instanceof Element && e.target.closest(".ss-copy-btn")) return;
        openResult({ sessionId: item.sessionId }, item.prompt);
      });

      const meta = document.createElement("div");
      meta.className = "ss-tl-meta";

      const clockEl = document.createElement("span");
      clockEl.className = "ss-tl-clock";
      clockEl.textContent = formatClockHm(item.msgTs) || formatRelativeTime(item.msgTs, now);
      meta.appendChild(clockEl);

      if (item.isScheduled || item.prompt?.isScheduledTrigger) {
        const sched = document.createElement("span");
        sched.className = "ss-sched-tag";
        const schedName = item.scheduledTaskName || item.prompt?.taskName || item.scheduledTaskId || "定时任务";
        sched.title = item.prompt?.isScheduledTrigger ? `定时任务自动触发：${schedName}` : `定时任务会话：${schedName}`;
        sched.innerHTML = `${ICONS.scheduled}<span>${escapeHtml(schedName)}</span>`;
        meta.appendChild(sched);
      }

      if (item.project) {
        const proj = document.createElement("span");
        proj.className = "ss-proj-pill";
        proj.style.setProperty("--ss-proj-color", item.projectColor || "#94A3B8");
        proj.innerHTML = `<span class="ss-proj-dot"></span><span>${escapeHtml(item.project)}</span>`;
        meta.appendChild(proj);
      }

      const sessEl = document.createElement("span");
      sessEl.className = "ss-tl-session";
      sessEl.innerHTML = highlightHtml(item.sessionTitle, terms);
      sessEl.title = `${item.sessionTitle}（第 #${item.prompt.index} 条提问）`;
      meta.appendChild(sessEl);

      if (item.isArchived) {
        const arch = document.createElement("span");
        arch.className = "ss-arch-tag";
        arch.textContent = "归档";
        meta.appendChild(arch);
      }

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "ss-copy-btn";
      copyBtn.title = "复制这条用户消息";
      copyBtn.innerHTML = `${ICONS.copy}<span>复制</span>`;
      copyBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void copyTextToClipboard(item.text, copyBtn);
      });
      meta.appendChild(copyBtn);
      card.appendChild(meta);

      const body = document.createElement("div");
      body.className = "ss-tl-body";
      const preview = terms.length
        ? buildSnippet(item.text, terms, 260)
        : (item.text.length > 260 ? `${item.text.slice(0, 260)}…` : item.text);
      body.innerHTML = highlightHtml(preview, terms);
      card.appendChild(body);

      frag.appendChild(card);
    });

    if (filtered.length > visible.length) {
      const moreMsgBtn = document.createElement("button");
      moreMsgBtn.type = "button";
      moreMsgBtn.className = "ss-load-more";
      moreMsgBtn.textContent = `展开更多消息（还有 ${filtered.length - visible.length} 条）`;
      moreMsgBtn.addEventListener("click", () => {
        timelineDisplayLimit += TIMELINE_PAGE_MESSAGES;
        renderTimeline();
      });
      frag.appendChild(moreMsgBtn);
    }

    const unscannedSessions = timelineSessionsPool.length - timelineScannedCount;
    if (!isSearching && unscannedSessions > 0) {
      const moreSessBtn = document.createElement("button");
      moreSessBtn.type = "button";
      moreSessBtn.className = "ss-load-more";
      const nextBatch = Math.min(TIMELINE_BATCH_SESSIONS, unscannedSessions);
      moreSessBtn.textContent = `继续扫描更早的 ${nextBatch} 个会话（还有 ${unscannedSessions} 个未扫）`;
      moreSessBtn.addEventListener("click", () => {
        void loadMoreTimelineSessions();
      });
      frag.appendChild(moreSessBtn);
    }

    listEl.appendChild(frag);
    ensureSelectedVisible();
  }

  function sortTimelineMessages() {
    if (!timelineNeedsSort) return;
    timelineNeedsSort = false;
    timelineAllMessages.sort((a, b) => {
      if (b.msgTs !== a.msgTs) return b.msgTs - a.msgTs;
      if (b.sessionLastActivityAt !== a.sessionLastActivityAt) return b.sessionLastActivityAt - a.sessionLastActivityAt;
      return (b.prompt.index || 0) - (a.prompt.index || 0);
    });
  }

  function appendSessionTimelineMessages(sess, data, includeScheduledTriggers, sinceMs) {
    const prompts = getPromptsFromEntry(data, includeScheduledTriggers && sess.isScheduled);
    const resolvedTaskName = sess.scheduledTaskName || data.detectedTaskName || sess.scheduledTaskId || "";
    let added = 0;
    for (const p of prompts) {
      const msgTs = p.ts || sess.lastActivityAt || 0;
      if (sinceMs !== undefined && msgTs && msgTs < sinceMs) continue;
      timelineAllMessages.push({
        sessionId: sess.sessionId,
        sessionTitle: sess.title,
        project: sess.project,
        projectColor: sess.projectColor,
        isArchived: sess.isArchived,
        isScheduled: sess.isScheduled,
        isScheduledTrigger: Boolean(p.isScheduledTrigger),
        scheduledTaskId: sess.scheduledTaskId,
        scheduledTaskName: resolvedTaskName,
        sessionLastActivityAt: sess.lastActivityAt,
        msgTs,
        text: p.text,
        prompt: p,
        searchHaystack: `${p.text} ${sess.title} ${resolvedTaskName} ${sess.project} ${sess.branch}`.toLowerCase(),
      });
      added += 1;
    }
    if (added > 0) timelineNeedsSort = true;
    return added;
  }

  async function scanTimelineRange(seq, startIdx, endIdx, sinceMs, t0) {
    const CONCURRENCY = 4;
    const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || timeRange;
    const includeScheduledTriggers = scheduledMode !== "exclude";

    const flush = (done = false) => {
      if (seq !== searchSeq) return;
      if (done) {
        sortTimelineMessages();
        const filteredCount = getFilteredTimelineMessages().length;
        const elapsed = Math.round(performance.now() - t0);
        const deltaScanned = timelineScannedCount - timelineCacheHits;
        isSearching = false;
        const unscanned = timelineSessionsPool.length - timelineScannedCount;
        statusText = `${rangeLabel}共 ${filteredCount} 条用户消息`
          + (query.trim() || timelineProjectFilter ? `（总计 ${timelineAllMessages.length} 条）` : "")
          + ` · 已扫 ${timelineScannedCount}/${timelineSessionsPool.length} 会话`
          + (unscanned > 0 ? "（可继续加载更早）" : "");
        statusMeta = deltaScanned === 0 && timelineCacheHits > 0
          ? `${elapsed}ms · 全量复用 ${timelineCacheHits}`
          : `${elapsed}ms · 复用 ${timelineCacheHits} / 增量 ${deltaScanned}`;
        lastTimelineStats = {
          timeRange,
          scheduledMode,
          includeArchived,
          projectFilter: timelineProjectFilter,
          query: query.trim(),
          sinceMs: sinceMs ?? null,
          eligibleSessions: timelineSessionsPool.length,
          scannedSessions: timelineScannedCount,
          cacheHits: timelineCacheHits,
          reusedSessions: timelineCacheHits,
          deltaScanned,
          totalMessages: timelineAllMessages.length,
          filteredMessages: filteredCount,
          elapsedMs: elapsed,
        };
        renderTimeline();
      } else {
        const deltaDone = timelineScannedCount - timelineCacheHits;
        const deltaTotal = endIdx - timelineCacheHits;
        statusText = timelineCacheHits > 0
          ? `已复用 ${timelineCacheHits} 会话，正在增量扫描 ${deltaDone}/${Math.max(1, deltaTotal)}…`
          : `正在汇总${rangeLabel}消息历史 ${timelineScannedCount}/${endIdx} 会话 · 已收集 ${timelineAllMessages.length} 条…`;
        statusMeta = `已收集 ${timelineAllMessages.length} 条`;
        scheduleRenderList();
      }
    };

    // Pass 1 (synchronous): immediately consume all sessions already warm in promptCache
    // so shrinking/expanding windows shows reused messages at 0ms with 0 IPC.
    const uncachedSessions = [];
    for (let i = startIdx; i < endIdx; i++) {
      const sess = timelineSessionsPool[i];
      const cached = promptCache.get(sess.sessionId);
      if (cached && cached.lastActivityAt === sess.lastActivityAt) {
        touchPromptCache(sess.sessionId, cached);
        timelineScannedCount += 1;
        timelineCacheHits += 1;
        appendSessionTimelineMessages(sess, cached, includeScheduledTriggers, sinceMs);
      } else {
        uncachedSessions.push(sess);
      }
    }

    if (!uncachedSessions.length) {
      flush(true);
      return;
    }

    // Show already-cached messages immediately before starting async delta IPC
    if (timelineAllMessages.length > 0) {
      sortTimelineMessages();
      statusText = `已复用 ${timelineCacheHits} 会话，正在增量扫描 ${uncachedSessions.length} 个未缓存会话…`;
      statusMeta = `已收集 ${timelineAllMessages.length} 条`;
      renderTimeline();
    }

    // Pass 2 (async 4-way concurrent): fetch ONLY uncached delta sessions
    let cursor = 0;
    const runWorker = async () => {
      while (cursor < uncachedSessions.length) {
        if (seq !== searchSeq) return;
        const sess = uncachedSessions[cursor++];
        const { data, fromCache } = await loadSessionTranscriptData(sess.sessionId, sess.lastActivityAt);
        if (seq !== searchSeq) return;
        timelineScannedCount += 1;
        if (fromCache) timelineCacheHits += 1;
        appendSessionTimelineMessages(sess, data, includeScheduledTriggers, sinceMs);
        flush(false);
      }
    };

    const workers = [];
    for (let i = 0; i < Math.min(CONCURRENCY, uncachedSessions.length); i++) {
      workers.push(runWorker());
    }
    await Promise.all(workers);
    if (seq !== searchSeq) return;
    flush(true);
  }

  async function executeTimeline() {
    const seq = ++searchSeq;
    const t0 = performance.now();
    const now = Date.now();
    const sinceMs = computeSinceMs(timeRange, now);
    const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || timeRange;

    const hadPreviousMessages = timelineAllMessages.length > 0;
    isSearching = true;
    if (!hadPreviousMessages) {
      statusText = `正在读取${rangeLabel}内的会话列表…`;
      statusMeta = "消息历史";
      renderTimeline();
    } else {
      statusText = `正在切换至${rangeLabel}…`;
      updateStatusBar();
    }

    const allSessions = await refreshSessionIndex(false, includeArchived);
    if (seq !== searchSeq) return;

    timelineAllMessages = [];
    timelineVisibleList = [];
    timelineNeedsSort = false;
    timelineScannedCount = 0;
    timelineCacheHits = 0;
    timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
    selectedIdx = 0;

    timelineSessionsPool = allSessions.filter((s) => {
      if (!includeArchived && s.isArchived) return false;
      if (!matchesScheduledMode(s)) return false;
      if (sinceMs !== undefined && s.lastActivityAt && s.lastActivityAt < sinceMs) return false;
      if (sinceMs !== undefined && !s.lastActivityAt) return false;
      return true;
    });

    if (!timelineSessionsPool.length) {
      isSearching = false;
      statusText = `${rangeLabel}内暂无对话记录`;
      statusMeta = `${Math.round(performance.now() - t0)}ms`;
      lastTimelineStats = {
        timeRange,
        scheduledMode,
        includeArchived,
        projectFilter: timelineProjectFilter,
        query: query.trim(),
        sinceMs: sinceMs ?? null,
        eligibleSessions: 0,
        scannedSessions: 0,
        cacheHits: 0,
        reusedSessions: 0,
        deltaScanned: 0,
        totalMessages: 0,
        filteredMessages: 0,
        elapsedMs: Math.round(performance.now() - t0),
      };
      renderTimeline();
      return;
    }

    const initialEnd = Math.min(timelineSessionsPool.length, TIMELINE_BATCH_SESSIONS);
    await scanTimelineRange(seq, 0, initialEnd, sinceMs, t0);
  }

  async function loadMoreTimelineSessions() {
    if (isSearching || timelineScannedCount >= timelineSessionsPool.length) return;
    const seq = ++searchSeq;
    const t0 = performance.now();
    const sinceMs = computeSinceMs(timeRange, Date.now());
    const startIdx = timelineScannedCount;
    const endIdx = Math.min(timelineSessionsPool.length, startIdx + TIMELINE_BATCH_SESSIONS);
    isSearching = true;
    updateStatusBar();
    await scanTimelineRange(seq, startIdx, endIdx, sinceMs, t0);
  }

  function triggerActiveView(immediate = false) {
    if (activeView === "timeline") {
      cmdBanner.hidden = true;
      if (immediate) {
        void executeTimeline();
      } else {
        // Filtering loaded timeline messages is 0ms in-memory
        selectedIdx = 0;
        timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
        const filtered = getFilteredTimelineMessages();
        const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || timeRange;
        statusText = `${rangeLabel}共 ${filtered.length} 条用户消息`
          + (query.trim() || timelineProjectFilter ? `（总计 ${timelineAllMessages.length} 条）` : "")
          + ` · 已扫 ${timelineScannedCount}/${timelineSessionsPool.length} 会话`;
        renderTimeline();
      }
      return;
    }
    triggerSearch(immediate);
  }

  // ---- Core 3-tier search execution ----
  function triggerSearch(immediate = false) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    const trimmed = query.trim();
    cmdBanner.hidden = !trimmed.startsWith(">");
    if (immediate || !trimmed || scope === "title-only") {
      void executeSearch(trimmed);
    } else {
      // Run Tier 0 immediately for title-only / empty preview, debounce backend worker IPC
      void executeSearch(trimmed, true);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void executeSearch(trimmed, false);
      }, 240);
    }
  }

  async function executeSearch(trimmed, tier0Only = false) {
    const seq = ++searchSeq;
    const t0 = performance.now();
    const now = Date.now();
    const sinceMs = computeSinceMs(timeRange, now);
    const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || timeRange;
    const scopeLabel = SCOPES.find((s) => s.id === scope)?.label || scope;
    const terms = tokenizeQuery(trimmed);

    const allSessions = await refreshSessionIndex(false, includeArchived);
    if (seq !== searchSeq) return;

    const inScopeSessions = allSessions.filter((s) => {
      if (!includeArchived && s.isArchived) return false;
      if (!matchesScheduledMode(s)) return false;
      if (sinceMs !== undefined && s.lastActivityAt && s.lastActivityAt < sinceMs) return false;
      if (sinceMs !== undefined && !s.lastActivityAt) return false;
      return true;
    });
    const scheduledInScope = scheduledMode === "exclude"
      ? []
      : inScopeSessions.filter((s) => s.isScheduled).slice(0, SCHEDULED_SCAN_CAP);
    const includeScheduledTriggers = scheduledMode !== "exclude";

    // Empty query: show recent sessions inside current time window
    if (!trimmed) {
      isSearching = false;
      selectedIdx = 0;
      currentResults = inScopeSessions.slice(0, MAX_RESULTS).map((s) => ({
        ...s,
        matchKind: "recent",
        snippet: "",
        userHits: [],
      }));
      const schedLbl = scheduledMode === "only" ? "定时任务" : "最近对话";
      statusText = `${rangeLabel}${schedLbl}（共 ${inScopeSessions.length} 个会话）`;
      statusMeta = `${scopeLabel} · 已缓存 ${promptCache.size}`;
      lastSearchStats = {
        query: "",
        scope,
        timeRange,
        scheduledMode,
        includeArchived,
        sinceMs: sinceMs ?? null,
        workerCandidates: 0,
        scheduledScanned: 0,
        refinedCount: 0,
        cacheHits: 0,
        resultCount: currentResults.length,
        elapsedMs: Math.round(performance.now() - t0),
      };
      renderResults();
      return;
    }

    // Tier 0: instant title/taskName/project/branch match
    const titleMatches = inScopeSessions
      .filter((s) => matchesTerms(s.searchHaystack, terms))
      .slice(0, MAX_RESULTS);

    if (scope === "title-only") {
      isSearching = false;
      selectedIdx = 0;
      currentResults = titleMatches.map((s) => ({
        ...s,
        matchKind: "title",
        snippet: "",
        userHits: [],
      }));
      statusText = `标题匹配 ${currentResults.length} 个会话（${rangeLabel}共 ${inScopeSessions.length} 个）`;
      statusMeta = `${Math.round(performance.now() - t0)}ms`;
      lastSearchStats = {
        query: trimmed,
        scope,
        timeRange,
        scheduledMode,
        includeArchived,
        sinceMs: sinceMs ?? null,
        workerCandidates: 0,
        scheduledScanned: 0,
        refinedCount: 0,
        cacheHits: 0,
        resultCount: currentResults.length,
        elapsedMs: Math.round(performance.now() - t0),
      };
      renderResults();
      return;
    }

    // Native worker requires >= 2 chars; handle 1-char queries cleanly using cached transcripts + titles
    if (trimmed.length < 2) {
      isSearching = false;
      selectedIdx = 0;
      if (scope === "user-only") {
        const cachedHits = [];
        for (const s of inScopeSessions) {
          const cached = promptCache.get(s.sessionId);
          if (!cached) continue;
          const prompts = getPromptsFromEntry(cached, includeScheduledTriggers && s.isScheduled);
          const hits = prompts.filter((p) => matchesTerms(p.text, terms)).reverse();
          if (hits.length) {
            cachedHits.push({ ...s, matchKind: "user", snippet: "", userHits: hits });
            if (cachedHits.length >= MAX_RESULTS) break;
          }
        }
        currentResults = cachedHits;
        statusText = "输入至少 2 个字符检索完整对话正文（当前仅显示已缓存命中）";
      } else {
        currentResults = titleMatches.map((s) => ({ ...s, matchKind: "title", snippet: "", userHits: [] }));
        statusText = "输入至少 2 个字符检索对话正文（当前显示标题匹配）";
      }
      statusMeta = `${currentResults.length} 条`;
      renderResults();
      return;
    }

    // Immediate visual feedback during debounce
    if (tier0Only) {
      isSearching = true;
      selectedIdx = 0;
      if (scope === "all") {
        currentResults = titleMatches.map((s) => ({ ...s, matchKind: "title", snippet: "", userHits: [] }));
      } else {
        // Show already-cached user-only hits instantly while waiting for debounce
        const instantCached = [];
        for (const s of inScopeSessions) {
          const cached = promptCache.get(s.sessionId);
          if (!cached || cached.lastActivityAt !== s.lastActivityAt) continue;
          const prompts = getPromptsFromEntry(cached, includeScheduledTriggers && s.isScheduled);
          const hits = prompts.filter((p) => matchesTerms(p.text, terms)).reverse();
          if (hits.length) {
            instantCached.push({ ...s, matchKind: "user", snippet: "", userHits: hits });
            if (instantCached.length >= MAX_RESULTS) break;
          }
        }
        currentResults = instantCached;
      }
      statusText = `正在${rangeLabel}内检索${scopeLabel}…`;
      statusMeta = `${inScopeSessions.length} 会话候选`;
      renderResults();
      return;
    }

    // Tier 1: Incremental cross-window search with per-session coverage cache.
    // - Shrinking / revisited window: 0 searchSessions IPC, ~1ms.
    // - Small expansion (e.g. 2d -> 3d, <= 24 uncached delta sessions): direct delta transcript scan, 0 searchSessions IPC.
    // - Cold or large expansion (e.g. cold 3d -> 7d): native worker with sinceMs pushdown + zero-flicker reuse of covered hits.
    const ls = getLocalSessionsBridge();
    const lowerQuery = trimmed.toLowerCase();
    const normalInScope = scheduledMode === "only"
      ? []
      : inScopeSessions.filter((s) => !s.isScheduled);
    const inScopeById = new Map(inScopeSessions.map((s) => [s.sessionId, s]));
    const wc = scheduledMode !== "only" ? getOrCreateWorkerCache(lowerQuery, includeArchived) : null;
    const evalCache = getOrCreateQueryEvalCache(lowerQuery, scope, includeScheduledTriggers);

    let reusedSessions = 0;
    let deltaScanned = 0;
    let workerBypassed = false;
    let reuseMode = "none";

    const buildProvisionalHits = () => {
      if (scope === "user-only") {
        const prov = [];
        for (const s of inScopeSessions) {
          const ev = evalCache.bySid.get(s.sessionId);
          if (ev && ev.lastActivityAt === s.lastActivityAt && ev.hitObj) {
            prov.push(ev.hitObj);
          }
        }
        prov.sort((a, b) => (b.userHits[0]?.ts || b.lastActivityAt || 0) - (a.userHits[0]?.ts || a.lastActivityAt || 0));
        return prov.slice(0, MAX_RESULTS);
      }
      const provMap = new Map();
      for (const s of titleMatches) {
        provMap.set(s.sessionId, { ...s, matchKind: "title", snippet: "", snippetKind: "", userHits: [] });
      }
      if (wc) {
        for (const [sid, h] of wc.hitsBySid.entries()) {
          const meta = inScopeById.get(sid);
          if (!meta) continue;
          const existing = provMap.get(sid);
          if (existing) {
            existing.snippet = h.snippet;
            existing.snippetKind = h.snippetKind || "worker";
            existing.locatePrompt = h.locatePrompt || null;
            existing.matchKind = "both";
          } else {
            provMap.set(sid, {
              ...meta,
              matchKind: "content",
              snippet: h.snippet,
              snippetKind: h.snippetKind || "worker",
              locatePrompt: h.locatePrompt || null,
              userHits: [],
            });
          }
        }
      }
      for (const s of scheduledInScope) {
        const ev = evalCache.bySid.get(s.sessionId);
        if (ev && ev.lastActivityAt === s.lastActivityAt && ev.hitObj && !provMap.has(s.sessionId)) {
          provMap.set(s.sessionId, ev.hitObj);
        }
      }
      return [...provMap.values()]
        .sort((a, b) => {
          const scoreA = a.matchKind === "both" ? 2 : (a.matchKind === "title" ? 1 : 0);
          const scoreB = b.matchKind === "both" ? 2 : (b.matchKind === "title" ? 1 : 0);
          if (scoreA !== scoreB) return scoreB - scoreA;
          return (b.lastActivityAt || 0) - (a.lastActivityAt || 0);
        })
        .slice(0, MAX_RESULTS);
    };

    if (scheduledMode === "only") {
      workerBypassed = true;
      reuseMode = "scheduled-only";
      isSearching = true;
      statusText = `正在扫描${rangeLabel}内的 ${scheduledInScope.length} 个定时任务…`;
      statusMeta = scopeLabel;
      updateStatusBar();
    } else if (wc) {
      let coveredNormalCount = 0;
      let memoryCoveredCount = 0;
      const remainingUncovered = [];

      for (const s of normalInScope) {
        if (wc.coveredBySid.get(s.sessionId) === s.lastActivityAt) {
          coveredNormalCount += 1;
          continue;
        }
        const cached = promptCache.get(s.sessionId);
        if (cached && cached.lastActivityAt === s.lastActivityAt) {
          touchPromptCache(s.sessionId, cached);
          const matched = matchTranscriptDataForAll(cached, terms, false);
          if (matched) {
            wc.hitsBySid.set(s.sessionId, {
              snippet: matched.snippet,
              snippetKind: matched.snippetKind,
              locatePrompt: matched.locatePrompt,
              lastActivityAt: s.lastActivityAt,
            });
          } else {
            wc.hitsBySid.delete(s.sessionId);
          }
          wc.coveredBySid.set(s.sessionId, s.lastActivityAt);
          memoryCoveredCount += 1;
        } else {
          remainingUncovered.push(s);
        }
      }

      reusedSessions = coveredNormalCount + memoryCoveredCount;

      if (remainingUncovered.length === 0) {
        workerBypassed = true;
        reuseMode = "full-cache";
      } else if (reusedSessions > 0 && remainingUncovered.length <= DELTA_DIRECT_SCAN_MAX) {
        // Delta-band direct scan (e.g. 2d -> 3d): avoid re-reading entire window on disk!
        workerBypassed = true;
        reuseMode = "delta-direct";
        deltaScanned = remainingUncovered.length;
        isSearching = true;
        const prov = buildProvisionalHits();
        if (prov.length > 0) currentResults = prov;
        statusText = `已复用 ${reusedSessions} 个会话，正在增量扫描 ${remainingUncovered.length} 个会话…`;
        statusMeta = scopeLabel;
        renderResults();

        let dCursor = 0;
        let dDone = 0;
        const CONCURRENCY = 4;
        const runDeltaWorker = async () => {
          while (dCursor < remainingUncovered.length) {
            if (seq !== searchSeq) return;
            const sess = remainingUncovered[dCursor++];
            const { data } = await loadSessionTranscriptData(sess.sessionId, sess.lastActivityAt);
            if (seq !== searchSeq) return;
            const matched = matchTranscriptDataForAll(data, terms, false);
            if (matched) {
              wc.hitsBySid.set(sess.sessionId, {
                snippet: matched.snippet,
                snippetKind: matched.snippetKind,
                locatePrompt: matched.locatePrompt,
                lastActivityAt: sess.lastActivityAt,
              });
            } else {
              wc.hitsBySid.delete(sess.sessionId);
            }
            wc.coveredBySid.set(sess.sessionId, sess.lastActivityAt);
            if (scope === "user-only") {
              const prompts = getPromptsFromEntry(data, false);
              const matchedPrompts = prompts.filter((p) => matchesTerms(p.text, terms)).reverse();
              const hitObj = matchedPrompts.length > 0
                ? { ...sess, matchKind: "user", snippet: "", userHits: matchedPrompts }
                : null;
              evalCache.bySid.set(sess.sessionId, { lastActivityAt: sess.lastActivityAt, hitObj });
            }
            dDone += 1;
            statusText = `已复用 ${reusedSessions} 个会话，增量扫描 ${dDone}/${remainingUncovered.length}…`;
            updateStatusBar();
          }
        };
        const dWorkers = [];
        for (let i = 0; i < Math.min(CONCURRENCY, remainingUncovered.length); i++) {
          dWorkers.push(runDeltaWorker());
        }
        await Promise.all(dWorkers);
        if (seq !== searchSeq) return;
      } else {
        workerBypassed = false;
        reuseMode = reusedSessions > 0 ? "partial-reuse" : "none";
        deltaScanned = remainingUncovered.length;
        isSearching = true;
        if (reusedSessions > 0) {
          const prov = buildProvisionalHits();
          if (prov.length > 0) currentResults = prov;
          statusText = `已复用 ${reusedSessions} 个会话，正在扩展扫描 ${rangeLabel}（新增 ${remainingUncovered.length} 个）…`;
          statusMeta = scopeLabel;
          renderResults();
        } else {
          statusText = `正在扫描${rangeLabel}内的 ${inScopeSessions.length} 个会话…`;
          statusMeta = scopeLabel;
          updateStatusBar();
        }

        const searchOpts = {
          limit: scope === "user-only" ? 150 : Math.max(MAX_RESULTS * 2, 80),
          maxSessions: Math.min(350, Math.max(200, normalInScope.length + 20)),
          includeArchived,
        };
        if (sinceMs !== undefined) searchOpts.sinceMs = sinceMs;

        let workerHits = [];
        if (ls?.searchSessions) {
          try {
            const raw = await ls.searchSessions(trimmed, searchOpts);
            if (Array.isArray(raw)) workerHits = raw;
          } catch {
            workerHits = [];
          }
        }
        if (seq !== searchSeq) return;

        const returnedIds = new Set();
        for (const h of workerHits) {
          if (!h || !h.sessionId) continue;
          returnedIds.add(h.sessionId);
          const meta = sessionsById.get(h.sessionId);
          const ts = meta?.lastActivityAt || parseEpochMs(h.lastActivityAt);
          wc.hitsBySid.set(h.sessionId, {
            snippet: h.snippet || "",
            snippetKind: "worker",
            locatePrompt: null,
            lastActivityAt: ts,
          });
        }

        const isExhaustive = workerHits.length < searchOpts.limit && normalInScope.length < searchOpts.maxSessions;
        if (isExhaustive) {
          for (const s of normalInScope) {
            wc.coveredBySid.set(s.sessionId, s.lastActivityAt);
            if (!returnedIds.has(s.sessionId)) {
              wc.hitsBySid.delete(s.sessionId);
            }
          }
        } else {
          for (const sid of returnedIds) {
            const meta = sessionsById.get(sid);
            if (meta && !meta.isScheduled) wc.coveredBySid.set(sid, meta.lastActivityAt);
          }
        }
      }
    }

    // Collect worker/delta hits strictly within active time window, archive toggle & scheduledMode
    const filteredWorkerHits = [];
    const seenWorkerIds = new Set();
    if (wc && scheduledMode !== "only") {
      for (const [sid, h] of wc.hitsBySid.entries()) {
        if (!sid || seenWorkerIds.has(sid)) continue;
        const meta = sessionsById.get(sid) || {
          sessionId: sid,
          title: "未命名会话",
          cwd: "",
          branch: "",
          project: "",
          projectColor: "#94A3B8",
          lastActivityAt: h.lastActivityAt || 0,
          isArchived: false,
          isScheduled: false,
          scheduledTaskId: "",
          scheduledTaskName: "",
        };
        const ts = meta.lastActivityAt || h.lastActivityAt || 0;
        if (!includeArchived && meta.isArchived) continue;
        if (!matchesScheduledMode(meta)) continue;
        if (sinceMs !== undefined && ts && ts < sinceMs) continue;
        if (sinceMs !== undefined && !ts) continue;
        seenWorkerIds.add(sid);
        filteredWorkerHits.push({
          ...meta,
          lastActivityAt: ts,
          snippet: h.snippet || "",
          snippetKind: h.snippetKind || "worker",
          locatePrompt: h.locatePrompt || null,
        });
      }
    }

    // Mode: ALL MESSAGES (user + assistant + scheduled-task transcripts bypassed by main process)
    if (scope === "all") {
      const merged = new Map();
      for (const s of titleMatches) {
        merged.set(s.sessionId, { ...s, matchKind: "title", snippet: "", snippetKind: "", userHits: [] });
      }
      for (const h of filteredWorkerHits) {
        const existing = merged.get(h.sessionId);
        if (existing) {
          existing.snippet = h.snippet;
          existing.snippetKind = h.snippetKind || "worker";
          existing.locatePrompt = h.locatePrompt || null;
          existing.matchKind = "both";
        } else {
          merged.set(h.sessionId, { ...h, matchKind: "content", userHits: [] });
        }
      }

      const mergeScheduledHit = (sess, matched) => {
        if (!matched) return;
        const taskName = sess.scheduledTaskName || matched.detectedTaskName || sess.scheduledTaskId || "";
        const existing = merged.get(sess.sessionId);
        if (existing) {
          existing.snippet = matched.snippet;
          existing.snippetKind = matched.snippetKind;
          existing.locatePrompt = matched.locatePrompt || null;
          if (taskName) existing.scheduledTaskName = taskName;
          existing.matchKind = "both";
        } else {
          merged.set(sess.sessionId, {
            ...sess,
            scheduledTaskName: taskName,
            matchKind: "content",
            snippet: matched.snippet,
            snippetKind: matched.snippetKind,
            locatePrompt: matched.locatePrompt || null,
            userHits: [],
          });
        }
      };

      // Supplement scheduled-task sessions: Pass 1 synchronous cache reuse, Pass 2 async delta
      const scheduledToScan = scheduledInScope.filter((s) => !seenWorkerIds.has(s.sessionId));
      const uncachedScheduled = [];
      let scheduledScanned = 0;
      let cacheHits = 0;

      for (const sess of scheduledToScan) {
        const prevEval = evalCache.bySid.get(sess.sessionId);
        if (prevEval && prevEval.lastActivityAt === sess.lastActivityAt) {
          scheduledScanned += 1;
          cacheHits += 1;
          reusedSessions += 1;
          if (prevEval.hitObj) mergeScheduledHit(sess, prevEval.hitObj);
          continue;
        }
        const cached = promptCache.get(sess.sessionId);
        if (cached && cached.lastActivityAt === sess.lastActivityAt) {
          touchPromptCache(sess.sessionId, cached);
          const matched = matchTranscriptDataForAll(cached, terms, true);
          evalCache.bySid.set(sess.sessionId, { lastActivityAt: sess.lastActivityAt, hitObj: matched });
          scheduledScanned += 1;
          cacheHits += 1;
          reusedSessions += 1;
          if (matched) mergeScheduledHit(sess, matched);
          continue;
        }
        uncachedScheduled.push(sess);
      }

      const buildSortedAllList = () => [...merged.values()]
        .sort((a, b) => {
          const scoreA = a.matchKind === "both" ? 2 : (a.matchKind === "title" ? 1 : 0);
          const scoreB = b.matchKind === "both" ? 2 : (b.matchKind === "title" ? 1 : 0);
          if (scoreA !== scoreB) return scoreB - scoreA;
          return (b.lastActivityAt || 0) - (a.lastActivityAt || 0);
        })
        .slice(0, MAX_RESULTS);

      if (uncachedScheduled.length > 0) {
        currentResults = buildSortedAllList();
        statusText = `正在补扫 ${uncachedScheduled.length} 个定时任务正文…`;
        statusMeta = `全部消息`;
        scheduleRenderList();

        let sCursor = 0;
        const CONCURRENCY = 4;
        const runSchedWorker = async () => {
          while (sCursor < uncachedScheduled.length) {
            if (seq !== searchSeq) return;
            const sess = uncachedScheduled[sCursor++];
            const { data, fromCache } = await loadSessionTranscriptData(sess.sessionId, sess.lastActivityAt);
            if (seq !== searchSeq) return;
            scheduledScanned += 1;
            deltaScanned += 1;
            if (fromCache) cacheHits += 1;

            const matched = matchTranscriptDataForAll(data, terms, true);
            evalCache.bySid.set(sess.sessionId, { lastActivityAt: sess.lastActivityAt, hitObj: matched });
            if (matched) mergeScheduledHit(sess, matched);

            currentResults = buildSortedAllList();
            statusText = `正在补扫定时任务 ${scheduledScanned}/${scheduledToScan.length} · 已命中 ${merged.size} 个会话…`;
            scheduleRenderList();
          }
        };
        const workers = [];
        for (let i = 0; i < Math.min(CONCURRENCY, uncachedScheduled.length); i++) {
          workers.push(runSchedWorker());
        }
        await Promise.all(workers);
        if (seq !== searchSeq) return;
      }

      const list = buildSortedAllList();
      isSearching = false;
      selectedIdx = 0;
      currentResults = list;
      const elapsed = Math.round(performance.now() - t0);
      const schedNote = scheduledScanned > 0 ? ` · 含定时 ${scheduledScanned}` : "";
      statusText = `共命中 ${list.length} 个会话（${rangeLabel} · 全部消息${schedNote}）`;
      if (reuseMode === "full-cache" && uncachedScheduled.length === 0) {
        statusMeta = `${elapsed}ms · 命中缓存复用`;
      } else if (reuseMode === "delta-direct") {
        statusMeta = `${elapsed}ms · 复用 ${reusedSessions} / 增量 ${deltaScanned}`;
      } else if (scheduledScanned > 0) {
        statusMeta = `${elapsed}ms · 缓存 ${cacheHits}/${scheduledScanned}`;
      } else {
        statusMeta = `${elapsed}ms · 后端 sinceMs`;
      }
      lastSearchStats = {
        query: trimmed,
        scope,
        timeRange,
        scheduledMode,
        includeArchived,
        sinceMs: sinceMs ?? null,
        workerCandidates: filteredWorkerHits.length,
        scheduledScanned,
        refinedCount: scheduledScanned,
        cacheHits,
        reusedSessions,
        deltaScanned,
        workerBypassed,
        reuseMode,
        resultCount: list.length,
        elapsedMs: elapsed,
      };
      renderResults();
      return;
    }

    // Tier 2: USER-ONLY refinement — Pass 1 synchronous reuse (evalCache + promptCache), Pass 2 async delta
    const candidateMap = new Map();
    for (const h of filteredWorkerHits) candidateMap.set(h.sessionId, h);
    for (const s of titleMatches) {
      if (!candidateMap.has(s.sessionId)) candidateMap.set(s.sessionId, s);
    }
    for (const s of scheduledInScope) {
      if (!candidateMap.has(s.sessionId)) candidateMap.set(s.sessionId, s);
    }
    const candidates = [...candidateMap.values()].sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0));

    if (!candidates.length) {
      isSearching = false;
      selectedIdx = 0;
      currentResults = [];
      const elapsed = Math.round(performance.now() - t0);
      statusText = `${rangeLabel}未命中包含「${trimmed}」的用户消息`;
      statusMeta = workerBypassed ? `${elapsed}ms · 复用缓存` : `${elapsed}ms`;
      lastSearchStats = {
        query: trimmed,
        scope,
        timeRange,
        scheduledMode,
        includeArchived,
        sinceMs: sinceMs ?? null,
        workerCandidates: 0,
        scheduledScanned: 0,
        refinedCount: 0,
        cacheHits: 0,
        reusedSessions,
        deltaScanned,
        workerBypassed,
        reuseMode,
        resultCount: 0,
        elapsedMs: elapsed,
      };
      renderResults();
      return;
    }

    const totalCandidates = candidates.length;
    const confirmed = [];
    const uncachedCandidates = [];
    let refinedCount = 0;
    let scheduledScanned = 0;
    let cacheHits = 0;
    let evalReusedCount = 0;

    // Pass 1 (synchronous): reuse already-evaluated sessions and warm promptCache entries
    for (const cand of candidates) {
      const prevEval = evalCache.bySid.get(cand.sessionId);
      if (prevEval && prevEval.lastActivityAt === cand.lastActivityAt) {
        refinedCount += 1;
        cacheHits += 1;
        evalReusedCount += 1;
        if (cand.isScheduled) scheduledScanned += 1;
        if (prevEval.hitObj) confirmed.push(prevEval.hitObj);
        continue;
      }
      const cached = promptCache.get(cand.sessionId);
      if (cached && cached.lastActivityAt === cand.lastActivityAt) {
        touchPromptCache(cand.sessionId, cached);
        refinedCount += 1;
        cacheHits += 1;
        if (cand.isScheduled) scheduledScanned += 1;
        const prompts = getPromptsFromEntry(cached, includeScheduledTriggers && cand.isScheduled);
        const matchedPrompts = prompts.filter((p) => matchesTerms(p.text, terms)).reverse();
        const hitObj = matchedPrompts.length > 0
          ? {
            ...cand,
            scheduledTaskName: cand.scheduledTaskName || cached.detectedTaskName || cand.scheduledTaskId || "",
            matchKind: "user",
            snippet: "",
            userHits: matchedPrompts,
          }
          : null;
        evalCache.bySid.set(cand.sessionId, { lastActivityAt: cand.lastActivityAt, hitObj });
        if (hitObj) confirmed.push(hitObj);
        continue;
      }
      uncachedCandidates.push(cand);
    }

    const sortConfirmed = () => {
      confirmed.sort((a, b) => {
        const tsA = a.userHits[0]?.ts || a.lastActivityAt || 0;
        const tsB = b.userHits[0]?.ts || b.lastActivityAt || 0;
        return tsB - tsA;
      });
      currentResults = confirmed.slice(0, MAX_RESULTS);
    };

    const flushProgress = (done = false) => {
      if (seq !== searchSeq) return;
      sortConfirmed();
      const elapsed = Math.round(performance.now() - t0);
      if (done) {
        isSearching = false;
        const totalMsgHits = confirmed.reduce((acc, it) => acc + it.userHits.length, 0);
        statusText = `命中 ${confirmed.length} 个会话 / ${totalMsgHits} 条消息（已过滤 ${totalCandidates - confirmed.length} 个仅 AI 回复命中）`;
        if (workerBypassed && uncachedCandidates.length === 0 && deltaScanned === 0) {
          statusMeta = `${elapsed}ms · 全量复用 ${Math.max(reusedSessions, cacheHits)}`;
        } else if (reuseMode === "delta-direct") {
          statusMeta = `${elapsed}ms · 复用 ${reusedSessions} / 增量 ${deltaScanned}`;
        } else {
          statusMeta = `${elapsed}ms · 缓存 ${cacheHits}/${totalCandidates}`;
        }
        lastSearchStats = {
          query: trimmed,
          scope,
          timeRange,
          scheduledMode,
          includeArchived,
          sinceMs: sinceMs ?? null,
          workerCandidates: totalCandidates,
          scheduledScanned,
          refinedCount,
          cacheHits,
          reusedSessions: Math.max(reusedSessions, evalReusedCount),
          deltaScanned: deltaScanned + uncachedCandidates.length,
          workerBypassed,
          reuseMode,
          resultCount: currentResults.length,
          elapsedMs: elapsed,
        };
        renderResults();
      } else {
        statusText = `正在精筛用户消息 ${refinedCount}/${totalCandidates} · 已命中 ${confirmed.length} 个会话…`;
        statusMeta = `已过滤 AI 回复与工具噪音`;
        scheduleRenderList();
      }
    };

    if (!uncachedCandidates.length) {
      flushProgress(true);
      return;
    }

    // Show already-confirmed cached hits immediately while fetching uncached candidates
    if (confirmed.length > 0) {
      sortConfirmed();
      statusText = `已复用 ${cacheHits} 会话，正在增量精筛 ${uncachedCandidates.length} 个会话…`;
      statusMeta = `已命中 ${confirmed.length} 个会话`;
      renderResults();
    }

    let cursor = 0;
    const CONCURRENCY = 4;
    const runWorker = async () => {
      while (cursor < uncachedCandidates.length) {
        if (seq !== searchSeq) return;
        const cand = uncachedCandidates[cursor++];
        const { data, fromCache } = await loadSessionTranscriptData(cand.sessionId, cand.lastActivityAt);
        if (seq !== searchSeq) return;
        refinedCount += 1;
        if (cand.isScheduled) scheduledScanned += 1;
        if (fromCache) cacheHits += 1;

        const prompts = getPromptsFromEntry(data, includeScheduledTriggers && cand.isScheduled);
        const matchedPrompts = prompts.filter((p) => matchesTerms(p.text, terms)).reverse();
        const hitObj = matchedPrompts.length > 0
          ? {
            ...cand,
            scheduledTaskName: cand.scheduledTaskName || data.detectedTaskName || cand.scheduledTaskId || "",
            matchKind: "user",
            snippet: "",
            userHits: matchedPrompts,
          }
          : null;
        evalCache.bySid.set(cand.sessionId, { lastActivityAt: cand.lastActivityAt, hitObj });
        if (hitObj) confirmed.push(hitObj);
        flushProgress(false);
      }
    };

    const workers = [];
    for (let i = 0; i < Math.min(CONCURRENCY, uncachedCandidates.length); i++) {
      workers.push(runWorker());
    }
    await Promise.all(workers);
    if (seq !== searchSeq) return;
    flushProgress(true);
  }

  // ---- Open / Close modal ----
  function openModal(initialQuery = null, targetView = null) {
    if (!REMEMBER_FILTERS) {
      scope = DEFAULT_SCOPE;
      timeRange = DEFAULT_TIME_RANGE;
      scheduledMode = DEFAULT_SCHEDULED_MODE;
      includeArchived = DEFAULT_INCLUDE_ARCHIVED;
    }
    if (targetView && VIEWS.some((v) => v.id === targetView)) {
      activeView = targetView;
    } else if (!isOpen) {
      activeView = DEFAULT_VIEW;
    }
    isOpen = true;
    rootEl.setAttribute("data-theme", detectDarkMode() ? "dark" : "light");
    rootEl.hidden = false;
    expandedSessions.clear();
    timelineProjectFilter = "";
    timelineDisplayLimit = TIMELINE_PAGE_MESSAGES;
    syncFilterControls();

    if (typeof initialQuery === "string") {
      query = initialQuery;
      inputEl.value = initialQuery;
    }
    clearBtn.hidden = !inputEl.value;
    selectedIdx = 0;

    requestAnimationFrame(() => {
      inputEl.focus();
      inputEl.select();
    });
    triggerActiveView(true);
  }

  function closeModal() {
    if (!isOpen) return;
    isOpen = false;
    rootEl.hidden = true;
    searchSeq += 1;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (renderRaf) {
      cancelAnimationFrame(renderRaf);
      renderRaf = 0;
    }
    isSearching = false;
    updateSidebarEntry();
  }

  function toggleModal(targetView = null) {
    if (isOpen) {
      if (targetView && activeView !== targetView) {
        setView(targetView);
      } else {
        closeModal();
      }
    } else {
      openModal(null, targetView);
    }
  }

  // ---- Input event handlers (IME-safe) ----
  inputEl.addEventListener("compositionstart", () => { isComposing = true; });
  inputEl.addEventListener("compositionend", () => {
    isComposing = false;
    query = inputEl.value;
    clearBtn.hidden = !query;
    triggerActiveView(false);
  });
  inputEl.addEventListener("input", () => {
    query = inputEl.value;
    clearBtn.hidden = !query;
    if (!isComposing) triggerActiveView(false);
  });

  // ---- Hide native sidebar default search entries (React-safe: attribute + CSS only) ----
  const NATIVE_SEARCH_LABELS = new Set([
    "search", "search sessions", "search conversations", "search or start a session",
    "搜索", "搜索会话", "搜索对话", "搜索或开始会话",
  ]);

  function promoteToNativeSearchContainer(el) {
    if (!el) return el;
    // Promote inner <button data-row-main-button data-action="search"> up to its outer row box
    // (Fj: <ul data-look><li data-row class="sb-row-lines">) so full row height & flex gap collapse.
    const rowBox = el.closest("[data-row], .sb-row-lines");
    let target = el;
    if (
      rowBox
      && !rowBox.hasAttribute("data-row-key")
      && !rowBox.querySelector("[data-ss-entry]")
    ) {
      target = rowBox;
    }
    // Walk up single-child dedicated shells (ul[data-look], .min-w-0.flex-1, [data-tab-section])
    for (let hop = 0; hop < 3; hop++) {
      const parent = target.parentElement;
      if (!parent || parent.children.length !== 1) break;
      if (parent.matches(".dframe-sidebar, .dframe-sidebar-body, .dframe-nav-scroll, aside, nav")) break;
      const cls = typeof parent.className === "string" ? parent.className : "";
      const isRowShell = (parent.tagName === "UL" && parent.hasAttribute("data-look"))
        || parent.hasAttribute("data-tab-section")
        || cls.includes("min-w-0");
      if (!isRowShell) break;
      target = parent;
    }
    return target;
  }

  function findNativeSidebarSearchElements() {
    const found = new Set();
    const roots = document.querySelectorAll(".dframe-sidebar, aside");
    for (const root of roots) {
      if (!root) continue;
      for (const el of root.querySelectorAll(
        '[data-action="search"], [data-testid="sidebar-search-button"], [data-nav-item="search"]'
      )) {
        if (!el.closest("[data-ss-entry], [data-ss-root]")) {
          found.add(promoteToNativeSearchContainer(el));
        }
      }
      for (const el of root.querySelectorAll('button, [role="button"], a')) {
        if (el.closest("[data-ss-entry], [data-ss-root], [data-row-key^=\"code:\"], [data-row-key^=\"scheduled-task:\"]")) {
          continue;
        }
        const keyShortcuts = (el.getAttribute("aria-keyshortcuts") || "").toLowerCase();
        if (keyShortcuts && /\b(meta|control)\+(shift\+)?k\b/.test(keyShortcuts)) {
          found.add(promoteToNativeSearchContainer(el));
          continue;
        }
        const ariaLabel = (el.getAttribute("aria-label") || "").trim().toLowerCase();
        if (ariaLabel && NATIVE_SEARCH_LABELS.has(ariaLabel)) {
          found.add(promoteToNativeSearchContainer(el));
        }
      }
    }
    return [...found];
  }

  function syncHiddenNativeSearchEntries() {
    if (!HIDE_NATIVE_SEARCH) {
      document.documentElement.removeAttribute("data-ss-hide-native-search");
      for (const el of document.querySelectorAll("[data-ss-hidden-native]")) {
        el.removeAttribute("data-ss-hidden-native");
      }
      return 0;
    }
    document.documentElement.setAttribute("data-ss-hide-native-search", "1");
    const targets = findNativeSidebarSearchElements();
    for (const el of targets) {
      if (el.getAttribute("data-ss-hidden-native") !== "1") {
        el.setAttribute("data-ss-hidden-native", "1");
      }
    }
    return targets.length;
  }

  // ---- Sidebar entry button ----
  let entryEl = null;
  let lastEntrySig = "";

  function updateSidebarEntry() {
    syncHiddenNativeSearchEntries();
    if (!SHOW_SIDEBAR_ENTRY) {
      if (entryEl) {
        entryEl.remove();
        entryEl = null;
      }
      return;
    }
    const navScroll = document.querySelector(".dframe-nav-scroll");
    const host = navScroll?.parentElement ?? sidebar.sections()[0]?.parentElement ?? null;
    if (!host) return;

    if (!entryEl || !entryEl.isConnected) {
      entryEl = document.createElement("div");
      entryEl.setAttribute("role", "button");
      entryEl.setAttribute("tabindex", "0");
      entryEl.setAttribute("data-ss-entry", "");
      entryEl.addEventListener("click", (e) => {
        if (e.target instanceof Element && e.target.closest(".ss-e-hist")) {
          e.stopPropagation();
          toggleModal("timeline");
          return;
        }
        toggleModal("search");
      });
      if (navScroll && navScroll.parentElement === host) {
        host.insertBefore(entryEl, navScroll);
      } else {
        host.prepend(entryEl);
      }
    }

    const scopeShort = SCOPES.find((s) => s.id === scope)?.short || "";
    const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || "";
    const sig = `${isOpen ? 1 : 0}:${activeView}:${scopeShort}:${rangeLabel}:${ENTRY_SHORTCUT_LABEL}`;
    if (sig === lastEntrySig && entryEl.childNodes.length > 0) return;
    lastEntrySig = sig;

    entryEl.setAttribute("data-open", isOpen ? "1" : "0");
    entryEl.title = `增强搜索（当前：${scopeShort} · ${rangeLabel}）`;
    entryEl.innerHTML = `<span class="ss-e-ico">${ICONS.searchSm}</span>`
      + `<span class="ss-e-title">增强搜索</span>`
      + `<span class="ss-e-hist" data-active="${isOpen && activeView === "timeline" ? "1" : "0"}" title="打开跨会话消息历史时间线${TIMELINE_SHORTCUT_LABEL ? ` (${TIMELINE_SHORTCUT_LABEL})` : ""}">${ICONS.clock}<span>历史</span></span>`
      + (ENTRY_SHORTCUT_LABEL ? `<span class="ss-e-kbd">${escapeHtml(ENTRY_SHORTCUT_LABEL)}</span>` : "");
  }

  // ---- Global keyboard shortcuts ----
  function matchesCombo(e, spec) {
    return Boolean(
      spec && spec.kind === "combo"
      && e.code === spec.code
      && e.metaKey === spec.meta
      && e.ctrlKey === spec.ctrl
      && e.altKey === spec.alt
      && e.shiftKey === spec.shift
    );
  }

  let lastSoloTapAt = 0;
  let soloDownCode = null;
  let soloCanceled = false;
  let soloTargetView = null;

  function onKeyDown(e) {
    if (e.isComposing || isComposing) return;

    // 1. Inside open modal: full keyboard navigation
    if (isOpen) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeModal();
        return;
      }
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "Digit1") {
        e.preventDefault();
        e.stopPropagation();
        setView("search");
        return;
      }
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.code === "Digit2") {
        e.preventDefault();
        e.stopPropagation();
        setView("timeline");
        return;
      }
      const activeList = activeView === "timeline" ? timelineVisibleList : currentResults;
      if (e.key === "ArrowDown" || (e.ctrlKey && e.code === "KeyN")) {
        if (activeList.length) {
          e.preventDefault();
          e.stopPropagation();
          if (activeView === "timeline" && selectedIdx === activeList.length - 1) {
            const totalFiltered = getFilteredTimelineMessages().length;
            if (totalFiltered > timelineDisplayLimit) {
              timelineDisplayLimit += TIMELINE_PAGE_MESSAGES;
              selectedIdx += 1;
              renderTimeline();
              return;
            }
          }
          selectedIdx = (selectedIdx + 1) % activeList.length;
          renderActiveView();
        }
        return;
      }
      if (e.key === "ArrowUp" || (e.ctrlKey && e.code === "KeyP")) {
        if (activeList.length) {
          e.preventDefault();
          e.stopPropagation();
          selectedIdx = (selectedIdx - 1 + activeList.length) % activeList.length;
          renderActiveView();
        }
        return;
      }
      if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        if (activeView === "search") {
          const curIdx = SCOPES.findIndex((s) => s.id === scope);
          const nextIdx = (curIdx + (e.shiftKey ? SCOPES.length - 1 : 1)) % SCOPES.length;
          setScope(SCOPES[nextIdx].id);
        } else {
          setView("search");
        }
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === "KeyS") {
        e.preventDefault();
        e.stopPropagation();
        cycleScheduledMode();
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[1-6]$/.test(e.code)) {
        const idx = Number(e.code.slice(5)) - 1;
        if (TIME_RANGES[idx]) {
          e.preventDefault();
          e.stopPropagation();
          setTimeRange(TIME_RANGES[idx].id);
          return;
        }
      }
      if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        if (!HIDE_NATIVE_SEARCH && activeView === "search" && query.trim().startsWith(">")) {
          openNativeCommandPalette();
          return;
        }
        if (activeView === "timeline") {
          const tlItem = timelineVisibleList[selectedIdx];
          if (tlItem) openResult({ sessionId: tlItem.sessionId }, tlItem.prompt);
        } else {
          const item = currentResults[selectedIdx];
          if (item) openResult(item, item.userHits?.[0] || item.locatePrompt || null);
        }
        return;
      }
      if (e.metaKey && e.shiftKey && e.code === "KeyK") {
        e.preventDefault();
        e.stopPropagation();
        if (HIDE_NATIVE_SEARCH) closeModal();
        else openNativeCommandPalette();
        return;
      }
    }

    // 2. Native ⌘K (and ⇧⌘K search_palette) takeover
    if ((OVERRIDE_CMD_K || HIDE_NATIVE_SEARCH) && !bypassCmdKOnce && e.metaKey && !e.ctrlKey && !e.altKey && e.code === "KeyK") {
      if (e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (HIDE_NATIVE_SEARCH) toggleModal(DEFAULT_VIEW);
        else openNativeCommandPalette();
        return;
      }
      if (OVERRIDE_CMD_K) {
        e.preventDefault();
        e.stopPropagation();
        toggleModal(DEFAULT_VIEW);
        return;
      }
    }

    // 3. Dedicated timeline shortcut (e.g. Alt+KeyH)
    if (matchesCombo(e, PARSED_TIMELINE_SHORTCUT)) {
      e.preventDefault();
      e.stopPropagation();
      toggleModal("timeline");
      return;
    }

    // 4. Dedicated search shortcut (e.g. Alt+KeyK)
    if (matchesCombo(e, PARSED_SHORTCUT)) {
      e.preventDefault();
      e.stopPropagation();
      toggleModal(DEFAULT_VIEW);
      return;
    }

    // 5. Solo/Double modifier shortcuts
    const soloPairs = [
      [PARSED_SHORTCUT, DEFAULT_VIEW],
      [PARSED_TIMELINE_SHORTCUT, "timeline"],
    ];
    for (const [spec, view] of soloPairs) {
      if (spec && spec.kind !== "combo" && e.code === spec.code && !e.repeat) {
        soloDownCode = e.code;
        soloCanceled = false;
        soloTargetView = view;
        return;
      }
    }
    if (soloDownCode) soloCanceled = true;
  }

  function onKeyUp(e) {
    if (!soloDownCode) return;
    if (e.code === soloDownCode && !soloCanceled) {
      const spec = soloTargetView === "timeline" ? PARSED_TIMELINE_SHORTCUT : PARSED_SHORTCUT;
      const now = Date.now();
      if (spec?.kind === "solo-mod") {
        toggleModal(soloTargetView);
      } else if (spec?.kind === "double-mod") {
        if (now - lastSoloTapAt < 380) {
          lastSoloTapAt = 0;
          toggleModal(soloTargetView);
        } else {
          lastSoloTapAt = now;
        }
      }
    }
    if (e.code === soloDownCode) {
      soloDownCode = null;
      soloCanceled = false;
      soloTargetView = null;
    }
  }

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);

  // ---- Diagnostics hook for DevTools & automated verification ----
  window.__cdmSmartSearchDebug = {
    open: (q = "") => openModal(q, "search"),
    openTimeline: (q = "") => openModal(q, "timeline"),
    close: () => closeModal(),
    setView: (v) => setView(v),
    setScope: (s) => setScope(s),
    setTimeRange: (r) => setTimeRange(r),
    setScheduledMode: (m) => setScheduledMode(m),
    async runProbe(q, opts = {}) {
      activeView = "search";
      if (opts.scope && SCOPES.some((s) => s.id === opts.scope)) scope = opts.scope;
      if (opts.timeRange && TIME_RANGES.some((r) => r.id === opts.timeRange)) timeRange = opts.timeRange;
      if (opts.scheduledMode && SCHEDULED_MODES.some((m) => m.id === opts.scheduledMode)) scheduledMode = opts.scheduledMode;
      if (typeof opts.includeArchived === "boolean") includeArchived = opts.includeArchived;
      query = q;
      inputEl.value = q;
      await executeSearch(String(q || "").trim(), false);
      return {
        stats: { ...lastSearchStats },
        topResults: currentResults.slice(0, 5).map((r) => ({
          sessionId: r.sessionId,
          title: r.title,
          project: r.project,
          isScheduled: Boolean(r.isScheduled),
          scheduledTaskName: r.scheduledTaskName || "",
          matchKind: r.matchKind,
          snippetKind: r.snippetKind || "",
          lastActivityAt: r.lastActivityAt,
          userHitCount: r.userHits?.length || 0,
          firstUserHit: r.userHits?.[0]?.text?.slice(0, 80) || "",
          snippet: r.snippet?.slice(0, 80) || "",
        })),
      };
    },
    async runTimelineProbe(opts = {}) {
      activeView = "timeline";
      if (opts.timeRange && TIME_RANGES.some((r) => r.id === opts.timeRange)) timeRange = opts.timeRange;
      if (opts.scheduledMode && SCHEDULED_MODES.some((m) => m.id === opts.scheduledMode)) scheduledMode = opts.scheduledMode;
      if (typeof opts.includeArchived === "boolean") includeArchived = opts.includeArchived;
      timelineProjectFilter = typeof opts.project === "string" ? opts.project : "";
      query = typeof opts.query === "string" ? opts.query : "";
      inputEl.value = query;
      await executeTimeline();
      const filtered = getFilteredTimelineMessages();
      return {
        stats: { ...lastTimelineStats },
        topMessages: filtered.slice(0, 6).map((m) => ({
          sessionId: m.sessionId,
          sessionTitle: m.sessionTitle,
          project: m.project,
          isScheduled: Boolean(m.isScheduled),
          isScheduledTrigger: Boolean(m.isScheduledTrigger),
          scheduledTaskName: m.scheduledTaskName || "",
          msgTs: m.msgTs,
          day: dayKeyAndLabel(m.msgTs).label,
          text: m.text.slice(0, 80),
        })),
      };
    },
    state: () => ({
      isOpen,
      activeView,
      scope,
      timeRange,
      scheduledMode,
      includeArchived,
      timelineProjectFilter,
      overrideCmdK: OVERRIDE_CMD_K,
      hideNativeSearch: HIDE_NATIVE_SEARCH,
      hiddenNativeSearchCount: HIDE_NATIVE_SEARCH ? findNativeSidebarSearchElements().length : 0,
      hasSidebarEntry: Boolean(entryEl && entryEl.isConnected),
      cachedSessions: promptCache.size,
      workerCacheEntries: workerSearchCache.size,
      queryEvalCacheEntries: queryEvalCache.size,
      indexedSessions: sessionsList.length,
      scheduledSessions: sessionsList.filter((s) => s.isScheduled).length,
      lastSearchStats: { ...lastSearchStats },
      lastTimelineStats: { ...lastTimelineStats },
    }),
  };

  syncFilterControls();
  updateSidebarEntry();
  api.watch(updateSidebarEntry);

  api.onCleanup(() => {
    closeModal();
    clearHighlight();
    if (activeLocateCancel) activeLocateCancel();
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    if (entryEl) entryEl.remove();
    rootEl.remove();
    document.documentElement.removeAttribute("data-ss-hide-native-search");
    for (const el of document.querySelectorAll("[data-ss-hidden-native]")) {
      el.removeAttribute("data-ss-hidden-native");
    }
    promptCache.clear();
    workerSearchCache.clear();
    queryEvalCache.clear();
    if (window.__cdmSmartSearchDebug) delete window.__cdmSmartSearchDebug;
  });
}
