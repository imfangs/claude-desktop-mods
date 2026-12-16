// Recent Sessions: Codex-style flat chronologically sorted recent-activity view inside Claude Desktop.
// Adds an alarm-clock entry button above .dframe-nav-scroll; clicking toggles a flat list of recent
// sessions sorted by real React Fiber activity timestamps (lastActivityAt / lastWorkAtMs / updatedAtMs),
// with a colored project tag pill right after each session title and frozen positional stability while browsing.
function activate(api) {
  const { sidebar } = api;
  const DEFAULT_TIME_RANGE = api.settings.defaultTimeRange ?? "today";
  const VIEW_MODE = api.settings.viewMode ?? "inline";
  const DEFAULT_SORT = api.settings.sortMode ?? "recent";
  const TOGGLE_SHORTCUT = api.settings.toggleShortcut ?? "Alt+KeyR";
  const MAX_ITEMS = Math.max(10, Math.min(100, Number(api.settings.maxItems) || 30));
  const SHOW_PROJECT_TAG = api.settings.showProjectTag !== false;
  const SHOW_RELATIVE_TIME = api.settings.showRelativeTime !== false;

  const TIME_RANGES = [
    { id: "today", label: "今天" },
    { id: "3d", label: "近3天" },
    { id: "7d", label: "近7天" },
    { id: "all", label: "全部" },
  ];

  const READ_TIME_RANGES = [
    { id: "15m", label: "15m", ms: 15 * 60_000 },
    { id: "30m", label: "30m", ms: 30 * 60_000 },
    { id: "1h", label: "1h", ms: 60 * 60_000 },
    { id: "3h", label: "3h", ms: 3 * 60 * 60_000 },
    { id: "today", label: "今天", ms: 0 },
    { id: "slot", label: "时段", ms: 0 },
  ];

  const READ_VIA_LABELS = {
    pill: "顶部未读胶囊",
    triage: "快捷跳转",
    popover: "悬停列表",
    recent: "最近对话",
    click: "侧边栏点击",
  };

  const SSG_PALETTES = {
    traffic: {
      failed: "#EF4444",
      waiting: "#F59E0B",
      running: "#38BDF8",
      background: "#9E8FB8",
      unread: "#22C55E",
      idle: "#94A3B8",
    },
    claude: {
      failed: "#E05252",
      waiting: "#EAB308",
      running: "#D97757",
      background: "#B48EAD",
      unread: "#4ADE80",
      idle: "#94A3B8",
    },
    neon: {
      failed: "#FF3B6B",
      waiting: "#FFD60A",
      running: "#00D4FF",
      background: "#C084FC",
      unread: "#00E676",
      idle: "#94A3B8",
    },
    soft: {
      failed: "#F87171",
      waiting: "#FBBF24",
      running: "#60A5FA",
      background: "#C4B5FD",
      unread: "#6EE7B7",
      idle: "#94A3B8",
    },
  };

  const RS_HEX_RE = /^#[0-9a-fA-F]{6}$/;
  const RS_CUR_INTENSITIES = {
    subtle: {
      bg: 7, gradStart: 9, gradEnd: 3, bgLight: 6, hover: 11, hoverLight: 9,
      activeBg: 10, activeHover: 14, barW: 2.5, barAlpha: 60, ring: 22, ringLight: 24,
      shadow: 0, shadowLight: 0, solidBadge: false, badgeBg: 16, badgeBorder: 28, badgeTextMix: 68, badgeAlpha: 16,
    },
    soft: {
      bg: 11, gradStart: 14, gradEnd: 6, bgLight: 9, hover: 16, hoverLight: 13,
      activeBg: 14, activeHover: 19, barW: 3, barAlpha: 78, ring: 34, ringLight: 36,
      shadow: 14, shadowLight: 10, solidBadge: false, badgeBg: 20, badgeBorder: 36, badgeTextMix: 78, badgeAlpha: 20,
    },
    medium: {
      bg: 17, gradStart: 21, gradEnd: 10, bgLight: 14, hover: 23, hoverLight: 19,
      activeBg: 20, activeHover: 26, barW: 3.5, barAlpha: 90, ring: 50, ringLight: 48,
      shadow: 24, shadowLight: 18, solidBadge: true, badgeBg: 86, badgeBorder: 0, badgeTextMix: 0, badgeAlpha: 86,
    },
    vivid: {
      bg: 25, gradStart: 30, gradEnd: 14, bgLight: 20, hover: 32, hoverLight: 26,
      activeBg: 28, activeHover: 35, barW: 4, barAlpha: 100, ring: 68, ringLight: 62,
      shadow: 36, shadowLight: 28, solidBadge: true, badgeBg: 100, badgeBorder: 0, badgeTextMix: 0, badgeAlpha: 100,
    },
  };
  const RS_BG_INTENSITIES = {
    subtle: { bg: 5, bgBreathe: 10, border: 16, barAlpha: 48, text: 14 },
    soft: { bg: 8, bgBreathe: 15, border: 24, barAlpha: 66, text: 20 },
    follow: { bg: 16, bgBreathe: 24, border: 36, barAlpha: 100, text: 30 },
  };

  function isLightHex(hex) {
    const clean = String(hex || "").replace(/^#/, "");
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.62;
  }

  function readSsgPrefs(themeOverride) {
    const liveTheme = themeOverride || window.__cdmSsgTheme;
    if (liveTheme && liveTheme.colors && liveTheme.curAccent) {
      return {
        colors: { ...SSG_PALETTES.traffic, ...liveTheme.colors },
        staleMinutes: Number.isFinite(Number(liveTheme.staleMinutes)) ? Number(liveTheme.staleMinutes) : 15,
        curAccent: RS_HEX_RE.test(liveTheme.curAccent) ? liveTheme.curAccent : "#8D96A5",
        curLevel: { ...RS_CUR_INTENSITIES.soft, ...(liveTheme.curLevel || {}) },
        curIsLight: Boolean(liveTheme.curIsLight),
        bgLevel: { ...RS_BG_INTENSITIES.soft, ...(liveTheme.bgLevel || {}) },
      };
    }
    try {
      const raw = JSON.parse(localStorage.getItem("cdm:session-status-glow:live-settings") || "null");
      const s = raw?.settings || {};
      const paletteName = s.palette && SSG_PALETTES[s.palette] ? s.palette : "traffic";
      const colors = { ...SSG_PALETTES[paletteName] };
      const rawBg = String(s.backgroundColor ?? "").trim();
      if (RS_HEX_RE.test(rawBg)) colors.background = rawBg;
      const staleMin = Number(s.staleMinutes ?? 15);
      const rawCur = String(s.currentSessionColor ?? "").trim();
      const curAccent = RS_HEX_RE.test(rawCur) ? rawCur : "#8D96A5";
      const curLevel = RS_CUR_INTENSITIES[s.currentSessionIntensity] ?? RS_CUR_INTENSITIES.soft;
      const bgLevel = RS_BG_INTENSITIES[s.backgroundIntensity] ?? RS_BG_INTENSITIES.soft;
      return {
        colors,
        staleMinutes: Number.isFinite(staleMin) ? staleMin : 15,
        curAccent,
        curLevel,
        curIsLight: isLightHex(curAccent),
        bgLevel,
      };
    } catch {
      return {
        colors: { ...SSG_PALETTES.traffic },
        staleMinutes: 15,
        curAccent: "#8D96A5",
        curLevel: RS_CUR_INTENSITIES.soft,
        curIsLight: false,
        bgLevel: RS_BG_INTENSITIES.soft,
      };
    }
  }

  let ssgPrefs = readSsgPrefs();
  let STATUS_COLORS = ssgPrefs.colors;
  let STALE_MINUTES = ssgPrefs.staleMinutes;
  let CUR_ACCENT = ssgPrefs.curAccent;
  let CUR_LEVEL = ssgPrefs.curLevel;
  let CUR_IS_LIGHT = ssgPrefs.curIsLight;
  let BG_LEVEL = ssgPrefs.bgLevel;

  function applySsgThemeVars(el) {
    if (!el) return;
    const c = CUR_ACCENT;
    const cl = CUR_LEVEL;
    const bl = BG_LEVEL;
    const isLight = el.getAttribute("data-theme") === "light";
    const bgPct = isLight ? (cl.bgLight ?? cl.bg) : cl.bg;
    const hoverPct = isLight ? (cl.hoverLight ?? cl.hover) : cl.hover;
    const ringPct = isLight ? (cl.ringLight ?? cl.ring) : cl.ring;
    const shadowPct = isLight ? (cl.shadowLight ?? cl.shadow) : cl.shadow;
    el.style.setProperty("--rs-cur-accent", c);
    el.style.setProperty("--rs-unread-color", STATUS_COLORS.unread || "#22C55E");
    el.style.setProperty("--rs-cur-bg", `color-mix(in srgb, ${c} ${bgPct}%, transparent)`);
    el.style.setProperty("--rs-cur-bg-hover", `color-mix(in srgb, ${c} ${hoverPct}%, transparent)`);
    el.style.setProperty(
      "--rs-cur-grad",
      `linear-gradient(95deg, color-mix(in srgb, ${c} ${cl.gradStart}%, transparent) 0%, color-mix(in srgb, ${c} ${cl.gradEnd}%, transparent) 100%)`
    );
    el.style.setProperty("--rs-cur-ring", `color-mix(in srgb, ${c} ${ringPct}%, transparent)`);
    el.style.setProperty("--rs-cur-bar", `color-mix(in srgb, ${c} ${cl.barAlpha}%, transparent)`);
    el.style.setProperty("--rs-cur-bar-w", `${cl.barW}px`);
    el.style.setProperty("--rs-cur-active-bg-pct", `${cl.activeBg}%`);
    el.style.setProperty("--rs-cur-active-hover-pct", `${cl.activeHover}%`);
    el.style.setProperty(
      "--rs-cur-shadow",
      shadowPct > 0
        ? `0 2px 10px -2px color-mix(in srgb, ${c} ${shadowPct}%, rgba(0, 0, 0, ${isLight ? 0.12 : 0.24}))`
        : "none"
    );
    if (cl.solidBadge) {
      el.style.setProperty("--rs-cur-pill-bg", `color-mix(in srgb, ${c} ${cl.badgeAlpha}%, transparent)`);
      el.style.setProperty("--rs-cur-pill-fg", CUR_IS_LIGHT ? "#18181B" : "#FFFFFF");
      el.style.setProperty("--rs-cur-pill-border", "transparent");
    } else {
      el.style.setProperty("--rs-cur-pill-bg", `color-mix(in srgb, ${c} ${cl.badgeBg}%, transparent)`);
      el.style.setProperty("--rs-cur-pill-fg", `color-mix(in oklab, ${c} ${cl.badgeTextMix}%, currentColor)`);
      el.style.setProperty("--rs-cur-pill-border", `color-mix(in srgb, ${c} ${cl.badgeBorder}%, transparent)`);
    }
    el.style.setProperty("--rs-bg-tint", `color-mix(in srgb, var(--rs-state-color) ${bl.bg}%, transparent)`);
    el.style.setProperty("--rs-bg-tint-hover", `color-mix(in srgb, var(--rs-state-color) ${bl.bg + 5}%, transparent)`);
    el.style.setProperty("--rs-bg-breathe", `color-mix(in srgb, var(--rs-state-color) ${bl.bgBreathe}%, transparent)`);
    el.style.setProperty("--rs-bg-border", `color-mix(in srgb, var(--rs-state-color) ${bl.border}%, transparent)`);
    el.style.setProperty("--rs-bg-bar", `color-mix(in srgb, var(--rs-state-color) ${bl.barAlpha}%, transparent)`);
    el.style.setProperty("--rs-bg-text-mix", `${bl.text}%`);
  }
  const TIMED_STATES = new Set(["running", "background", "waiting"]);
  const STATUS_PRIORITY = {
    failed: 5,
    waiting: 4,
    running: 3,
    background: 2,
    unread: 1,
    idle: 0,
  };
  const STATUS_LABELS = {
    failed: "出错",
    waiting: "等你确认",
    running: "运行中",
    background: "后台运行",
    unread: "未读",
    idle: "空闲",
  };
  const STATUS_SHORT_LABELS = {
    failed: "出错",
    waiting: "等你",
    running: "运行",
    background: "后台",
    unread: "未读",
    idle: "",
  };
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

  // ---- Shortcut parser (same convention as Session Status Glow & Topic Board) ----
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

  // ---- Persistent fallback cache (v2: never written on click/selection; purge legacy poisoned v1 cache) ----
  try {
    localStorage.removeItem("cdm:recent-sessions:cache");
  } catch {
    // ignore storage errors
  }
  const persisted = api.storage.get("cacheV2") || {};
  const activityCache = persisted.activity && typeof persisted.activity === "object"
    ? { ...persisted.activity }
    : {};
  let cacheDirty = false;
  const prevStateByKey = new Map();
  const recentUnreadAt = new Map();
  const localStateSince = new Map();

  // ---- Shared Unread-Read History Log (cdm:unread-read-log) ----
  const UNREAD_LOG_STORAGE_KEY = "cdm:unread-read-log";
  const UNREAD_LOG_TTL_MS = 7 * 86400_000;
  const UNREAD_LOG_MAX = 300;
  const UNREAD_LOG_DEDUP_MS = 8000;

  function loadUnreadReadLog(now = Date.now()) {
    try {
      const raw = JSON.parse(localStorage.getItem(UNREAD_LOG_STORAGE_KEY) || "null");
      const list = Array.isArray(raw?.events) ? raw.events : (Array.isArray(raw) ? raw : []);
      const cutoff = now - UNREAD_LOG_TTL_MS;
      return list.filter((e) =>
        e && typeof e.key === "string" && e.key && typeof e.readAt === "number" && e.readAt >= cutoff
      );
    } catch {
      return [];
    }
  }

  function recordUnreadReadLocal({ key, via = "recent", title = "", project = "", projectColor = "", activityTs = 0 }) {
    if (!key) return null;
    const now = Date.now();
    const events = loadUnreadReadLog(now);
    const recent = events.find((e) => e.key === key && now - e.readAt <= UNREAD_LOG_DEDUP_MS);
    if (recent) {
      if (recent.via === "click" && via && via !== "click") {
        recent.via = via;
        try { localStorage.setItem(UNREAD_LOG_STORAGE_KEY, JSON.stringify({ v: 1, events })); } catch { /* ignore */ }
      }
      return recent;
    }
    const entry = {
      key,
      readAt: now,
      via,
      title: String(title || "").slice(0, 120),
      project: String(project || "").slice(0, 60),
      projectColor: String(projectColor || ""),
      activityTs: typeof activityTs === "number" && Number.isFinite(activityTs) ? activityTs : 0,
    };
    events.unshift(entry);
    const trimmed = events.slice(0, UNREAD_LOG_MAX);
    try {
      localStorage.setItem(UNREAD_LOG_STORAGE_KEY, JSON.stringify({ v: 1, events: trimmed }));
    } catch {
      // ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent("cdm:unread-read-logged", { detail: entry }));
    return entry;
  }

  function readSsgStateSince() {
    try {
      const raw = JSON.parse(localStorage.getItem("cdm:session-status-glow:stateSince") || "null");
      return raw && typeof raw === "object" ? raw : null;
    } catch {
      return null;
    }
  }

  function formatElapsedMs(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    if (sec < 10) return "";
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m`;
    const hr = Math.floor(min / 60);
    const rem = min % 60;
    return rem > 0 ? `${hr}h${rem}m` : `${hr}h`;
  }

  function flushCache() {
    if (!cacheDirty) return;
    cacheDirty = false;
    const entries = Object.entries(activityCache)
      .filter(([, ts]) => typeof ts === "number" && Number.isFinite(ts) && ts > 1_000_000_000_000)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 300);
    api.storage.set("cacheV2", { activity: Object.fromEntries(entries) });
  }

  // ---- Icons ----
  const ALARM_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<circle cx="12" cy="13" r="8"/>'
    + '<path d="M12 9v4l2.5 1.5"/>'
    + '<path d="M5 3 2 6"/>'
    + '<path d="m22 6-3-3"/>'
    + '<path d="M6.38 18.7 4 21"/>'
    + '<path d="M17.64 18.67 20 21"/>'
    + "</svg>";

  const REFRESH_SVG = '<svg viewBox="0 0 24 24" width="11.5" height="11.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>'
    + '<path d="M3 3v5h5"/>'
    + '<path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/>'
    + '<path d="M16 16h5v5"/>'
    + "</svg>";

  const LOCATE_SVG = '<svg viewBox="0 0 24 24" width="11.5" height="11.5" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<circle cx="12" cy="12" r="7"/>'
    + '<circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/>'
    + '<path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'
    + "</svg>";

  // ---- Styles ----
  api.css(`
    /* Alarm-clock entry button at the top of the sidebar */
    [data-rs-entry] {
      all: unset; box-sizing: border-box;
      display: flex; align-items: center; gap: 8px; flex-shrink: 0;
      width: calc(100% - 16px); padding: 7px 10px; margin: 2px 8px 6px;
      border-radius: 10px; cursor: pointer;
      font: 500 12.5px/1.2 -apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif;
      color: var(--cds-text-primary, currentColor);
      background: color-mix(in srgb, var(--cds-surface-2, #888) 12%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 11%, transparent);
      transition: background-color 140ms ease, border-color 140ms ease, transform 100ms ease;
    }
    [data-rs-entry]:hover {
      background: color-mix(in srgb, currentColor 9%, transparent);
      border-color: color-mix(in srgb, currentColor 20%, transparent);
    }
    [data-rs-entry][data-open="1"] {
      background: color-mix(in srgb, #F59E0B 18%, transparent);
      border-color: color-mix(in srgb, #F59E0B 50%, transparent);
    }
    [data-rs-entry]:active { transform: scale(0.985); }
    [data-rs-entry] .rs-e-ico {
      width: 18px; height: 18px; border-radius: 5px; flex-shrink: 0;
      display: inline-flex; align-items: center; justify-content: center;
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 20%, transparent);
    }
    [data-rs-entry] .rs-e-meta {
      margin-left: auto; display: inline-flex; align-items: center; gap: 5px;
      font-size: 10.5px; opacity: 0.78;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    [data-rs-entry] .rs-e-active {
      display: inline-flex; align-items: center; gap: 3.5px;
      padding: 1px 5px; border-radius: 999px;
      font-size: 10px; font-weight: 600;
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 16%, transparent);
    }
    [data-rs-entry] .rs-e-active i {
      width: 5px; height: 5px; border-radius: 50%; background: #F59E0B; display: block;
    }
    [data-rs-entry] .rs-e-kbd {
      padding: 1.5px 4.5px; border-radius: 4px; font-size: 9.5px;
      background: color-mix(in srgb, currentColor 8%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
    }

    /* Inline sidebar replacement: keep React nodes mounted & preserve [data-ssg-summary] ("⚡ 下一条") at top */
    .dframe-nav-scroll[data-rs-inline-open="1"] > *:not([data-rs-panel]):not([data-ssg-summary]) {
      display: none !important;
    }

    [data-rs-panel] {
      display: flex; flex-direction: column; gap: 6px;
      padding: 4px 6px 14px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", system-ui, sans-serif;
      color: var(--cds-text-primary, currentColor);
      --rs-cur-accent: ${CUR_ACCENT};
      --rs-cur-bg: color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.bg}%, transparent);
      --rs-cur-bg-hover: color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.hover}%, transparent);
      --rs-cur-grad: linear-gradient(95deg, color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.gradStart}%, transparent) 0%, color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.gradEnd}%, transparent) 100%);
      --rs-cur-ring: color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.ring}%, transparent);
      --rs-cur-bar: color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.barAlpha}%, transparent);
      --rs-cur-bar-w: ${CUR_LEVEL.barW}px;
      --rs-cur-active-bg-pct: ${CUR_LEVEL.activeBg}%;
      --rs-cur-active-hover-pct: ${CUR_LEVEL.activeHover}%;
      --rs-cur-pill-bg: ${CUR_LEVEL.solidBadge ? `color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.badgeAlpha}%, transparent)` : `color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.badgeBg}%, transparent)`};
      --rs-cur-pill-fg: ${CUR_LEVEL.solidBadge ? (CUR_IS_LIGHT ? "#18181B" : "#FFFFFF") : `color-mix(in oklab, ${CUR_ACCENT} ${CUR_LEVEL.badgeTextMix}%, currentColor)`};
      --rs-cur-pill-border: ${CUR_LEVEL.solidBadge ? "transparent" : `color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.badgeBorder}%, transparent)`};
      --rs-cur-shadow: ${CUR_LEVEL.shadow > 0 ? `0 2px 10px -2px color-mix(in srgb, ${CUR_ACCENT} ${CUR_LEVEL.shadow}%, rgba(0, 0, 0, 0.24))` : "none"};
      --rs-bg-tint: color-mix(in srgb, var(--rs-state-color) ${BG_LEVEL.bg}%, transparent);
      --rs-bg-tint-hover: color-mix(in srgb, var(--rs-state-color) ${BG_LEVEL.bg + 5}%, transparent);
      --rs-bg-breathe: color-mix(in srgb, var(--rs-state-color) ${BG_LEVEL.bgBreathe}%, transparent);
      --rs-bg-border: color-mix(in srgb, var(--rs-state-color) ${BG_LEVEL.border}%, transparent);
      --rs-bg-bar: color-mix(in srgb, var(--rs-state-color) ${BG_LEVEL.barAlpha}%, transparent);
      --rs-bg-text-mix: ${BG_LEVEL.text}%;
    }

    /* Overlay mode */
    [data-rs-overlay] {
      position: fixed; top: 12px; bottom: 12px; left: calc(var(--rs-left, 280px) + 10px);
      width: min(440px, calc(100vw - var(--rs-left, 280px) - 24px));
      z-index: 2147482900;
      display: flex; flex-direction: column;
      border-radius: 14px; overflow: hidden;
      background: var(--rs-bg, #1C1C1A);
      color: var(--rs-fg, #F3F2EE);
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
      box-shadow: 0 20px 56px rgba(0, 0, 0, 0.36);
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", system-ui, sans-serif;
      animation: rs-pop 150ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    [data-rs-overlay][data-theme="light"] {
      --rs-bg: #FAF9F6; --rs-fg: #1E1D1A;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.14);
    }
    [data-rs-overlay] [data-rs-panel] {
      padding: 10px 10px 14px; overflow-y: auto; flex: 1;
    }
    @keyframes rs-pop {
      from { opacity: 0; transform: translateX(-6px); }
      to   { opacity: 1; transform: translateX(0); }
    }

    /* Toolbar (sits cleanly beneath [data-ssg-summary] sticky bar so they never overlap) */
    .rs-toolbar {
      display: flex; flex-direction: column; gap: 6px;
      padding: 2px 2px 6px;
    }
    .rs-toolbar-top {
      display: flex; align-items: center; gap: 4px;
    }
    .rs-search {
      flex: 1; min-width: 0;
      box-sizing: border-box;
      padding: 5px 8px; border-radius: 7px;
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
      background: color-mix(in srgb, currentColor 5%, transparent);
      color: inherit; font-size: 11.5px; outline: none;
    }
    .rs-search:focus {
      border-color: color-mix(in srgb, #F59E0B 60%, transparent);
      background: color-mix(in srgb, currentColor 7%, transparent);
    }
    .rs-search::placeholder { opacity: 0.5; color: inherit; }

    .rs-refresh, .rs-locate {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 3px;
      flex-shrink: 0; height: 24px; min-width: 24px; padding: 0 6px;
      border-radius: 6px; font-size: 10px; font-weight: 600;
      color: inherit; opacity: 0.7;
      background: color-mix(in srgb, currentColor 6%, transparent);
      border: 1px solid transparent;
      transition: background-color 120ms ease, opacity 120ms ease, border-color 120ms ease, color 120ms ease;
    }
    .rs-refresh:hover, .rs-locate:hover { opacity: 1; background: color-mix(in srgb, currentColor 13%, transparent); }
    .rs-locate[data-has-current="0"] { opacity: 0.32; cursor: default; pointer-events: none; }
    .rs-locate[data-state]:not([data-state="idle"]) {
      opacity: 0.95;
      color: var(--rs-loc-color, currentColor);
      background: color-mix(in srgb, var(--rs-loc-color, currentColor) 14%, transparent);
      border-color: color-mix(in srgb, var(--rs-loc-color, currentColor) 34%, transparent);
    }
    .rs-refresh[data-has-updates="1"] {
      opacity: 1;
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 16%, transparent);
      border-color: color-mix(in srgb, #F59E0B 40%, transparent);
    }
    .rs-refresh[data-has-updates="1"]:hover {
      background: color-mix(in srgb, #F59E0B 24%, transparent);
    }

    .rs-toolbar-pills {
      display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
    }
    .rs-range-bar {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 3px;
      padding: 2px; border-radius: 8px;
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
    .rs-range-bar[data-cols="6"] {
      grid-template-columns: repeat(6, 1fr); gap: 2px;
    }
    .rs-range-btn {
      all: unset; box-sizing: border-box; cursor: pointer;
      padding: 3px 4px; border-radius: 6px; text-align: center;
      font-size: 10.5px; font-weight: 500;
      color: inherit; opacity: 0.7; white-space: nowrap;
      transition: background-color 120ms ease, opacity 120ms ease, color 120ms ease;
    }
    .rs-range-bar[data-cols="6"] .rs-range-btn {
      font-size: 10px; padding: 3px 2px;
    }
    .rs-range-btn:hover { opacity: 0.95; }
    .rs-range-btn[data-active="1"] {
      opacity: 1; font-weight: 600;
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 18%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, #F59E0B 34%, transparent);
    }
    .rs-range-bar[data-mode="read-unread"] .rs-range-btn[data-active="1"] {
      color: var(--rs-unread-color, #22C55E);
      background: color-mix(in srgb, var(--rs-unread-color, #22C55E) 18%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rs-unread-color, #22C55E) 36%, transparent);
    }
    .rs-slot-bar {
      display: flex; flex-direction: column; gap: 5px;
      padding: 5px 6px; border-radius: 8px;
      background: color-mix(in srgb, var(--rs-unread-color, #22C55E) 7%, color-mix(in srgb, currentColor 4%, transparent));
      border: 1px solid color-mix(in srgb, var(--rs-unread-color, #22C55E) 22%, transparent);
    }
    .rs-slot-bar[hidden] { display: none; }
    .rs-slot-inputs {
      display: flex; align-items: center; gap: 4px;
      font-size: 10px; opacity: 0.88;
    }
    .rs-slot-time {
      box-sizing: border-box; flex: 1 1 0; min-width: 0; height: 22px;
      padding: 0 5px; border-radius: 6px;
      font-size: 10.5px; color: inherit;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      background: color-mix(in srgb, currentColor 7%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
      outline: none;
    }
    .rs-slot-time:focus {
      border-color: color-mix(in srgb, var(--rs-unread-color, #22C55E) 58%, transparent);
    }
    .rs-slot-chips {
      display: flex; flex-wrap: wrap; gap: 3px;
    }
    .rs-slot-chip {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: inline-flex; align-items: center; gap: 3px;
      padding: 2px 6px; border-radius: 999px;
      font-size: 9.5px; font-weight: 500;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      color: inherit; opacity: 0.78;
      background: color-mix(in srgb, currentColor 7%, transparent);
      border: 1px solid transparent;
      transition: background-color 110ms ease, opacity 110ms ease, border-color 110ms ease;
    }
    .rs-slot-chip:hover { opacity: 1; background: color-mix(in srgb, currentColor 12%, transparent); }
    .rs-slot-chip[data-active="1"] {
      opacity: 1; font-weight: 600;
      color: var(--rs-unread-color, #22C55E);
      background: color-mix(in srgb, var(--rs-unread-color, #22C55E) 16%, transparent);
      border-color: color-mix(in srgb, var(--rs-unread-color, #22C55E) 38%, transparent);
    }
    .rs-slot-hint {
      font-size: 10px; opacity: 0.62; line-height: 1.35;
    }
    .rs-pill[data-kind="read-unread"][data-active="1"] {
      color: var(--rs-unread-color, #22C55E);
      background: color-mix(in srgb, var(--rs-unread-color, #22C55E) 16%, transparent);
      border-color: color-mix(in srgb, var(--rs-unread-color, #22C55E) 38%, transparent);
    }
    .rs-count {
      margin-left: auto; font-size: 10px; opacity: 0.52;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    .rs-empty-btn {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: inline-block; margin-top: 8px; padding: 4px 10px; border-radius: 999px;
      font-size: 11px; font-weight: 500; color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 15%, transparent);
      border: 1px solid color-mix(in srgb, #F59E0B 36%, transparent);
    }
    .rs-empty-btn:hover { background: color-mix(in srgb, #F59E0B 24%, transparent); }
    .rs-pill {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: inline-flex; align-items: center; gap: 4px;
      padding: 2.5px 7px; border-radius: 999px;
      font-size: 10.5px; font-weight: 500;
      color: inherit; opacity: 0.72;
      background: color-mix(in srgb, currentColor 6%, transparent);
      border: 1px solid transparent;
      transition: background-color 120ms ease, opacity 120ms ease, border-color 120ms ease;
    }
    .rs-pill:hover { opacity: 0.95; background: color-mix(in srgb, currentColor 11%, transparent); }
    .rs-pill[data-active="1"] {
      opacity: 1;
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 16%, transparent);
      border-color: color-mix(in srgb, #F59E0B 38%, transparent);
    }
    .rs-pill-badge {
      display: inline-flex; align-items: center; gap: 3px;
      font-size: 9.5px; font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      color: var(--rs-pill-accent, #38BDF8);
    }
    .rs-pill-badge i {
      width: 5px; height: 5px; border-radius: 50%;
      background: var(--rs-pill-accent, #38BDF8);
      display: block;
    }
    .rs-close {
      all: unset; box-sizing: border-box; cursor: pointer;
      flex-shrink: 0; height: 24px;
      padding: 0 7px; border-radius: 6px;
      display: inline-flex; align-items: center;
      font-size: 10.5px; opacity: 0.7;
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
    .rs-close:hover { opacity: 1; background: color-mix(in srgb, currentColor 13%, transparent); }

    /* Compact pinned strip shown only when the currently viewed session is outside the visible list */
    .rs-current-bar {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: flex; align-items: center; gap: 5px;
      width: 100%; padding: 5px 8px; border-radius: 8px;
      text-align: left; color: inherit;
      background: var(--rs-cur-bg);
      border: 1px solid var(--rs-cur-ring);
      box-shadow: inset 3px 0 0 var(--rs-cur-strip-accent, var(--rs-cur-bar));
      transition: background-color 120ms ease, border-color 120ms ease;
    }
    .rs-current-bar:hover { background: var(--rs-cur-bg-hover); }
    .rs-current-bar[hidden] { display: none !important; }
    .rs-current-bar .rs-cb-title {
      flex: 1 1 0; min-width: 0;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-size: 11.5px; font-weight: 600;
    }
    .rs-current-bar .rs-cb-go {
      flex-shrink: 0; font-size: 10px; font-weight: 500; opacity: 0.72;
    }

    /* Session list */
    .rs-list {
      display: flex; flex-direction: column; gap: 2.5px;
    }
    .rs-row {
      all: unset; box-sizing: border-box; cursor: pointer;
      position: relative;
      display: flex; align-items: center; gap: 5px;
      width: 100%; padding: 6px 8px; border-radius: 8px;
      border: 1px solid transparent;
      color: inherit; text-align: left;
      transition: background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
    }
    .rs-row:hover {
      background-color: color-mix(in srgb, currentColor 7%, transparent);
    }

    /* Axis 1 — Live activity status: vivid color bar + noticeable status tint + subtle motion */
    .rs-row[data-state]:not([data-state="idle"]) {
      background-color: color-mix(in srgb, var(--rs-state-color) 18%, transparent);
      border-color: color-mix(in srgb, var(--rs-state-color) 38%, transparent);
      box-shadow: inset 3px 0 0 var(--rs-state-color);
    }
    .rs-row[data-state]:not([data-state="idle"]):hover {
      background-color: color-mix(in srgb, var(--rs-state-color) 24%, transparent);
    }
    /* Calmer independent strength for background-command rows */
    .rs-row[data-state="background"] {
      background-color: var(--rs-bg-tint);
      border-color: var(--rs-bg-border);
      box-shadow: inset 3px 0 0 var(--rs-bg-bar);
    }
    .rs-row[data-state="background"]:hover {
      background-color: var(--rs-bg-tint-hover);
    }
    .rs-row[data-state="background"] .rs-title {
      color: color-mix(in oklab, var(--rs-state-color) var(--rs-bg-text-mix, 20%), currentColor);
    }
    .rs-row[data-state="running"] {
      background-image: linear-gradient(
        105deg,
        transparent 30%,
        color-mix(in srgb, var(--rs-state-color) 28%, transparent) 50%,
        transparent 70%
      );
      background-size: 240% 100%;
      background-repeat: no-repeat;
    }
    @media (prefers-reduced-motion: no-preference) {
      .rs-row[data-state="running"] {
        animation: rs-shimmer 2.4s linear infinite;
      }
      .rs-row[data-state="waiting"] {
        animation: rs-wait-pulse 2.4s ease-in-out infinite;
      }
      .rs-row[data-state="background"] {
        animation: rs-bg-breathe 2.8s ease-in-out infinite;
      }
    }
    @keyframes rs-shimmer {
      from { background-position: 160% 0; }
      to   { background-position: -60% 0; }
    }
    @keyframes rs-wait-pulse {
      50% {
        border-color: color-mix(in srgb, var(--rs-state-color) 72%, transparent);
        box-shadow: inset 3px 0 0 var(--rs-state-color),
                    0 0 10px color-mix(in srgb, var(--rs-state-color) 32%, transparent);
      }
    }
    @keyframes rs-bg-breathe {
      50% {
        background-color: var(--rs-bg-breathe);
      }
    }
    @keyframes rs-jump-flash {
      0%   { opacity: 0; }
      18%  { opacity: 1; }
      46%  { opacity: 0.24; }
      72%  { opacity: 0.96; }
      100% { opacity: 0; }
    }
    .rs-row[data-rs-flash="1"] {
      position: relative;
      z-index: 4;
    }
    .rs-row[data-rs-flash="1"]::after {
      content: "";
      position: absolute;
      inset: -1px;
      border-radius: inherit;
      pointer-events: none;
      z-index: 8;
      border: 1.5px solid var(--rs-flash-color, var(--rs-state-color, #38BDF8));
      background: color-mix(in srgb, var(--rs-flash-color, var(--rs-state-color, #38BDF8)) 28%, transparent);
      box-shadow:
        0 0 0 1px color-mix(in srgb, var(--rs-flash-color, var(--rs-state-color, #38BDF8)) 55%, transparent),
        0 0 18px color-mix(in srgb, var(--rs-flash-color, var(--rs-state-color, #38BDF8)) 52%, transparent),
        inset 0 0 12px color-mix(in srgb, var(--rs-flash-color, var(--rs-state-color, #38BDF8)) 24%, transparent);
      opacity: 0;
      animation: rs-jump-flash 2s ease-in-out 1 forwards;
    }

    /* Axis 2 — Currently viewed session ("在看"): configurable background hue + calm focus framing */
    .rs-row[data-selected="1"][data-state="idle"] {
      background-color: var(--rs-cur-bg);
      background-image: var(--rs-cur-grad);
      border-color: var(--rs-cur-ring);
      box-shadow: inset var(--rs-cur-bar-w, 3px) 0 0 var(--rs-cur-bar), var(--rs-cur-shadow);
    }
    .rs-row[data-selected="1"][data-state="idle"]:hover {
      background-color: var(--rs-cur-bg-hover);
    }
    .rs-row[data-selected="1"]:not([data-state="idle"]) {
      background-color: color-mix(in srgb, var(--rs-cur-accent) var(--rs-cur-active-bg-pct, 14%), color-mix(in srgb, var(--rs-state-color) 12%, transparent));
      border-color: var(--rs-cur-ring);
      box-shadow: inset var(--rs-cur-bar-w, 3px) 0 0 var(--rs-cur-bar), var(--rs-cur-shadow);
    }
    .rs-row[data-selected="1"]:not([data-state="idle"]):hover {
      background-color: color-mix(in srgb, var(--rs-cur-accent) var(--rs-cur-active-hover-pct, 19%), color-mix(in srgb, var(--rs-state-color) 12%, transparent));
    }

    /* Fixed-width leading slot so selecting/deselecting never shifts title alignment */
    .rs-lead {
      width: 10px; height: 12px; flex-shrink: 0;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .rs-dot {
      width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
      background: var(--rs-state-color, #94A3B8);
    }
    .rs-row[data-state="idle"] .rs-dot { opacity: 0.32; }
    .rs-row[data-state="running"] .rs-dot,
    .rs-row[data-state="waiting"] .rs-dot,
    .rs-row[data-state="background"] .rs-dot {
      box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--rs-state-color) 28%, transparent);
      animation: rs-dot-pulse 1.8s ease-in-out infinite;
    }
    .rs-caret {
      display: none;
      width: 0; height: 0;
      border-top: 4px solid transparent;
      border-bottom: 4px solid transparent;
      border-left: 6.5px solid var(--rs-cur-bar);
    }
    .rs-row[data-selected="1"] .rs-dot { display: none; }
    .rs-row[data-selected="1"] .rs-caret { display: block; }
    .rs-row[data-selected="1"]:not([data-state="idle"]) .rs-caret {
      border-left-color: var(--rs-state-color);
      filter: drop-shadow(0 0 4px color-mix(in srgb, var(--rs-state-color) 80%, transparent));
    }
    @keyframes rs-dot-pulse {
      0%, 100% { transform: scale(1); opacity: 1; }
      50%      { transform: scale(0.84); opacity: 0.65; }
    }

    .rs-main {
      display: flex; align-items: center; gap: 4.5px;
      flex: 1 1 0; min-width: 0;
    }
    .rs-title {
      flex: 1 1 0; min-width: 58px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-size: 12.5px; line-height: 1.3; font-weight: 450;
    }
    .rs-row[data-state]:not([data-state="idle"]) .rs-title {
      color: color-mix(in oklab, var(--rs-state-color) 30%, currentColor);
      font-weight: 520;
    }
    .rs-row[data-selected="1"] .rs-title {
      font-weight: 650;
      color: var(--cds-text-primary, currentColor);
    }

    /* Project tag pill directly after session title */
    .rs-proj {
      flex: 0 1 auto; max-width: 66px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      padding: 0.5px 4.5px; border-radius: 4.5px;
      font-size: 9.5px; line-height: 1.45; font-weight: 500;
      color: color-mix(in srgb, var(--rs-proj-color, #94A3B8) 88%, currentColor);
      background: color-mix(in srgb, var(--rs-proj-color, #94A3B8) 15%, transparent);
      border: 1px solid color-mix(in srgb, var(--rs-proj-color, #94A3B8) 30%, transparent);
    }
    .rs-row[data-selected="1"]:not([data-state="idle"]) .rs-proj {
      max-width: 50px;
    }

    /* Right-side compact status + "在看" + time cluster */
    .rs-tail {
      flex: 0 0 auto;
      display: inline-flex; align-items: center; gap: 3.5px;
    }
    .rs-cur {
      display: none;
      padding: 1px 4.5px; border-radius: 4px;
      font-size: 9px; line-height: 1.35; font-weight: 700;
      letter-spacing: 0.01em; white-space: nowrap;
      background: var(--rs-cur-pill-bg);
      color: var(--rs-cur-pill-fg);
      border: 1px solid var(--rs-cur-pill-border, transparent);
    }
    .rs-row[data-selected="1"] .rs-cur,
    .rs-current-bar .rs-cur {
      display: inline-flex; align-items: center;
    }
    .rs-status {
      display: none;
      padding: 1px 5px; border-radius: 4.5px;
      font-size: 9.5px; line-height: 1.35; font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      color: color-mix(in oklab, var(--rs-state-color) 85%, currentColor);
      background: color-mix(in srgb, var(--rs-state-color) 18%, transparent);
      border: 1px solid color-mix(in srgb, var(--rs-state-color) 36%, transparent);
    }
    .rs-status[data-show="1"] { display: inline-flex; align-items: center; }
    .rs-status[data-stale="1"] {
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 20%, transparent);
      border-color: color-mix(in srgb, #F59E0B 50%, transparent);
      animation: rs-stale-blink 2s ease-in-out infinite;
    }
    @keyframes rs-stale-blink {
      0%, 100% { opacity: 1; }
      50%      { opacity: 0.55; }
    }

    .rs-time {
      flex: 0 0 auto;
      font-size: 10px; opacity: 0.56;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .rs-time[data-read-tag="1"] {
      opacity: 0.92;
      padding: 1px 4.5px; border-radius: 4px;
      font-size: 9.5px; font-weight: 600;
      color: color-mix(in oklab, var(--rs-unread-color, #22C55E) 84%, currentColor);
      background: color-mix(in srgb, var(--rs-unread-color, #22C55E) 15%, transparent);
      border: 1px solid color-mix(in srgb, var(--rs-unread-color, #22C55E) 30%, transparent);
    }

    .rs-more {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: block; width: 100%; margin-top: 4px; padding: 6px;
      border-radius: 8px; text-align: center;
      font-size: 11px; opacity: 0.72;
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
    .rs-more:hover { opacity: 1; background: color-mix(in srgb, currentColor 11%, transparent); }

    .rs-empty {
      padding: 24px 10px; text-align: center;
      font-size: 12px; opacity: 0.58;
    }
  `);

  // ---- View State ----
  let isOpen = false;
  let timeRange = TIME_RANGES.some((r) => r.id === DEFAULT_TIME_RANGE) ? DEFAULT_TIME_RANGE : "today";
  let filterMode = "all"; // "all" | "active" | "read-unread"
  let readTimeRange = "today"; // "15m" | "30m" | "1h" | "3h" | "today" | "slot"
  let slotStartHM = "";
  let slotEndHM = "";
  let sortMode = DEFAULT_SORT; // "recent" | "active-first"
  let searchQuery = "";
  let isComposing = false;
  let expandedLimit = false;

  // Frozen positional order while browsing so clicking or background updates NEVER jump rows
  let frozenKeys = [];
  let frozenSet = new Set();
  let frozenTsByKey = new Map();
  let lastSnapshotTotalSessions = 0;
  let pendingDriftCount = 0;
  let optimisticSelectedKey = "";
  let optimisticSelectedUntil = 0;

  let entryEl = null;
  let panelEl = null;
  let overlayEl = null;
  let listEl = null;
  let searchEl = null;
  let locateBtnEl = null;
  let refreshBtnEl = null;
  let currentBarEl = null;
  let rangeBarEl = null;
  let slotBarEl = null;
  let pillsEl = null;
  let activeFilterBadgeEl = null;
  let readFilterBadgeEl = null;
  let countEl = null;
  let moreBtnEl = null;
  let emptyEl = null;
  const rowNodeMap = new Map(); // key -> { btn, titleSpan, tagSpan, curSpan, statusSpan, timeSpan }
  let lastEntrySig = "";

  function rangeCutoff(rangeId, now) {
    if (rangeId === "all") return 0;
    const d = new Date(now);
    const startOfToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (rangeId === "today") return startOfToday;
    if (rangeId === "3d") return startOfToday - 2 * 86400_000;
    if (rangeId === "7d") return startOfToday - 6 * 86400_000;
    return 0;
  }

  function inTimeRange(item, rangeId, now) {
    if (rangeId === "all") return true;
    const cutoff = rangeCutoff(rangeId, now);
    return item.ts >= cutoff;
  }

  function formatHM(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function parseTodayHM(hm, now) {
    const m = typeof hm === "string" ? hm.match(/^(\d{1,2}):(\d{2})$/) : null;
    if (!m) return 0;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return 0;
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, min, 0, 0).getTime();
  }

  function ensureDefaultSlotBounds(now, events) {
    if (slotStartHM && slotEndHM) return;
    const startOfToday = rangeCutoff("today", now);
    const todayEvs = events.filter((e) => e.readAt >= startOfToday);
    if (todayEvs.length > 0) {
      const latest = todayEvs[0].readAt;
      const d = new Date(latest);
      const bucketMin = d.getMinutes() < 30 ? 0 : 30;
      const bStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), bucketMin, 0, 0).getTime();
      const bEnd = Math.min(bStart + 29 * 60_000, startOfToday + 23 * 3600_000 + 59 * 60_000);
      slotStartHM = formatHM(bStart);
      slotEndHM = formatHM(bEnd);
    } else {
      const startTs = Math.max(startOfToday, now - 30 * 60_000);
      slotStartHM = formatHM(startTs);
      slotEndHM = formatHM(now);
    }
  }

  function readWindowBounds(rangeId, now) {
    const startOfToday = rangeCutoff("today", now);
    const spec = READ_TIME_RANGES.find((r) => r.id === rangeId);
    if (spec && spec.ms > 0) {
      return { start: Math.max(startOfToday, now - spec.ms), end: now + 60_000 };
    }
    if (rangeId === "slot") {
      const s = parseTodayHM(slotStartHM, now) || Math.max(startOfToday, now - 30 * 60_000);
      const eRaw = parseTodayHM(slotEndHM, now);
      // Include the full end minute (:59.999)
      const e = eRaw ? (eRaw + 59_999) : (now + 60_000);
      return s <= e ? { start: s, end: e } : { start: e - 59_999, end: s + 59_999 };
    }
    return { start: startOfToday, end: now + 60_000 };
  }

  function buildTodayReadSlots(events, now) {
    const startOfToday = rangeCutoff("today", now);
    const buckets = new Map(); // bucketStartMs -> { start, end, startHM, endHM, keys: Set }
    for (const ev of events) {
      if (ev.readAt < startOfToday) continue;
      const d = new Date(ev.readAt);
      const bMin = d.getMinutes() < 30 ? 0 : 30;
      const bStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), bMin, 0, 0).getTime();
      const bEnd = Math.min(bStart + 29 * 60_000, startOfToday + 23 * 3600_000 + 59 * 60_000);
      let b = buckets.get(bStart);
      if (!b) {
        b = {
          start: bStart,
          end: bEnd,
          startHM: formatHM(bStart),
          endHM: formatHM(bEnd),
          keys: new Set(),
        };
        buckets.set(bStart, b);
      }
      b.keys.add(ev.key);
    }
    return [...buckets.values()]
      .sort((a, b) => b.start - a.start)
      .slice(0, 8)
      .map((b) => ({ startHM: b.startHM, endHM: b.endHM, count: b.keys.size }));
  }

  function collectReadUnreadByKey(now, rangeId) {
    const events = loadUnreadReadLog(now);
    const { start, end } = readWindowBounds(rangeId, now);
    const byKey = new Map();
    for (const ev of events) {
      if (ev.readAt < start || ev.readAt > end) continue;
      const existing = byKey.get(ev.key);
      if (!existing) {
        byKey.set(ev.key, {
          key: ev.key,
          readAt: ev.readAt,
          readCount: 1,
          readVia: ev.via || "click",
          readTimes: [formatHM(ev.readAt)],
        });
      } else {
        existing.readCount += 1;
        if (ev.readAt > existing.readAt) {
          existing.readAt = ev.readAt;
          existing.readVia = ev.via || existing.readVia;
        }
        const hm = formatHM(ev.readAt);
        if (!existing.readTimes.includes(hm) && existing.readTimes.length < 5) {
          existing.readTimes.push(hm);
        }
      }
    }
    return byKey;
  }

  function countTodayReadUnread(now, liveKeysSet) {
    const startOfToday = rangeCutoff("today", now);
    const events = loadUnreadReadLog(now);
    const uniq = new Set();
    for (const ev of events) {
      if (ev.readAt < startOfToday) continue;
      if (liveKeysSet && !liveKeysSet.has(ev.key)) continue;
      uniq.add(ev.key);
    }
    return uniq.size;
  }

  // ---- React Fiber metadata & real timestamp extraction ----
  function fiberOf(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) return el[key];
    }
    return null;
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

  function sessionIdOfKey(key) {
    if (!key) return "";
    const idx = key.indexOf(":");
    return idx >= 0 ? key.slice(idx + 1) : key;
  }

  function sessionIdOfRow(row) {
    return sessionIdOfKey(row?.getAttribute?.("data-row-key") || "");
  }

  function matchesExplicitSessionId(obj, sid) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    if (!sid) return true;
    const ids = [obj.sessionId, obj.id, obj.uuid, obj.ref?.id, obj.rowKey, obj.key];
    for (const raw of ids) {
      if (raw === undefined || raw === null) continue;
      const s = String(raw);
      if (
        s === sid
        || s === `code:${sid}`
        || s === `chat:${sid}`
        || s === `cowork:${sid}`
        || s.endsWith(`:${sid}`)
      ) {
        return true;
      }
    }
    return false;
  }

  function extractFromSessionObj(obj, sid, acc) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    if (!matchesExplicitSessionId(obj, sid)) return;

    const orig = obj._originalSession && typeof obj._originalSession === "object" ? obj._originalSession : null;
    const srcData = obj.source && typeof obj.source === "object" && obj.source.data && typeof obj.source.data === "object"
      ? obj.source.data
      : null;

    // Prefer exact millisecond activity timestamps (updatedAtMs / timestamp / lastActivityAt),
    // and combine with minute-floored lastWorkAtMs via max so mid-turn active sessions stay fresh
    // while sessions active within the same minute break ties to the exact millisecond.
    const exactCandidates = [
      [1, "lastActivityAt", orig?.lastActivityAt],
      [1, "lastActivityAt", obj.lastActivityAt],
      [2, "updatedAtMs", obj.updatedAtMs],
      [3, "lastMessageAt", obj.lastMessageAt],
      [3, "lastMessageAt", orig?.lastMessageAt],
      [4, "updatedAt", obj.updatedAt],
      [4, "updated_at", obj.updated_at],
      [4, "updated_at", orig?.updated_at],
      [4, "lastUpdatedAt", obj.lastUpdatedAt],
      [5, "timestamp", obj.timestamp],
    ];
    for (const [prio, source, raw] of exactCandidates) {
      const ms = parseEpochMs(raw);
      if (!ms) continue;
      if (!acc.exactTs || prio < acc.exactPrio || (prio === acc.exactPrio && ms > acc.exactTs)) {
        acc.exactTs = ms;
        acc.exactPrio = prio;
        acc.exactSource = source;
      }
    }

    const workMs = parseEpochMs(obj.lastWorkAtMs);
    if (workMs && workMs > acc.lastWorkTs) {
      acc.lastWorkTs = workMs;
    }

    if (acc.exactTs || acc.lastWorkTs) {
      if (acc.lastWorkTs > acc.exactTs) {
        acc.activityTs = acc.lastWorkTs;
        acc.activitySource = "lastWorkAtMs";
      } else {
        acc.activityTs = acc.exactTs;
        acc.activitySource = acc.exactSource;
      }
    }

    const createdCandidates = [
      obj.createdAtMs,
      obj.createdAt,
      obj.created_at,
      orig?.createdAt,
      orig?.created_at,
    ];
    for (const raw of createdCandidates) {
      const ms = parseEpochMs(raw);
      if (ms && !acc.createdTs) {
        acc.createdTs = ms;
        break;
      }
    }

    if (!acc.title) {
      const t = typeof obj.title === "string" ? obj.title.trim()
        : (typeof obj.name === "string" ? obj.name.trim()
          : (typeof orig?.title === "string" ? orig.title.trim() : ""));
      if (t) acc.title = t;
    }
    if (!acc.repoName && obj.repoInfo && typeof obj.repoInfo.name === "string" && obj.repoInfo.name.trim()) {
      acc.repoName = obj.repoInfo.name.trim();
    }
    if (!acc.cwd) {
      const cwd = (typeof obj.cwd === "string" && obj.cwd.trim())
        || (typeof orig?.originCwd === "string" && orig.originCwd.trim())
        || (typeof orig?.cwd === "string" && orig.cwd.trim())
        || "";
      if (cwd) acc.cwd = cwd;
    }
    if (obj.isScratchWorkspace === true || orig?.isScratchWorkspace === true) {
      acc.isScratch = true;
    }
    if (!acc.lineageKind && typeof obj.lineageKind === "string" && obj.lineageKind) {
      acc.lineageKind = obj.lineageKind;
    }
    if (obj.isArchived === true || orig?.isArchived === true) {
      acc.isArchived = true;
    }

    // Live activity hints from React Fiber (backup when native row is hidden via display:none)
    if (obj.hasError === true) acc.fiberFailed = true;
    const live = typeof obj.liveStatus === "string" ? obj.liveStatus.toLowerCase() : "";
    if (obj.hasPendingApproval === true || live === "needs_input" || live === "waiting" || live === "approval" || live === "question") {
      acc.fiberWaiting = true;
    }
    if (obj.isRunning === true || obj.isResponding === true || live === "working" || live === "running") {
      acc.fiberRunning = true;
    }
    if (obj.isUnread === true) acc.fiberUnread = true;
    if (
      obj.hasBackgroundActivity === true
      || obj.hasBackgroundWork === true
      || obj.wakesSoon === true
      || (Array.isArray(obj.backgroundTasks) && obj.backgroundTasks.length > 0)
      || (Array.isArray(obj.loops) && obj.loops.length > 0)
    ) {
      acc.fiberBackground = true;
    }

    if (srcData && srcData !== obj) {
      extractFromSessionObj(srcData, sid, acc);
    }
    if (orig && orig !== obj && matchesExplicitSessionId(orig, sid)) {
      extractFromSessionObj(orig, sid, acc);
    }
  }

  function scanFiberContainer(container, sid, acc) {
    if (!container || typeof container !== "object") return;
    extractFromSessionObj(container, sid, acc);
    for (const k of ["session", "data", "item", "row", "entry", "source", "model", "node", "_originalSession"]) {
      const child = container[k];
      if (!child || typeof child !== "object") continue;
      extractFromSessionObj(child, sid, acc);
      if (child.source?.data && typeof child.source.data === "object") {
        extractFromSessionObj(child.source.data, sid, acc);
      }
      if (child.data && typeof child.data === "object") {
        extractFromSessionObj(child.data, sid, acc);
      }
      if (child.session && typeof child.session === "object") {
        extractFromSessionObj(child.session, sid, acc);
      }
      if (child._originalSession && typeof child._originalSession === "object") {
        extractFromSessionObj(child._originalSession, sid, acc);
      }
    }
  }

  function readRowFiberMeta(row) {
    const sid = sessionIdOfRow(row);
    const acc = {
      exactTs: 0,
      exactPrio: 99,
      exactSource: "none",
      lastWorkTs: 0,
      activityTs: 0,
      activitySource: "none",
      createdTs: 0,
      title: "",
      repoName: "",
      cwd: "",
      isScratch: false,
      lineageKind: "",
      isArchived: false,
      fiberFailed: false,
      fiberWaiting: false,
      fiberRunning: false,
      fiberBackground: false,
      fiberUnread: false,
    };
    const startNodes = [row, row.querySelector?.("[data-row]"), row.querySelector?.("[data-row-main-button]")];
    const visited = new Set();
    for (const node of startNodes) {
      let fiber = fiberOf(node);
      for (let depth = 0; fiber && depth < 36; depth++, fiber = fiber.return) {
        if (visited.has(fiber)) break;
        visited.add(fiber);
        scanFiberContainer(fiber.memoizedProps, sid, acc);
        let hook = fiber.memoizedState;
        for (let h = 0; hook && h < 20; h++, hook = hook.next) {
          const val = hook.memoizedState;
          if (!val || typeof val !== "object") continue;
          scanFiberContainer(val, sid, acc);
        }
        // Stop early once we have both exact activity timestamp + lastWorkAtMs + folder/title metadata
        if (acc.exactTs && acc.exactPrio <= 2 && acc.lastWorkTs && acc.title && (acc.repoName || acc.cwd || acc.isScratch)) {
          return acc;
        }
      }
    }
    return acc;
  }

  // ---- DOM & Project helpers ----
  function querySidebarRows() {
    const codeRows = sidebar.rows();
    if (codeRows.length > 0) return codeRows;
    return [...document.querySelectorAll('[data-row-key^="chat:"], [data-row-key^="cowork:"]')];
  }

  function findLiveRowByKey(key) {
    const rows = querySidebarRows();
    for (const r of rows) {
      if (r.hasAttribute("data-row-deleting") || r.hasAttribute("data-second-row")) continue;
      if (r.getAttribute("data-row-key") === key) return r;
    }
    return null;
  }

  function cleanTitleText(raw) {
    if (!raw) return "";
    let cleaned = String(raw)
      .replace(/\s*Forked from\b[\s\S]*$/i, "")
      .replace(/\s*Started (?:by Claude|from a suggestion)\b[\s\S]*$/i, "")
      .replace(/\s*(Running|Awaiting input|Unread response|Waiting)\b.*$/i, "")
      .replace(/[-]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    // Collapse exact duplicated title spans (e.g. visible + tooltip mirror)
    if (cleaned.length >= 6 && cleaned.length % 2 === 0) {
      const half = cleaned.slice(0, cleaned.length / 2);
      if (half === cleaned.slice(cleaned.length / 2)) cleaned = half;
    }
    return cleaned;
  }

  function cleanRowTitle(row) {
    const btn = row.querySelector("[data-row-main-button]");
    if (!btn) return "";
    let text = "";
    const walk = (node) => {
      if (node.nodeType === 3) {
        text += node.nodeValue || "";
        return;
      }
      if (node.nodeType !== 1) return;
      if (node.hasAttribute("data-ssg-timer") || node.hasAttribute("data-cdm-timer") || node.hasAttribute("data-ssg-meta")) return;
      const cls = typeof node.className === "string" ? node.className : "";
      if (/\bsr-only\b/.test(cls)) return;
      for (const child of node.childNodes) walk(child);
    };
    walk(btn);
    return cleanTitleText(text);
  }

  function normalizeLabelKey(label) {
    return String(label || "").replace(LEADING_EMOJI, "").trim().toLowerCase();
  }

  function isGenericSectionLabel(label) {
    const norm = normalizeLabelKey(label);
    return !norm || GENERIC_SECTION_LABELS.has(norm);
  }

  function projectNameFromCwd(cwd) {
    if (!cwd) return "";
    // Collapse worktree paths like /path/to/repo/.claude/worktrees/goofy-bouman -> /path/to/repo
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

  function resolveProjectInfo(row, meta, ctColors) {
    const section = row.closest("[data-group-section]");
    const secLabel = section ? sidebar.label(section).trim() : "";
    if (!isGenericSectionLabel(secLabel)) {
      const inline = section.style?.getPropertyValue("--ct-accent")?.trim();
      const color = inline
        || getComputedStyle(section).getPropertyValue("--ct-accent").trim()
        || ctColors.get(normalizeLabelKey(secLabel))
        || hashColor(secLabel);
      return { project: secLabel, projectColor: color, projectSource: "section" };
    }

    if (meta.repoName && !isGenericSectionLabel(meta.repoName)) {
      const color = ctColors.get(normalizeLabelKey(meta.repoName)) || hashColor(meta.repoName);
      return { project: meta.repoName, projectColor: color, projectSource: "repoInfo" };
    }

    if (!meta.isScratch && meta.cwd) {
      const base = projectNameFromCwd(meta.cwd);
      if (base && !isGenericSectionLabel(base)) {
        const color = ctColors.get(normalizeLabelKey(base)) || hashColor(base);
        return { project: base, projectColor: color, projectSource: "cwd" };
      }
    }

    if (meta.isScratch) {
      return { project: "临时", projectColor: "#94A3B8", projectSource: "scratch" };
    }

    return { project: "", projectColor: "#94A3B8", projectSource: "none" };
  }

  function activeSessionIdFromUrl() {
    const m = (location.pathname || "").match(/\/(?:epitaxy|code|chat|cowork)\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : "";
  }

  function hasSelectedAttr(el) {
    if (!el) return false;
    const v = el.getAttribute("data-selected");
    if (v !== null && v !== "false" && v !== "0") return true;
    if (el.getAttribute("aria-current") === "page") return true;
    if (el.getAttribute("aria-selected") === "true") return true;
    return false;
  }

  function isRowSelected(row, sid, urlSid) {
    if (urlSid && sid && sid === urlSid) return true;
    if (hasSelectedAttr(row)) return true;
    const inner = row.querySelector("[data-row], [data-row-main-button]");
    if (hasSelectedAttr(inner)) return true;
    return Boolean(row.querySelector('[aria-current="page"], [data-selected="focused"], [data-selected="open"], [data-selected="true"], [aria-selected="true"]'));
  }

  function formatRelativeTime(ts, now) {
    if (!ts) return "";
    const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
    if (diffSec < 60) return "刚刚";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d`;
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  function formatExactTime(ts, now) {
    if (!ts) return "";
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const startOfToday = rangeCutoff("today", now);
    if (ts >= startOfToday) return hm;
    return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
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

  function sidebarWidthPx() {
    const sb = document.querySelector(".dframe-sidebar");
    const w = sb ? Math.round(sb.getBoundingClientRect().right) : 0;
    return w > 120 && w < 520 ? w : 280;
  }

  function resolveRowState(row, meta, selected) {
    const domState = sidebar.rowState(row);
    if (domState !== "idle") return domState;
    if (meta.fiberFailed) return "failed";
    if (meta.fiberWaiting) return "waiting";
    if (meta.fiberRunning) return "running";
    if (meta.fiberBackground) return "background";
    if (!selected && meta.fiberUnread) return "unread";
    return "idle";
  }

  // ---- Collect & sort sessions ----
  function collectSessions() {
    const now = Date.now();
    const urlSid = activeSessionIdFromUrl();
    const ctColors = buildColorTabsMap();
    const ssgSince = readSsgStateSince();
    const rows = querySidebarRows();
    const items = [];
    const seenKeys = new Set();

    if (optimisticSelectedKey && (now > optimisticSelectedUntil || (urlSid && sessionIdOfKey(optimisticSelectedKey) === urlSid))) {
      optimisticSelectedKey = "";
    }

    for (const row of rows) {
      if (row.hasAttribute("data-row-deleting") || row.hasAttribute("data-second-row") || row.closest("[data-row-deleting]")) {
        continue;
      }
      const key = row.getAttribute("data-row-key") || "";
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);

      const sid = sessionIdOfKey(key);
      const domSelected = isRowSelected(row, sid, urlSid);
      const selected = optimisticSelectedKey ? (key === optimisticSelectedKey) : domSelected;

      const meta = readRowFiberMeta(row);
      const state = resolveRowState(row, meta, selected);
      const title = cleanTitleText(meta.title) || cleanRowTitle(row) || "未命名会话";
      const { project, projectColor, projectSource } = resolveProjectInfo(row, meta, ctColors);

      // Track live elapsed duration for timed states (reusing session-status-glow stateSince when present)
      let elapsedMs = 0;
      if (TIMED_STATES.has(state)) {
        const sharedRec = ssgSince?.[key];
        let since = sharedRec && sharedRec.state === state && typeof sharedRec.since === "number"
          ? sharedRec.since
          : 0;
        const localRec = localStateSince.get(key);
        if (!since) {
          if (localRec && localRec.state === state) {
            since = localRec.since;
          } else {
            since = now;
            localStateSince.set(key, { state, since });
          }
        } else if (!localRec || localRec.state !== state || localRec.since !== since) {
          localStateSince.set(key, { state, since });
        }
        elapsedMs = Math.max(0, now - since);
      } else {
        localStateSince.delete(key);
      }

      // Strictly use real activity timestamp; NEVER fabricate timestamps on selection/click.
      let ts = meta.activityTs || 0;
      let tsSource = meta.activityTs ? meta.activitySource : "none";

      const prevState = prevStateByKey.get(key);
      prevStateByKey.set(key, state);

      if (state === "unread") {
        recentUnreadAt.set(key, now);
      } else if (domSelected && (prevState === "unread" || (now - (recentUnreadAt.get(key) || 0) <= 3000))) {
        recentUnreadAt.delete(key);
        recordUnreadReadLocal({
          key,
          via: "click",
          title,
          project,
          projectColor,
          activityTs: ts,
        });
      }

      if (!ts) {
        // Fallback ONLY when Fiber genuinely lacks any activity timestamp field
        if (state !== "idle" && (prevState !== state || !activityCache[key])) {
          activityCache[key] = Math.max(activityCache[key] || 0, meta.createdTs || 0, now);
          cacheDirty = true;
        }
        const cached = activityCache[key] || 0;
        if (cached > (meta.createdTs || 0)) {
          ts = cached;
          tsSource = "state-cache";
        } else if (meta.createdTs) {
          ts = meta.createdTs;
          tsSource = "createdAt";
        }
      }

      items.push({
        key,
        sid,
        title,
        state,
        elapsedMs,
        selected,
        project,
        projectColor,
        projectSource,
        ts,
        tsSource,
      });
    }

    flushCache();

    items.sort((a, b) => {
      if (sortMode === "active-first") {
        const pa = STATUS_PRIORITY[a.state] || 0;
        const pb = STATUS_PRIORITY[b.state] || 0;
        if (pa !== pb) return pb - pa;
      }
      if (a.ts !== b.ts) return b.ts - a.ts;
      return a.key.localeCompare(b.key);
    });

    return { items, rawRowCount: rows.length, now };
  }

  function attachReadMeta(items, now) {
    if (filterMode !== "read-unread") return;
    const readMap = collectReadUnreadByKey(now, readTimeRange);
    for (const item of items) {
      const rec = readMap.get(item.key);
      if (rec) {
        item.readAt = rec.readAt;
        item.readCount = rec.readCount;
        item.readVia = rec.readVia;
        item.readTimes = rec.readTimes;
      } else {
        item.readAt = 0;
        item.readCount = 0;
        item.readVia = "";
        item.readTimes = null;
      }
    }
  }

  function filterSessions(items, now) {
    if (filterMode === "read-unread") {
      attachReadMeta(items, now);
      let filtered = items.filter((s) => s.readAt > 0);
      if (searchQuery) {
        filtered = filtered.filter((s) =>
          s.title.toLowerCase().includes(searchQuery) || s.project.toLowerCase().includes(searchQuery)
        );
      }
      filtered.sort((a, b) => {
        if (a.readAt !== b.readAt) return b.readAt - a.readAt;
        return b.ts - a.ts;
      });
      return filtered;
    }

    let filtered = items.filter((s) => inTimeRange(s, timeRange, now));
    if (filterMode === "active") {
      filtered = filtered.filter((s) => s.state !== "idle");
    }
    if (searchQuery) {
      filtered = filtered.filter((s) =>
        s.title.toLowerCase().includes(searchQuery) || s.project.toLowerCase().includes(searchQuery)
      );
    }
    return filtered;
  }

  // ---- Navigation ----
  function jumpToSession(key) {
    const row = findLiveRowByKey(key);
    if (!row) return;

    // Record immediately if the clicked row is currently unread
    const liveMeta = readRowFiberMeta(row);
    const liveState = resolveRowState(row, liveMeta, false);
    if (liveState === "unread") {
      const ctColors = buildColorTabsMap();
      const title = cleanTitleText(liveMeta.title) || cleanRowTitle(row) || "未命名会话";
      const { project, projectColor } = resolveProjectInfo(row, liveMeta, ctColors);
      recordUnreadReadLocal({
        key,
        via: "recent",
        title,
        project,
        projectColor,
        activityTs: liveMeta.activityTs || 0,
      });
    }

    // Highlight immediately on frame 0 without touching row order
    optimisticSelectedKey = key;
    optimisticSelectedUntil = Date.now() + 900;
    syncOpenPanelInPlace();

    const mainBtn = row.querySelector("[data-row-main-button]");
    if (VIEW_MODE === "overlay") {
      const section = row.closest("[data-group-section]");
      if (section) {
        const toggle = section.querySelector("[data-group-toggle]");
        if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
        if (section.hasAttribute("data-ct-section") && !section.hasAttribute("data-ct-expanded")) {
          const more = section.querySelector("[data-ct-more]");
          if (more && getComputedStyle(row).display === "none") more.click();
        }
      }
      if (mainBtn) mainBtn.click();
      else row.click();
      closeView();
      return;
    }

    // Inline mode: preserve .dframe-nav-scroll scroll position and don't expand hidden project blocks
    const navScroll = document.querySelector(".dframe-nav-scroll");
    const savedScrollTop = navScroll ? navScroll.scrollTop : 0;

    if (mainBtn) mainBtn.click();
    else row.click();

    if (navScroll) {
      navScroll.scrollTop = savedScrollTop;
      requestAnimationFrame(() => {
        if (isOpen && navScroll.isConnected) {
          navScroll.scrollTop = savedScrollTop;
          syncOpenPanelInPlace();
        }
      });
    } else {
      requestAnimationFrame(syncOpenPanelInPlace);
    }
  }

  // ---- Row DOM construction & in-place keyed patching ----
  function formatStatusBadge(item) {
    if (item.state === "idle") return { text: "", stale: false };
    const short = STATUS_SHORT_LABELS[item.state] || item.state;
    let elapsed = "";
    let stale = false;
    if (TIMED_STATES.has(item.state) && item.elapsedMs > 0) {
      elapsed = formatElapsedMs(item.elapsedMs);
      if (STALE_MINUTES > 0 && (item.state === "running" || item.state === "background") && item.elapsedMs >= STALE_MINUTES * 60_000) {
        stale = true;
        if (elapsed) elapsed += "!";
      }
    }
    return { text: elapsed ? `${short} ${elapsed}` : short, stale };
  }

  function buildRowTooltip(item, rel, now) {
    const parts = [];
    if (item.selected) parts.push("【当前正在看】");
    parts.push(item.title);
    if (item.project) parts.push(`[${item.project}]`);
    if (filterMode === "read-unread" && item.readAt) {
      const viaLabel = READ_VIA_LABELS[item.readVia] || "";
      const readTime = formatExactTime(item.readAt, now);
      const readRel = formatRelativeTime(item.readAt, now);
      const countNote = item.readCount > 1 ? `（共 ${item.readCount} 次：${item.readTimes.join(" / ")}）` : "";
      parts.push(`${readTime} 查看（${readRel}${viaLabel ? ` · ${viaLabel}` : ""}）${countNote}`);
    }
    if (item.state !== "idle") {
      const lbl = STATUS_LABELS[item.state] || item.state;
      const elapsed = TIMED_STATES.has(item.state) && item.elapsedMs > 0 ? formatElapsedMs(item.elapsedMs) : "";
      parts.push(elapsed ? `${lbl} (${elapsed})` : lbl);
    }
    const exact = formatExactTime(item.ts, now);
    const actPrefix = filterMode === "read-unread" ? "上次活跃 " : "";
    if (rel && exact) parts.push(`${actPrefix}${rel} (${exact})`);
    else if (rel || exact) parts.push(`${actPrefix}${rel || exact}`);
    return parts.join(" · ");
  }

  function createRowNode(key) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rs-row";
    btn.setAttribute("data-rs-key", key);

    const lead = document.createElement("span");
    lead.className = "rs-lead";
    lead.setAttribute("aria-hidden", "true");
    const dot = document.createElement("span");
    dot.className = "rs-dot";
    lead.appendChild(dot);
    const caret = document.createElement("span");
    caret.className = "rs-caret";
    lead.appendChild(caret);
    btn.appendChild(lead);

    const main = document.createElement("span");
    main.className = "rs-main";

    const titleSpan = document.createElement("span");
    titleSpan.className = "rs-title";
    main.appendChild(titleSpan);

    let tagSpan = null;
    if (SHOW_PROJECT_TAG) {
      tagSpan = document.createElement("span");
      tagSpan.className = "rs-proj";
      main.appendChild(tagSpan);
    }
    btn.appendChild(main);

    const tail = document.createElement("span");
    tail.className = "rs-tail";

    const curSpan = document.createElement("span");
    curSpan.className = "rs-cur";
    curSpan.textContent = "在看";
    tail.appendChild(curSpan);

    const statusSpan = document.createElement("span");
    statusSpan.className = "rs-status";
    tail.appendChild(statusSpan);

    const timeSpan = document.createElement("span");
    timeSpan.className = "rs-time";
    if (!SHOW_RELATIVE_TIME) timeSpan.style.display = "none";
    tail.appendChild(timeSpan);
    btn.appendChild(tail);

    return { btn, titleSpan, tagSpan, curSpan, statusSpan, timeSpan };
  }

  function patchRowNode(node, item, now) {
    const { btn, titleSpan, tagSpan, statusSpan, timeSpan } = node;
    if (btn.getAttribute("data-state") !== item.state) {
      btn.setAttribute("data-state", item.state);
    }
    if (item.selected) {
      if (btn.getAttribute("data-selected") !== "1") btn.setAttribute("data-selected", "1");
    } else if (btn.hasAttribute("data-selected")) {
      btn.removeAttribute("data-selected");
    }

    const stateColor = STATUS_COLORS[item.state] || STATUS_COLORS.idle;
    if (btn.style.getPropertyValue("--rs-state-color") !== stateColor) {
      btn.style.setProperty("--rs-state-color", stateColor);
    }

    if (titleSpan.textContent !== item.title) {
      titleSpan.textContent = item.title;
    }

    if (tagSpan) {
      const label = item.project || "无项目";
      const color = item.project ? item.projectColor : "#94A3B8";
      if (tagSpan.textContent !== label) tagSpan.textContent = label;
      if (tagSpan.style.getPropertyValue("--rs-proj-color") !== color) {
        tagSpan.style.setProperty("--rs-proj-color", color);
      }
    }

    const badge = formatStatusBadge(item);
    if (badge.text) {
      if (statusSpan.textContent !== badge.text) statusSpan.textContent = badge.text;
      if (statusSpan.getAttribute("data-show") !== "1") statusSpan.setAttribute("data-show", "1");
      const staleVal = badge.stale ? "1" : "0";
      if (statusSpan.getAttribute("data-stale") !== staleVal) statusSpan.setAttribute("data-stale", staleVal);
    } else {
      if (statusSpan.hasAttribute("data-show")) statusSpan.removeAttribute("data-show");
      if (statusSpan.hasAttribute("data-stale")) statusSpan.removeAttribute("data-stale");
    }

    const rel = SHOW_RELATIVE_TIME ? formatRelativeTime(item.ts, now) : "";
    if (timeSpan) {
      if (filterMode === "read-unread" && item.readAt) {
        const readTag = `${formatHM(item.readAt)} 看`;
        if (timeSpan.textContent !== readTag) timeSpan.textContent = readTag;
        if (timeSpan.getAttribute("data-read-tag") !== "1") timeSpan.setAttribute("data-read-tag", "1");
        timeSpan.style.display = "";
      } else {
        if (timeSpan.hasAttribute("data-read-tag")) timeSpan.removeAttribute("data-read-tag");
        if (timeSpan.textContent !== rel) timeSpan.textContent = rel;
        // On active rows, the live status+elapsed badge replaces redundant "刚刚" to keep rows crisp
        timeSpan.style.display = (!badge.text && rel) ? "" : "none";
      }
    }

    const tip = buildRowTooltip(item, rel, now);
    if (btn.title !== tip) btn.title = tip;
  }

  const rsFlashTimers = new WeakMap();

  function flashRowNode(btn, flashColor = "") {
    if (!btn) return;
    const prev = rsFlashTimers.get(btn);
    if (prev) clearTimeout(prev);
    btn.removeAttribute("data-rs-flash");
    if (flashColor) btn.style.setProperty("--rs-flash-color", flashColor);
    else btn.style.removeProperty("--rs-flash-color");
    void btn.offsetWidth;
    btn.setAttribute("data-rs-flash", "1");
    rsFlashTimers.set(btn, setTimeout(() => {
      btn.removeAttribute("data-rs-flash");
      btn.style.removeProperty("--rs-flash-color");
      rsFlashTimers.delete(btn);
    }, 2080));
  }

  function locateSession(targetSid = "", flashColor = "") {
    if (!isOpen || !listEl) return false;
    const { items, now } = collectSessions();
    const cur = targetSid
      ? items.find((i) => i.sid === targetSid || i.key === targetSid || sessionIdOfKey(i.key) === targetSid)
      : items.find((i) => i.selected);
    if (!cur) return false;

    const existing = rowNodeMap.get(cur.key);
    if (existing && existing.btn.isConnected) {
      existing.btn.scrollIntoView({ behavior: "smooth", block: "center" });
      flashRowNode(existing.btn, flashColor);
      return true;
    }

    // Target session is outside the current filter/range/limit: widen only what's needed to reveal it
    let needRebuild = false;
    if (searchQuery) {
      searchQuery = "";
      if (searchEl) searchEl.value = "";
      needRebuild = true;
    }
    if (filterMode === "active" && cur.state === "idle") {
      filterMode = "all";
      needRebuild = true;
    } else if (filterMode === "read-unread") {
      const readMap = collectReadUnreadByKey(now, readTimeRange);
      if (!readMap.has(cur.key)) {
        filterMode = "all";
        needRebuild = true;
      }
    }
    if (filterMode !== "read-unread" && !inTimeRange(cur, timeRange, now)) {
      const nextRange = TIME_RANGES.find((r) => inTimeRange(cur, r.id, now))?.id || "all";
      timeRange = nextRange;
      needRebuild = true;
    }

    const willContainIdx = needRebuild
      ? filterSessions(items, now).findIndex((s) => s.key === cur.key)
      : frozenKeys.indexOf(cur.key);
    if (willContainIdx >= MAX_ITEMS && !expandedLimit) {
      expandedLimit = true;
      needRebuild = true;
    }

    if (needRebuild) {
      renderToolbarPills();
      rebuildSnapshot(false);
    } else {
      syncOpenPanelInPlace();
    }

    requestAnimationFrame(() => {
      const revealed = rowNodeMap.get(cur.key);
      if (revealed && revealed.btn.isConnected) {
        revealed.btn.scrollIntoView({ behavior: "smooth", block: "center" });
        flashRowNode(revealed.btn, flashColor);
      }
    });
    return true;
  }

  function locateCurrentSession() {
    locateSession();
  }

  function updateCurrentContext(items, visibleSet) {
    const cur = items.find((i) => i.selected) || null;
    let activeTotal = 0;
    let topActiveState = "running";
    let topActivePrio = 0;
    for (const it of items) {
      if (it.state !== "idle") {
        activeTotal += 1;
        const p = STATUS_PRIORITY[it.state] || 0;
        if (p > topActivePrio) {
          topActivePrio = p;
          topActiveState = it.state;
        }
      }
    }

    // Live active-count indicator inside the "仅活跃" filter pill
    if (activeFilterBadgeEl) {
      if (activeTotal > 0) {
        const accent = STATUS_COLORS[topActiveState] || STATUS_COLORS.running;
        activeFilterBadgeEl.style.display = "";
        activeFilterBadgeEl.style.setProperty("--rs-pill-accent", accent);
        const numSpan = activeFilterBadgeEl.lastElementChild;
        if (numSpan && numSpan.textContent !== String(activeTotal)) numSpan.textContent = String(activeTotal);
      } else {
        activeFilterBadgeEl.style.display = "none";
      }
    }

    // Live today read-unread count inside the "看过未读" filter pill
    if (readFilterBadgeEl) {
      const liveKeys = new Set(items.map((i) => i.key));
      const todayReadCount = countTodayReadUnread(Date.now(), liveKeys);
      if (todayReadCount > 0) {
        readFilterBadgeEl.style.display = "";
        readFilterBadgeEl.style.setProperty("--rs-pill-accent", STATUS_COLORS.unread || "#22C55E");
        const numSpan = readFilterBadgeEl.lastElementChild;
        if (numSpan && numSpan.textContent !== String(todayReadCount)) numSpan.textContent = String(todayReadCount);
      } else {
        readFilterBadgeEl.style.display = "none";
      }
    }

    // Toolbar "定位当前" crosshair button
    if (locateBtnEl) {
      if (cur) {
        const c = STATUS_COLORS[cur.state] || STATUS_COLORS.idle;
        locateBtnEl.setAttribute("data-has-current", "1");
        locateBtnEl.setAttribute("data-state", cur.state);
        locateBtnEl.style.setProperty("--rs-loc-color", c);
        locateBtnEl.title = `定位当前正在看的对话：${cur.title}`;
      } else {
        locateBtnEl.setAttribute("data-has-current", "0");
        locateBtnEl.removeAttribute("data-state");
        locateBtnEl.title = "当前未打开会话";
      }
    }

    // Sticky "正在看" bar: shown ONLY when the currently viewed session is NOT in the visible rows
    if (currentBarEl) {
      if (cur && !visibleSet.has(cur.key)) {
        const c = STATUS_COLORS[cur.state] || STATUS_COLORS.idle;
        const badge = formatStatusBadge(cur);
        currentBarEl.hidden = false;
        currentBarEl.style.setProperty("--rs-state-color", c);
        currentBarEl.style.setProperty("--rs-cur-strip-accent", cur.state !== "idle" ? c : "var(--rs-cur-bar)");
        const titleEl = currentBarEl.querySelector(".rs-cb-title");
        if (titleEl && titleEl.textContent !== cur.title) titleEl.textContent = cur.title;
        const statusEl = currentBarEl.querySelector(".rs-status");
        if (statusEl) {
          if (badge.text) {
            if (statusEl.textContent !== badge.text) statusEl.textContent = badge.text;
            statusEl.setAttribute("data-show", "1");
            statusEl.setAttribute("data-stale", badge.stale ? "1" : "0");
          } else {
            statusEl.removeAttribute("data-show");
            statusEl.removeAttribute("data-stale");
          }
        }
        currentBarEl.title = `当前正在看（不在当前筛选范围内）：${cur.title} · 点击定位`;
      } else {
        currentBarEl.hidden = true;
      }
    }
  }

  function updateRefreshButton() {
    if (!refreshBtnEl) return;
    if (pendingDriftCount > 0) {
      refreshBtnEl.setAttribute("data-has-updates", "1");
      refreshBtnEl.innerHTML = `${REFRESH_SVG}<span>${pendingDriftCount}</span>`;
      refreshBtnEl.title = `有 ${pendingDriftCount} 条对话有新动态，点击按最新时间重新排序`;
    } else {
      refreshBtnEl.removeAttribute("data-has-updates");
      refreshBtnEl.innerHTML = REFRESH_SVG;
      refreshBtnEl.title = "按最新活跃时间重新排序";
    }
  }

  function renderEmptyState() {
    if (!listEl) return;
    for (const node of rowNodeMap.values()) node.btn.remove();
    rowNodeMap.clear();
    if (moreBtnEl) {
      moreBtnEl.remove();
      moreBtnEl = null;
    }
    if (!emptyEl) {
      emptyEl = document.createElement("div");
      emptyEl.className = "rs-empty";
    }
    emptyEl.innerHTML = "";
    const msg = document.createElement("div");
    if (filterMode === "read-unread") {
      const now = Date.now();
      const todayCount = countTodayReadUnread(now, null);
      if (readTimeRange === "slot" && slotStartHM && slotEndHM) {
        msg.textContent = `今天 ${slotStartHM}–${slotEndHM} 没有点过的未读会话`;
      } else if (readTimeRange === "today") {
        msg.textContent = "今天还没有记录到点击查看的未读会话";
      } else {
        const rLabel = READ_TIME_RANGES.find((r) => r.id === readTimeRange)?.label || readTimeRange;
        msg.textContent = `近 ${rLabel} 没有点过的未读会话`;
      }
      emptyEl.appendChild(msg);
      if (readTimeRange !== "today" && todayCount > 0) {
        const fallbackBtn = document.createElement("button");
        fallbackBtn.type = "button";
        fallbackBtn.className = "rs-empty-btn";
        fallbackBtn.textContent = `查看今天全部 (${todayCount})`;
        fallbackBtn.addEventListener("click", () => {
          readTimeRange = "today";
          expandedLimit = false;
          renderToolbarPills();
          rebuildSnapshot(true);
        });
        emptyEl.appendChild(fallbackBtn);
      } else if (todayCount === 0) {
        const hint = document.createElement("div");
        hint.style.cssText = "margin-top:6px;font-size:10.5px;opacity:0.7;line-height:1.45;";
        hint.textContent = "点顶部「未读」胶囊、快捷键或侧边栏未读行后，会自动记录查看时间";
        emptyEl.appendChild(hint);
      }
      if (emptyEl.parentElement !== listEl) listEl.appendChild(emptyEl);
      return;
    }

    const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || "";
    msg.textContent = filterMode === "active"
      ? `${rangeLabel}没有活跃中的会话`
      : `${rangeLabel}没有匹配的对话`;
    emptyEl.appendChild(msg);
    if (timeRange !== "all") {
      const nextRange = timeRange === "today" ? "7d" : "all";
      const nextLabel = nextRange === "7d" ? "查看近 7 天" : "查看全部对话";
      const fallbackBtn = document.createElement("button");
      fallbackBtn.type = "button";
      fallbackBtn.className = "rs-empty-btn";
      fallbackBtn.textContent = nextLabel;
      fallbackBtn.addEventListener("click", () => {
        timeRange = nextRange;
        expandedLimit = false;
        renderToolbarPills();
        rebuildSnapshot(true);
      });
      emptyEl.appendChild(fallbackBtn);
    }
    if (emptyEl.parentElement !== listEl) listEl.appendChild(emptyEl);
  }

  function reconcileVisibleRows(items, byKey, now) {
    if (!listEl) return;
    const totalCount = frozenKeys.length;
    if (countEl) countEl.textContent = `${totalCount} 条`;

    if (totalCount === 0) {
      renderEmptyState();
      updateCurrentContext(items, new Set());
      return;
    }

    if (emptyEl) {
      emptyEl.remove();
      emptyEl = null;
    }

    const limit = expandedLimit ? totalCount : MAX_ITEMS;
    const visibleKeys = frozenKeys.slice(0, limit);
    const visibleSet = new Set(visibleKeys);

    // Remove nodes no longer in visibleKeys
    for (const [key, node] of rowNodeMap) {
      if (!visibleSet.has(key)) {
        node.btn.remove();
        rowNodeMap.delete(key);
      }
    }

    // Ensure nodes exist, are patched in place, and sit in exact frozenKeys order without wiping DOM
    let cursor = listEl.firstElementChild;
    for (const key of visibleKeys) {
      const item = byKey.get(key);
      if (!item) continue;
      let node = rowNodeMap.get(key);
      if (!node) {
        node = createRowNode(key);
        rowNodeMap.set(key, node);
      }
      patchRowNode(node, item, now);
      if (cursor !== node.btn) {
        listEl.insertBefore(node.btn, cursor || null);
      } else {
        cursor = cursor.nextElementSibling;
      }
    }

    const remaining = totalCount - visibleKeys.length;
    if (remaining > 0) {
      if (!moreBtnEl) {
        moreBtnEl = document.createElement("button");
        moreBtnEl.type = "button";
        moreBtnEl.className = "rs-more";
        moreBtnEl.addEventListener("click", () => {
          expandedLimit = true;
          syncOpenPanelInPlace();
        });
      }
      const moreText = `展开全部（还有 ${remaining} 条）`;
      if (moreBtnEl.textContent !== moreText) moreBtnEl.textContent = moreText;
      if (listEl.lastElementChild !== moreBtnEl) listEl.appendChild(moreBtnEl);
    } else if (moreBtnEl) {
      moreBtnEl.remove();
      moreBtnEl = null;
    }

    updateCurrentContext(items, visibleSet);
  }

  function syncPanelTheme() {
    if (!panelEl) return;
    const nextTheme = detectDarkMode() ? "dark" : "light";
    if (panelEl.getAttribute("data-theme") !== nextTheme) {
      panelEl.setAttribute("data-theme", nextTheme);
      applySsgThemeVars(panelEl);
    }
  }

  function rebuildSnapshot(resetScroll = false) {
    if (!isOpen || !listEl) return;
    syncPanelTheme();
    const { items, now } = collectSessions();
    lastSnapshotTotalSessions = items.length;
    const byKey = new Map(items.map((s) => [s.key, s]));
    const filtered = filterSessions(items, now);

    frozenKeys = filtered.map((s) => s.key);
    frozenSet = new Set(frozenKeys);
    frozenTsByKey = new Map(filtered.map((s) => [s.key, filterMode === "read-unread" ? (s.readAt || 0) : s.ts]));
    pendingDriftCount = 0;

    const navScroll = VIEW_MODE === "inline" ? document.querySelector(".dframe-nav-scroll") : panelEl;
    const prevScrollTop = navScroll ? navScroll.scrollTop : 0;

    reconcileVisibleRows(items, byKey, now);
    updateRefreshButton();

    if (navScroll) {
      navScroll.scrollTop = resetScroll ? 0 : prevScrollTop;
    }
  }

  function syncOpenPanelInPlace() {
    if (!isOpen || !listEl) return;
    syncPanelTheme();
    const { items, now } = collectSessions();
    if (filterMode === "read-unread") attachReadMeta(items, now);

    // If panel opened before Claude finished mounting sidebar rows, hydrate once rows appear
    if (lastSnapshotTotalSessions === 0 && items.length > 0 && frozenKeys.length === 0) {
      rebuildSnapshot(false);
      return;
    }

    const byKey = new Map(items.map((s) => [s.key, s]));

    // Only prune sessions that were genuinely deleted/removed from Claude's sidebar DOM
    if (items.length > 0) {
      const surviving = frozenKeys.filter((k) => byKey.has(k));
      if (surviving.length !== frozenKeys.length) {
        frozenKeys = surviving;
        frozenSet = new Set(frozenKeys);
      }
    }

    const navScroll = VIEW_MODE === "inline" ? document.querySelector(".dframe-nav-scroll") : panelEl;
    const prevScrollTop = navScroll ? navScroll.scrollTop : 0;

    reconcileVisibleRows(items, byKey, now);

    // Compute genuine order drift for the non-intrusive ↻ refresh button (never auto-jump rows!)
    const liveFiltered = filterSessions(items, now);
    const frozenRank = new Map(frozenKeys.map((k, idx) => [k, idx]));
    let drift = 0;
    for (let liveIdx = 0; liveIdx < liveFiltered.length; liveIdx++) {
      const s = liveFiltered[liveIdx];
      if (!frozenSet.has(s.key)) {
        drift += 1;
        continue;
      }
      const oldTs = frozenTsByKey.get(s.key) || 0;
      const curTs = filterMode === "read-unread" ? (s.readAt || 0) : s.ts;
      const oldIdx = frozenRank.get(s.key);
      if (oldIdx > 0 && curTs - oldTs >= 5_000 && liveIdx < oldIdx) {
        const prevKeyAbove = frozenKeys[oldIdx - 1];
        const prevTsAbove = frozenTsByKey.get(prevKeyAbove) || 0;
        if (curTs > prevTsAbove) drift += 1;
      }
    }
    if (drift !== pendingDriftCount) {
      pendingDriftCount = drift;
      updateRefreshButton();
    }

    if (navScroll && Math.abs(navScroll.scrollTop - prevScrollTop) > 1) {
      navScroll.scrollTop = prevScrollTop;
    }
  }

  // ---- Build Panel Shell ----
  function ensurePanelShell() {
    if (panelEl && panelEl.isConnected) return panelEl;
    panelEl = document.createElement("div");
    panelEl.setAttribute("data-rs-panel", "");
    applySsgThemeVars(panelEl);

    const toolbar = document.createElement("div");
    toolbar.className = "rs-toolbar";

    const topRow = document.createElement("div");
    topRow.className = "rs-toolbar-top";

    searchEl = document.createElement("input");
    searchEl.className = "rs-search";
    searchEl.type = "search";
    searchEl.placeholder = "筛选最近对话或项目…";
    searchEl.value = searchQuery;
    const applySearch = () => {
      const next = searchEl.value.trim().toLowerCase();
      if (next === searchQuery) return;
      searchQuery = next;
      expandedLimit = false;
      rebuildSnapshot(true);
    };
    searchEl.addEventListener("compositionstart", () => { isComposing = true; });
    searchEl.addEventListener("compositionend", () => {
      isComposing = false;
      applySearch();
    });
    searchEl.addEventListener("input", () => {
      if (!isComposing) applySearch();
    });
    topRow.appendChild(searchEl);

    locateBtnEl = document.createElement("button");
    locateBtnEl.type = "button";
    locateBtnEl.className = "rs-locate";
    locateBtnEl.innerHTML = LOCATE_SVG;
    locateBtnEl.title = "定位当前正在看的对话";
    locateBtnEl.addEventListener("click", locateCurrentSession);
    topRow.appendChild(locateBtnEl);

    refreshBtnEl = document.createElement("button");
    refreshBtnEl.type = "button";
    refreshBtnEl.className = "rs-refresh";
    refreshBtnEl.innerHTML = REFRESH_SVG;
    refreshBtnEl.title = "按最新活跃时间重新排序";
    refreshBtnEl.addEventListener("click", () => rebuildSnapshot(false));
    topRow.appendChild(refreshBtnEl);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "rs-close";
    closeBtn.textContent = VIEW_MODE === "inline" ? "返回" : "关闭";
    closeBtn.title = VIEW_MODE === "inline" ? "返回项目分组视图" : "关闭最近对话面板";
    closeBtn.addEventListener("click", closeView);
    topRow.appendChild(closeBtn);
    toolbar.appendChild(topRow);

    rangeBarEl = document.createElement("div");
    rangeBarEl.className = "rs-range-bar";
    toolbar.appendChild(rangeBarEl);

    slotBarEl = document.createElement("div");
    slotBarEl.className = "rs-slot-bar";
    slotBarEl.hidden = true;
    toolbar.appendChild(slotBarEl);

    pillsEl = document.createElement("div");
    pillsEl.className = "rs-toolbar-pills";
    toolbar.appendChild(pillsEl);

    panelEl.appendChild(toolbar);

    currentBarEl = document.createElement("button");
    currentBarEl.type = "button";
    currentBarEl.className = "rs-current-bar";
    currentBarEl.hidden = true;
    currentBarEl.innerHTML = '<span class="rs-cur">在看</span><span class="rs-cb-title"></span><span class="rs-status"></span><span class="rs-cb-go">定位 ↗</span>';
    currentBarEl.addEventListener("click", locateCurrentSession);
    panelEl.appendChild(currentBarEl);

    listEl = document.createElement("div");
    listEl.className = "rs-list";
    // Delegated click listener ensures clicks never drop during in-place updates
    listEl.addEventListener("click", (e) => {
      const rowBtn = e.target instanceof Element ? e.target.closest("button.rs-row[data-rs-key]") : null;
      if (!rowBtn) return;
      const key = rowBtn.getAttribute("data-rs-key");
      if (key) jumpToSession(key);
    });
    panelEl.appendChild(listEl);

    renderToolbarPills();
    updateRefreshButton();
    return panelEl;
  }

  function renderSlotBar() {
    if (!slotBarEl) return;
    if (filterMode !== "read-unread" || readTimeRange !== "slot") {
      slotBarEl.hidden = true;
      return;
    }
    const now = Date.now();
    const events = loadUnreadReadLog(now);
    ensureDefaultSlotBounds(now, events);
    slotBarEl.hidden = false;
    slotBarEl.innerHTML = "";

    const inputRow = document.createElement("div");
    inputRow.className = "rs-slot-inputs";

    const startInput = document.createElement("input");
    startInput.type = "time";
    startInput.className = "rs-slot-time";
    startInput.value = slotStartHM;
    startInput.title = "今天开始时间";
    startInput.addEventListener("change", () => {
      if (startInput.value) {
        slotStartHM = startInput.value;
        expandedLimit = false;
        renderSlotBar();
        rebuildSnapshot(true);
      }
    });

    const sep = document.createElement("span");
    sep.textContent = "~";

    const endInput = document.createElement("input");
    endInput.type = "time";
    endInput.className = "rs-slot-time";
    endInput.value = slotEndHM;
    endInput.title = "今天结束时间";
    endInput.addEventListener("change", () => {
      if (endInput.value) {
        slotEndHM = endInput.value;
        expandedLimit = false;
        renderSlotBar();
        rebuildSnapshot(true);
      }
    });

    inputRow.append(startInput, sep, endInput);
    slotBarEl.appendChild(inputRow);

    const slots = buildTodayReadSlots(events, now);
    if (slots.length > 0) {
      const chips = document.createElement("div");
      chips.className = "rs-slot-chips";
      for (const s of slots) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "rs-slot-chip";
        const active = slotStartHM === s.startHM && slotEndHM === s.endHM;
        if (active) chip.setAttribute("data-active", "1");
        chip.textContent = `${s.startHM}–${s.endHM} (${s.count})`;
        chip.title = `筛选今天 ${s.startHM} 到 ${s.endHM} 期间点击查看的未读会话`;
        chip.addEventListener("click", () => {
          slotStartHM = s.startHM;
          slotEndHM = s.endHM;
          expandedLimit = false;
          renderSlotBar();
          rebuildSnapshot(true);
        });
        chips.appendChild(chip);
      }
      slotBarEl.appendChild(chips);
    } else {
      const hint = document.createElement("div");
      hint.className = "rs-slot-hint";
      hint.textContent = "今天有未读查看记录后，这里会自动生成半小时快捷时段";
      slotBarEl.appendChild(hint);
    }
  }

  function renderToolbarPills() {
    if (rangeBarEl) {
      rangeBarEl.innerHTML = "";
      if (filterMode === "read-unread") {
        rangeBarEl.setAttribute("data-cols", "6");
        rangeBarEl.setAttribute("data-mode", "read-unread");
        for (const r of READ_TIME_RANGES) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "rs-range-btn";
          if (readTimeRange === r.id) b.setAttribute("data-active", "1");
          b.textContent = r.label;
          b.title = r.id === "slot"
            ? "按今天半小时快捷时段或自定义起止时间筛选"
            : (r.id === "today" ? "今天全部点击查看的未读会话" : `最近 ${r.label} 内点击查看的未读会话`);
          b.addEventListener("click", () => {
            readTimeRange = r.id;
            expandedLimit = false;
            renderToolbarPills();
            rebuildSnapshot(true);
          });
          rangeBarEl.appendChild(b);
        }
      } else {
        rangeBarEl.removeAttribute("data-cols");
        rangeBarEl.removeAttribute("data-mode");
        for (const r of TIME_RANGES) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "rs-range-btn";
          if (timeRange === r.id) b.setAttribute("data-active", "1");
          b.textContent = r.label;
          b.addEventListener("click", () => {
            timeRange = r.id;
            expandedLimit = false;
            renderToolbarPills();
            rebuildSnapshot(true);
          });
          rangeBarEl.appendChild(b);
        }
      }
    }
    renderSlotBar();
    if (!pillsEl) return;
    pillsEl.innerHTML = "";

    const mkPill = (label, active, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rs-pill";
      if (active) b.setAttribute("data-active", "1");
      b.textContent = label;
      b.addEventListener("click", onClick);
      return b;
    };

    const activePill = mkPill("仅活跃", filterMode === "active", () => {
      filterMode = filterMode === "active" ? "all" : "active";
      expandedLimit = false;
      renderToolbarPills();
      rebuildSnapshot(true);
    });
    activeFilterBadgeEl = document.createElement("span");
    activeFilterBadgeEl.className = "rs-pill-badge";
    activeFilterBadgeEl.style.display = "none";
    activeFilterBadgeEl.innerHTML = "<i></i><span>0</span>";
    activePill.appendChild(activeFilterBadgeEl);
    pillsEl.appendChild(activePill);

    const readPill = mkPill("看过未读", filterMode === "read-unread", () => {
      filterMode = filterMode === "read-unread" ? "all" : "read-unread";
      expandedLimit = false;
      renderToolbarPills();
      rebuildSnapshot(true);
    });
    readPill.setAttribute("data-kind", "read-unread");
    readPill.title = "查看今天点击看过的未读（已完成）会话，支持短时间段快速筛选";
    readFilterBadgeEl = document.createElement("span");
    readFilterBadgeEl.className = "rs-pill-badge";
    readFilterBadgeEl.style.display = "none";
    readFilterBadgeEl.innerHTML = "<i></i><span>0</span>";
    readPill.appendChild(readFilterBadgeEl);
    pillsEl.appendChild(readPill);

    if (filterMode !== "read-unread") {
      pillsEl.appendChild(mkPill(sortMode === "recent" ? "按时间" : "活跃优先", true, () => {
        sortMode = sortMode === "recent" ? "active-first" : "recent";
        renderToolbarPills();
        rebuildSnapshot(true);
      }));
    }

    countEl = document.createElement("span");
    countEl.className = "rs-count";
    pillsEl.appendChild(countEl);
  }

  // ---- Open / Close view ----
  function mountInlinePanel(navScroll, shell) {
    const summary = navScroll.querySelector(":scope > [data-ssg-summary]");
    if (summary) {
      if (summary.nextSibling !== shell) summary.after(shell);
    } else if (navScroll.firstChild !== shell) {
      navScroll.prepend(shell);
    }
  }

  function openView() {
    isOpen = true;
    const navScroll = document.querySelector(".dframe-nav-scroll");
    if (VIEW_MODE === "overlay") {
      if (!overlayEl || !overlayEl.isConnected) {
        overlayEl = document.createElement("div");
        overlayEl.setAttribute("data-rs-overlay", "");
        document.body.appendChild(overlayEl);
      }
      overlayEl.style.setProperty("--rs-left", `${sidebarWidthPx()}px`);
      overlayEl.setAttribute("data-theme", detectDarkMode() ? "dark" : "light");
      const shell = ensurePanelShell();
      if (shell.parentElement !== overlayEl) overlayEl.appendChild(shell);
    } else if (navScroll) {
      navScroll.setAttribute("data-rs-inline-open", "1");
      const shell = ensurePanelShell();
      mountInlinePanel(navScroll, shell);
      navScroll.scrollTop = 0;
    }
    updateEntry(true);
    rebuildSnapshot(true);
  }

  function closeView() {
    isOpen = false;
    searchQuery = "";
    isComposing = false;
    expandedLimit = false;
    frozenKeys = [];
    frozenSet = new Set();
    frozenTsByKey = new Map();
    lastSnapshotTotalSessions = 0;
    pendingDriftCount = 0;
    optimisticSelectedKey = "";
    rowNodeMap.clear();
    moreBtnEl = null;
    emptyEl = null;
    const navScroll = document.querySelector(".dframe-nav-scroll");
    if (navScroll) navScroll.removeAttribute("data-rs-inline-open");
    if (panelEl) panelEl.remove();
    panelEl = null;
    listEl = null;
    searchEl = null;
    locateBtnEl = null;
    refreshBtnEl = null;
    currentBarEl = null;
    rangeBarEl = null;
    slotBarEl = null;
    pillsEl = null;
    activeFilterBadgeEl = null;
    readFilterBadgeEl = null;
    countEl = null;
    if (overlayEl) {
      overlayEl.remove();
      overlayEl = null;
    }
    updateEntry(true);
  }

  function toggleView() {
    isOpen ? closeView() : openView();
  }

  // ---- Sidebar Entry Button ----
  let lastEntryUpdateAt = 0;
  function updateEntry(force = false) {
    const now = performance.now();
    if (!force && !isOpen && entryEl && entryEl.isConnected && now - lastEntryUpdateAt < 300) return;
    lastEntryUpdateAt = now;

    const navScroll = document.querySelector(".dframe-nav-scroll");
    const host = navScroll?.parentElement ?? sidebar.sections()[0]?.parentElement ?? null;
    if (!host) return;
    if (!entryEl || !entryEl.isConnected) {
      entryEl = document.createElement("button");
      entryEl.type = "button";
      entryEl.setAttribute("data-rs-entry", "");
      entryEl.addEventListener("click", toggleView);
      if (navScroll && navScroll.parentElement === host) host.insertBefore(entryEl, navScroll);
      else host.prepend(entryEl);
    }

    const rows = querySidebarRows();
    let activeCount = 0;
    for (const r of rows) {
      if (r.hasAttribute("data-row-deleting") || r.hasAttribute("data-second-row")) continue;
      if (sidebar.rowState(r) !== "idle") activeCount += 1;
    }

    const entrySig = `${isOpen ? 1 : 0}:${activeCount}:${rows.length}:${SHORTCUT_LABEL}`;
    if (entrySig === lastEntrySig && entryEl.childNodes.length > 0) return;
    lastEntrySig = entrySig;

    entryEl.setAttribute("data-open", isOpen ? "1" : "0");
    entryEl.innerHTML = `<span class="rs-e-ico">${ALARM_SVG}</span>`
      + `<span>最近对话</span>`
      + `<span class="rs-e-meta">`
      + (activeCount > 0 ? `<span class="rs-e-active"><i></i>${activeCount}</span>` : `<span>${rows.length}</span>`)
      + (SHORTCUT_LABEL ? `<span class="rs-e-kbd">${SHORTCUT_LABEL}</span>` : "")
      + `</span>`;
  }

  // ---- Keyboard shortcuts ----
  let lastSoloTapAt = 0;
  let soloDownCode = null;
  let soloCanceled = false;

  function onKeyDown(e) {
    if (e.isComposing) return;
    if (e.key === "Escape" && isOpen) {
      if (searchEl && document.activeElement === searchEl && searchEl.value) {
        e.preventDefault();
        e.stopPropagation();
        searchEl.value = "";
        searchQuery = "";
        expandedLimit = false;
        rebuildSnapshot(true);
        return;
      }
      // In inline mode, never hijack Escape while the user is typing/stopping generation in the main chat
      if (VIEW_MODE === "overlay" || (panelEl && panelEl.contains(document.activeElement))) {
        e.preventDefault();
        e.stopPropagation();
        closeView();
      }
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
        e.preventDefault();
        e.stopPropagation();
        toggleView();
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
    if (e.code === soloDownCode && !soloCanceled) {
      const now = Date.now();
      if (PARSED_SHORTCUT.kind === "solo-mod") {
        toggleView();
      } else if (PARSED_SHORTCUT.kind === "double-mod") {
        if (now - lastSoloTapAt < 380) {
          lastSoloTapAt = 0;
          toggleView();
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

  function onSsgThemeChanged(e) {
    ssgPrefs = readSsgPrefs(e?.detail);
    STATUS_COLORS = ssgPrefs.colors;
    STALE_MINUTES = ssgPrefs.staleMinutes;
    CUR_ACCENT = ssgPrefs.curAccent;
    CUR_LEVEL = ssgPrefs.curLevel;
    CUR_IS_LIGHT = ssgPrefs.curIsLight;
    BG_LEVEL = ssgPrefs.bgLevel;
    if (panelEl) applySsgThemeVars(panelEl);
    if (isOpen) syncOpenPanelInPlace();
  }

  function onUnreadReadLogged() {
    if (!isOpen) return;
    if (filterMode === "read-unread") {
      if (readTimeRange === "slot") renderSlotBar();
      if (frozenKeys.length === 0) {
        rebuildSnapshot(false);
        return;
      }
    }
    syncOpenPanelInPlace();
  }

  function onLocateSessionEvent(e) {
    if (!isOpen || !e?.detail) return;
    if (locateSession(e.detail.sessionId || "", e.detail.color || "")) {
      e.detail.handled = true;
    }
  }

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("cdm:ssg-theme-changed", onSsgThemeChanged);
  window.addEventListener("cdm:unread-read-logged", onUnreadReadLogged);
  window.addEventListener("cdm:locate-session", onLocateSessionEvent);

  // Periodic in-place refresh for live status timers & relative timestamps (every 2s while open; never reorders)
  const tickId = setInterval(() => {
    if (isOpen) syncOpenPanelInPlace();
  }, 2_000);

  // ---- Sync with page mutations ----
  function sync(hint) {
    // Skip main-chat streaming mutations that didn't touch the sidebar or URL
    if (hint && !hint.sidebarChanged && !hint.urlChanged && entryEl && entryEl.isConnected) {
      return;
    }
    updateEntry(false);
    if (isOpen) {
      const navScroll = document.querySelector(".dframe-nav-scroll");
      if (VIEW_MODE === "inline" && navScroll && !navScroll.hasAttribute("data-rs-inline-open")) {
        navScroll.setAttribute("data-rs-inline-open", "1");
      }
      if (VIEW_MODE === "inline" && navScroll && panelEl) {
        mountInlinePanel(navScroll, panelEl);
      }
      syncOpenPanelInPlace();
    }
  }

  sync();
  api.watch(sync);

  // ---- Debug helper ----
  window.__cdmRecentDebug = () => {
    const { items, rawRowCount, now } = collectSessions();
    const tsSources = {};
    let withRealActivityTs = 0;
    let withProjectTag = 0;
    for (const i of items) {
      tsSources[i.tsSource] = (tsSources[i.tsSource] || 0) + 1;
      if (i.tsSource !== "createdAt" && i.tsSource !== "none" && i.tsSource !== "state-cache") {
        withRealActivityTs += 1;
      }
      if (i.project) withProjectTag += 1;
    }
    const selectedItem = items.find((i) => i.selected) || null;
    return {
      ok: true,
      version: api.version,
      viewMode: VIEW_MODE,
      timeRange,
      readTimeRange,
      slotRange: slotStartHM && slotEndHM ? `${slotStartHM}-${slotEndHM}` : null,
      sortMode,
      filterMode,
      isOpen,
      todayReadUnreadCount: countTodayReadUnread(now, new Set(items.map((i) => i.key))),
      unreadLogTotal: loadUnreadReadLog(now).length,
      entryMounted: Boolean(entryEl && entryEl.isConnected),
      rawRowCount,
      totalSessions: items.length,
      countsByRange: {
        today: items.filter((i) => inTimeRange(i, "today", now)).length,
        d3: items.filter((i) => inTimeRange(i, "3d", now)).length,
        d7: items.filter((i) => inTimeRange(i, "7d", now)).length,
        all: items.length,
      },
      tsSources,
      withRealActivityTs,
      withProjectTag,
      selectedKey: selectedItem?.key || null,
      selectedState: selectedItem?.state || null,
      activeCount: items.filter((i) => i.state !== "idle").length,
      frozenCount: frozenKeys.length,
      pendingDriftCount,
      top10: items.filter((i) => inTimeRange(i, timeRange, now)).slice(0, 10).map((i) => ({
        key: i.key,
        title: i.title,
        project: i.project,
        projectSource: i.projectSource,
        state: i.state,
        statusBadge: formatStatusBadge(i).text || null,
        selected: i.selected,
        tsSource: i.tsSource,
        rel: formatRelativeTime(i.ts, now),
        ts: i.ts,
      })),
    };
  };

  api.onCleanup(() => {
    clearInterval(tickId);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("cdm:ssg-theme-changed", onSsgThemeChanged);
    window.removeEventListener("cdm:unread-read-logged", onUnreadReadLogged);
    window.removeEventListener("cdm:locate-session", onLocateSessionEvent);
    closeView();
    if (entryEl) entryEl.remove();
    entryEl = null;
    delete window.__cdmRecentDebug;
  });
}
