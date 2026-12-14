// Recent Sessions: Codex-style flat chronologically sorted recent-activity view inside Claude Desktop.
// Adds an alarm-clock entry button above .dframe-nav-scroll; clicking toggles a flat list of recent
// sessions sorted by real React Fiber lastActivityAt timestamps, with a colored project tag pill
// right after each session title.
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

  const STATUS_COLORS = {
    failed: "#EF4444",
    waiting: "#F59E0B",
    running: "#38BDF8",
    background: "#A855F7",
    unread: "#22C55E",
    idle: "#94A3B8",
  };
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
  const FALLBACK_PALETTE = [
    "#38BDF8", "#A855F7", "#F59E0B", "#10B981", "#F43F5E",
    "#6366F1", "#14B8A6", "#EC4899", "#84CC16", "#FB923C",
  ];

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

  // ---- Persistent activity fallback cache ----
  const persisted = api.storage.get("cache") || {};
  const activityCache = persisted.activity && typeof persisted.activity === "object"
    ? { ...persisted.activity }
    : {};
  let cacheDirty = false;

  function flushCache() {
    if (!cacheDirty) return;
    cacheDirty = false;
    const entries = Object.entries(activityCache)
      .sort((a, b) => (b[1] || 0) - (a[1] || 0))
      .slice(0, 300);
    api.storage.set("cache", { activity: Object.fromEntries(entries) });
  }

  // ---- Alarm Clock SVG icon ----
  const ALARM_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<circle cx="12" cy="13" r="8"/>'
    + '<path d="M12 9v4l2.5 1.5"/>'
    + '<path d="M5 3 2 6"/>'
    + '<path d="m22 6-3-3"/>'
    + '<path d="M6.38 18.7 4 21"/>'
    + '<path d="M17.64 18.67 20 21"/>'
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
      display: flex; align-items: center; gap: 5px;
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

    .rs-toolbar-pills {
      display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
    }
    .rs-range-bar {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 3px;
      padding: 2px; border-radius: 8px;
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
    .rs-range-btn {
      all: unset; box-sizing: border-box; cursor: pointer;
      padding: 3px 4px; border-radius: 6px; text-align: center;
      font-size: 10.5px; font-weight: 500;
      color: inherit; opacity: 0.7;
      transition: background-color 120ms ease, opacity 120ms ease, color 120ms ease;
    }
    .rs-range-btn:hover { opacity: 0.95; }
    .rs-range-btn[data-active="1"] {
      opacity: 1; font-weight: 600;
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 18%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, #F59E0B 34%, transparent);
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
    .rs-close {
      all: unset; box-sizing: border-box; cursor: pointer;
      margin-left: auto;
      padding: 2.5px 7px; border-radius: 6px;
      font-size: 10.5px; opacity: 0.68;
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
    .rs-close:hover { opacity: 1; background: color-mix(in srgb, currentColor 13%, transparent); }

    /* Session list */
    .rs-list {
      display: flex; flex-direction: column; gap: 2px;
    }
    .rs-row {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: flex; align-items: center; gap: 6px;
      width: 100%; padding: 6px 8px; border-radius: 8px;
      border: 1px solid transparent;
      color: inherit; text-align: left;
      transition: background-color 110ms ease, border-color 110ms ease;
    }
    .rs-row:hover {
      background: color-mix(in srgb, currentColor 7%, transparent);
    }
    .rs-row[data-selected="1"] {
      background: color-mix(in srgb, #F59E0B 14%, transparent);
      border-color: color-mix(in srgb, #F59E0B 34%, transparent);
    }
    .rs-row[data-state="running"] {
      background: color-mix(in srgb, #38BDF8 9%, transparent);
    }
    .rs-row[data-state="waiting"] {
      background: color-mix(in srgb, #F59E0B 10%, transparent);
    }
    .rs-row[data-state="failed"] {
      background: color-mix(in srgb, #EF4444 10%, transparent);
    }
    .rs-row[data-state="unread"] {
      background: color-mix(in srgb, #22C55E 8%, transparent);
    }
    .rs-row[data-state="background"] {
      background: color-mix(in srgb, #A855F7 9%, transparent);
    }

    .rs-dot {
      width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
      background: var(--rs-dot, #94A3B8);
    }
    .rs-row[data-state="idle"] .rs-dot { opacity: 0.35; }
    .rs-row[data-state="running"] .rs-dot,
    .rs-row[data-state="waiting"] .rs-dot {
      box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--rs-dot) 28%, transparent);
      animation: rs-dot-pulse 1.8s ease-in-out infinite;
    }
    @keyframes rs-dot-pulse {
      0%, 100% { transform: scale(1); opacity: 1; }
      50%      { transform: scale(0.84); opacity: 0.65; }
    }

    .rs-main {
      display: flex; align-items: center; gap: 5px;
      flex: 1; min-width: 0;
    }
    .rs-title {
      flex: 0 1 auto; min-width: 0;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-size: 12.5px; line-height: 1.3; font-weight: 450;
    }
    .rs-row[data-selected="1"] .rs-title { font-weight: 600; }

    /* Project tag pill directly after session title */
    .rs-proj {
      flex: 0 0 auto; max-width: 96px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      padding: 1px 5.5px; border-radius: 5px;
      font-size: 10px; line-height: 1.45; font-weight: 500;
      color: color-mix(in srgb, var(--rs-proj-color, #94A3B8) 88%, currentColor);
      background: color-mix(in srgb, var(--rs-proj-color, #94A3B8) 16%, transparent);
      border: 1px solid color-mix(in srgb, var(--rs-proj-color, #94A3B8) 32%, transparent);
    }

    .rs-time {
      flex: 0 0 auto; margin-left: auto;
      font-size: 10px; opacity: 0.56;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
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

  // ---- State ----
  let isOpen = false;
  let timeRange = TIME_RANGES.some((r) => r.id === DEFAULT_TIME_RANGE) ? DEFAULT_TIME_RANGE : "today";
  let filterMode = "all"; // "all" | "active"
  let sortMode = DEFAULT_SORT; // "recent" | "active-first"
  let searchQuery = "";
  let expandedLimit = false;
  let entryEl = null;
  let panelEl = null;
  let overlayEl = null;
  let listEl = null;
  let searchEl = null;
  let rangeBarEl = null;
  let pillsEl = null;
  let countEl = null;
  let lastListSig = "";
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

  // ---- React Fiber timestamp extraction ----
  function fiberOf(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) return el[key];
    }
    return null;
  }

  function parseEpochMs(val) {
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      return val < 1e12 ? val * 1000 : val;
    }
    if (typeof val === "string" && val.length >= 8) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 1e9) return n < 1e12 ? n * 1000 : n;
      const parsed = Date.parse(val);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return 0;
  }

  function sessionIdOfRow(row) {
    const key = row?.getAttribute?.("data-row-key") || "";
    return key.startsWith("code:") ? key.slice(5) : key;
  }

  function matchesSession(obj, sid) {
    if (!obj || typeof obj !== "object") return false;
    const id = obj.sessionId ?? obj.id ?? obj.rowKey ?? obj.key;
    if (id === undefined || id === null) return true;
    const s = String(id);
    return !sid || s === sid || s === `code:${sid}` || s.endsWith(`:${sid}`);
  }

  function extractTimestamps(obj, sid) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    if (!("lastActivityAt" in obj || "updatedAt" in obj || "lastMessageAt" in obj || "createdAt" in obj)) {
      return null;
    }
    if (!matchesSession(obj, sid)) return null;
    const lastActivityAt = parseEpochMs(obj.lastActivityAt)
      || parseEpochMs(obj.lastMessageAt)
      || parseEpochMs(obj.updatedAt)
      || parseEpochMs(obj.lastUpdatedAt)
      || 0;
    const createdAt = parseEpochMs(obj.createdAt) || 0;
    if (!lastActivityAt && !createdAt) return null;
    return {
      ts: lastActivityAt || createdAt,
      lastActivityAt,
      createdAt,
      source: lastActivityAt ? "lastActivityAt" : "createdAt",
    };
  }

  function scanContainer(container, sid, best) {
    if (!container || typeof container !== "object") return best;
    const consider = (cand) => {
      if (!cand) return;
      if (cand.lastActivityAt && (!best || !best.lastActivityAt || cand.lastActivityAt > best.lastActivityAt)) {
        best = cand;
      } else if (!best && cand.ts) {
        best = cand;
      }
    };
    consider(extractTimestamps(container, sid));
    if (best?.lastActivityAt) return best;
    for (const k of ["session", "item", "row", "entry", "data", "source", "model", "node", "_originalSession"]) {
      const child = container[k];
      if (!child || typeof child !== "object") continue;
      consider(extractTimestamps(child, sid));
      if (best?.lastActivityAt) return best;
      if (child.data && typeof child.data === "object") {
        consider(extractTimestamps(child.data, sid));
        if (best?.lastActivityAt) return best;
      }
      if (child.session && typeof child.session === "object") {
        consider(extractTimestamps(child.session, sid));
        if (best?.lastActivityAt) return best;
      }
    }
    return best;
  }

  function readRowTimestamp(row) {
    const sid = sessionIdOfRow(row);
    const startNodes = [row, row.querySelector?.("[data-row]"), row.querySelector?.("[data-row-main-button]")];
    const visited = new Set();
    let best = null;
    for (const node of startNodes) {
      let fiber = fiberOf(node);
      for (let depth = 0; fiber && depth < 32; depth++, fiber = fiber.return) {
        if (visited.has(fiber)) break;
        visited.add(fiber);
        best = scanContainer(fiber.memoizedProps, sid, best);
        if (best?.lastActivityAt) return best;
        let hook = fiber.memoizedState;
        for (let h = 0; hook && h < 20; h++, hook = hook.next) {
          const val = hook.memoizedState;
          if (!val || typeof val !== "object") continue;
          best = scanContainer(val, sid, best);
          if (best?.lastActivityAt) return best;
        }
      }
    }
    return best;
  }

  // ---- DOM helpers ----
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
      if (node.hasAttribute("data-ssg-timer") || node.hasAttribute("data-cdm-timer")) return;
      const cls = typeof node.className === "string" ? node.className : "";
      if (/\bsr-only\b/.test(cls)) return;
      for (const child of node.childNodes) walk(child);
    };
    walk(btn);
    let cleaned = text
      .replace(/\s*Forked from\b[\s\S]*$/i, "")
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

  function hashColor(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
    return FALLBACK_PALETTE[Math.abs(h) % FALLBACK_PALETTE.length];
  }

  function sectionAccent(section, projectName) {
    if (section) {
      const inline = section.style?.getPropertyValue("--ct-accent")?.trim();
      if (inline) return inline;
      const computed = getComputedStyle(section).getPropertyValue("--ct-accent").trim();
      if (computed) return computed;
    }
    return projectName ? hashColor(projectName) : "#94A3B8";
  }

  function isRowSelected(row) {
    if (row.getAttribute("data-selected") === "true" || row.getAttribute("aria-selected") === "true") return true;
    const inner = row.querySelector('[data-selected="true"], [aria-current="page"], [aria-selected="true"]');
    return Boolean(inner);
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

  // ---- Collect & sort sessions ----
  function collectSessions() {
    const now = Date.now();
    const rows = sidebar.rows();
    const items = [];
    let domIndex = 0;

    for (const row of rows) {
      const key = row.getAttribute("data-row-key") || "";
      if (!key) continue;
      const title = cleanRowTitle(row) || "未命名会话";
      const state = sidebar.rowState(row);
      const selected = isRowSelected(row);
      const section = row.closest("[data-group-section]");
      const project = section ? sidebar.label(section) : "";
      const projectColor = sectionAccent(section, project);
      const fiberTs = readRowTimestamp(row);

      let ts = fiberTs?.ts || 0;
      let tsSource = fiberTs?.source || "none";

      // Active running/waiting/background sessions are active right now
      if (state === "running" || state === "waiting" || state === "background") {
        ts = Math.max(ts, now);
        if (tsSource !== "lastActivityAt") tsSource = "live-active";
      } else if (state === "unread" || state === "failed" || selected) {
        if (tsSource !== "lastActivityAt") {
          activityCache[key] = Math.max(activityCache[key] || 0, now);
          cacheDirty = true;
          ts = Math.max(ts, activityCache[key]);
          tsSource = "live-cache";
        }
      }
      if (!ts && activityCache[key]) {
        ts = activityCache[key];
        tsSource = "cache";
      } else if (ts && (!activityCache[key] || ts > activityCache[key])) {
        activityCache[key] = ts;
        cacheDirty = true;
      }

      items.push({
        key,
        title,
        state,
        selected,
        project,
        projectColor,
        ts,
        tsSource,
        domIndex: domIndex++,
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
      return a.domIndex - b.domIndex;
    });

    return items;
  }

  function jumpToSession(key) {
    const row = sidebar.rows().find((r) => r.getAttribute("data-row-key") === key);
    if (!row) return;
    const section = row.closest("[data-group-section]");
    if (section) {
      const toggle = section.querySelector("[data-group-toggle]");
      if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
      if (section.hasAttribute("data-ct-section") && !section.hasAttribute("data-ct-expanded")) {
        const more = section.querySelector("[data-ct-more]");
        if (more && getComputedStyle(row).display === "none") more.click();
      }
    }
    const mainBtn = row.querySelector("[data-row-main-button]");
    if (mainBtn) mainBtn.click();
    if (VIEW_MODE === "overlay") closeView();
    else {
      lastListSig = "";
      requestAnimationFrame(renderPanelList);
    }
  }

  // ---- Build & render panel ----
  function ensurePanelShell() {
    if (panelEl && panelEl.isConnected) return panelEl;
    panelEl = document.createElement("div");
    panelEl.setAttribute("data-rs-panel", "");

    const toolbar = document.createElement("div");
    toolbar.className = "rs-toolbar";

    const topRow = document.createElement("div");
    topRow.className = "rs-toolbar-top";

    searchEl = document.createElement("input");
    searchEl.className = "rs-search";
    searchEl.type = "search";
    searchEl.placeholder = "筛选最近对话或项目…";
    searchEl.value = searchQuery;
    searchEl.addEventListener("input", () => {
      searchQuery = searchEl.value.trim().toLowerCase();
      lastListSig = "";
      renderPanelList();
    });
    topRow.appendChild(searchEl);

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

    pillsEl = document.createElement("div");
    pillsEl.className = "rs-toolbar-pills";
    toolbar.appendChild(pillsEl);

    panelEl.appendChild(toolbar);

    listEl = document.createElement("div");
    listEl.className = "rs-list";
    panelEl.appendChild(listEl);

    renderToolbarPills();
    return panelEl;
  }

  function renderToolbarPills() {
    if (rangeBarEl) {
      rangeBarEl.innerHTML = "";
      for (const r of TIME_RANGES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "rs-range-btn";
        if (timeRange === r.id) b.setAttribute("data-active", "1");
        b.textContent = r.label;
        b.addEventListener("click", () => {
          timeRange = r.id;
          expandedLimit = false;
          lastListSig = "";
          renderToolbarPills();
          renderPanelList();
        });
        rangeBarEl.appendChild(b);
      }
    }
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

    pillsEl.appendChild(mkPill("仅活跃", filterMode === "active", () => {
      filterMode = filterMode === "active" ? "all" : "active";
      lastListSig = "";
      renderToolbarPills();
      renderPanelList();
    }));
    pillsEl.appendChild(mkPill(sortMode === "recent" ? "按时间" : "活跃优先", true, () => {
      sortMode = sortMode === "recent" ? "active-first" : "recent";
      lastListSig = "";
      renderToolbarPills();
      renderPanelList();
    }));

    countEl = document.createElement("span");
    countEl.className = "rs-count";
    pillsEl.appendChild(countEl);
  }

  function renderPanelList() {
    if (!isOpen || !listEl) return;
    const now = Date.now();
    const all = collectSessions();
    let filtered = all.filter((s) => inTimeRange(s, timeRange, now));
    if (filterMode === "active") {
      filtered = filtered.filter((s) => s.state !== "idle");
    }
    if (searchQuery) {
      filtered = filtered.filter((s) =>
        s.title.toLowerCase().includes(searchQuery) || s.project.toLowerCase().includes(searchQuery)
      );
    }

    if (countEl) countEl.textContent = `${filtered.length} 条`;

    const limit = expandedLimit ? filtered.length : MAX_ITEMS;
    const visible = filtered.slice(0, limit);
    const sig = [
      timeRange, filterMode, sortMode, searchQuery, expandedLimit ? "1" : "0",
      ...visible.map((s) => `${s.key}:${s.state}:${s.selected ? 1 : 0}:${s.title}:${s.project}:${formatRelativeTime(s.ts, now)}`),
    ].join("|");
    if (sig === lastListSig) return;
    lastListSig = sig;

    listEl.innerHTML = "";
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "rs-empty";
      const rangeLabel = TIME_RANGES.find((r) => r.id === timeRange)?.label || "";
      const msg = document.createElement("div");
      msg.textContent = filterMode === "active"
        ? `${rangeLabel}没有活跃中的会话`
        : `${rangeLabel}没有匹配的对话`;
      empty.appendChild(msg);
      if (timeRange !== "all") {
        const nextRange = timeRange === "today" ? "7d" : "all";
        const nextLabel = nextRange === "7d" ? "查看近 7 天" : "查看全部对话";
        const fallbackBtn = document.createElement("button");
        fallbackBtn.type = "button";
        fallbackBtn.className = "rs-empty-btn";
        fallbackBtn.textContent = nextLabel;
        fallbackBtn.addEventListener("click", () => {
          timeRange = nextRange;
          lastListSig = "";
          renderToolbarPills();
          renderPanelList();
        });
        empty.appendChild(fallbackBtn);
      }
      listEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of visible) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rs-row";
      btn.setAttribute("data-state", item.state);
      btn.setAttribute("data-rs-key", item.key);
      if (item.selected) btn.setAttribute("data-selected", "1");

      const rel = SHOW_RELATIVE_TIME ? formatRelativeTime(item.ts, now) : "";
      const tipParts = [item.title];
      if (item.project) tipParts.push(`[${item.project}]`);
      if (item.state !== "idle") tipParts.push(STATUS_LABELS[item.state] || item.state);
      if (rel) tipParts.push(rel);
      btn.title = tipParts.join(" · ");

      const dot = document.createElement("span");
      dot.className = "rs-dot";
      dot.style.setProperty("--rs-dot", STATUS_COLORS[item.state] || STATUS_COLORS.idle);
      btn.appendChild(dot);

      const main = document.createElement("span");
      main.className = "rs-main";

      const titleSpan = document.createElement("span");
      titleSpan.className = "rs-title";
      titleSpan.textContent = item.title;
      main.appendChild(titleSpan);

      if (SHOW_PROJECT_TAG) {
        const tag = document.createElement("span");
        tag.className = "rs-proj";
        tag.style.setProperty("--rs-proj-color", item.project ? item.projectColor : "#94A3B8");
        tag.textContent = item.project || "无项目";
        main.appendChild(tag);
      }

      btn.appendChild(main);

      if (rel) {
        const timeSpan = document.createElement("span");
        timeSpan.className = "rs-time";
        timeSpan.textContent = rel;
        btn.appendChild(timeSpan);
      }

      btn.addEventListener("click", () => jumpToSession(item.key));
      frag.appendChild(btn);
    }

    if (filtered.length > visible.length) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "rs-more";
      more.textContent = `展开全部（还有 ${filtered.length - visible.length} 条）`;
      more.addEventListener("click", () => {
        expandedLimit = true;
        lastListSig = "";
        renderPanelList();
      });
      frag.appendChild(more);
    }

    listEl.appendChild(frag);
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
    lastListSig = "";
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
    updateEntry();
    renderPanelList();
  }

  function closeView() {
    isOpen = false;
    searchQuery = "";
    expandedLimit = false;
    lastListSig = "";
    const navScroll = document.querySelector(".dframe-nav-scroll");
    if (navScroll) navScroll.removeAttribute("data-rs-inline-open");
    if (panelEl) panelEl.remove();
    panelEl = null;
    listEl = null;
    searchEl = null;
    rangeBarEl = null;
    pillsEl = null;
    countEl = null;
    if (overlayEl) {
      overlayEl.remove();
      overlayEl = null;
    }
    updateEntry();
  }

  function toggleView() {
    isOpen ? closeView() : openView();
  }

  // ---- Sidebar Entry Button ----
  function updateEntry() {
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

    const rows = sidebar.rows();
    let activeCount = 0;
    for (const r of rows) {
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
    if (e.key === "Escape" && isOpen) {
      closeView();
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

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);

  // Periodic refresh for relative timestamps (every 20s while open)
  const tickId = setInterval(() => {
    if (isOpen) {
      lastListSig = "";
      renderPanelList();
    }
  }, 20_000);

  // ---- Sync with page mutations ----
  function sync() {
    updateEntry();
    if (isOpen) {
      const navScroll = document.querySelector(".dframe-nav-scroll");
      if (VIEW_MODE === "inline" && navScroll && !navScroll.hasAttribute("data-rs-inline-open")) {
        navScroll.setAttribute("data-rs-inline-open", "1");
      }
      if (VIEW_MODE === "inline" && navScroll && panelEl) {
        mountInlinePanel(navScroll, panelEl);
      }
      renderPanelList();
    }
  }

  sync();
  api.watch(sync);

  // ---- Debug helper ----
  window.__cdmRecentDebug = () => {
    const items = collectSessions();
    const now = Date.now();
    return {
      ok: true,
      version: api.version,
      viewMode: VIEW_MODE,
      timeRange,
      isOpen,
      entryMounted: Boolean(entryEl && entryEl.isConnected),
      totalSessions: items.length,
      countsByRange: {
        today: items.filter((i) => inTimeRange(i, "today", now)).length,
        d3: items.filter((i) => inTimeRange(i, "3d", now)).length,
        d7: items.filter((i) => inTimeRange(i, "7d", now)).length,
        all: items.length,
      },
      withFiberTimestamp: items.filter((i) => i.tsSource === "lastActivityAt" || i.tsSource === "createdAt").length,
      top5: items.filter((i) => inTimeRange(i, timeRange, now)).slice(0, 5).map((i) => ({
        title: i.title,
        project: i.project,
        state: i.state,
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
    closeView();
    if (entryEl) entryEl.remove();
    entryEl = null;
    delete window.__cdmRecentDebug;
  });
}
