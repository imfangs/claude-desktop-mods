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
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const RAW_CUR_COLOR = String(api.settings.currentSessionColor ?? "").trim();
  const CUR_INTENSITY_KEY = api.settings.currentSessionIntensity ?? "soft";
  const RAW_BG_COLOR = String(api.settings.backgroundColor ?? "").trim();
  const BG_INTENSITY_KEY = api.settings.backgroundIntensity ?? "soft";
  const SHOW_SUMMARY = api.settings.showSummaryBar !== false;
  const SHOW_ELAPSED = api.settings.showElapsed !== false;
  const SHOW_LAST_ACTIVE = api.settings.showLastActive !== false;
  const STALE_MINUTES = Number(api.settings.staleMinutes ?? 15);
  const WAITING_PULSE = api.settings.waitingPulse;
  const TINT_TITLE = api.settings.tintTitle;

  const PALETTES = {
    traffic: {
      running: "#38BDF8",
      background: "#9E8FB8",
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
    subtle: { bg: 10, bgSelected: 18, bgBreathe: 20, border: 28, glow: 22, shimmer: 22, text: 22, barAlpha: 100 },
    medium: { bg: 16, bgSelected: 24, bgBreathe: 30, border: 40, glow: 36, shimmer: 32, text: 32, barAlpha: 100 },
    vivid: { bg: 22, bgSelected: 32, bgBreathe: 40, border: 56, glow: 48, shimmer: 44, text: 44, barAlpha: 100 },
  };

  const CUR_INTENSITIES = {
    subtle: {
      bg: 7, gradStart: 9, gradEnd: 3, bgLight: 6, hover: 11, hoverLight: 9,
      activeBg: 10, activeHover: 14, openBg: 4,
      barW: 2.5, barAlpha: 60, ring: 22, ringLight: 24, ringW: 1, openRing: 16,
      shadow: 0, shadowLight: 0,
      solidBadge: false, badgeBg: 16, badgeBorder: 28, badgeTextMix: 68, badgeAlpha: 16,
    },
    soft: {
      bg: 11, gradStart: 14, gradEnd: 6, bgLight: 9, hover: 16, hoverLight: 13,
      activeBg: 14, activeHover: 19, openBg: 6,
      barW: 3, barAlpha: 78, ring: 34, ringLight: 36, ringW: 1, openRing: 22,
      shadow: 14, shadowLight: 10,
      solidBadge: false, badgeBg: 20, badgeBorder: 36, badgeTextMix: 78, badgeAlpha: 20,
    },
    medium: {
      bg: 17, gradStart: 21, gradEnd: 10, bgLight: 14, hover: 23, hoverLight: 19,
      activeBg: 20, activeHover: 26, openBg: 9,
      barW: 3.5, barAlpha: 90, ring: 50, ringLight: 48, ringW: 1.25, openRing: 30,
      shadow: 24, shadowLight: 18,
      solidBadge: true, badgeBg: 86, badgeBorder: 0, badgeTextMix: 0, badgeAlpha: 86,
    },
    vivid: {
      bg: 25, gradStart: 30, gradEnd: 14, bgLight: 20, hover: 32, hoverLight: 26,
      activeBg: 28, activeHover: 35, openBg: 13,
      barW: 4, barAlpha: 100, ring: 68, ringLight: 62, ringW: 1.5, openRing: 40,
      shadow: 36, shadowLight: 28,
      solidBadge: true, badgeBg: 100, badgeBorder: 0, badgeTextMix: 0, badgeAlpha: 100,
    },
  };

  const BG_INTENSITIES = {
    subtle: { bg: 5, bgSelected: 9, bgBreathe: 10, border: 16, glow: 10, shimmer: 14, text: 14, barAlpha: 48 },
    soft: { bg: 8, bgSelected: 13, bgBreathe: 15, border: 24, glow: 16, shimmer: 20, text: 20, barAlpha: 66 },
  };

  function isLightHex(hex) {
    const clean = String(hex || "").replace(/^#/, "");
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.62;
  }

  const CUR_ACCENT = HEX_COLOR_RE.test(RAW_CUR_COLOR) ? RAW_CUR_COLOR : "#8D96A5";
  const curLevel = CUR_INTENSITIES[CUR_INTENSITY_KEY] ?? CUR_INTENSITIES.soft;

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

  const colors = { ...(PALETTES[PALETTE_KEY] ?? PALETTES.traffic) };
  if (HEX_COLOR_RE.test(RAW_BG_COLOR)) colors.background = RAW_BG_COLOR;
  const level = INTENSITIES[INTENSITY_KEY] ?? INTENSITIES.medium;
  const bgLevel = BG_INTENSITIES[BG_INTENSITY_KEY] ?? level;

  const publishedTheme = {
    colors: { ...colors, idle: "#94A3B8" },
    staleMinutes: Number.isFinite(STALE_MINUTES) ? STALE_MINUTES : 15,
    curAccent: CUR_ACCENT,
    curLevel: { ...curLevel },
    curIsLight: isLightHex(CUR_ACCENT),
    bgLevel: { ...bgLevel },
    bgIntensityKey: BG_INTENSITY_KEY,
  };
  window.__cdmSsgTheme = publishedTheme;
  window.dispatchEvent(new CustomEvent("cdm:ssg-theme-changed", { detail: publishedTheme }));
  api.onCleanup(() => {
    if (window.__cdmSsgTheme === publishedTheme) delete window.__cdmSsgTheme;
  });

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

  // ---- Shared Unread-Read History Log (cdm:unread-read-log) ----
  const UNREAD_LOG_STORAGE_KEY = "cdm:unread-read-log";
  const UNREAD_LOG_TTL_MS = 7 * 86400_000;
  const UNREAD_LOG_MAX = 300;
  const UNREAD_LOG_DEDUP_MS = 8000;
  const prevRowStates = new Map();
  const recentUnreadAt = new Map();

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

  function recordUnreadRead({ key, via = "click", title = "", project = "", projectColor = "", activityTs = 0 }) {
    if (!key) return null;
    const now = Date.now();
    const events = loadUnreadReadLog(now);
    const recent = events.find((e) => e.key === key && now - e.readAt <= UNREAD_LOG_DEDUP_MS);
    if (recent) {
      let changed = false;
      if (recent.via === "click" && via && via !== "click") {
        recent.via = via;
        changed = true;
      }
      if (!recent.title && title) { recent.title = title; changed = true; }
      if (!recent.project && project) { recent.project = project; changed = true; }
      if (!recent.projectColor && projectColor) { recent.projectColor = projectColor; changed = true; }
      if (!recent.activityTs && activityTs) { recent.activityTs = activityTs; changed = true; }
      if (changed) {
        try {
          localStorage.setItem(UNREAD_LOG_STORAGE_KEY, JSON.stringify({ v: 1, events }));
        } catch {
          // ignore storage quota errors
        }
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

  // ---- Cached & Throttled Row Last-Active Timestamp Extraction ----
  const ACTIVITY_TTL_MS = 30_000;
  const ACTIVITY_STAGGER_MS = 8_000;
  const MAX_ACTIVITY_SCANS_PER_FRAME = 12;
  const activityTsCache = new Map(); // rowKey -> { ts, fetchedAt, jitter, state }

  function keyJitterMs(key) {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
    return Math.abs(h) % ACTIVITY_STAGGER_MS;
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

  function extractActivityTsFromObj(obj, sid, acc) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    if (!matchesSessionObj(obj, sid)) return;
    const orig = obj._originalSession && typeof obj._originalSession === "object" ? obj._originalSession : null;
    const exactCandidates = [
      [1, orig?.lastActivityAt],
      [1, obj.lastActivityAt],
      [2, obj.updatedAtMs],
      [3, obj.lastMessageAt],
      [3, orig?.lastMessageAt],
      [4, obj.updatedAt],
      [4, obj.updated_at],
      [4, orig?.updated_at],
      [4, obj.lastUpdatedAt],
      [5, obj.timestamp],
    ];
    for (const [prio, raw] of exactCandidates) {
      const ms = parseEpochMs(raw);
      if (!ms) continue;
      if (!acc.exactTs || prio < acc.exactPrio || (prio === acc.exactPrio && ms > acc.exactTs)) {
        acc.exactTs = ms;
        acc.exactPrio = prio;
      }
    }
    const workMs = parseEpochMs(obj.lastWorkAtMs);
    if (workMs && workMs > acc.lastWorkTs) acc.lastWorkTs = workMs;
    if (!acc.createdTs) {
      const c = parseEpochMs(obj.createdAtMs ?? obj.createdAt ?? obj.created_at ?? orig?.createdAt ?? orig?.created_at);
      if (c) acc.createdTs = c;
    }
  }

  function readRowActivityTs(row) {
    const sid = sessionIdFromRow(row);
    const acc = { exactTs: 0, exactPrio: 99, lastWorkTs: 0, createdTs: 0 };
    const startNodes = [row, row.querySelector?.("[data-row]"), row.querySelector?.("[data-row-main-button]")];
    const visited = new Set();
    const scan = (container) => {
      if (!container || typeof container !== "object") return;
      extractActivityTsFromObj(container, sid, acc);
      for (const k of ["session", "data", "item", "row", "entry", "source", "model", "node", "_originalSession"]) {
        const child = container[k];
        if (!child || typeof child !== "object") continue;
        extractActivityTsFromObj(child, sid, acc);
        if (child.source?.data && typeof child.source.data === "object") extractActivityTsFromObj(child.source.data, sid, acc);
        if (child.data && typeof child.data === "object") extractActivityTsFromObj(child.data, sid, acc);
        if (child.session && typeof child.session === "object") extractActivityTsFromObj(child.session, sid, acc);
        if (child._originalSession && typeof child._originalSession === "object") extractActivityTsFromObj(child._originalSession, sid, acc);
      }
    };
    for (const node of startNodes) {
      let fiber = fiberOf(node);
      for (let depth = 0; fiber && depth < 26; depth++, fiber = fiber.return) {
        if (visited.has(fiber)) break;
        visited.add(fiber);
        scan(fiber.memoizedProps);
        if (acc.exactTs && acc.exactPrio <= 2 && acc.lastWorkTs) break;
        let hook = fiber.memoizedState;
        for (let h = 0; hook && h < 16; h++, hook = hook.next) {
          const val = hook.memoizedState;
          if (!val || typeof val !== "object") continue;
          scan(val);
          if (acc.exactTs && acc.exactPrio <= 2 && acc.lastWorkTs) break;
        }
        if (acc.exactTs && acc.exactPrio <= 2 && acc.lastWorkTs) break;
      }
      if (acc.exactTs && acc.exactPrio <= 2 && acc.lastWorkTs) break;
    }
    return Math.max(acc.exactTs, acc.lastWorkTs) || acc.createdTs || 0;
  }

  function getCachedActivityTs(row, rowKey, state, now, scanBudget) {
    if (!SHOW_LAST_ACTIVE || !rowKey) return 0;
    const cached = activityTsCache.get(rowKey);
    if (cached && cached.state === state && (now - cached.fetchedAt) < (ACTIVITY_TTL_MS + cached.jitter)) {
      return cached.ts;
    }
    if (scanBudget.left <= 0) return cached ? cached.ts : 0;
    scanBudget.left -= 1;
    const ts = readRowActivityTs(row);
    const jitter = cached ? cached.jitter : keyJitterMs(rowKey);
    activityTsCache.set(rowKey, { ts: ts || (cached ? cached.ts : 0), fetchedAt: now, jitter, state });
    return ts || (cached ? cached.ts : 0);
  }

  function formatLastActive(ts, now) {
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

  function recordUnreadReadFromRow(row, via) {
    if (!row) return;
    const key = row.getAttribute("data-row-key") || "";
    if (!key) return;
    const loc = resolveRowLocation(row);
    const cached = activityTsCache.get(key);
    const activityTs = cached?.ts || readRowActivityTs(row);
    recordUnreadRead({
      key,
      via,
      title: cleanRowTitle(row) || "未命名会话",
      project: loc.project || "",
      projectColor: loc.projectColor || "",
      activityTs,
    });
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

  function animCss(stateName, kind, slow, animLevel = level) {
    const sel = `[data-ssg-state="${stateName}"]`;
    const isBg = stateName === "background";
    const durPulse = slow ? "2.8s" : "2.0s";
    const durShimmer = slow ? "2.8s" : "2.1s";
    const durBreathe = slow ? "3.2s" : "2.4s";
    const durBar = slow ? "2.2s" : "1.5s";
    const pulseKf = isBg ? "ssg-bg-pulse" : "ssg-pulse";
    const breatheKf = isBg ? "ssg-bg-breathe" : "ssg-breathe";
    switch (kind) {
      case "pulse":
        return `
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ${pulseKf} ${durPulse} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ssg-color) ${Math.min(70, Math.round(animLevel.border * 1.4))}%, transparent); }
          }`;
      case "shimmer":
        return `
          ${sel} {
            background-image: linear-gradient(
              105deg,
              transparent 32%,
              color-mix(in srgb, var(--ssg-color) ${animLevel.shimmer}%, transparent) 50%,
              transparent 68%
            ) !important;
            background-size: 240% 100% !important;
            background-repeat: no-repeat !important;
          }
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-shimmer ${durShimmer} linear infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { background-color: color-mix(in srgb, var(--ssg-color) ${animLevel.bgBreathe}%, transparent) !important; }
          }`;
      case "breathe":
        return `
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ${breatheKf} ${durBreathe} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { background-color: color-mix(in srgb, var(--ssg-color) ${animLevel.bgBreathe}%, transparent) !important; }
          }`;
      case "bar":
        return `
          ${sel} {
            background-image: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ssg-color) ${animLevel.barAlpha}%, transparent), transparent) !important;
            background-size: 42% 2px !important;
            background-position: -70% 100% !important;
            background-repeat: no-repeat !important;
          }
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-bar ${durBar} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} {
              background-image: linear-gradient(color-mix(in srgb, var(--ssg-color) ${animLevel.barAlpha}%, transparent), color-mix(in srgb, var(--ssg-color) ${animLevel.barAlpha}%, transparent)) !important;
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

  const BG_BAR_COLOR = `color-mix(in srgb, var(--ssg-color) ${bgLevel.barAlpha}%, transparent)`;
  const BG_ROW_STYLE_CSS = BG_INTENSITY_KEY === "follow" ? "" : (() => {
    const bgTitle = TINT_TITLE
      ? `
        [data-row-key][data-ssg-state="background"] [data-row-main-button],
        [data-row-key] [data-ssg-state="background"] [data-row-main-button] {
          color: color-mix(in oklab, var(--ssg-color) ${bgLevel.text}%, currentColor) !important;
        }`
      : "";
    if (ROW_STYLE === "tint") {
      return `
        [data-ssg-state="background"] {
          background-color: color-mix(in srgb, var(--ssg-color) ${bgLevel.bg}%, transparent) !important;
          box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ssg-color) ${Math.round(bgLevel.border * 0.55)}%, transparent);
        }
        [data-ssg-state="background"][data-selected] {
          background-color: color-mix(in srgb, var(--ssg-color) ${bgLevel.bgSelected}%, transparent) !important;
        }${bgTitle}`;
    }
    if (ROW_STYLE === "bar") {
      return `
        [data-ssg-state="background"] {
          box-shadow: inset 3px 0 0 0 ${BG_BAR_COLOR};
        }
        [data-ssg-state="background"]:hover, [data-ssg-state="background"][data-selected] {
          background-color: color-mix(in srgb, var(--ssg-color) ${bgLevel.bg}%, transparent) !important;
        }${bgTitle}`;
    }
    if (ROW_STYLE === "outline") {
      return `
        [data-ssg-state="background"] {
          background-color: color-mix(in srgb, var(--ssg-color) ${Math.round(bgLevel.bg * 0.5)}%, transparent) !important;
          box-shadow: inset 0 0 0 1.25px color-mix(in srgb, var(--ssg-color) ${bgLevel.border}%, transparent);
        }
        [data-ssg-state="background"][data-selected] {
          background-color: color-mix(in srgb, var(--ssg-color) ${bgLevel.bgSelected}%, transparent) !important;
        }${bgTitle}`;
    }
    return `
      [data-ssg-state="background"] {
        background-color: color-mix(in srgb, var(--ssg-color) ${bgLevel.bg}%, transparent) !important;
        box-shadow: inset 3px 0 0 0 ${BG_BAR_COLOR},
                    inset 0 0 0 1px color-mix(in srgb, var(--ssg-color) ${Math.round(bgLevel.border * 0.6)}%, transparent);
      }
      [data-ssg-state="background"][data-selected] {
        background-color: color-mix(in srgb, var(--ssg-color) ${bgLevel.bgSelected}%, transparent) !important;
      }${bgTitle}`;
  })();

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
    @keyframes ssg-bg-pulse {
      50% {
        box-shadow: inset 0 0 0 1.25px color-mix(in srgb, var(--ssg-color) ${Math.min(80, Math.round(bgLevel.border * 1.6))}%, transparent),
                    0 0 8px color-mix(in srgb, var(--ssg-color) ${bgLevel.glow}%, transparent);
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
    @keyframes ssg-bg-breathe {
      50% {
        background-color: color-mix(in srgb, var(--ssg-color) ${bgLevel.bgBreathe}%, transparent);
        box-shadow: inset 3px 0 0 0 ${BG_BAR_COLOR},
                    inset 0 0 0 1px color-mix(in srgb, var(--ssg-color) ${Math.round(bgLevel.border * 0.75)}%, transparent),
                    0 0 6px color-mix(in srgb, var(--ssg-color) ${Math.round(bgLevel.glow * 0.7)}%, transparent);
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

    /* Right-side compact meta container (current-viewing badge + elapsed timer + background breathing dot). */
    [data-ssg-meta] {
      position: absolute; right: var(--ssg-meta-right, 10px); top: 50%; transform: translateY(-50%);
      display: inline-flex; align-items: center; gap: 4px;
      pointer-events: none; z-index: 3;
      transition: opacity 140ms ease;
    }
    /* Reserve room on the main title button so long titles ellipsize cleanly before badges/timers. */
    [data-ssg-has-meta="1"] [data-row-main-button] {
      padding-right: var(--ssg-title-pad-right, 52px) !important;
    }
    /* Hide meta on row hover / menu open (not on clicking the row itself) so native controls stay unobstructed. */
    [data-ssg-has-meta="1"]:hover > [data-ssg-meta],
    [data-ssg-has-meta="1"][data-menu-open="true"] > [data-ssg-meta],
    [data-ssg-has-meta="1"][data-context-menu-open="true"] > [data-ssg-meta],
    [data-ssg-has-meta="1"]:has([data-row-controls]:focus-within) > [data-ssg-meta] {
      opacity: 0;
    }
    [data-ssg-cur] {
      font: 700 9.5px/1.2 -apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif;
      padding: 1.5px 5px; border-radius: 4.5px;
      letter-spacing: 0.01em; white-space: nowrap; flex-shrink: 0;
      ${curLevel.solidBadge
        ? `color: ${isLightHex(CUR_ACCENT) ? "#18181B" : "#FFFFFF"};
      background: color-mix(in srgb, ${CUR_ACCENT} ${curLevel.badgeAlpha}%, transparent);
      box-shadow: 0 1px 4px color-mix(in srgb, ${CUR_ACCENT} ${Math.round(curLevel.shadow * 1.1)}%, rgba(0, 0, 0, 0.2));`
        : `color: color-mix(in oklab, ${CUR_ACCENT} ${curLevel.badgeTextMix}%, currentColor);
      background: color-mix(in srgb, ${CUR_ACCENT} ${curLevel.badgeBg}%, transparent);
      border: 1px solid color-mix(in srgb, ${CUR_ACCENT} ${curLevel.badgeBorder}%, transparent);`}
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
    [data-ssg-age] {
      font: 500 10px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      opacity: 0.46;
      letter-spacing: -0.01em;
      white-space: nowrap; flex-shrink: 0;
    }
    [data-ssg-state="unread"] > [data-ssg-meta] > [data-ssg-age] {
      color: color-mix(in oklab, var(--ssg-color) 65%, currentColor);
      opacity: 0.76;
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
    [data-ssg-pill][data-ssg-pop-open="1"],
    [data-ssg-next-btn][data-ssg-pop-open="1"] {
      background: color-mix(in srgb, var(--pill-color) 28%, transparent);
      border-color: color-mix(in srgb, var(--pill-color) 62%, transparent);
    }

    /* Hover popover for summary bar pills & Next button */
    @keyframes ssg-pop-in {
      from { opacity: 0; transform: translateY(-4px) scale(0.985); }
      to   { opacity: 1; transform: translateY(0) scale(1); }
    }
    [data-ssg-popover] {
      position: fixed; z-index: 2147483645;
      width: min(344px, calc(100vw - 24px));
      display: flex; flex-direction: column;
      border-radius: 12px; overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", system-ui, sans-serif;
      color: var(--ssg-pop-fg, #F2F0E9);
      background: var(--ssg-pop-bg, rgba(30, 30, 28, 0.96));
      backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
      border: 1px solid color-mix(in srgb, var(--pop-color, #38BDF8) 32%, var(--ssg-pop-border, rgba(255, 255, 255, 0.12)));
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.42), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
      animation: ssg-pop-in 140ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    [data-ssg-popover][data-theme="light"] {
      --ssg-pop-fg: #1E1D1A;
      --ssg-pop-bg: rgba(250, 249, 246, 0.97);
      --ssg-pop-border: rgba(30, 29, 26, 0.12);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.14), 0 0 0 1px rgba(255, 255, 255, 0.6) inset;
    }
    .ssg-pop-head {
      display: flex; align-items: center; gap: 7px;
      padding: 9px 11px 8px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent);
      background: color-mix(in srgb, var(--pop-color, #38BDF8) 9%, transparent);
    }
    .ssg-pop-head-dot {
      width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
      background: var(--pop-color, #38BDF8);
      box-shadow: 0 0 8px color-mix(in srgb, var(--pop-color, #38BDF8) 75%, transparent);
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ssg-popover][data-mode="running"] .ssg-pop-head-dot,
      [data-ssg-popover][data-mode="background"] .ssg-pop-head-dot {
        animation: ssg-bg-dot 1.8s ease-in-out infinite;
      }
    }
    .ssg-pop-head-title {
      font-size: 12px; font-weight: 600; letter-spacing: -0.01em;
      color: color-mix(in oklab, var(--pop-color, #38BDF8) 72%, currentColor);
    }
    .ssg-pop-head-meta {
      margin-left: auto;
      font-size: 10.5px; opacity: 0.66;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .ssg-pop-list {
      display: flex; flex-direction: column; gap: 2px;
      padding: 6px;
      max-height: min(340px, calc(100vh - 150px));
      overflow-y: auto; overscroll-behavior: contain;
    }
    .ssg-pop-item {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: flex; align-items: flex-start; gap: 8px;
      width: 100%; padding: 7px 8px; border-radius: 8px;
      text-align: left; color: inherit;
      border: 1px solid transparent;
      transition: background-color 110ms ease, border-color 110ms ease;
    }
    .ssg-pop-item:hover {
      background: color-mix(in srgb, var(--item-color, #38BDF8) 14%, transparent);
      border-color: color-mix(in srgb, var(--item-color, #38BDF8) 32%, transparent);
    }
    .ssg-pop-item[data-selected="1"] {
      background: color-mix(in srgb, var(--item-color, #38BDF8) 11%, transparent);
      border-color: color-mix(in srgb, var(--item-color, #38BDF8) 28%, transparent);
    }
    .ssg-pop-item-dot {
      width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
      margin-top: 5px;
      background: var(--item-color, #38BDF8);
      box-shadow: 0 0 6px color-mix(in srgb, var(--item-color, #38BDF8) 55%, transparent);
    }
    @media (prefers-reduced-motion: no-preference) {
      .ssg-pop-item[data-state="running"] .ssg-pop-item-dot,
      .ssg-pop-item[data-state="background"] .ssg-pop-item-dot {
        animation: ssg-bg-dot 1.8s ease-in-out infinite;
      }
    }
    .ssg-pop-item-body {
      flex: 1; min-width: 0;
      display: flex; flex-direction: column; gap: 4px;
    }
    .ssg-pop-item-top {
      display: flex; align-items: center; gap: 6px; min-width: 0;
    }
    .ssg-pop-item-title {
      flex: 1; min-width: 0;
      font-size: 12.5px; line-height: 1.3; font-weight: 500;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .ssg-pop-item[data-selected="1"] .ssg-pop-item-title { font-weight: 600; }
    .ssg-pop-item-time {
      flex-shrink: 0;
      font: 500 10px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
      padding: 2px 5px; border-radius: 5px;
      color: color-mix(in oklab, var(--item-color, #38BDF8) 80%, currentColor);
      background: color-mix(in srgb, var(--item-color, #38BDF8) 15%, transparent);
      border: 1px solid color-mix(in srgb, var(--item-color, #38BDF8) 24%, transparent);
    }
    .ssg-pop-item-time[data-stale="1"] {
      color: #F59E0B;
      background: color-mix(in srgb, #F59E0B 20%, transparent);
      border-color: color-mix(in srgb, #F59E0B 50%, transparent);
    }
    .ssg-pop-item-meta {
      display: flex; align-items: center; flex-wrap: wrap; gap: 4px; min-width: 0;
    }
    .ssg-pop-proj {
      display: inline-flex; align-items: center; gap: 4px;
      max-width: 170px;
      padding: 1.5px 6px; border-radius: 5px;
      font-size: 10.5px; line-height: 1.35; font-weight: 500;
      color: color-mix(in oklab, var(--proj-color, #94A3B8) 86%, currentColor);
      background: color-mix(in srgb, var(--proj-color, #94A3B8) 16%, transparent);
      border: 1px solid color-mix(in srgb, var(--proj-color, #94A3B8) 32%, transparent);
    }
    .ssg-pop-proj-dot {
      width: 5px; height: 5px; border-radius: 50%; flex-shrink: 0;
      background: var(--proj-color, #94A3B8);
    }
    .ssg-pop-proj-txt {
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .ssg-pop-tag {
      display: inline-flex; align-items: center;
      max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      padding: 1.5px 5.5px; border-radius: 5px;
      font-size: 10px; line-height: 1.35; font-weight: 500;
      opacity: 0.78;
      background: color-mix(in srgb, currentColor 8%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 13%, transparent);
    }
    .ssg-pop-tag-mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 9.5px;
    }
    .ssg-pop-tag-state {
      opacity: 1;
      color: color-mix(in oklab, var(--item-color, #38BDF8) 84%, currentColor);
      background: color-mix(in srgb, var(--item-color, #38BDF8) 14%, transparent);
      border-color: color-mix(in srgb, var(--item-color, #38BDF8) 30%, transparent);
    }
    .ssg-pop-tag-next {
      opacity: 1; font-weight: 600;
      color: color-mix(in oklab, var(--item-color, #F59E0B) 88%, currentColor);
      background: color-mix(in srgb, var(--item-color, #F59E0B) 22%, transparent);
      border-color: color-mix(in srgb, var(--item-color, #F59E0B) 46%, transparent);
    }
    .ssg-pop-empty {
      padding: 16px 10px; text-align: center;
      font-size: 11.5px; opacity: 0.6;
    }
    .ssg-pop-foot {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 6px 11px 7px;
      font-size: 10px; opacity: 0.58;
      border-top: 1px solid color-mix(in srgb, currentColor 8%, transparent);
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
    ${BG_ROW_STYLE_CSS}
    ${animCss("running", ANIMATION, false, level)}
    ${animCss("background", BG_ANIMATION, true, bgLevel)}
    ${WAITING_CSS}

    /* Orthogonal focus framing for the currently viewed conversation (placed after ROW_STYLE_CSS/TITLE_TINT_CSS so it wins cleanly).
       Guard inner [data-row] so outer [data-ssg-has-cur="1"] and inner [data-row][data-selected="focused"] never paint duplicate borders. */
    [data-ssg-has-cur="1"]:not([data-ssg-state]),
    [data-row-key^="code:"]:not([data-ssg-has-cur="1"]) [data-row][data-selected="focused"]:not([data-ssg-state]) {
      position: relative;
      border-radius: var(--df-radius-pill, 8px);
      background-color: color-mix(in srgb, ${CUR_ACCENT} ${curLevel.bg}%, transparent) !important;
      background-image: linear-gradient(
        95deg,
        color-mix(in srgb, ${CUR_ACCENT} ${curLevel.gradStart}%, transparent) 0%,
        color-mix(in srgb, ${CUR_ACCENT} ${curLevel.gradEnd}%, transparent) 100%
      ) !important;
      box-shadow: inset ${curLevel.barW}px 0 0 0 color-mix(in srgb, ${CUR_ACCENT} ${curLevel.barAlpha}%, transparent),
                  inset 0 0 0 ${curLevel.ringW}px color-mix(in srgb, ${CUR_ACCENT} ${curLevel.ring}%, transparent)${curLevel.shadow > 0 ? `,
                  0 2px 10px -2px color-mix(in srgb, ${CUR_ACCENT} ${curLevel.shadow}%, rgba(0, 0, 0, 0.22))` : ""} !important;
    }
    [data-ssg-has-cur="1"] [data-row] {
      background: transparent !important;
      background-image: none !important;
      box-shadow: none !important;
      border-color: transparent !important;
    }
    [data-row-key^="code:"]:not([data-ssg-has-cur="1"]):not([data-ssg-state]) [data-row][data-selected="open"]:not([data-ssg-state]):not([data-ssg-has-cur="1"]) {
      background-color: color-mix(in srgb, ${CUR_ACCENT} ${curLevel.openBg}%, transparent) !important;
      box-shadow: inset 0 0 0 1px color-mix(in srgb, ${CUR_ACCENT} ${curLevel.openRing}%, transparent);
    }
    [data-ssg-has-cur="1"] [data-row-main-button],
    [data-row-key^="code:"]:not([data-ssg-has-cur="1"]) [data-row][data-selected="focused"] [data-row-main-button] {
      font-weight: 650 !important;
      color: var(--cds-text-primary, currentColor) !important;
    }
    [data-ssg-state][data-ssg-has-cur="1"],
    [data-row-key^="code:"]:not([data-ssg-has-cur="1"]) [data-ssg-state][data-selected="focused"] {
      background-color: color-mix(in srgb, ${CUR_ACCENT} ${curLevel.activeBg}%, color-mix(in srgb, var(--ssg-color) 12%, transparent)) !important;
      box-shadow: inset ${curLevel.barW}px 0 0 0 color-mix(in srgb, ${CUR_ACCENT} ${curLevel.barAlpha}%, transparent),
                  inset 0 0 0 ${curLevel.ringW}px color-mix(in srgb, ${CUR_ACCENT} ${Math.min(82, curLevel.ring + 6)}%, transparent)${curLevel.shadow > 0 ? `,
                  0 2px 10px -2px color-mix(in srgb, ${CUR_ACCENT} ${Math.min(44, curLevel.shadow + 4)}%, rgba(0, 0, 0, 0.24))` : ""} !important;
    }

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

  const metaSigCache = new WeakMap();

  function computeMetaRightOffset(row, state) {
    const container = row.closest("[data-row-key]") || row;
    const rowRect = row.getBoundingClientRect();
    if (rowRect.width <= 0) return (state === "running" || state === "waiting") ? 30 : 10;

    const mainBtn = container.querySelector("[data-row-main-button]");
    const candidates = container.querySelectorAll(
      '[data-row-decoration], .df-tail-mark, [data-pr-glyph], [data-row-controls] > *, [aria-expanded], button, a, [role="button"]'
    );
    let minLeft = Infinity;
    const rightHalfThreshold = rowRect.left + rowRect.width * 0.55;
    for (const el of candidates) {
      if (el === row || el === mainBtn || mainBtn?.contains(el)) continue;
      if (el.closest("[data-ssg-meta], [data-ssg-orbit], [data-ssg-sparks]")) continue;
      if (el.hasAttribute("data-row-decoration") && el.childElementCount === 0 && !el.textContent.trim()) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.08) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 3 || r.height < 3) continue;
      if (r.left < rightHalfThreshold || r.left >= rowRect.right) continue;
      if (r.width > rowRect.width * 0.45) continue;
      if (r.left < minLeft) minLeft = r.left;
    }

    let rightPx = (state === "running" || state === "waiting") ? 30 : 10;
    if (Number.isFinite(minLeft)) {
      const occupied = Math.ceil(rowRect.right - minLeft);
      rightPx = Math.max(rightPx, occupied + 6);
    }
    return Math.min(rightPx, Math.max(30, Math.round(rowRect.width * 0.48)));
  }

  function updateMeta(row, state, rowKey, now, isFocused, lastActiveTs) {
    const wantDot = state === "background";
    const wantCur = Boolean(isFocused);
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
    const ageText = (SHOW_LAST_ACTIVE && !timerText && lastActiveTs) ? formatLastActive(lastActiveTs, now) : "";
    const sig = `${state}|${wantCur ? 1 : 0}|${wantDot ? 1 : 0}|${timerText}|${isStale ? 1 : 0}|${ageText}`;
    if (metaSigCache.get(row) === sig) return;
    metaSigCache.set(row, sig);

    let meta = row.querySelector(":scope > [data-ssg-meta]");
    if (!wantCur && !wantDot && !timerText && !ageText) {
      meta?.remove();
      row.removeAttribute("data-ssg-has-meta");
      row.removeAttribute("data-ssg-has-cur");
      row.removeAttribute("data-ssg-has-age");
      row.removeAttribute("data-ssg-meta-kind");
      row.style.removeProperty("--ssg-meta-right");
      row.style.removeProperty("--ssg-title-pad-right");
      return;
    }
    if (row.getAttribute("data-ssg-has-meta") !== "1") row.setAttribute("data-ssg-has-meta", "1");
    if (wantCur) {
      if (row.getAttribute("data-ssg-has-cur") !== "1") row.setAttribute("data-ssg-has-cur", "1");
    } else if (row.hasAttribute("data-ssg-has-cur")) {
      row.removeAttribute("data-ssg-has-cur");
    }
    if (ageText) {
      if (row.getAttribute("data-ssg-has-age") !== "1") row.setAttribute("data-ssg-has-age", "1");
    } else if (row.hasAttribute("data-ssg-has-age")) {
      row.removeAttribute("data-ssg-has-age");
    }
    const onlyAge = Boolean(ageText && !wantCur && !wantDot && !timerText);
    if (onlyAge) {
      if (row.getAttribute("data-ssg-meta-kind") !== "age") row.setAttribute("data-ssg-meta-kind", "age");
    } else if (row.hasAttribute("data-ssg-meta-kind")) {
      row.removeAttribute("data-ssg-meta-kind");
    }
    if (!meta) {
      meta = document.createElement("span");
      meta.setAttribute("data-ssg-meta", "");
      meta.setAttribute("aria-hidden", "true");
      row.appendChild(meta);
    }

    let cur = meta.querySelector(":scope > [data-ssg-cur]");
    if (wantCur && !cur) {
      cur = document.createElement("span");
      cur.setAttribute("data-ssg-cur", "");
      cur.textContent = "在看";
      meta.prepend(cur);
    } else if (!wantCur && cur) {
      cur.remove();
    }

    let dot = meta.querySelector(":scope > [data-ssg-bg-dot]");
    if (wantDot && !dot) {
      dot = document.createElement("span");
      dot.setAttribute("data-ssg-bg-dot", "");
      dot.title = "Background command running";
      if (cur) cur.after(dot);
      else meta.prepend(dot);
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

    let age = meta.querySelector(":scope > [data-ssg-age]");
    if (ageText) {
      if (!age) {
        age = document.createElement("span");
        age.setAttribute("data-ssg-age", "");
        meta.appendChild(age);
      }
      if (age.textContent !== ageText) age.textContent = ageText;
    } else if (age) {
      age.remove();
    }

    const container = row.closest("[data-row-key]") || row;
    if (!container.matches(":hover")) {
      const rightPx = computeMetaRightOffset(row, state);
      const metaW = Math.ceil(meta.getBoundingClientRect().width)
        || ((wantCur ? 32 : 0) + (wantDot ? 10 : 0) + (timerText ? 34 : 0) + (ageText ? 26 : 0));
      row.style.setProperty("--ssg-meta-right", `${rightPx}px`);
      row.style.setProperty("--ssg-title-pad-right", `${rightPx + metaW + 10}px`);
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
  const triageVisited = new Map();
  const TRIAGE_VISIT_TTL_MS = 5 * 60_000;
  let summaryEl = null;

  const PROJECT_FALLBACK_PALETTE = [
    "#38BDF8", "#A855F7", "#F59E0B", "#10B981", "#F43F5E",
    "#6366F1", "#14B8A6", "#EC4899", "#84CC16", "#FB923C",
  ];

  function hashProjectColor(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
    return PROJECT_FALLBACK_PALETTE[Math.abs(h) % PROJECT_FALLBACK_PALETTE.length];
  }

  function sectionAccent(section, projectName) {
    if (section) {
      const inline = section.style?.getPropertyValue("--ct-accent")?.trim();
      if (inline) return inline;
      const computed = getComputedStyle(section).getPropertyValue("--ct-accent").trim();
      if (computed) return computed;
    }
    return projectName ? hashProjectColor(projectName) : "#94A3B8";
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

  function isRowSelected(row) {
    const target = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
    const ds = target.getAttribute("data-selected");
    if (ds === "focused") return true;
    if (ds !== null && ds !== "false" && ds !== "open") return true;
    if (row.getAttribute("aria-selected") === "true") return true;
    return Boolean(row.querySelector('[data-selected="focused"], [data-selected="true"], [aria-current="page"], [aria-selected="true"]'));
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
      if (node.hasAttribute("data-ssg-timer") || node.hasAttribute("data-ssg-cur") || node.hasAttribute("data-cdm-timer")) return;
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
    if (cleaned.length >= 6 && cleaned.length % 2 === 0) {
      const half = cleaned.slice(0, cleaned.length / 2);
      if (half === cleaned.slice(cleaned.length / 2)) cleaned = half;
    }
    return cleaned;
  }

  function sessionIdFromRow(row) {
    const key = row.getAttribute("data-row-key") || "";
    return key.startsWith("code:") ? key.slice(5) : key;
  }

  // ---- React Fiber metadata (project path / git branch / worktree) ----
  function fiberOf(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) return el[key];
    }
    return null;
  }

  function matchesSessionObj(obj, sid) {
    if (!obj || typeof obj !== "object") return false;
    const id = obj.sessionId ?? obj.id ?? obj.rowKey ?? obj.key;
    if (id === undefined || id === null) return true;
    const s = String(id);
    return !sid || s === sid || s === `code:${sid}` || s.endsWith(`:${sid}`);
  }

  function parsePathProject(rawPath) {
    if (typeof rawPath !== "string") return { project: "", worktree: "" };
    const normalized = rawPath.trim().replace(/\\/g, "/").replace(/\/+$/, "");
    if (!normalized || normalized.length < 2) return { project: "", worktree: "" };
    const wtMatch = normalized.match(/^(.*)\/\.claude\/worktrees\/([^/]+)$/);
    if (wtMatch) {
      const base = wtMatch[1].split("/").filter(Boolean).pop() || "";
      return { project: base, worktree: wtMatch[2] };
    }
    const base = normalized.split("/").filter(Boolean).pop() || "";
    return { project: base, worktree: "" };
  }

  function extractProjectFields(obj, sid) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const pathVal = obj.cwd ?? obj.workingDirectory ?? obj.projectPath ?? obj.repoPath ?? obj.rootPath ?? obj.folderPath ?? obj.directory;
    const nameVal = obj.projectName ?? obj.repoName ?? obj.folderName ?? obj.workspaceName;
    const branchVal = obj.gitBranch ?? obj.branch ?? obj.branchName;
    const wtVal = obj.worktreeName ?? (typeof obj.worktree === "string" ? obj.worktree : "");
    if (!pathVal && !nameVal && !branchVal && !wtVal) return null;
    if (!matchesSessionObj(obj, sid)) return null;
    const parsed = parsePathProject(typeof pathVal === "string" ? pathVal : "");
    const project = (typeof nameVal === "string" && nameVal.trim()) || parsed.project || "";
    const worktree = (typeof wtVal === "string" && wtVal.trim()) || parsed.worktree || "";
    const branch = typeof branchVal === "string" ? branchVal.trim() : "";
    if (!project && !branch && !worktree) return null;
    return { project, branch, worktree };
  }

  function readRowProjectMeta(row) {
    const sid = sessionIdFromRow(row);
    const startNodes = [row, row.querySelector?.("[data-row]"), row.querySelector?.("[data-row-main-button]")];
    const visited = new Set();
    let best = { project: "", branch: "", worktree: "" };
    const merge = (cand) => {
      if (!cand) return;
      if (!best.project && cand.project) best.project = cand.project;
      if (!best.branch && cand.branch) best.branch = cand.branch;
      if (!best.worktree && cand.worktree) best.worktree = cand.worktree;
    };
    const scan = (container) => {
      if (!container || typeof container !== "object") return;
      merge(extractProjectFields(container, sid));
      for (const k of ["session", "item", "row", "entry", "data", "source", "model", "node", "_originalSession"]) {
        const child = container[k];
        if (!child || typeof child !== "object") continue;
        merge(extractProjectFields(child, sid));
        if (child.data && typeof child.data === "object") merge(extractProjectFields(child.data, sid));
        if (child.session && typeof child.session === "object") merge(extractProjectFields(child.session, sid));
      }
    };
    for (const node of startNodes) {
      let fiber = fiberOf(node);
      for (let depth = 0; fiber && depth < 24; depth++, fiber = fiber.return) {
        if (visited.has(fiber)) break;
        visited.add(fiber);
        scan(fiber.memoizedProps);
        if (best.project && best.branch) return best;
        let hook = fiber.memoizedState;
        for (let h = 0; hook && h < 16; h++, hook = hook.next) {
          const val = hook.memoizedState;
          if (!val || typeof val !== "object") continue;
          scan(val);
          if (best.project && best.branch) return best;
        }
      }
    }
    return best;
  }

  function resolveRowLocation(row) {
    const section = row.closest("[data-group-section]");
    const sectionLabel = section ? sidebar.label(section) : "";
    const isCustomGroup = section ? sidebar.isCustomGroup(section) : false;
    const isScheduled = !section && Boolean(row.closest('[data-select-domain="scheduled"]'));
    const fiberMeta = readRowProjectMeta(row);

    let project = "";
    let group = "";
    if (isCustomGroup) {
      group = sectionLabel;
      project = fiberMeta.project || sectionLabel || "未分组";
      if (group && project.toLowerCase() === group.toLowerCase()) group = "";
    } else if (sectionLabel) {
      project = sectionLabel;
    } else if (isScheduled) {
      project = "定时任务";
    } else {
      project = fiberMeta.project || "未分组";
    }

    let projectSection = section;
    if (isCustomGroup && fiberMeta.project) {
      const targetLower = fiberMeta.project.toLowerCase();
      const matched = sidebar.sections().find((s) => !sidebar.isCustomGroup(s) && sidebar.label(s).toLowerCase() === targetLower);
      if (matched) projectSection = matched;
    }

    const projectColor = sectionAccent(projectSection, project);
    return {
      project,
      group,
      projectColor,
      branch: fiberMeta.branch,
      worktree: fiberMeta.worktree,
    };
  }

  function formatRowElapsed(rowKey, state, now) {
    if (!SHOW_ELAPSED || !TIMED_STATES.has(state) || !rowKey) return { text: "", stale: false };
    const rec = stateSince.get(rowKey);
    if (!rec || rec.state !== state) return { text: "", stale: false };
    const elapsedMs = now - rec.since;
    let text = formatDuration(elapsedMs);
    let stale = false;
    if (STALE_MINUTES > 0 && (state === "running" || state === "background") && elapsedMs >= STALE_MINUTES * 60_000) {
      stale = true;
      if (text) text += "!";
    }
    return { text, stale };
  }

  function revealRow(row, state, shouldLocate = true) {
    const rowKey = row.getAttribute("data-row-key") || "";
    const recentInlineOpen = Boolean(document.querySelector('.dframe-nav-scroll[data-rs-inline-open="1"]'));
    if (!recentInlineOpen) {
      const section = row.closest("[data-group-section]");
      if (section) {
        const toggle = section.querySelector("[data-group-toggle]");
        if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
        if (section.hasAttribute("data-ct-section") && !section.hasAttribute("data-ct-expanded")) {
          const more = section.querySelector("[data-ct-more]");
          if (more && getComputedStyle(row).display === "none") more.click();
        }
      }
    }
    const target = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
    const sid = sessionIdFromRow(row);
    const prevSnap = snapshotTranscript();
    requestAnimationFrame(() => {
      const rsRow = recentInlineOpen && rowKey
        ? [...document.querySelectorAll("[data-rs-panel] button.rs-row[data-rs-key]")].find((b) => b.getAttribute("data-rs-key") === rowKey)
        : null;
      if (rsRow) {
        rsRow.scrollIntoView({ behavior: "smooth", block: "center" });
        rsRow.removeAttribute("data-rs-flash");
        void rsRow.offsetWidth;
        rsRow.setAttribute("data-rs-flash", "1");
        setTimeout(() => rsRow.removeAttribute("data-rs-flash"), 1200);
      } else {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.removeAttribute("data-ssg-flash");
        void target.offsetWidth;
        target.setAttribute("data-ssg-flash", "");
        setTimeout(() => target.removeAttribute("data-ssg-flash"), 1200);
      }
      const mainBtn = row.querySelector("[data-row-main-button]");
      if (mainBtn && !isRowSelected(row)) mainBtn.click();
      if (shouldLocate) scheduleLocateAndHighlight(sid, state, prevSnap);
    });
  }

  function jumpToState(stateKey) {
    const matches = sidebar.rows().filter((row) => sidebar.rowState(row) === stateKey);
    if (!matches.length) return;
    let idx = (jumpCursor.get(stateKey) ?? -1) + 1;
    if (idx >= matches.length) idx = 0;
    if (matches.length > 1 && isRowSelected(matches[idx])) {
      idx = (idx + 1) % matches.length;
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
    if (stateKey === "unread") recordUnreadReadFromRow(chosen, "pill");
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

  function isVisitedInRound(item, now, mutate = false) {
    const rec = triageVisited.get(item.key);
    if (!rec) return false;
    if (rec.state !== item.state || now - rec.at > TRIAGE_VISIT_TTL_MS) {
      if (mutate) triageVisited.delete(item.key);
      return false;
    }
    return true;
  }

  function previewNextTriageKey(queue, currentSelectedKey, now) {
    if (!queue.length) return null;
    if (queue.length === 1) return queue[0].key;
    const isVis = (it) => it.key === currentSelectedKey || isVisitedInRound(it, now, false);
    const currentItem = currentSelectedKey ? queue.find((it) => it.key === currentSelectedKey) : null;
    const currentRank = currentItem ? TRIAGE_ORDER.indexOf(currentItem.state) : 99;
    const higher = queue.find((it) =>
      it.key !== currentSelectedKey && !isVis(it) && TRIAGE_ORDER.indexOf(it.state) < currentRank
    );
    if (higher) return higher.key;
    const best = queue.find((it) => it.key !== currentSelectedKey && !isVis(it));
    if (best) {
      if (currentItem && currentItem.state === best.state) {
        const curIdx = queue.findIndex((it) => it.key === currentSelectedKey);
        for (let offset = 1; offset < queue.length; offset++) {
          const idx = (curIdx + offset) % queue.length;
          if (queue[idx].state === best.state && !isVis(queue[idx])) return queue[idx].key;
        }
      }
      return best.key;
    }
    const fresh = queue.find((it) => it.key !== currentSelectedKey && it.key !== lastTriageKey)
      || queue.find((it) => it.key !== currentSelectedKey);
    return (fresh || queue[0]).key;
  }

  function pickNextTriageItem(queue, currentSelectedKey, now) {
    if (!queue.length) return -1;
    if (queue.length === 1) return 0;

    const activeKeys = new Set(queue.map((it) => it.key));
    for (const k of [...triageVisited.keys()]) {
      if (!activeKeys.has(k)) triageVisited.delete(k);
    }

    const currentItem = currentSelectedKey ? queue.find((it) => it.key === currentSelectedKey) : null;
    if (currentItem) {
      triageVisited.set(currentItem.key, { state: currentItem.state, at: now });
    }
    const currentRank = currentItem ? TRIAGE_ORDER.indexOf(currentItem.state) : 99;

    const higherUnvisitedIdx = queue.findIndex((it) =>
      it.key !== currentSelectedKey
      && !isVisitedInRound(it, now, true)
      && TRIAGE_ORDER.indexOf(it.state) < currentRank
    );
    if (higherUnvisitedIdx >= 0) return higherUnvisitedIdx;

    const bestUnvisited = queue.find((it) => it.key !== currentSelectedKey && !isVisitedInRound(it, now, true));
    if (bestUnvisited) {
      const targetState = bestUnvisited.state;
      if (currentItem && currentItem.state === targetState) {
        const curIdx = queue.findIndex((it) => it.key === currentSelectedKey);
        for (let offset = 1; offset < queue.length; offset++) {
          const idx = (curIdx + offset) % queue.length;
          if (queue[idx].state === targetState && !isVisitedInRound(queue[idx], now, true)) {
            return idx;
          }
        }
      }
      return queue.indexOf(bestUnvisited);
    }

    triageVisited.clear();
    const freshIdx = queue.findIndex((it) => it.key !== currentSelectedKey && it.key !== lastTriageKey);
    if (freshIdx >= 0) return freshIdx;
    const altIdx = queue.findIndex((it) => it.key !== currentSelectedKey);
    return altIdx >= 0 ? altIdx : 0;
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
    const currentSelectedItem = queue.find(({ row }) => isRowSelected(row));
    const currentSelectedKey = currentSelectedItem?.key || null;

    const pickIdx = pickNextTriageItem(queue, currentSelectedKey, now);
    const chosen = queue[pickIdx];
    lastTriageKey = chosen.key;
    triageVisited.set(chosen.key, { state: chosen.state, at: now });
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
    if (chosen.state === "unread") recordUnreadReadFromRow(chosen.row, "triage");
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

  // ---- Summary Bar Hover Popover ----
  const POPOVER_TITLES = {
    next: "优先处理队列",
    running: "正在运行",
    background: "后台运行",
    waiting: "等你确认 / 输入",
    failed: "报错异常",
    unread: "未读回复",
  };
  let popoverEl = null;
  let popoverMode = null;
  let popoverTriggerEl = null;
  let popoverOpenTimer = null;
  let popoverCloseTimer = null;
  let popoverLastSig = "";

  function clearPopoverTimers() {
    clearTimeout(popoverOpenTimer);
    clearTimeout(popoverCloseTimer);
    popoverOpenTimer = null;
    popoverCloseTimer = null;
  }

  function setTriggerOpenState(el, open) {
    if (!el || !el.isConnected) return;
    if (open) el.setAttribute("data-ssg-pop-open", "1");
    else el.removeAttribute("data-ssg-pop-open");
  }

  function closePopover() {
    clearPopoverTimers();
    setTriggerOpenState(popoverTriggerEl, false);
    popoverEl?.remove();
    popoverEl = null;
    popoverMode = null;
    popoverTriggerEl = null;
    popoverLastSig = "";
  }

  function collectPopoverItems(mode) {
    const now = Date.now();
    const rawItems = mode === "next"
      ? buildTriageQueue()
      : sidebar.rows()
        .map((row) => ({ row, state: sidebar.rowState(row), key: row.getAttribute("data-row-key") || "" }))
        .filter((it) => it.state === mode);

    const currentSelectedKey = rawItems.find(({ row }) => isRowSelected(row))?.key || null;
    const nextKey = mode === "next" ? previewNextTriageKey(rawItems, currentSelectedKey, now) : null;

    return rawItems.map(({ row, state, key }) => {
      const title = cleanRowTitle(row) || "未命名会话";
      const loc = resolveRowLocation(row);
      const elapsed = formatRowElapsed(key, state, now);
      const selected = isRowSelected(row);
      let bgNote = "";
      if (state === "background") {
        const bg = sidebar.rowBackground(row);
        if (bg.tasks > 0) bgNote = `${bg.tasks} 后台任务`;
        else if (bg.loops > 0) bgNote = `${bg.loops} 循环`;
        else if (bg.wakesSoon) bgNote = "即将唤醒";
      }
      return {
        row,
        key,
        state,
        title,
        project: loc.project,
        group: loc.group,
        projectColor: loc.projectColor,
        branch: loc.branch,
        worktree: loc.worktree,
        elapsedText: elapsed.text,
        elapsedStale: elapsed.stale,
        bgNote,
        selected,
        isNext: Boolean(nextKey && key === nextKey),
      };
    });
  }

  function positionPopover() {
    if (!popoverEl || !popoverEl.isConnected) return;
    const anchor = (popoverTriggerEl && popoverTriggerEl.isConnected) ? popoverTriggerEl : summaryEl;
    if (!anchor || !anchor.isConnected) {
      closePopover();
      return;
    }
    const aRect = anchor.getBoundingClientRect();
    const sRect = summaryEl?.isConnected ? summaryEl.getBoundingClientRect() : aRect;
    const popW = Math.min(344, window.innerWidth - 24);
    const margin = 10;
    const desiredLeft = Math.max(margin, Math.min(sRect.left, aRect.left));
    const left = Math.max(margin, Math.min(desiredLeft, window.innerWidth - popW - margin));

    popoverEl.style.left = `${Math.round(left)}px`;
    const baseTop = Math.round(Math.max(aRect.bottom, sRect.bottom) + 6);
    popoverEl.style.top = `${baseTop}px`;
    const popRect = popoverEl.getBoundingClientRect();
    if (popRect.bottom > window.innerHeight - margin) {
      const aboveTop = Math.round(Math.min(aRect.top, sRect.top) - popRect.height - 6);
      if (aboveTop >= margin) {
        popoverEl.style.top = `${aboveTop}px`;
      } else {
        popoverEl.style.top = `${Math.max(margin, window.innerHeight - popRect.height - margin)}px`;
      }
    }
  }

  function renderPopoverContent(mode, force = false) {
    if (!popoverEl || !popoverEl.isConnected) return;
    const items = collectPopoverItems(mode);
    if (!items.length) {
      closePopover();
      return;
    }

    const accent = mode === "next"
      ? (colors[items[0].state] || colors.running)
      : (colors[mode] || colors.running);
    const theme = detectDarkMode() ? "dark" : "light";
    const sig = `${mode}|${theme}|${accent}|` + items.map((it) =>
      `${it.key}:${it.state}:${it.title}:${it.project}:${it.group}:${it.branch}:${it.elapsedText}:${it.elapsedStale ? 1 : 0}:${it.bgNote}:${it.selected ? 1 : 0}:${it.isNext ? 1 : 0}`
    ).join(";");
    if (!force && sig === popoverLastSig) return;
    popoverLastSig = sig;

    popoverEl.setAttribute("data-mode", mode);
    popoverEl.setAttribute("data-theme", theme);
    popoverEl.style.setProperty("--pop-color", accent);
    popoverEl.setAttribute("aria-label", POPOVER_TITLES[mode] || mode);

    const projectSet = new Set(items.map((it) => it.project).filter(Boolean));
    const prevList = popoverEl.querySelector(".ssg-pop-list");
    const scrollTop = prevList ? prevList.scrollTop : 0;

    popoverEl.innerHTML = "";

    const head = document.createElement("div");
    head.className = "ssg-pop-head";
    const headDot = document.createElement("span");
    headDot.className = "ssg-pop-head-dot";
    head.appendChild(headDot);
    const headTitle = document.createElement("span");
    headTitle.className = "ssg-pop-head-title";
    headTitle.textContent = POPOVER_TITLES[mode] || mode;
    head.appendChild(headTitle);
    const headMeta = document.createElement("span");
    headMeta.className = "ssg-pop-head-meta";
    headMeta.textContent = projectSet.size > 1
      ? `${items.length} 个会话 · ${projectSet.size} 个项目`
      : `${items.length} 个会话`;
    head.appendChild(headMeta);
    popoverEl.appendChild(head);

    const list = document.createElement("div");
    list.className = "ssg-pop-list";

    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ssg-pop-item";
      btn.setAttribute("data-state", item.state);
      btn.setAttribute("data-key", item.key);
      if (item.selected) btn.setAttribute("data-selected", "1");
      btn.style.setProperty("--item-color", colors[item.state] || colors.running);

      const dot = document.createElement("span");
      dot.className = "ssg-pop-item-dot";
      btn.appendChild(dot);

      const body = document.createElement("span");
      body.className = "ssg-pop-item-body";

      const top = document.createElement("span");
      top.className = "ssg-pop-item-top";
      const titleEl = document.createElement("span");
      titleEl.className = "ssg-pop-item-title";
      titleEl.textContent = item.title;
      top.appendChild(titleEl);

      if (item.elapsedText) {
        const timeEl = document.createElement("span");
        timeEl.className = "ssg-pop-item-time";
        if (item.elapsedStale) timeEl.setAttribute("data-stale", "1");
        timeEl.textContent = item.elapsedText;
        top.appendChild(timeEl);
      }
      body.appendChild(top);

      const meta = document.createElement("span");
      meta.className = "ssg-pop-item-meta";

      if (item.isNext) {
        const nextTag = document.createElement("span");
        nextTag.className = "ssg-pop-tag ssg-pop-tag-next";
        nextTag.textContent = "下一条";
        meta.appendChild(nextTag);
      }

      if (mode === "next") {
        const stateTag = document.createElement("span");
        stateTag.className = "ssg-pop-tag ssg-pop-tag-state";
        stateTag.textContent = STATE_META[item.state]?.label || item.state;
        meta.appendChild(stateTag);
      }

      const projEl = document.createElement("span");
      projEl.className = "ssg-pop-proj";
      projEl.style.setProperty("--proj-color", item.projectColor);
      const projDot = document.createElement("span");
      projDot.className = "ssg-pop-proj-dot";
      projEl.appendChild(projDot);
      const projTxt = document.createElement("span");
      projTxt.className = "ssg-pop-proj-txt";
      projTxt.textContent = item.project;
      projEl.appendChild(projTxt);
      meta.appendChild(projEl);

      if (item.group) {
        const grp = document.createElement("span");
        grp.className = "ssg-pop-tag";
        grp.textContent = `分组: ${item.group}`;
        meta.appendChild(grp);
      }

      if (item.branch) {
        const br = document.createElement("span");
        br.className = "ssg-pop-tag ssg-pop-tag-mono";
        br.textContent = `⎇ ${item.branch}`;
        meta.appendChild(br);
      } else if (item.worktree) {
        const wt = document.createElement("span");
        wt.className = "ssg-pop-tag ssg-pop-tag-mono";
        wt.textContent = `wt:${item.worktree}`;
        meta.appendChild(wt);
      }

      if (item.bgNote) {
        const bgTag = document.createElement("span");
        bgTag.className = "ssg-pop-tag";
        bgTag.textContent = item.bgNote;
        meta.appendChild(bgTag);
      }

      if (item.selected) {
        const cur = document.createElement("span");
        cur.className = "ssg-pop-tag";
        cur.textContent = "当前";
        meta.appendChild(cur);
      }

      body.appendChild(meta);
      btn.appendChild(body);

      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const targetRow = sidebar.rows().find((r) => r.getAttribute("data-row-key") === item.key) || item.row;
        const targetState = targetRow ? sidebar.rowState(targetRow) : item.state;
        const effState = targetState === "idle" ? item.state : targetState;
        closePopover();
        if (targetRow) {
          const stMeta = STATE_META[effState] || { label: effState, hint: "" };
          showToast({
            color: colors[effState] || colors.running,
            badge: `${stMeta.label} · ${item.project}`,
            title: item.title,
            hint: stMeta.hint,
          });
          if (effState === "unread" || item.state === "unread") {
            recordUnreadRead({
              key: item.key,
              via: "popover",
              title: item.title,
              project: item.project,
              projectColor: item.projectColor,
              activityTs: activityTsCache.get(item.key)?.ts || readRowActivityTs(targetRow),
            });
          }
          revealRow(targetRow, effState, true);
        }
      });

      list.appendChild(btn);
    }
    popoverEl.appendChild(list);

    const foot = document.createElement("div");
    foot.className = "ssg-pop-foot";
    const footLeft = document.createElement("span");
    footLeft.textContent = "点击条目直达对应会话";
    foot.appendChild(footLeft);
    const footRight = document.createElement("span");
    footRight.textContent = mode === "next"
      ? (ALL_SHORTCUTS_LABEL ? `快捷键 ${ALL_SHORTCUTS_LABEL}` : "按优先级循环切换")
      : "点击胶囊依次切换";
    foot.appendChild(footRight);
    popoverEl.appendChild(foot);

    if (scrollTop > 0) list.scrollTop = scrollTop;
    positionPopover();
  }

  function openPopover(mode, triggerEl) {
    clearPopoverTimers();
    const items = collectPopoverItems(mode);
    if (!items.length) {
      closePopover();
      return false;
    }
    if (popoverTriggerEl && popoverTriggerEl !== triggerEl) {
      setTriggerOpenState(popoverTriggerEl, false);
    }
    popoverMode = mode;
    popoverTriggerEl = triggerEl || null;
    setTriggerOpenState(popoverTriggerEl, true);

    if (!popoverEl || !popoverEl.isConnected) {
      popoverEl = document.createElement("div");
      popoverEl.setAttribute("data-ssg-popover", "");
      popoverEl.setAttribute("role", "dialog");
      popoverEl.addEventListener("mouseenter", () => {
        clearTimeout(popoverCloseTimer);
        popoverCloseTimer = null;
      });
      popoverEl.addEventListener("mouseleave", () => schedulePopoverClose());
      document.body.appendChild(popoverEl);
    }
    renderPopoverContent(mode, true);
    return true;
  }

  function schedulePopoverOpen(mode, triggerEl) {
    clearTimeout(popoverCloseTimer);
    popoverCloseTimer = null;
    clearTimeout(popoverOpenTimer);
    // Switch instantaneously when moving between adjacent pills while popover is already open.
    const delay = popoverEl && popoverEl.isConnected ? 0 : 110;
    if (delay === 0) {
      openPopover(mode, triggerEl);
    } else {
      popoverOpenTimer = setTimeout(() => {
        popoverOpenTimer = null;
        openPopover(mode, triggerEl);
      }, delay);
    }
  }

  function schedulePopoverClose() {
    clearTimeout(popoverOpenTimer);
    popoverOpenTimer = null;
    clearTimeout(popoverCloseTimer);
    popoverCloseTimer = setTimeout(() => {
      popoverCloseTimer = null;
      closePopover();
    }, 180);
  }

  function refreshPopover() {
    if (!popoverEl || !popoverEl.isConnected || !popoverMode) return;
    renderPopoverContent(popoverMode, false);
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

  function onPointerDown(event) {
    if (modTap) modTap.dirty = true;
    const target = event.target;
    if (target instanceof Element) {
      const clickedRow = target.closest('[data-row-key^="code:"]');
      if (clickedRow && !target.closest("[data-row-controls]") && sidebar.rowState(clickedRow) === "unread") {
        recordUnreadReadFromRow(clickedRow, "click");
      }
    }
    if (popoverEl && popoverEl.isConnected) {
      if (target instanceof Node && !popoverEl.contains(target) && !summaryEl?.contains(target)) {
        closePopover();
      }
    }
  }

  function onKeyDown(event) {
    if (event.key === "Escape" && popoverEl && popoverEl.isConnected) {
      closePopover();
    }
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
      closePopover();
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
        closePopover();
        triageStep(1, dblSpec.label);
        return;
      }
      lastModTapByCode.set(tap.code, now);
    }
    const soloSpec = specs.find((s) => s.kind === "solo-mod");
    if (soloSpec) {
      closePopover();
      triageStep(1, soloSpec.label);
    }
  }

  function onWindowBlur() {
    modTap = null;
    closePopover();
  }

  function onWindowResize() {
    if (popoverEl && popoverEl.isConnected) positionPopover();
  }

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("wheel", onUserManualScroll, { capture: true, passive: true });
  window.addEventListener("touchmove", onUserManualScroll, { capture: true, passive: true });
  window.addEventListener("blur", onWindowBlur);
  window.addEventListener("resize", onWindowResize);

  function summaryMountHost() {
    const navScroll = document.querySelector(".dframe-nav-scroll");
    if (navScroll) return navScroll;
    const firstSection = sidebar.sections()[0];
    return firstSection?.parentElement?.parentElement ?? firstSection?.parentElement ?? null;
  }

  function bindPopoverTrigger(btn, mode) {
    btn.addEventListener("mouseenter", () => schedulePopoverOpen(mode, btn));
    btn.addEventListener("mouseleave", () => schedulePopoverClose());
  }

  function updateSummaryBar(counts) {
    if (!SHOW_SUMMARY) {
      closePopover();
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
      summaryEl.addEventListener("mouseleave", () => schedulePopoverClose());
      host.prepend(summaryEl);
    } else if (summaryEl.parentElement !== host) {
      host.prepend(summaryEl);
    }

    const activeItems = SUMMARY_ORDER.filter((item) => (counts[item.key] || 0) > 0);
    if (!activeItems.length) {
      closePopover();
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
      nextBtn.setAttribute(
        "aria-label",
        `按优先级（报错→待输入→未读→运行中→后台）切到下一条${ALL_SHORTCUTS_LABEL ? ` (${ALL_SHORTCUTS_LABEL})` : ""}`
      );
      nextBtn.textContent = NEXT_BTN_SHORTCUT_LABEL ? `⚡ 下一条 ${NEXT_BTN_SHORTCUT_LABEL}` : "⚡ 下一条";
      nextBtn.addEventListener("click", () => {
        closePopover();
        triageStep(1);
      });
      bindPopoverTrigger(nextBtn, "next");
      summaryEl.appendChild(nextBtn);
    }

    for (const item of activeItems) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-ssg-pill", item.key);
      btn.style.setProperty("--pill-color", colors[item.key]);
      btn.setAttribute("aria-label", `点击跳转到下一条「${item.label}」会话，悬停查看列表`);
      const dot = document.createElement("i");
      btn.appendChild(dot);
      btn.append(`${counts[item.key]} ${item.label}`);
      btn.addEventListener("click", () => {
        closePopover();
        jumpToState(item.key);
      });
      bindPopoverTrigger(btn, item.key);
      summaryEl.appendChild(btn);
    }

    if (popoverEl && popoverEl.isConnected && popoverMode) {
      const nextAnchor = popoverMode === "next"
        ? summaryEl.querySelector("[data-ssg-next-btn]")
        : summaryEl.querySelector(`[data-ssg-pill="${popoverMode}"]`);
      if (nextAnchor) {
        popoverTriggerEl = nextAnchor;
        setTriggerOpenState(popoverTriggerEl, true);
      } else {
        closePopover();
      }
    }
  }

  let prevActiveTargets = new Set();

  function apply(hint) {
    // Skip chat-transcript streaming mutations that didn't touch the sidebar or URL
    if (hint && !hint.sidebarChanged && !hint.urlChanged && prevActiveTargets.size > 0) {
      return;
    }
    const now = Date.now();
    const urlMatch = (location.pathname || "").match(/\/(?:epitaxy|code|chat|cowork)\/([^/?#]+)/);
    const urlSid = urlMatch ? decodeURIComponent(urlMatch[1]) : "";
    const activeRows = new Set();
    const counts = { running: 0, background: 0, waiting: 0, unread: 0, failed: 0 };
    const scanBudget = { left: MAX_ACTIVITY_SCANS_PER_FRAME };

    for (const row of sidebar.rows()) {
      const rowKey = row.getAttribute("data-row-key") || "";
      const sid = sessionIdFromRow(row);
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

      const selVal = target.getAttribute("data-selected") || row.getAttribute("data-selected") || "";
      const isFocused = selVal === "focused"
        || (selVal !== "open" && (Boolean(row.querySelector('[aria-current="page"]')) || Boolean(urlSid && sid === urlSid)));

      if (rowKey) {
        const prevState = prevRowStates.get(rowKey);
        prevRowStates.set(rowKey, state);
        if (state === "unread") {
          recentUnreadAt.set(rowKey, now);
        } else if (isFocused && (prevState === "unread" || (now - (recentUnreadAt.get(rowKey) || 0) <= 3000))) {
          recentUnreadAt.delete(rowKey);
          recordUnreadReadFromRow(row, "click");
        }
      }

      const lastActiveTs = (!TIMED_STATES.has(state) || !SHOW_ELAPSED)
        ? getCachedActivityTs(row, rowKey, state, now, scanBudget)
        : (activityTsCache.get(rowKey)?.ts || 0);
      updateMeta(target, state, rowKey, now, isFocused, lastActiveTs);
    }

    for (const stale of prevActiveTargets) {
      if (!activeRows.has(stale)) {
        metaSigCache.delete(stale);
        stale.removeAttribute("data-ssg-state");
        stale.removeAttribute("data-ssg-has-meta");
        stale.removeAttribute("data-ssg-has-cur");
        stale.removeAttribute("data-ssg-has-age");
        stale.removeAttribute("data-ssg-meta-kind");
        stale.querySelector(":scope > [data-ssg-orbit]")?.remove();
        stale.querySelector(":scope > [data-ssg-sparks]")?.remove();
        stale.querySelector(":scope > [data-ssg-meta]")?.remove();
      }
    }
    prevActiveTargets = activeRows;

    updateSummaryBar(counts);
    refreshPopover();
    flushSince();
  }

  // Diagnostic & verification helpers for DevTools Console / dev_loop.py
  window.__cdmTriageNext = () => triageStep(1);
  window.__cdmShortcuts = () => PARSED_SHORTCUTS.map((s) => ({ kind: s.kind, code: s.code, label: s.label }));
  window.__cdmSummaryPopover = {
    open(mode = "running") {
      const trigger = mode === "next"
        ? summaryEl?.querySelector("[data-ssg-next-btn]")
        : summaryEl?.querySelector(`[data-ssg-pill="${mode}"]`);
      const ok = openPopover(mode, trigger || summaryEl);
      return { ok, mode, items: collectPopoverItems(mode).map(({ row, ...rest }) => rest) };
    },
    close() {
      closePopover();
      return { ok: true };
    },
    inspect(mode) {
      const targetMode = mode || popoverMode || "running";
      const rect = popoverEl?.isConnected ? popoverEl.getBoundingClientRect() : null;
      return {
        open: Boolean(popoverEl?.isConnected),
        mode: popoverMode,
        rect: rect ? { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } : null,
        items: collectPopoverItems(targetMode).map(({ row, ...rest }) => rest),
      };
    },
  };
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
  window.__cdmUnreadReadLog = {
    list: () => loadUnreadReadLog(),
    record: (entry) => recordUnreadRead(entry || {}),
    clear: () => {
      try { localStorage.removeItem(UNREAD_LOG_STORAGE_KEY); } catch { /* ignore */ }
      window.dispatchEvent(new CustomEvent("cdm:unread-read-logged", { detail: { cleared: true } }));
      return { ok: true };
    },
  };
  window.__cdmStatusDebug = () => sidebar.rows().map((row) => {
    const key = row.getAttribute("data-row-key");
    const target = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
    const rec = key ? stateSince.get(key) : null;
    const loc = resolveRowLocation(row);
    const cachedAct = key ? activityTsCache.get(key) : null;
    const ageEl = target.querySelector(":scope > [data-ssg-meta] > [data-ssg-age]");
    return {
      key,
      title: cleanRowTitle(row).slice(0, 40),
      project: loc.project,
      group: loc.group || null,
      branch: loc.branch || null,
      state: sidebar.rowState(row),
      selected: target.getAttribute("data-selected") || null,
      hasCurBadge: Boolean(target.querySelector(":scope > [data-ssg-meta] > [data-ssg-cur]")),
      lastActiveTs: cachedAct?.ts || null,
      lastActiveText: ageEl?.textContent || null,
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
    window.removeEventListener("resize", onWindowResize);
    clearInterval(bgPoll);
    clearTimeout(focusClearTimer);
    clearTimeout(pendingLocateTimer);
    clearSettleGuards();
    clearTimeout(toastTimer);
    clearTimeout(toastRemoveTimer);
    closePopover();
    cancelAnimationFrame(orbitFrame);
    delete window.__cdmStatusDebug;
    delete window.__cdmUnreadReadLog;
    delete window.__cdmTriageNext;
    delete window.__cdmShortcuts;
    delete window.__cdmSummaryPopover;
    delete window.__cdmFocusCurrent;
    summaryEl?.remove();
    summaryEl = null;
    toastEl?.remove();
    toastEl = null;
    document.querySelectorAll("[data-ssg-summary], [data-ssg-popover], [data-ssg-toast], [data-ssg-orbit], [data-ssg-sparks], [data-ssg-meta]").forEach((el) => el.remove());
    document.querySelectorAll("[data-ssg-state]").forEach((el) => el.removeAttribute("data-ssg-state"));
    document.querySelectorAll("[data-ssg-has-meta]").forEach((el) => el.removeAttribute("data-ssg-has-meta"));
    document.querySelectorAll("[data-ssg-has-cur]").forEach((el) => el.removeAttribute("data-ssg-has-cur"));
    document.querySelectorAll("[data-ssg-has-age]").forEach((el) => el.removeAttribute("data-ssg-has-age"));
    document.querySelectorAll("[data-ssg-meta-kind]").forEach((el) => el.removeAttribute("data-ssg-meta-kind"));
    document.querySelectorAll("[data-ssg-flash]").forEach((el) => el.removeAttribute("data-ssg-flash"));
    document.querySelectorAll("[data-ssg-focus-block]").forEach((el) => {
      el.removeAttribute("data-ssg-focus-block");
      el.style.removeProperty("--ssg-focus-color");
    });
  });
  apply();
}
