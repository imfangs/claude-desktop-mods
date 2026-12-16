// Session Project Tag: Displays a crisp, color-coded project tag directly before the
// session title in Claude Desktop's top header bar (.epitaxy-titlebar [data-title-lead]).
// Automatically resolves project ownership from the sidebar project section, React Fiber
// metadata (repoInfo / cwd, collapsing worktree paths), and the LocalSessions IPC bridge,
// syncing seamlessly with Color Tabs colors and supporting split panes.
function activate(api) {
  const { sidebar } = api;

  const PROJECT_SOURCE = api.settings.projectSource === "repo" ? "repo" : "sidebar";
  const TAG_STYLE = ["pill", "solid", "outline"].includes(api.settings.tagStyle)
    ? api.settings.tagStyle
    : "pill";
  const COLOR_MODE = api.settings.colorMode === "neutral" ? "neutral" : "project";
  const LEADING_ICON = ["dot", "folder", "none"].includes(api.settings.leadingIcon)
    ? api.settings.leadingIcon
    : "dot";
  const MAX_WIDTH = Math.max(80, Math.min(260, Number(api.settings.maxWidth) || 160));
  const CLICK_ACTION = ["reveal", "copy-path", "none"].includes(api.settings.clickAction)
    ? api.settings.clickAction
    : "reveal";
  const SHOW_LOCATE_BUTTON = api.settings.showLocateButton !== false;
  const SHOW_BRANCH = api.settings.showBranch === true;
  const SHOW_SCRATCH_TAG = api.settings.showScratchTag !== false;

  const FALLBACK_PALETTE = [
    "#38BDF8", "#A855F7", "#F59E0B", "#10B981", "#F43F5E",
    "#6366F1", "#14B8A6", "#EC4899", "#84CC16", "#FB923C",
  ];
  const NEUTRAL_COLOR = "#94A3B8";
  const GENERIC_LABELS = new Set([
    "recents", "recent", "pinned", "sessions", "all", "ungrouped",
    "everything else", "no folder", "other", "others", "today", "yesterday", "older",
    "local", "remote", "cloud", "claude", "code", "chat", "cowork",
    "最近", "置顶", "会话", "全部", "无分组", "其他", "无文件夹", "今天", "昨天", "更早", "本地",
  ]);
  const LEADING_EMOJI = /^[^\p{L}\p{N}]+/u;

  const FOLDER_SVG = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M2 4.3A1.3 1.3 0 0 1 3.3 3h2.85c.35 0 .68.14.92.39l.86.88c.24.25.57.39.92.39h3.85A1.3 1.3 0 0 1 14 5.96v5.74A1.3 1.3 0 0 1 12.7 13H3.3A1.3 1.3 0 0 1 2 11.7V4.3Z"/>'
    + "</svg>";

  const LOCATE_SVG = '<svg viewBox="0 0 24 24" width="11.5" height="11.5" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<circle cx="12" cy="12" r="7"/>'
    + '<circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/>'
    + '<path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'
    + "</svg>";

  api.css(`
    [data-spt-tag] {
      all: unset;
      box-sizing: border-box;
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex: 0 1 auto;
      min-width: 0;
      max-width: min(${MAX_WIDTH}px, 38%);
      height: 21px;
      padding: 0 7.5px;
      margin-inline-end: 7px;
      border-radius: 6px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", system-ui, sans-serif;
      font-size: 11.5px;
      font-weight: 550;
      line-height: 1;
      letter-spacing: 0.005em;
      white-space: nowrap;
      vertical-align: middle;
      user-select: none;
      -webkit-user-select: none;
      app-region: no-drag;
      -webkit-app-region: no-drag;
      cursor: ${CLICK_ACTION === "none" ? "default" : "pointer"};
      transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, transform 90ms ease, opacity 120ms ease;

      --spt-color: ${NEUTRAL_COLOR};
      color: color-mix(in oklab, var(--spt-color) 76%, #F3F2EE);
      background: color-mix(in srgb, var(--spt-color) 16%, transparent);
      border: 1px solid color-mix(in srgb, var(--spt-color) 36%, transparent);
    }

    [data-spt-tag][data-spt-theme="light"] {
      color: color-mix(in oklab, var(--spt-color) 78%, #1E1D1A);
      background: color-mix(in srgb, var(--spt-color) 13%, transparent);
      border-color: color-mix(in srgb, var(--spt-color) 34%, transparent);
    }

    [data-spt-tag][data-spt-style="solid"] {
      color: #FFFFFF;
      background: color-mix(in srgb, var(--spt-color) 86%, transparent);
      border-color: transparent;
    }
    [data-spt-tag][data-spt-style="solid"][data-spt-light-bg="1"] {
      color: #18181B;
    }

    [data-spt-tag][data-spt-style="outline"] {
      background: transparent;
      border-color: color-mix(in srgb, var(--spt-color) 48%, transparent);
    }

    [data-spt-tag][data-spt-neutral="1"] {
      color: color-mix(in srgb, var(--cds-text-primary, currentColor) 78%, transparent);
      background: color-mix(in srgb, currentColor 8%, transparent);
      border-color: color-mix(in srgb, currentColor 16%, transparent);
    }
    [data-spt-tag][data-spt-neutral="1"][data-spt-style="solid"] {
      color: var(--cds-text-primary, currentColor);
      background: color-mix(in srgb, currentColor 14%, transparent);
      border-color: color-mix(in srgb, currentColor 20%, transparent);
    }

    [data-spt-tag][data-spt-interactive="1"]:hover {
      background: color-mix(in srgb, var(--spt-color) 24%, transparent);
      border-color: color-mix(in srgb, var(--spt-color) 54%, transparent);
    }
    [data-spt-tag][data-spt-interactive="1"][data-spt-style="solid"]:hover {
      filter: brightness(1.08);
    }
    [data-spt-tag][data-spt-interactive="1"][data-spt-neutral="1"]:hover {
      background: color-mix(in srgb, currentColor 13%, transparent);
      border-color: color-mix(in srgb, currentColor 26%, transparent);
    }
    [data-spt-tag][data-spt-interactive="1"]:active {
      transform: scale(0.975);
    }

    [data-spt-tag][data-spt-copied="1"] {
      color: #22C55E !important;
      background: color-mix(in srgb, #22C55E 18%, transparent) !important;
      border-color: color-mix(in srgb, #22C55E 52%, transparent) !important;
    }

    [data-spt-tag] .spt-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--spt-color);
      box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--spt-color) 24%, transparent);
    }
    [data-spt-tag][data-spt-style="solid"] .spt-dot {
      background: currentColor;
      opacity: 0.85;
      box-shadow: none;
    }
    [data-spt-tag][data-spt-neutral="1"] .spt-dot {
      background: currentColor;
      opacity: 0.52;
      box-shadow: none;
    }
    [data-spt-tag][data-spt-copied="1"] .spt-dot {
      background: #22C55E;
    }

    [data-spt-tag] .spt-ico {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      opacity: 0.9;
    }

    /* Use <code> for the project name so tab-zh-cn never localizes English folder names */
    [data-spt-tag] .spt-name {
      all: unset;
      font: inherit;
      color: inherit;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    [data-spt-tag] .spt-branch {
      all: unset;
      display: inline-flex;
      align-items: center;
      gap: 3px;
      flex: 0 2 auto;
      min-width: 0;
      max-width: 88px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      font-weight: 500;
      opacity: 0.72;
    }
    [data-spt-tag] .spt-branch::before {
      content: "/";
      opacity: 0.55;
      margin-inline-end: 1px;
    }

    /* Quick-locate current conversation button in the top header bar */
    [data-spt-locate] {
      all: unset;
      box-sizing: border-box;
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 3.5px;
      flex: 0 0 auto;
      height: 21px;
      padding: 0 6.5px;
      margin-inline-end: 5px;
      border-radius: 6px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", system-ui, sans-serif;
      font-size: 11px;
      font-weight: 550;
      line-height: 1;
      white-space: nowrap;
      vertical-align: middle;
      user-select: none;
      -webkit-user-select: none;
      app-region: no-drag;
      -webkit-app-region: no-drag;
      cursor: pointer;
      --spt-color: #38BDF8;
      color: color-mix(in srgb, #F3F2EE 80%, transparent);
      background: color-mix(in srgb, #F3F2EE 7%, transparent);
      border: 1px solid color-mix(in srgb, #F3F2EE 15%, transparent);
      transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, transform 90ms ease, box-shadow 140ms ease;
    }
    [data-spt-locate][data-spt-theme="light"] {
      color: color-mix(in srgb, #1E1D1A 78%, transparent);
      background: color-mix(in srgb, #1E1D1A 5%, transparent);
      border-color: color-mix(in srgb, #1E1D1A 15%, transparent);
    }
    [data-spt-locate]:hover {
      color: color-mix(in oklab, var(--spt-color) 82%, #F3F2EE);
      background: color-mix(in srgb, var(--spt-color) 18%, transparent);
      border-color: color-mix(in srgb, var(--spt-color) 46%, transparent);
    }
    [data-spt-locate][data-spt-theme="light"]:hover {
      color: color-mix(in oklab, var(--spt-color) 82%, #1E1D1A);
      background: color-mix(in srgb, var(--spt-color) 14%, transparent);
      border-color: color-mix(in srgb, var(--spt-color) 44%, transparent);
    }
    [data-spt-locate]:active {
      transform: scale(0.96);
    }
    [data-spt-locate][data-spt-locating="1"] {
      color: color-mix(in oklab, var(--spt-color) 88%, #FFFFFF);
      background: color-mix(in srgb, var(--spt-color) 26%, transparent);
      border-color: color-mix(in srgb, var(--spt-color) 68%, transparent);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--spt-color) 26%, transparent);
    }
    [data-spt-locate][data-spt-theme="light"][data-spt-locating="1"] {
      color: color-mix(in oklab, var(--spt-color) 88%, #1E1D1A);
    }
    [data-spt-locate][data-spt-miss="1"] {
      opacity: 0.65;
    }
    [data-spt-locate] .spt-loc-ico {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    [data-spt-locate] .spt-loc-label {
      all: unset;
      font: inherit;
      color: inherit;
    }

    /* Brief pulse when clicking the tag to locate the project in the left sidebar */
    [data-spt-sidebar-flash="1"] {
      outline: 2px solid var(--spt-flash-color, #38BDF8) !important;
      outline-offset: 1px;
      transition: outline-color 300ms ease;
      animation: spt-sidebar-pulse 1.4s ease-out;
    }
    @keyframes spt-sidebar-pulse {
      0%   { box-shadow: 0 0 0 3px color-mix(in srgb, var(--spt-flash-color, #38BDF8) 45%, transparent); }
      100% { box-shadow: 0 0 0 0 transparent; }
    }

    /* Dedicated overlay layer so the 2s slow highlight flash renders cleanly above
       session-status-glow's !important row tint/box-shadow and running animations. */
    [data-spt-row-flash="1"] {
      position: relative !important;
      z-index: 4;
    }
    [data-spt-flash-layer] {
      position: absolute;
      inset: -1px;
      border-radius: inherit;
      pointer-events: none;
      z-index: 8;
      border: 1.5px solid var(--spt-flash-color, #38BDF8);
      background: color-mix(in srgb, var(--spt-flash-color, #38BDF8) 30%, transparent);
      box-shadow:
        0 0 0 1px color-mix(in srgb, var(--spt-flash-color, #38BDF8) 58%, transparent),
        0 0 18px color-mix(in srgb, var(--spt-flash-color, #38BDF8) 54%, transparent),
        inset 0 0 12px color-mix(in srgb, var(--spt-flash-color, #38BDF8) 26%, transparent);
      opacity: 0;
      will-change: opacity, box-shadow;
      animation: spt-row-slow-flash 2s ease-in-out 1 forwards;
    }
    @keyframes spt-row-slow-flash {
      0%   { opacity: 0; }
      18%  { opacity: 1; }
      46%  { opacity: 0.24; }
      72%  { opacity: 0.96; }
      100% { opacity: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      [data-spt-flash-layer] {
        animation: spt-row-slow-flash-reduced 2s ease-out 1 forwards;
      }
      @keyframes spt-row-slow-flash-reduced {
        0%   { opacity: 0.92; }
        75%  { opacity: 0.78; }
        100% { opacity: 0; }
      }
    }
  `);

  // ---- Utilities ----
  function normalizeLabelKey(label) {
    return String(label || "").replace(LEADING_EMOJI, "").trim().toLowerCase();
  }

  function isGenericLabel(label) {
    const norm = normalizeLabelKey(label);
    return !norm || GENERIC_LABELS.has(norm);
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
    const s = String(name || "");
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return FALLBACK_PALETTE[Math.abs(h) % FALLBACK_PALETTE.length];
  }

  function isLightHex(hex) {
    const clean = String(hex || "").replace(/^#/, "");
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.62;
  }

  function detectTheme() {
    const bg = getComputedStyle(document.body).backgroundColor;
    const m = bg && bg.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
    if (m) {
      const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
      return lum < 0.5 ? "dark" : "light";
    }
    return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function fiberOf(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) return el[key];
    }
    return null;
  }

  function sessionIdOfKey(key) {
    if (!key) return "";
    if (key.startsWith("code:")) return key.slice(5);
    if (key.startsWith("chat:")) return key.slice(5);
    if (key.startsWith("cowork:")) return key.slice(7);
    return key;
  }

  function activeSessionIdFromUrl() {
    const m = (location.pathname || "").match(/\/(?:epitaxy|code|chat|cowork|session)\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : "";
  }

  const CT_DEFAULT_GRAY = "#9aa3ae";

  function buildColorTabsMap() {
    const map = new Map();
    const explicitKeys = new Set();
    try {
      const saved = JSON.parse(localStorage.getItem("cdm:color-tabs:projects") || "null");
      if (saved && typeof saved === "object") {
        for (const [name, cfg] of Object.entries(saved)) {
          if (cfg && typeof cfg.color === "string" && cfg.color) {
            const k = normalizeLabelKey(name);
            map.set(k, cfg.color);
            explicitKeys.add(k);
          }
        }
      }
    } catch {
      // ignore storage errors
    }
    for (const sec of document.querySelectorAll("[data-ct-section]")) {
      const lbl = sidebar.label(sec);
      if (!lbl) continue;
      const k = normalizeLabelKey(lbl);
      if (explicitKeys.has(k)) continue;
      const color = sec.style?.getPropertyValue("--ct-accent")?.trim()
        || getComputedStyle(sec).getPropertyValue("--ct-accent").trim();
      // Skip Color Tabs' unconfigured default gray so each project gets a distinct palette color
      if (color && color.toLowerCase() !== CT_DEFAULT_GRAY) {
        map.set(k, color);
      }
    }
    return map;
  }

  // ---- React Fiber metadata extraction ----
  function matchesExplicitSessionId(obj, sid) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    if (!sid) return true;
    const ids = [obj.sessionId, obj.id, obj.uuid, obj.ref?.id, obj.sessionRef?.id, obj.rowKey, obj.key];
    let hasAnyId = false;
    for (const raw of ids) {
      if (raw === undefined || raw === null || raw === "") continue;
      hasAnyId = true;
      const s = String(raw);
      if (s === sid || s === `code:${sid}` || s === `chat:${sid}` || s === `cowork:${sid}` || s.endsWith(`:${sid}`)) {
        return true;
      }
    }
    return !hasAnyId;
  }

  function extractSessionMeta(obj, sid, acc) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    if (!matchesExplicitSessionId(obj, sid)) return;

    const orig = obj._originalSession && typeof obj._originalSession === "object" ? obj._originalSession : null;
    const srcData = obj.source && typeof obj.source === "object" && obj.source.data && typeof obj.source.data === "object"
      ? obj.source.data
      : null;

    if (!acc.sessionId) {
      const candidateId = (typeof obj.sessionRef?.id === "string" && obj.sessionRef.id)
        || (typeof obj.sessionId === "string" && obj.sessionId)
        || "";
      if (candidateId) acc.sessionId = candidateId;
    }
    if (!acc.repoName && obj.repoInfo && typeof obj.repoInfo.name === "string" && obj.repoInfo.name.trim()) {
      acc.repoName = obj.repoInfo.name.trim();
    }
    if (!acc.cwd) {
      const cwd = (typeof obj.cwd === "string" && obj.cwd.trim())
        || (typeof obj.originCwd === "string" && obj.originCwd.trim())
        || (typeof obj.harnessCwd === "string" && obj.harnessCwd.trim())
        || (typeof orig?.originCwd === "string" && orig.originCwd.trim())
        || (typeof orig?.cwd === "string" && orig.cwd.trim())
        || "";
      if (cwd) acc.cwd = cwd;
    }
    if (!acc.branch) {
      const b = (typeof obj.branch === "string" && obj.branch.trim())
        || (typeof obj.gitBranch === "string" && obj.gitBranch.trim())
        || (typeof orig?.branch === "string" && orig.branch.trim())
        || "";
      if (b) acc.branch = b;
    }
    if (!acc.seedLabel && typeof obj.seedLabel === "string" && obj.seedLabel.trim()) {
      acc.seedLabel = obj.seedLabel.trim();
    }
    if (obj.isScratchWorkspace === true || orig?.isScratchWorkspace === true) {
      acc.isScratch = true;
    }

    if (srcData && srcData !== obj) extractSessionMeta(srcData, sid, acc);
    if (orig && orig !== obj) extractSessionMeta(orig, sid, acc);
  }

  function scanFiberObject(container, sid, acc) {
    if (!container || typeof container !== "object") return;
    extractSessionMeta(container, sid, acc);
    for (const k of ["session", "data", "item", "row", "entry", "source", "model", "node", "_originalSession", "workspace", "folder"]) {
      const child = container[k];
      if (!child || typeof child !== "object") continue;
      extractSessionMeta(child, sid, acc);
      if (child.data && typeof child.data === "object") extractSessionMeta(child.data, sid, acc);
      if (child.session && typeof child.session === "object") extractSessionMeta(child.session, sid, acc);
    }
  }

  function readTitlebarFiberInfo(leadEl) {
    const acc = { sessionId: "", repoName: "", cwd: "", branch: "", seedLabel: "", isScratch: false };
    const startFiber = fiberOf(leadEl);
    if (!startFiber) return acc;

    // 1. Walk child fibers (Origin / Xi sit directly under [data-title-lead] with sessionRef + seedLabel)
    const queue = [];
    if (startFiber.child) queue.push({ f: startFiber.child, depth: 0 });
    let seen = 0;
    while (queue.length && seen < 28) {
      const { f, depth } = queue.shift();
      if (!f) continue;
      seen++;
      scanFiberObject(f.memoizedProps, acc.sessionId, acc);
      if (depth < 5 && f.child) queue.push({ f: f.child, depth: depth + 1 });
      if (f.sibling) queue.push({ f: f.sibling, depth });
    }

    // 2. Walk ancestor fibers up through titlebar / pane host
    let cur = startFiber;
    for (let depth = 0; cur && depth < 24; depth++, cur = cur.return) {
      scanFiberObject(cur.memoizedProps, acc.sessionId, acc);
      let hook = cur.memoizedState;
      for (let h = 0; hook && h < 14; h++, hook = hook.next) {
        const val = hook.memoizedState;
        if (val && typeof val === "object") scanFiberObject(val, acc.sessionId, acc);
      }
      if (acc.sessionId && (acc.repoName || acc.cwd)) break;
    }
    return acc;
  }

  function readRowFiberMeta(row, sid) {
    const acc = { sessionId: sid || "", repoName: "", cwd: "", branch: "", seedLabel: "", isScratch: false };
    if (!row) return acc;
    const nodes = [row, row.querySelector?.("[data-row]"), row.querySelector?.("[data-row-main-button]")];
    const visited = new Set();
    for (const node of nodes) {
      let f = fiberOf(node);
      for (let depth = 0; f && depth < 28; depth++, f = f.return) {
        if (visited.has(f)) break;
        visited.add(f);
        scanFiberObject(f.memoizedProps, sid, acc);
        let hook = f.memoizedState;
        for (let h = 0; hook && h < 16; h++, hook = hook.next) {
          const val = hook.memoizedState;
          if (val && typeof val === "object") scanFiberObject(val, sid, acc);
        }
        if (acc.repoName || acc.cwd || acc.isScratch) return acc;
      }
    }
    return acc;
  }

  // ---- LocalSessions IPC bridge cache (covers collapsed sidebar, archived & deep sessions) ----
  const ipcCache = new Map(); // sid -> { project, repoName, cwd, branch, isScratch }
  let ipcLoadedAt = 0;
  let ipcMissingRetryAt = 0;
  let ipcInFlight = null;

  function normalizeSessionArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === "object") {
      for (const k of ["sessions", "items", "data", "list"]) {
        if (Array.isArray(raw[k])) return raw[k];
      }
    }
    return [];
  }

  function refreshIpcCache(force = false) {
    const now = Date.now();
    if (ipcInFlight) return ipcInFlight;
    if (!force && ipcLoadedAt > 0 && now - ipcLoadedAt < 12_000) return Promise.resolve();

    const ls = (() => {
      try {
        return globalThis["claude.web"]?.LocalSessions ?? null;
      } catch {
        return null;
      }
    })();
    const cowork = (() => {
      try {
        return globalThis["claude.web"]?.LocalAgentModeSessions ?? null;
      } catch {
        return null;
      }
    })();

    if (!ls && !cowork) {
      ipcLoadedAt = now;
      return Promise.resolve();
    }

    ipcInFlight = (async () => {
      let rawSessions = [];
      if (ls?.getSessionList) {
        try {
          rawSessions = normalizeSessionArray(await ls.getSessionList());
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
      if (cowork?.getAll) {
        try {
          const extra = normalizeSessionArray(await cowork.getAll());
          if (extra.length) rawSessions = rawSessions.concat(extra);
        } catch {
          // ignore
        }
      }

      for (const s of rawSessions) {
        if (!s || typeof s !== "object") continue;
        const sid = String(s.sessionId ?? s.id ?? "");
        if (!sid) continue;
        const cwd = String(s.cwd || s.originCwd || s.harnessCwd || "").trim();
        const repoName = String(s.repoInfo?.name || s.repo || "").trim();
        const branch = String(s.branch || s.gitBranch || "").trim();
        const isScratch = s.isScratchWorkspace === true;
        const folderName = (!isGenericLabel(repoName) ? repoName : "")
          || (!isScratch ? projectNameFromCwd(cwd) : "");
        ipcCache.set(sid, {
          project: !isGenericLabel(folderName) ? folderName : "",
          repoName,
          cwd,
          branch,
          isScratch,
        });
      }
      ipcLoadedAt = Date.now();
    })().finally(() => {
      ipcInFlight = null;
      scheduleSync();
    });

    return ipcInFlight;
  }

  // ---- Sidebar custom-group & project-section persistence lookup ----
  // Reads Claude Desktop's dframe-store / dframe-group-scopes localStorage (so collapsed
  // sidebars, collapsed sections, and sessions hidden behind "Show more" still resolve to
  // the exact project/group name the user set in the sidebar) + caches live DOM observations.
  let storedGroupRawSig = "";
  let storedGroupBySid = new Map(); // sid -> groupName
  const liveGroupCache = (() => {
    const map = new Map();
    const saved = api.storage.get("groupCacheV1");
    if (saved && typeof saved === "object") {
      for (const [sid, name] of Object.entries(saved)) {
        if (typeof name === "string" && name.trim()) map.set(sid, name.trim());
      }
    }
    return map;
  })();
  let liveGroupDirty = false;
  let liveGroupFlushTimer = null;

  function recordLiveGroup(sid, groupName) {
    if (!sid || !groupName || isGenericLabel(groupName)) return;
    if (liveGroupCache.get(sid) === groupName) return;
    liveGroupCache.set(sid, groupName);
    liveGroupDirty = true;
    if (!liveGroupFlushTimer) {
      liveGroupFlushTimer = setTimeout(() => {
        liveGroupFlushTimer = null;
        if (!liveGroupDirty) return;
        liveGroupDirty = false;
        const entries = [...liveGroupCache.entries()].slice(-500);
        api.storage.set("groupCacheV1", Object.fromEntries(entries));
      }, 1500);
    }
  }

  function ingestScopeGroups(scopeObj, outMap) {
    if (!scopeObj || typeof scopeObj !== "object") return;
    const groups = Array.isArray(scopeObj.groups) ? scopeObj.groups : [];
    const assignments = scopeObj.assignments && typeof scopeObj.assignments === "object"
      ? scopeObj.assignments
      : null;
    if (!groups.length || !assignments) return;
    const idToName = new Map();
    for (const g of groups) {
      if (g && typeof g.id === "string" && typeof g.name === "string" && g.name.trim()) {
        idToName.set(g.id, g.name.trim());
      }
    }
    for (const [rawKey, groupId] of Object.entries(assignments)) {
      if (typeof groupId !== "string") continue;
      const name = idToName.get(groupId);
      if (!name || isGenericLabel(name)) continue;
      const sid = sessionIdOfKey(rawKey);
      if (sid) outMap.set(sid, name);
    }
  }

  function refreshStoredGroups() {
    let rawStore = "";
    let rawScopes = "";
    try {
      rawStore = localStorage.getItem("dframe-store") || "";
      rawScopes = localStorage.getItem("dframe-group-scopes") || "";
    } catch {
      return storedGroupBySid;
    }
    const sig = `${rawStore.length}:${rawStore.slice(-64)}|${rawScopes.length}:${rawScopes.slice(-64)}`;
    if (sig === storedGroupRawSig) return storedGroupBySid;
    storedGroupRawSig = sig;

    const next = new Map();
    if (rawScopes) {
      try {
        const parsed = JSON.parse(rawScopes);
        if (parsed && typeof parsed === "object") {
          for (const scopeObj of Object.values(parsed)) {
            ingestScopeGroups(scopeObj, next);
          }
        }
      } catch {
        // ignore parse errors
      }
    }
    if (rawStore) {
      try {
        const parsed = JSON.parse(rawStore);
        const state = parsed?.state && typeof parsed.state === "object" ? parsed.state : parsed;
        const byScope = state?.customGroupsByScope;
        if (byScope && typeof byScope === "object") {
          for (const scopeObj of Object.values(byScope)) {
            ingestScopeGroups(scopeObj, next);
          }
        }
      } catch {
        // ignore parse errors
      }
    }
    storedGroupBySid = next;
    return storedGroupBySid;
  }

  // ---- Sidebar row & project resolution ----
  function findSidebarRowBySid(sid) {
    if (!sid) return null;
    const rows = [
      ...sidebar.rows(),
      ...document.querySelectorAll('[data-row-key^="chat:"], [data-row-key^="cowork:"]'),
    ];
    for (const r of rows) {
      if (r.hasAttribute("data-row-deleting") || r.hasAttribute("data-second-row")) continue;
      if (sessionIdOfKey(r.getAttribute("data-row-key") || "") === sid) return r;
    }
    return null;
  }

  function selectedSidebarSessionId() {
    for (const r of sidebar.rows()) {
      const sel = r.getAttribute("data-selected");
      if (
        (sel !== null && sel !== "false" && sel !== "0")
        || r.querySelector('[data-selected="true"], [data-selected="focused"], [data-selected="open"], [aria-current="page"], [aria-selected="true"]')
      ) {
        return sessionIdOfKey(r.getAttribute("data-row-key") || "");
      }
    }
    return "";
  }

  function findSectionByProjectName(projectName) {
    const target = normalizeLabelKey(projectName);
    if (!target) return null;
    let fallbackCustom = null;
    for (const sec of sidebar.sections()) {
      const lbl = sidebar.label(sec);
      if (normalizeLabelKey(lbl) === target) {
        if (!sidebar.isCustomGroup(sec)) return sec;
        fallbackCustom ??= sec;
      }
    }
    return fallbackCustom;
  }

  function pickProjectColor(name, section, ctColors) {
    const key = normalizeLabelKey(name);
    if (ctColors.has(key)) return ctColors.get(key);
    if (section) {
      const inline = section.style?.getPropertyValue("--ct-accent")?.trim()
        || getComputedStyle(section).getPropertyValue("--ct-accent").trim();
      if (inline && inline.toLowerCase() !== CT_DEFAULT_GRAY) return inline;
    }
    return hashColor(name);
  }

  function resolveProjectForSession(sid, tbInfo, ctColors) {
    const row = sid ? findSidebarRowBySid(sid) : null;
    const section = row ? row.closest("[data-group-section]") : null;
    const secLabel = section ? sidebar.label(section).trim() : "";
    const isCustom = section ? sidebar.isCustomGroup(section) : false;

    const rowMeta = row ? readRowFiberMeta(row, sid) : null;
    const ipcMeta = sid ? ipcCache.get(sid) : null;

    const cwd = tbInfo?.cwd || rowMeta?.cwd || ipcMeta?.cwd || "";
    const branch = tbInfo?.branch || rowMeta?.branch || ipcMeta?.branch || "";
    const repoName = tbInfo?.repoName || rowMeta?.repoName || ipcMeta?.repoName || "";
    const isScratch = Boolean(tbInfo?.isScratch || rowMeta?.isScratch || ipcMeta?.isScratch);

    const domGroupLabel = !isGenericLabel(secLabel) ? secLabel : "";
    if (sid && domGroupLabel) recordLiveGroup(sid, domGroupLabel);

    const storedMap = refreshStoredGroups();
    const storedGroupLabel = (sid && storedMap.get(sid)) || (sid && liveGroupCache.get(sid)) || "";
    const groupLabel = domGroupLabel || storedGroupLabel;
    const groupSection = section || (groupLabel ? findSectionByProjectName(groupLabel) : null);

    // Default mode ("sidebar"): always prefer the project/group name the user set in the sidebar
    if (PROJECT_SOURCE === "sidebar" && groupLabel) {
      return {
        project: groupLabel,
        projectColor: pickProjectColor(groupLabel, groupSection, ctColors),
        groupLabel,
        repoName,
        cwd,
        branch,
        isScratch: false,
        source: domGroupLabel ? (isCustom ? "sidebar-custom-group" : "sidebar-section") : "sidebar-stored-group",
        sectionEl: groupSection,
      };
    }

    // Repo-first mode ("repo"): prefer real repository / folder name before custom groups
    if (section && !isCustom && domGroupLabel) {
      return {
        project: domGroupLabel,
        projectColor: pickProjectColor(domGroupLabel, section, ctColors),
        groupLabel,
        repoName,
        cwd,
        branch,
        isScratch: false,
        source: "sidebar-section",
        sectionEl: section,
      };
    }

    // Fallback 1: Real repository name (from Fiber or LocalSessions IPC)
    if (repoName && !isGenericLabel(repoName)) {
      const targetSec = findSectionByProjectName(repoName) || groupSection;
      return {
        project: repoName,
        projectColor: pickProjectColor(repoName, targetSec, ctColors),
        groupLabel,
        repoName,
        cwd,
        branch,
        isScratch: false,
        source: "repoInfo",
        sectionEl: targetSec,
      };
    }

    // Fallback 2: Working directory folder name (collapsing /.claude/worktrees/<name> to repo root)
    if (!isScratch && cwd) {
      const folder = projectNameFromCwd(cwd);
      if (folder && !isGenericLabel(folder)) {
        const targetSec = findSectionByProjectName(folder) || groupSection;
        return {
          project: folder,
          projectColor: pickProjectColor(folder, targetSec, ctColors),
          groupLabel,
          repoName,
          cwd,
          branch,
          isScratch: false,
          source: "cwd",
          sectionEl: targetSec,
        };
      }
    }

    // Fallback 3: Titlebar Origin seedLabel (e.g. remote/workspace label)
    if (tbInfo?.seedLabel && !isGenericLabel(tbInfo.seedLabel) && !isScratch) {
      const lbl = tbInfo.seedLabel;
      const targetSec = findSectionByProjectName(lbl) || groupSection;
      return {
        project: lbl,
        projectColor: pickProjectColor(lbl, targetSec, ctColors),
        groupLabel,
        repoName,
        cwd,
        branch,
        isScratch: false,
        source: "titlebar-seed",
        sectionEl: targetSec,
      };
    }

    // Fallback 4: Custom group (in repo mode when session has no repo/cwd)
    if (groupLabel) {
      return {
        project: groupLabel,
        projectColor: pickProjectColor(groupLabel, groupSection, ctColors),
        groupLabel,
        repoName,
        cwd,
        branch,
        isScratch: false,
        source: "custom-group",
        sectionEl: groupSection,
      };
    }

    // Fallback 5: Scratch workspace
    if (isScratch) {
      return {
        project: SHOW_SCRATCH_TAG ? "临时" : "",
        projectColor: NEUTRAL_COLOR,
        groupLabel,
        repoName,
        cwd,
        branch,
        isScratch: true,
        source: "scratch",
        sectionEl: null,
      };
    }

    // Trigger background IPC refresh if we have a sessionId we haven't resolved yet
    if (sid && !ipcMeta && Date.now() - ipcMissingRetryAt > 3_000) {
      ipcMissingRetryAt = Date.now();
      refreshIpcCache(true);
    }

    return {
      project: "",
      projectColor: NEUTRAL_COLOR,
      groupLabel,
      repoName,
      cwd,
      branch,
      isScratch: false,
      source: "none",
      sectionEl: null,
    };
  }

  // ---- Click interactions (reveal project / locate current conversation / copy cwd) ----
  const flashTimers = new WeakMap();
  const rowFlashTimers = new WeakMap();
  const locateBtnTimers = new WeakMap();
  const copiedTimers = new WeakMap();
  const ROW_FLASH_MS = 2000;

  function pickFlashColor(info) {
    const c = (info?.projectColor || "").trim();
    if (!c) return "#38BDF8";
    const lower = c.toLowerCase();
    if (lower === NEUTRAL_COLOR.toLowerCase() || lower === CT_DEFAULT_GRAY) return "#38BDF8";
    return c;
  }

  function scrollRowIntoSidebarCenter(target) {
    if (!target || !target.isConnected) return;
    const scroller = target.closest(".dframe-nav-scroll");
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 2) {
      const scRect = scroller.getBoundingClientRect();
      const tRect = target.getBoundingClientRect();
      const summary = scroller.querySelector(":scope > [data-ssg-summary]");
      const topInset = summary && !summary.hidden ? summary.getBoundingClientRect().height : 0;
      const usableH = Math.max(40, scRect.height - topInset);
      const desiredY = scRect.top + topInset + (usableH - tRect.height) / 2;
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const nextTop = Math.max(0, Math.min(maxTop, Math.round(scroller.scrollTop + (tRect.top - desiredY))));
      if (typeof scroller.scrollTo === "function") {
        scroller.scrollTo({ top: nextTop, behavior: "smooth" });
      } else {
        scroller.scrollTop = nextTop;
      }
      return;
    }
    target.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function flashConversationRow(target, color) {
    if (!target || !target.isConnected) return;
    const prev = rowFlashTimers.get(target);
    if (prev) clearTimeout(prev);

    for (const old of target.querySelectorAll(":scope > [data-spt-flash-layer]")) {
      old.remove();
    }
    target.style.setProperty("--spt-flash-color", color || "#38BDF8");
    target.setAttribute("data-spt-row-flash", "1");

    const layer = document.createElement("span");
    layer.setAttribute("data-spt-flash-layer", "1");
    layer.setAttribute("aria-hidden", "true");
    target.appendChild(layer);

    rowFlashTimers.set(target, setTimeout(() => {
      layer.remove();
      if (!target.querySelector(":scope > [data-spt-flash-layer]")) {
        target.removeAttribute("data-spt-row-flash");
        target.style.removeProperty("--spt-flash-color");
      }
      rowFlashTimers.delete(target);
    }, ROW_FLASH_MS + 80));
  }

  function feedbackLocateButton(btn, ok) {
    if (!btn || !btn.isConnected) return;
    const prev = locateBtnTimers.get(btn);
    if (prev) clearTimeout(prev);
    const lbl = btn.querySelector(".spt-loc-label");
    if (ok) {
      btn.removeAttribute("data-spt-miss");
      btn.setAttribute("data-spt-locating", "1");
      if (lbl && lbl.textContent !== "定位") lbl.textContent = "定位";
      locateBtnTimers.set(btn, setTimeout(() => {
        btn.removeAttribute("data-spt-locating");
        locateBtnTimers.delete(btn);
      }, 750));
    } else {
      btn.removeAttribute("data-spt-locating");
      btn.setAttribute("data-spt-miss", "1");
      if (lbl) lbl.textContent = "未在列表";
      locateBtnTimers.set(btn, setTimeout(() => {
        btn.removeAttribute("data-spt-miss");
        if (lbl && btn.isConnected) lbl.textContent = "定位";
        locateBtnTimers.delete(btn);
      }, 1300));
    }
  }

  function ensureSidebarExpanded() {
    const sb = document.querySelector(".dframe-sidebar");
    if (sb && sb.getBoundingClientRect().width >= 40) return false;
    const toggle = document.querySelector(
      '[data-testid="sidebar-toggle"], [data-testid="toggle-sidebar"], button[aria-label*="Show sidebar" i], button[aria-label*="Open sidebar" i], button[aria-label*="Toggle sidebar" i], button[aria-label*="展开侧边栏"], button[aria-label*="侧边栏"]'
    );
    if (toggle instanceof HTMLElement) {
      toggle.click();
      return true;
    }
    return false;
  }

  function revealRowAndFlash(row, flashColor) {
    if (!row || !row.isConnected) return false;
    let expandedSection = false;
    const section = row.closest("[data-group-section]");
    if (section) {
      const toggle = section.querySelector("[data-group-toggle]");
      if (toggle && toggle.getAttribute("aria-expanded") === "false") {
        toggle.click();
        expandedSection = true;
      }
      if (section.hasAttribute("data-ct-section") && !section.hasAttribute("data-ct-expanded")) {
        const more = section.querySelector("[data-ct-more]");
        if (more && getComputedStyle(row).display === "none") {
          more.click();
          expandedSection = true;
        }
      }
    }

    const doScrollAndFlash = () => {
      const liveRow = row.isConnected ? row : null;
      if (!liveRow) return;
      const target = liveRow.matches("[data-row]") ? liveRow : (liveRow.querySelector(":scope > [data-row]") ?? liveRow);
      scrollRowIntoSidebarCenter(target);
      flashConversationRow(target, flashColor);
    };

    if (expandedSection) {
      requestAnimationFrame(() => requestAnimationFrame(doScrollAndFlash));
    } else {
      requestAnimationFrame(doScrollAndFlash);
    }
    return true;
  }

  function locateSessionInSidebar(sid, info, triggerBtn = null) {
    if (!sid) {
      feedbackLocateButton(triggerBtn, false);
      return false;
    }
    const flashColor = pickFlashColor(info);

    const runLocate = (attempt = 0) => {
      // 1. If Recent Sessions inline view is open, locate directly inside its visible flat list
      const navScroll = document.querySelector(".dframe-nav-scroll");
      if (navScroll && navScroll.getAttribute("data-rs-inline-open") === "1") {
        const detail = { sessionId: sid, color: flashColor, durationMs: ROW_FLASH_MS, handled: false };
        window.dispatchEvent(new CustomEvent("cdm:locate-session", { detail }));
        if (detail.handled) {
          feedbackLocateButton(triggerBtn, true);
          return true;
        }
        const rsRow = [...document.querySelectorAll("[data-rs-panel] button.rs-row[data-rs-key]")]
          .find((b) => sessionIdOfKey(b.getAttribute("data-rs-key") || "") === sid);
        if (rsRow) {
          scrollRowIntoSidebarCenter(rsRow);
          flashConversationRow(rsRow, flashColor);
          feedbackLocateButton(triggerBtn, true);
          return true;
        }
      }

      // 2. Normal left sidebar list: locate exact session row
      const row = findSidebarRowBySid(sid);
      if (row) {
        revealRowAndFlash(row, flashColor);
        feedbackLocateButton(triggerBtn, true);
        return true;
      }

      // 3. Row not rendered yet (e.g. collapsed group or behind native "Show more"): expand its section and retry
      if (attempt === 0) {
        const sec = (info?.sectionEl && info.sectionEl.isConnected ? info.sectionEl : null)
          || (info?.project ? findSectionByProjectName(info.project) : null);
        let nudged = false;
        if (sec) {
          const toggle = sec.querySelector("[data-group-toggle]");
          if (toggle && toggle.getAttribute("aria-expanded") === "false") {
            toggle.click();
            nudged = true;
          }
          const ctMore = sec.querySelector("[data-ct-more]");
          if (ctMore && !sec.hasAttribute("data-ct-expanded")) {
            ctMore.click();
            nudged = true;
          }
          const nativeMore = sec.querySelector('[data-row-key^="label:showmore:"] button, [data-row-key^="label:showmore:"]');
          if (nativeMore instanceof HTMLElement) {
            nativeMore.click();
            nudged = true;
          }
        }
        if (nudged) {
          setTimeout(() => runLocate(1), 110);
          return true;
        }
      } else if (attempt === 1) {
        setTimeout(() => runLocate(2), 160);
        return true;
      }

      feedbackLocateButton(triggerBtn, false);
      return false;
    };

    if (ensureSidebarExpanded()) {
      setTimeout(() => runLocate(0), 180);
      return true;
    }
    return runLocate(0);
  }

  function revealProjectInSidebar(info) {
    const sec = (info.sectionEl && info.sectionEl.isConnected ? info.sectionEl : null)
      || findSectionByProjectName(info.project);
    if (!sec) return false;

    // Expand if collapsed
    const toggle = sec.querySelector("[data-group-toggle]");
    if (toggle && toggle.getAttribute("aria-expanded") === "false") {
      toggle.click();
    }

    sec.scrollIntoView({ behavior: "smooth", block: "center" });
    sec.style.setProperty("--spt-flash-color", info.projectColor || "#38BDF8");
    sec.setAttribute("data-spt-sidebar-flash", "1");

    const prev = flashTimers.get(sec);
    if (prev) clearTimeout(prev);
    flashTimers.set(sec, setTimeout(() => {
      sec.removeAttribute("data-spt-sidebar-flash");
      flashTimers.delete(sec);
    }, 1500));
    return true;
  }

  async function copyText(text, tagEl) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;pointer-events:none;";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* ignore */ }
      ta.remove();
    }
    if (!tagEl || !tagEl.isConnected) return;
    const nameEl = tagEl.querySelector(".spt-name");
    const origText = tagEl.dataset.sptProject || "";
    tagEl.setAttribute("data-spt-copied", "1");
    if (nameEl) nameEl.textContent = "已复制";
    const prev = copiedTimers.get(tagEl);
    if (prev) clearTimeout(prev);
    copiedTimers.set(tagEl, setTimeout(() => {
      tagEl.removeAttribute("data-spt-copied");
      if (nameEl && tagEl.isConnected) nameEl.textContent = tagEl.dataset.sptProject || origText;
      copiedTimers.delete(tagEl);
    }, 1100));
  }

  // ---- Tag & Quick-Locate DOM management ----
  const tagInfoMap = new WeakMap(); // tagEl -> resolved info
  const locateInfoMap = new WeakMap(); // locateBtn -> { sessionId, info }

  function createLocateButton() {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("data-spt-locate", "1");

    const ico = document.createElement("span");
    ico.className = "spt-loc-ico";
    ico.setAttribute("aria-hidden", "true");
    ico.innerHTML = LOCATE_SVG;
    btn.appendChild(ico);

    const lbl = document.createElement("code");
    lbl.className = "spt-loc-label";
    lbl.textContent = "定位";
    btn.appendChild(lbl);

    btn.addEventListener("mousedown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const entry = locateInfoMap.get(btn);
      if (!entry) return;
      locateSessionInSidebar(entry.sessionId, entry.info, btn);
    });
    return btn;
  }

  function createTagElement() {
    const el = document.createElement(CLICK_ACTION === "none" ? "span" : "button");
    if (el.tagName === "BUTTON") el.type = "button";
    el.setAttribute("data-spt-tag", "1");
    el.setAttribute("data-spt-style", TAG_STYLE);
    el.setAttribute("data-spt-interactive", CLICK_ACTION === "none" ? "0" : "1");

    if (LEADING_ICON === "dot") {
      const dot = document.createElement("span");
      dot.className = "spt-dot";
      dot.setAttribute("aria-hidden", "true");
      el.appendChild(dot);
    } else if (LEADING_ICON === "folder") {
      const ico = document.createElement("span");
      ico.className = "spt-ico";
      ico.setAttribute("aria-hidden", "true");
      ico.innerHTML = FOLDER_SVG;
      el.appendChild(ico);
    }

    const nameEl = document.createElement("code");
    nameEl.className = "spt-name";
    el.appendChild(nameEl);

    if (SHOW_BRANCH) {
      const brEl = document.createElement("code");
      brEl.className = "spt-branch";
      brEl.hidden = true;
      el.appendChild(brEl);
    }

    if (CLICK_ACTION !== "none") {
      el.addEventListener("mousedown", (e) => e.stopPropagation());
      el.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const info = tagInfoMap.get(el);
        if (!info) return;
        if (CLICK_ACTION === "copy-path" || e.altKey) {
          copyText(info.cwd || info.project, el);
          return;
        }
        if (CLICK_ACTION === "reveal") {
          const ok = revealProjectInSidebar(info);
          if (!ok && (info.cwd || info.project)) {
            copyText(info.cwd || info.project, el);
          }
        }
      });
    }

    return el;
  }

  function buildTooltip(info) {
    const lines = [`项目：${info.project}`];
    if (info.groupLabel && normalizeLabelKey(info.groupLabel) !== normalizeLabelKey(info.project)) {
      lines.push(`分组：${info.groupLabel}`);
    }
    if (info.repoName && normalizeLabelKey(info.repoName) !== normalizeLabelKey(info.project)) {
      lines.push(`仓库：${info.repoName}`);
    }
    if (info.cwd) lines.push(`路径：${info.cwd}`);
    if (info.branch) lines.push(`分支：${info.branch}`);
    if (CLICK_ACTION === "reveal") {
      lines.push("点击在左侧栏定位项目（按住 ⌥ 点击复制路径）");
    } else if (CLICK_ACTION === "copy-path") {
      lines.push("点击复制项目路径");
    }
    return lines.join("\n");
  }

  function findTitleAnchor(leadEl) {
    // Insert right before the direct child of [data-title-lead] that holds the title text,
    // so any leading [data-origin-box] icon stays on the far left and React siblings remain untouched.
    for (const child of leadEl.children) {
      if (child.hasAttribute("data-spt-tag") || child.hasAttribute("data-spt-locate")) continue;
      if (child.hasAttribute("data-origin-box")) continue;
      if (child.getAttribute("role") === "status" && /\bsr-only\b/.test(child.className || "")) continue;
      if (
        child.matches("[data-pane-title], [data-pane-rename], [data-title-menu-trigger], h1, h2")
        || child.querySelector("[data-pane-title], [data-pane-rename], [data-title-menu-trigger], h1, h2")
      ) {
        return child;
      }
    }
    return leadEl.firstElementChild;
  }

  function isLeadVisible(leadEl) {
    if (!leadEl || !leadEl.isConnected) return false;
    const r = leadEl.getBoundingClientRect();
    return r.width > 40 && r.height > 12;
  }

  function syncTitleLead(leadEl, visibleLeadCount, urlSid, selectedSid, ctColors, theme) {
    const existingTag = leadEl.querySelector(":scope > [data-spt-tag]");
    const existingLoc = leadEl.querySelector(":scope > [data-spt-locate]");

    if (!isLeadVisible(leadEl)) {
      if (existingTag) existingTag.remove();
      if (existingLoc) existingLoc.remove();
      return null;
    }

    const hasTitleNode = Boolean(
      leadEl.querySelector("[data-pane-title], [data-pane-rename], [data-title-menu-trigger], h1, h2")
    );
    const tbInfo = readTitlebarFiberInfo(leadEl);

    let sid = tbInfo.sessionId || "";
    if (!sid) {
      const pane = leadEl.closest(".dframe-pane");
      const isPrimaryOrOnly = visibleLeadCount <= 1 || !pane || pane.hasAttribute("data-focused");
      if (isPrimaryOrOnly) {
        sid = urlSid || selectedSid || "";
      }
    }

    // Do not mount on blank landing/start screens without a real session
    if (!sid || !hasTitleNode) {
      if (existingTag) existingTag.remove();
      if (existingLoc) existingLoc.remove();
      return null;
    }

    const info = resolveProjectForSession(sid, tbInfo, ctColors);
    const anchor = findTitleAnchor(leadEl);

    // Mount or update project tag right before the title
    let tagEl = null;
    if (info.project) {
      tagEl = existingTag || createTagElement();
      if (tagEl.parentElement !== leadEl || (anchor && tagEl.nextElementSibling !== anchor)) {
        leadEl.insertBefore(tagEl, anchor || leadEl.firstChild);
      }

      tagInfoMap.set(tagEl, { ...info, sessionId: sid });

      const useNeutral = COLOR_MODE === "neutral" || info.isScratch;
      const effectiveColor = useNeutral ? NEUTRAL_COLOR : (info.projectColor || NEUTRAL_COLOR);
      const lightBg = TAG_STYLE === "solid" && !useNeutral && isLightHex(effectiveColor) ? "1" : "0";
      const branchText = SHOW_BRANCH && info.branch ? info.branch : "";
      const sig = `${sid}|${info.project}|${effectiveColor}|${useNeutral ? 1 : 0}|${lightBg}|${theme}|${branchText}|${info.cwd}`;

      if (tagEl.dataset.sptSig !== sig) {
        tagEl.dataset.sptSig = sig;
        tagEl.dataset.sptProject = info.project;
        tagEl.dataset.sptSession = sid;
        tagEl.dataset.sptSource = info.source;
        tagEl.setAttribute("data-spt-theme", theme);
        tagEl.setAttribute("data-spt-neutral", useNeutral ? "1" : "0");
        tagEl.setAttribute("data-spt-light-bg", lightBg);
        tagEl.style.setProperty("--spt-color", effectiveColor);
        tagEl.title = buildTooltip(info);
        tagEl.setAttribute("aria-label", `所属项目：${info.project}`);

        if (!tagEl.hasAttribute("data-spt-copied")) {
          const nameEl = tagEl.querySelector(".spt-name");
          if (nameEl && nameEl.textContent !== info.project) {
            nameEl.textContent = info.project;
          }
        }
        if (SHOW_BRANCH) {
          const brEl = tagEl.querySelector(".spt-branch");
          if (brEl) {
            brEl.textContent = branchText;
            brEl.hidden = !branchText;
          }
        }
      }
    } else if (existingTag) {
      existingTag.remove();
    }

    // Mount or update quick-locate button right before the project tag (fixed x-position)
    let locEl = null;
    if (SHOW_LOCATE_BUTTON) {
      locEl = existingLoc || createLocateButton();
      const locAnchor = tagEl || anchor || leadEl.firstChild;
      if (locEl.parentElement !== leadEl || (locAnchor && locEl.nextElementSibling !== locAnchor)) {
        leadEl.insertBefore(locEl, locAnchor);
      }
      locateInfoMap.set(locEl, { sessionId: sid, info });
      const locColor = pickFlashColor(info);
      const locSig = `${sid}|${info.project}|${locColor}|${theme}`;
      if (locEl.dataset.sptLocSig !== locSig) {
        locEl.dataset.sptLocSig = locSig;
        locEl.dataset.sptSession = sid;
        locEl.setAttribute("data-spt-theme", theme);
        locEl.style.setProperty("--spt-color", locColor);
        locEl.title = info.project
          ? `在左侧对话列表中快速定位当前对话（${info.project}）`
          : "在左侧对话列表中快速定位当前对话";
        locEl.setAttribute("aria-label", "在左侧对话列表中快速定位当前对话");
      }
    } else if (existingLoc) {
      existingLoc.remove();
    }

    return { tagEl, locEl, info, sid };
  }

  let syncRaf = null;
  function scheduleSync() {
    if (syncRaf !== null) return;
    syncRaf = requestAnimationFrame(() => {
      syncRaf = null;
      syncAll();
    });
  }

  let cachedCtColors = null;
  let cachedCtColorsAt = 0;
  let lastGroupPrimeAt = 0;
  let lastSyncedUrlSid = "";

  function getCachedColorTabsMap(now) {
    if (cachedCtColors && now - cachedCtColorsAt < 3000) return cachedCtColors;
    cachedCtColors = buildColorTabsMap();
    cachedCtColorsAt = now;
    return cachedCtColors;
  }

  function syncAll(hint) {
    const now = performance.now();
    const urlSid = activeSessionIdFromUrl();
    const leads = [...document.querySelectorAll(".epitaxy-titlebar [data-title-lead]")];

    // Fast path: skip streaming transcript frames when sidebar & URL didn't change and every lead already has its controls
    if (
      hint
      && !hint.sidebarChanged
      && !hint.urlChanged
      && urlSid === lastSyncedUrlSid
      && leads.length > 0
      && leads.every((l) => Boolean(l.querySelector(":scope > [data-spt-tag]"))
        && (!SHOW_LOCATE_BUTTON || Boolean(l.querySelector(":scope > [data-spt-locate]"))))
    ) {
      return;
    }

    lastSyncedUrlSid = urlSid;
    const visibleLeads = leads.filter(isLeadVisible);
    const selectedSid = selectedSidebarSessionId();
    const ctColors = getCachedColorTabsMap(now);
    const theme = detectTheme();

    // Prime live sidebar group cache only when sidebar actually mutated or cache is stale (>3s)
    if (!hint || hint.sidebarChanged || now - lastGroupPrimeAt >= 3000) {
      lastGroupPrimeAt = now;
      for (const sec of sidebar.sections()) {
        const lbl = sidebar.label(sec).trim();
        if (!lbl || isGenericLabel(lbl)) continue;
        for (const r of sidebar.rows(sec)) {
          const sid = sessionIdOfKey(r.getAttribute("data-row-key") || "");
          if (sid) recordLiveGroup(sid, lbl);
        }
      }
    }

    for (const leadEl of leads) {
      syncTitleLead(leadEl, visibleLeads.length, urlSid, selectedSid, ctColors, theme);
    }

    // Clean up any orphaned tags or locate buttons left outside current .epitaxy-titlebar [data-title-lead]
    const leadSet = new Set(leads);
    for (const orphan of document.querySelectorAll("[data-spt-tag], [data-spt-locate]")) {
      if (!leadSet.has(orphan.parentElement)) orphan.remove();
    }
  }

  // ---- Lifecycle & watchers ----
  api.watch(syncAll);

  const onNavChange = () => {
    cachedCtColors = null;
    scheduleSync();
  };
  window.addEventListener("popstate", onNavChange);
  window.addEventListener("hashchange", onNavChange);
  window.addEventListener("storage", onNavChange);

  // Lightweight periodic sync catches SPA history.pushState changes and Color Tabs live color picks
  const pollTimer = setInterval(() => {
    syncAll();
  }, 1200);

  // Prime IPC session cache asynchronously right on activation
  refreshIpcCache(true);
  syncAll();

  // ---- Debug & live verification hook ----
  window.__cdmLocateCurrentSession = (explicitSid) => {
    const btn = document.querySelector("[data-spt-locate]");
    const entry = btn ? locateInfoMap.get(btn) : null;
    const sid = explicitSid || entry?.sessionId || activeSessionIdFromUrl() || selectedSidebarSessionId();
    const info = entry?.info || resolveProjectForSession(sid, null, buildColorTabsMap());
    const ok = locateSessionInSidebar(sid, info, btn);
    return { ok, sessionId: sid, project: info?.project || "", color: pickFlashColor(info) };
  };

  window.__cdmProjectTagDebug = () => {
    const tags = [...document.querySelectorAll("[data-spt-tag]")].map((el) => {
      const lead = el.parentElement;
      const titleEl = lead?.querySelector("[data-pane-title], [data-pane-rename], h1, h2") || null;
      const tr = el.getBoundingClientRect();
      const titleR = titleEl?.getBoundingClientRect();
      const info = tagInfoMap.get(el);
      return {
        sessionId: el.dataset.sptSession || "",
        project: el.dataset.sptProject || "",
        source: el.dataset.sptSource || "",
        color: el.style.getPropertyValue("--spt-color").trim(),
        cwd: info?.cwd || "",
        branch: info?.branch || "",
        tagRect: { x: Math.round(tr.x), y: Math.round(tr.y), w: Math.round(tr.width), h: Math.round(tr.height), right: Math.round(tr.right) },
        titleRect: titleR ? { x: Math.round(titleR.x), y: Math.round(titleR.y), w: Math.round(titleR.width), h: Math.round(titleR.height) } : null,
        titleText: (titleEl?.textContent || "").trim().slice(0, 60),
        tagBeforeTitle: titleR ? tr.right <= titleR.left + 2 : null,
      };
    });
    const locateButtons = [...document.querySelectorAll("[data-spt-locate]")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        sessionId: el.dataset.sptSession || "",
        color: el.style.getPropertyValue("--spt-color").trim(),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) },
      };
    });
    return {
      ok: true,
      version: api.version,
      projectSource: PROJECT_SOURCE,
      showLocateButton: SHOW_LOCATE_BUTTON,
      url: location.href,
      ipcCachedCount: ipcCache.size,
      storedGroupCount: storedGroupBySid.size,
      liveGroupCacheCount: liveGroupCache.size,
      leadCount: document.querySelectorAll(".epitaxy-titlebar [data-title-lead]").length,
      mountedCount: tags.length,
      locateButtonCount: locateButtons.length,
      locateButtons,
      tags,
    };
  };

  api.onCleanup(() => {
    clearInterval(pollTimer);
    if (liveGroupFlushTimer) clearTimeout(liveGroupFlushTimer);
    if (syncRaf !== null) cancelAnimationFrame(syncRaf);
    window.removeEventListener("popstate", onNavChange);
    window.removeEventListener("hashchange", onNavChange);
    window.removeEventListener("storage", onNavChange);
    for (const el of document.querySelectorAll("[data-spt-tag]")) {
      const t = copiedTimers.get(el);
      if (t) clearTimeout(t);
      el.remove();
    }
    for (const el of document.querySelectorAll("[data-spt-locate]")) {
      const t = locateBtnTimers.get(el);
      if (t) clearTimeout(t);
      el.remove();
    }
    for (const layer of document.querySelectorAll("[data-spt-flash-layer]")) {
      layer.remove();
    }
    for (const row of document.querySelectorAll("[data-spt-row-flash]")) {
      const t = rowFlashTimers.get(row);
      if (t) clearTimeout(t);
      row.removeAttribute("data-spt-row-flash");
      row.style.removeProperty("--spt-flash-color");
    }
    for (const sec of document.querySelectorAll("[data-spt-sidebar-flash]")) {
      sec.removeAttribute("data-spt-sidebar-flash");
    }
    delete window.__cdmLocateCurrentSession;
    delete window.__cdmProjectTagDebug;
  });
}
