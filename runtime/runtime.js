// Claude Desktop Mods runtime. install.py bundles it with the enabled mods into one
// DevTools snippet; running the snippet calls this function with those mods.
//
// Each mod gets an API instead of touching the page on its own:
//   api.id, api.version     the mod's manifest id and version
//   api.settings            manifest defaults, overridden by the user's settings.json
//   api.assets              the manifest's JSON assets, already parsed
//   api.storage.get/set     JSON values kept in Claude, namespaced to the mod
//   api.css(text)           adds a stylesheet, removed when the mod stops
//   api.watch(callback)     runs callback once per frame after the page changes
//   api.onCleanup(fn)       runs fn when the mod stops
//   api.sidebar             what the runtime knows about Claude's sidebar markup
// A mod that throws is logged and stopped; the others keep running.
//
// The app changes settings while Claude runs with __cdm.configure({ id: { key: value } }):
// the mod stops and starts again with them. They're kept in Claude until the next bundle,
// built at builtAt, has them too.
function claudeDesktopMods(mods, builtAt) {
  window.__cdm?.destroy();

  // Claude's sidebar markup in one place, so a Claude update gets fixed here once
  // rather than in every mod (checked against Claude 5.1231):
  //   .df-sortable-section                     the wrapper the user drags to reorder
  //     [data-group-section]                   one section (project or custom group)
  //       [data-group-list^="cg-"]               set on a custom group, which stays above the projects
  //       [data-sidebar-group-label]           the header row
  //         [data-group-name]                  the section title
  //         [data-group-toggle][aria-expanded] the collapse button
  //       [data-row-key="code:<id>"]           one session row
  //         [data-row-main-button]             the row's text
  //         .df-tab-dot-running                the dot shown while the session runs (Claude 5)
  //         [data-attention="working"]         the same before Claude 5
  //   [data-select-domain="scheduled"]         the routines list: not a [data-group-section],
  //     [data-row-key="label:scheduled"]       but the same header markup
  //     [data-row-key="scheduled-task:<id>"]   one routine row: shows when it's done, but not
  //                                            while it runs
  const STATUS_PATTERNS = {
    failed: /error|fail|crash|报错|失败|错误|异常/i,
    waiting: /await|input|answer|permission|approv|question|needs?\s*(you|input|attention)|等待|确认|输入|审批|需要/i,
    running: /running|working|browser|thinking|generating|运行|执行|工作|处理/i,
    unread: /unread|new\s*response|未读/i,
  };

  const dotClassState = (el) => {
    const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
    const inlineStyle = el.getAttribute("style") || "";
    if (/df-tab-dot-(?:error|failed)|danger|text-git-removed|text-red|bg-red/i.test(cls)
        || /cds-fill-danger|cds-text-git-removed/i.test(inlineStyle)) return "failed";
    if (/df-tab-dot-(?:waiting|attention|needs|input)|text-warning|warning|amber|orange|yellow/i.test(cls)
        || /cds-fill-warning/i.test(inlineStyle)) return "waiting";
    if (/df-tab-dot-running|animate-(?:pulse|spin)/i.test(cls)) return "running";
    if (/df-tab-dot-unread|accent|blue|info/i.test(cls)
        || /cds-fill-accent/i.test(inlineStyle)) return "unread";
    return null;
  };

  const colorHueState = (el) => {
    const bg = getComputedStyle(el).backgroundColor;
    const match = bg && bg.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)/);
    if (!match) return null;
    const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const alpha = match[4] === undefined ? 1 : Number(match[4]);
    if (alpha < 0.2) return null;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const spread = max - min;
    if (spread < 28) return null; // neutral gray dot
    // Red: high R, low G & B
    if (r > 170 && g < 110 && b < 110) return "failed";
    // Amber / orange / yellow: high R, medium-high G, low B
    if (r > 170 && g >= 110 && b < 120) return "waiting";
    // Blue / cyan: high B
    if (b > 150 && b > r + 25) return "unread";
    return null;
  };

  const fiberOf = (el) => {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) return el[key];
    }
    return null;
  };

  const sessionIdOfRow = (row) => {
    const key = row?.getAttribute?.("data-row-key") || "";
    return key.startsWith("code:") ? key.slice(5) : key;
  };

  const matchesSession = (obj, sid) => {
    if (!obj || typeof obj !== "object") return false;
    const id = obj.sessionId ?? obj.id ?? obj.rowKey ?? obj.key;
    if (id === undefined || id === null) return true;
    const s = String(id);
    return !sid || s === sid || s === `code:${sid}` || s.endsWith(`:${sid}`);
  };

  const inspectBackgroundObj = (obj, sid) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const hasFields = "hasBackgroundActivity" in obj
      || "hasBackgroundWork" in obj
      || "wakesSoon" in obj
      || "backgroundTasks" in obj
      || "loops" in obj;
    if (!hasFields) return null;
    if (!matchesSession(obj, sid)) return null;
    const tasks = Array.isArray(obj.backgroundTasks) ? obj.backgroundTasks.length : 0;
    const loops = Array.isArray(obj.loops) ? obj.loops.length : 0;
    const hasActivity = obj.hasBackgroundActivity === true;
    const hasWork = obj.hasBackgroundWork === true;
    const wakesSoon = obj.wakesSoon === true;
    return {
      active: hasActivity || hasWork || wakesSoon || tasks > 0 || loops > 0,
      hasBackgroundActivity: hasActivity,
      hasBackgroundWork: hasWork,
      wakesSoon,
      tasks,
      loops,
    };
  };

  const scanCandidateContainer = (container, sid) => {
    if (!container || typeof container !== "object") return null;
    const direct = inspectBackgroundObj(container, sid);
    if (direct) return direct;
    for (const k of ["session", "item", "row", "entry", "data", "source", "model", "node", "_originalSession"]) {
      const child = container[k];
      if (!child || typeof child !== "object") continue;
      const hit = inspectBackgroundObj(child, sid);
      if (hit) return hit;
      if (child.data && typeof child.data === "object") {
        const nested = inspectBackgroundObj(child.data, sid);
        if (nested) return nested;
      }
    }
    return null;
  };

  const readFiberBackground = (row) => {
    const sid = sessionIdOfRow(row);
    const startNodes = [row, row.querySelector?.("[data-row]"), row.querySelector?.("[data-row-main-button]")];
    const visited = new Set();
    for (const node of startNodes) {
      let fiber = fiberOf(node);
      for (let depth = 0; fiber && depth < 26; depth++, fiber = fiber.return) {
        if (visited.has(fiber)) break;
        visited.add(fiber);
        const fromProps = scanCandidateContainer(fiber.memoizedProps, sid);
        if (fromProps) return fromProps;
        // Also inspect hook values (e.g. Zustand selectors / useMemo) on row components
        let hook = fiber.memoizedState;
        for (let h = 0; hook && h < 16; h++, hook = hook.next) {
          const val = hook.memoizedState;
          if (!val || typeof val !== "object") continue;
          const fromHook = scanCandidateContainer(val, sid);
          if (fromHook) return fromHook;
        }
      }
    }
    return { active: false, hasBackgroundActivity: false, hasBackgroundWork: false, wakesSoon: false, tasks: 0, loops: 0 };
  };

  const BG_CACHE_TTL_MS = 1500;
  const bgCache = new WeakMap();
  const readFiberBackgroundCached = (row) => {
    if (!row) return { active: false, hasBackgroundActivity: false, hasBackgroundWork: false, wakesSoon: false, tasks: 0, loops: 0 };
    const now = performance.now();
    const cached = bgCache.get(row);
    if (cached && now - cached.at < BG_CACHE_TTL_MS) return cached.res;
    const res = readFiberBackground(row);
    bgCache.set(row, { at: now, res });
    return res;
  };

  // Single combined selector avoids 5 separate subtree traversals on every idle sidebar row.
  const ROW_INDICATOR_SELECTOR = [
    "[data-attention]",
    '[class*="df-tab-dot"]',
    '[role="status"][aria-label]',
    '[role="img"][aria-label]',
    ".status-dot",
    '[data-cds="Pulse"]',
    "[data-row-decoration] [aria-label]",
    '[style*="cds-fill-"]',
    ".text-warning",
    ".text-git-removed",
  ].join(", ");

  const ATTENTION_STATE_MAP = {
    failed: "failed",
    error: "failed",
    needs_input: "waiting",
    waiting: "waiting",
    approval: "waiting",
    question: "waiting",
    working: "running",
    running: "running",
    unread: "unread",
  };
  const STATE_RANK = { failed: 4, waiting: 3, running: 2, unread: 1 };

  let frameCacheEpoch = 0;
  let frameCacheAt = 0;
  let cachedDocRows = null;
  let cachedDocRowsEpoch = -1;
  let rowStateCache = new WeakMap();

  const ensureFrameCache = () => {
    const now = performance.now();
    if (now - frameCacheAt > 16) {
      frameCacheEpoch += 1;
      frameCacheAt = now;
      cachedDocRows = null;
      cachedDocRowsEpoch = -1;
      rowStateCache = new WeakMap();
    }
  };

  const resetFrameCache = () => {
    frameCacheEpoch += 1;
    frameCacheAt = performance.now();
    cachedDocRows = null;
    cachedDocRowsEpoch = -1;
    rowStateCache = new WeakMap();
  };

  const computeRowState = (row) => {
    if (!row) return "idle";
    const indicators = row.querySelectorAll(ROW_INDICATOR_SELECTOR);
    if (indicators.length > 0) {
      // 1. Explicit data-attention or Claude 5 dot class (highest priority: failed > waiting > running > unread)
      let explicitState = null;
      let explicitRank = 0;
      for (const el of indicators) {
        const att = el.getAttribute("data-attention");
        if (att && ATTENTION_STATE_MAP[att]) {
          const st = ATTENTION_STATE_MAP[att];
          if (STATE_RANK[st] > explicitRank) {
            explicitState = st;
            explicitRank = STATE_RANK[st];
          }
        }
        const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
        if (cls.includes("df-tab-dot-")) {
          let st = null;
          if (/df-tab-dot-(?:error|failed)/.test(cls)) st = "failed";
          else if (/df-tab-dot-(?:waiting|attention|needs-input)/.test(cls)) st = "waiting";
          else if (cls.includes("df-tab-dot-running")) st = "running";
          else if (cls.includes("df-tab-dot-unread")) st = "unread";
          if (st && STATE_RANK[st] > explicitRank) {
            explicitState = st;
            explicitRank = STATE_RANK[st];
          }
        }
      }
      if (explicitState) return explicitState;

      // 2. Accessible status labels on dots/indicators (English & Chinese).
      //    Skip bare child-rollup dots inside [data-row-decoration] (no [data-attention] and not inside
      //    [data-row-main-button]): Claude renders those on an idle collapsed parent row when one of its
      //    nested child sessions has an unread/active status, so they do not represent the parent's own state.
      const mainBtn = row.querySelector("[data-row-main-button]");
      const isChildRollupDot = (el) => {
        const dec = el.closest?.("[data-row-decoration]");
        if (!dec) return false;
        if (el.closest?.("[data-attention]")) return false;
        if (el.matches?.('[class*="df-tab-dot"]') || el.querySelector?.('[class*="df-tab-dot"]')) return false;
        return Boolean(mainBtn && !mainBtn.contains(el));
      };
      for (const el of indicators) {
        if (isChildRollupDot(el)) continue;
        const label = el.getAttribute("aria-label") || el.getAttribute("title") || "";
        if (label) {
          for (const [state, pattern] of Object.entries(STATUS_PATTERNS)) {
            if (pattern.test(label)) return state;
          }
        }
      }

      // 3. Semantic class or computed dot color fallback (for localized or unlabeled status dots)
      for (const el of indicators) {
        if (isChildRollupDot(el)) continue;
        const byClass = dotClassState(el);
        if (byClass) return byClass;
      }
      for (const el of indicators) {
        if (isChildRollupDot(el)) continue;
        const byColor = colorHueState(el);
        if (byColor) return byColor;
      }
    }

    // 4. Background shell command / background task activity from React Fiber session state (TTL cached)
    if (readFiberBackgroundCached(row).active) return "background";

    return "idle";
  };

  const sidebar = {
    sections: () => [...document.querySelectorAll("[data-group-section]")],
    rows: (root = document) => {
      if (root === document) {
        ensureFrameCache();
        if (cachedDocRows && cachedDocRowsEpoch === frameCacheEpoch) return cachedDocRows;
        cachedDocRows = [...document.querySelectorAll('[data-row-key^="code:"]')];
        cachedDocRowsEpoch = frameCacheEpoch;
        return cachedDocRows;
      }
      return [...root.querySelectorAll('[data-row-key^="code:"]')];
    },
    title: (section) => section.querySelector("[data-group-name]") ?? section.querySelector("h3 button > span"),
    routines: () => document.querySelector('[data-select-domain="scheduled"]'),
    recents() {
      const isValidRecentsContainer = (el) => {
        if (!el || el === document.body || el === document.documentElement) return false;
        if (el.hasAttribute("data-group-section")) return false;
        if (el.matches('[data-testid="sidebar-recents-placeholder"], [data-select-domain="scheduled"], .dframe-nav-scroll, .dframe-sidebar, [data-rs-panel], [data-ssg-summary]')) return false;
        return true;
      };
      const containerFrom = (node) => {
        if (!node) return null;
        if (node.closest('[data-testid="sidebar-recents-placeholder"], [data-group-section], [data-select-domain="scheduled"]')) return null;
        const grouped = node.closest('[class*="group/section"]');
        if (isValidRecentsContainer(grouped)) return grouped;
        const parent = node.parentElement;
        return isValidRecentsContainer(parent) ? parent : null;
      };
      const candidates = [];
      const seen = new Set();
      const addCandidate = (el) => {
        if (!el || seen.has(el) || !isValidRecentsContainer(el)) return;
        seen.add(el);
        candidates.push(el);
      };
      for (const anchor of document.querySelectorAll("[data-recents-list]")) {
        if (anchor.closest('[data-testid="sidebar-recents-placeholder"]')) continue;
        const inner = anchor.querySelector(':scope > [class*="group/section"]');
        if (inner && !inner.querySelector("[data-group-section]")) addCandidate(inner);
      }
      for (const heading of document.querySelectorAll('[data-row-key="label:recents"]')) {
        addCandidate(containerFrom(heading));
      }
      for (const showMore of document.querySelectorAll('[data-row-key="label:showmore:recents"]')) {
        addCandidate(containerFrom(showMore));
      }
      for (const labelEl of document.querySelectorAll("[data-sidebar-group-label]")) {
        if (labelEl.closest('[data-group-section], [data-select-domain="scheduled"], [data-testid="sidebar-recents-placeholder"]')) continue;
        const text = (labelEl.querySelector("[data-group-name]")?.textContent ?? labelEl.textContent ?? "").trim().toLowerCase();
        if (text === "recents" || text === "最近") addCandidate(containerFrom(labelEl));
      }
      const navScroll = document.querySelector(".dframe-nav-scroll");
      if (navScroll) {
        for (const el of navScroll.querySelectorAll('[class*="group/section"]')) {
          if (el.querySelector('[data-row-key^="code:"]') && !el.querySelector("[data-group-section]")) {
            addCandidate(el);
          }
        }
      }
      if (!candidates.length) return null;
      // Claude mounts hidden Chat/Cowork tabs alongside Code; prefer the active Code container with code rows / visible geometry.
      const score = (el) => {
        let s = 0;
        const codeRows = el.querySelectorAll('[data-row-key^="code:"]').length;
        if (codeRows > 0) s += 1000 + Math.min(codeRows, 500);
        if (el.closest('[data-kind="code"]')) s += 200;
        if (el.closest("[data-recents-list]")?.hasAttribute("data-group-list")) s += 100;
        const rect = el.getBoundingClientRect?.();
        if (rect && rect.height > 0 && rect.width > 0) s += 50;
        if (el.querySelector("[data-group-name]")) s += 10;
        return s;
      };
      candidates.sort((a, b) => score(b) - score(a));
      return candidates[0];
    },
    isCustomGroup: (section) => Boolean(section.getAttribute("data-group-list")?.startsWith("cg-")),
    label(section) {
      const title = sidebar.title(section);
      return section.getAttribute("data-group-label") || (title ? title.textContent.trim() : "");
    },
    isOpen: (section) => section.querySelector("[data-group-toggle]")?.getAttribute("aria-expanded") !== "false",
    rowList: (section) => [...section.children].find((child) => child.querySelector('[data-row-key^="code:"]')),
    nativeShowMore: (rowList) => rowList.querySelector(':scope > [data-row-key^="label:showmore:"]'),
    rowBackground: (row) => readFiberBackgroundCached(row),
    rowState(row) {
      if (!row) return "idle";
      ensureFrameCache();
      const cached = rowStateCache.get(row);
      if (cached !== undefined) return cached;
      const state = computeRowState(row);
      rowStateCache.set(row, state);
      return state;
    },
    isRunning: (section) => Boolean(section.querySelector('.df-tab-dot-running, [data-attention="working"]'))
      || sidebar.rows(section).some((row) => sidebar.rowState(row) === "running"),
  };

  const MAX_MOD_ERRORS = 3;
  const errorCounts = new Map();
  const faulted = new Map();
  const running = new Map();
  const modRegistry = new Map();
  const modMetrics = new Map();
  const assetBytesByMod = new Map();
  const runtimeStartedAt = Date.now();

  const MOD_DOM_ROOT_SELECTORS = {
    "color-tabs": "[data-ct-more]",
    "session-status-glow": "[data-ssg-summary], [data-ssg-popover], [data-ssg-toast], [data-ssg-orbit], [data-ssg-sparks], [data-ssg-meta]",
    "recent-sessions": "[data-rs-entry], [data-rs-panel], [data-rs-overlay]",
    "smart-search": "[data-ss-entry], [data-ss-root]",
    "topic-board": "[data-tb-entry], [data-tb-overlay]",
    "user-message-minimap": "[data-umm-root], [data-umm-toast]",
    "session-project-tag": "[data-spt-tag]",
  };

  const RING_SECS = 10;
  const createMetric = () => ({
    startedAt: Date.now(),
    activateMs: 0,
    watchCalls: 0,
    watchTotalMs: 0,
    watchMaxMs: 0,
    lastWatchMs: 0,
    ringSec: new Int32Array(RING_SECS),
    ringMs: new Float64Array(RING_SECS),
    ringCalls: new Int32Array(RING_SECS),
    styleBytes: 0,
    styleNodes: 0,
  });

  const recordWatchTiming = (id, dtMs) => {
    const m = modMetrics.get(id);
    if (!m) return;
    m.watchCalls += 1;
    m.watchTotalMs += dtMs;
    m.lastWatchMs = dtMs;
    if (dtMs > m.watchMaxMs) m.watchMaxMs = dtMs;
    const sec = Math.floor(Date.now() / 1000);
    const slot = sec % RING_SECS;
    if (m.ringSec[slot] !== sec) {
      m.ringSec[slot] = sec;
      m.ringMs[slot] = 0;
      m.ringCalls[slot] = 0;
    }
    m.ringMs[slot] += dtMs;
    m.ringCalls[slot] += 1;
  };

  const stopMod = (id) => {
    const stop = running.get(id);
    if (!stop) return;
    running.delete(id);
    stop();
  };

  const safely = (mod, fn, allowTrip = false, trackWatch = false, arg) => {
    const t0 = trackWatch ? performance.now() : 0;
    try {
      fn(arg);
      if (allowTrip) errorCounts.set(mod.id, 0);
    } catch (error) {
      console.error(`[Claude Desktop Mods] ${mod.id} ${mod.version}:`, error);
      if (allowTrip) {
        const next = (errorCounts.get(mod.id) || 0) + 1;
        errorCounts.set(mod.id, next);
        if (next >= MAX_MOD_ERRORS) {
          faulted.set(mod.id, String(error?.message || error));
          console.warn(`[Claude Desktop Mods] ${mod.id} tripped runtime circuit breaker (${next} errors) and was isolated.`);
          stopMod(mod.id);
        }
      }
    } finally {
      if (trackWatch) recordWatchTiming(mod.id, performance.now() - t0);
    }
  };

  // One observer for every mod; each mod's callbacks run once per frame, before paint.
  // Tracks whether mutations actually touched the sidebar or URL so sidebar-only mods can skip transcript streaming frames.
  const watchers = new Set();
  let pending = null;
  let pendingSidebarDirty = false;
  let sidebarRootEl = null;
  let lastObservedPath = typeof location !== "undefined" ? (location.pathname || "") : "";

  const isSidebarMutationTarget = (node) => {
    if (!node) return false;
    if (!sidebarRootEl || !sidebarRootEl.isConnected) {
      sidebarRootEl = document.querySelector(".dframe-sidebar") || document.querySelector(".dframe-nav-scroll") || null;
    }
    if (!sidebarRootEl) return true;
    return sidebarRootEl.contains(node) || (node.contains && node.contains(sidebarRootEl));
  };

  const observer = new MutationObserver((records) => {
    if (!pendingSidebarDirty && Array.isArray(records)) {
      for (let i = 0; i < records.length; i++) {
        if (isSidebarMutationTarget(records[i].target)) {
          pendingSidebarDirty = true;
          break;
        }
      }
    } else if (!Array.isArray(records)) {
      pendingSidebarDirty = true;
    }
    pending ??= requestAnimationFrame(() => {
      pending = null;
      resetFrameCache();
      const curPath = typeof location !== "undefined" ? (location.pathname || "") : "";
      const urlChanged = curPath !== lastObservedPath;
      lastObservedPath = curPath;
      const hint = { sidebarChanged: pendingSidebarDirty, urlChanged };
      pendingSidebarDirty = false;
      for (const watcher of [...watchers]) {
        if (running.has(watcher.mod.id)) safely(watcher.mod, watcher.callback, true, true, hint);
      }
    });
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-expanded", "aria-label", "class", "data-attention", "data-selected"],
  });

  const liveKey = (mod) => `cdm:${mod.id}:live-settings`;
  const liveSettings = (mod, refBuiltAt = builtAt) => {
    try {
      const live = JSON.parse(localStorage.getItem(liveKey(mod)));
      return live?.at > refBuiltAt ? live.settings : {};
    } catch {
      return {};
    }
  };

  const assetCache = (window.__cdmAssets ??= {});
  const resolveAssets = (mod) => {
    const entries = Object.entries(mod.assets ?? {});
    if (!entries.length) {
      assetBytesByMod.set(mod.id, 0);
      return {};
    }
    const cached = assetCache[mod.id] && typeof assetCache[mod.id] === "object" ? assetCache[mod.id] : null;
    const resolved = {};
    for (const [name, value] of entries) {
      if (value !== null && value !== undefined) {
        (assetCache[mod.id] ??= {})[name] = value;
        resolved[name] = value;
      } else if (cached && cached[name] !== undefined) {
        resolved[name] = cached[name];
      }
    }
    try {
      const keys = Object.keys(resolved);
      assetBytesByMod.set(mod.id, keys.length ? JSON.stringify(resolved).length * 2 : 0);
    } catch {
      assetBytesByMod.set(mod.id, 0);
    }
    return resolved;
  };

  const start = (mod, refBuiltAt = builtAt) => {
    modRegistry.set(mod.id, mod);
    errorCounts.set(mod.id, 0);
    faulted.delete(mod.id);
    const metric = createMetric();
    modMetrics.set(mod.id, metric);
    const cleanups = [];
    const storageKey = (key) => `cdm:${mod.id}:${key}`;
    const api = {
      id: mod.id,
      version: mod.version,
      settings: { ...mod.settings, ...liveSettings(mod, refBuiltAt) },
      assets: resolveAssets(mod),
      sidebar,
      storage: {
        get(key) {
          try {
            return JSON.parse(localStorage.getItem(storageKey(key)));
          } catch {
            return null;
          }
        },
        set(key, value) {
          localStorage.setItem(storageKey(key), JSON.stringify(value));
        },
      },
      css(text) {
        const style = document.createElement("style");
        style.dataset.cdmMod = mod.id;
        style.textContent = text;
        document.head.appendChild(style);
        const bytes = typeof text === "string" ? text.length * 2 : 0;
        metric.styleBytes += bytes;
        metric.styleNodes += 1;
        cleanups.push(() => {
          style.remove();
          metric.styleBytes = Math.max(0, metric.styleBytes - bytes);
          metric.styleNodes = Math.max(0, metric.styleNodes - 1);
        });
      },
      watch(callback) {
        const watcher = { mod, callback };
        watchers.add(watcher);
        cleanups.push(() => watchers.delete(watcher));
      },
      onCleanup(fn) {
        cleanups.push(fn);
      },
    };
    const stop = () => cleanups.reverse().forEach((fn) => safely(mod, fn, false));
    running.set(mod.id, stop);
    const t0 = performance.now();
    try {
      mod.activate(api);
      metric.activateMs = performance.now() - t0;
    } catch (error) {
      metric.activateMs = performance.now() - t0;
      console.error(`[Claude Desktop Mods] ${mod.id} ${mod.version} didn't start:`, error);
      faulted.set(mod.id, String(error?.message || error));
      stopMod(mod.id);
    }
  };
  mods.forEach((mod) => start(mod, builtAt));

  const listRunningMods = () => [...modRegistry.values()]
    .filter((mod) => running.has(mod.id))
    .map((mod) => `${mod.id}@${mod.version}`);

  const round2 = (n) => Math.round(n * 100) / 100;

  const countModDomNodes = (id) => {
    const seen = new Set();
    document.querySelectorAll(`style[data-cdm-mod="${id}"]`).forEach((el) => seen.add(el));
    const sel = MOD_DOM_ROOT_SELECTORS[id];
    if (sel) {
      document.querySelectorAll(sel).forEach((root) => {
        if (!seen.has(root)) seen.add(root);
        root.querySelectorAll("*").forEach((child) => seen.add(child));
      });
    }
    return seen.size;
  };

  const scanCdmStorageBytes = () => {
    const byMod = new Map();
    let sharedBytes = 0;
    let totalBytes = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith("cdm:")) continue;
        const v = localStorage.getItem(k) || "";
        const bytes = (k.length + v.length) * 2;
        totalBytes += bytes;
        const secondColon = k.indexOf(":", 4);
        const modId = secondColon > 4 ? k.slice(4, secondColon) : "";
        if (modId && modRegistry.has(modId)) {
          byMod.set(modId, (byMod.get(modId) || 0) + bytes);
        } else {
          sharedBytes += bytes;
        }
      }
    } catch {
      // ignore restricted storage
    }
    return { byMod, sharedBytes, totalBytes };
  };

  const readHeapSnapshot = () => {
    const mem = performance?.memory;
    if (!mem || typeof mem.usedJSHeapSize !== "number") return null;
    const toMB = (b) => round2(b / (1024 * 1024));
    return {
      usedMB: toMB(mem.usedJSHeapSize),
      totalMB: toMB(mem.totalJSHeapSize),
      limitMB: toMB(mem.jsHeapSizeLimit),
    };
  };

  const collectStats = () => {
    const now = Date.now();
    const nowSec = Math.floor(now / 1000);
    const storage = scanCdmStorageBytes();
    const modList = [];
    let totalModDom = 0;
    let totalStyleBytes = 0;
    let totalAssetBytes = 0;
    let totalRecentMsPerSec = 0;

    for (const mod of modRegistry.values()) {
      const m = modMetrics.get(mod.id) || createMetric();
      let recentMs = 0;
      let recentCalls = 0;
      for (let i = 0; i < RING_SECS; i++) {
        if (nowSec - m.ringSec[i] < RING_SECS) {
          recentMs += m.ringMs[i];
          recentCalls += m.ringCalls[i];
        }
      }
      const windowSecs = Math.max(1, Math.min(RING_SECS, (now - m.startedAt) / 1000));
      const recentMsPerSec = recentMs / windowSecs;
      const recentCallsPerSec = recentCalls / windowSecs;
      const domNodes = countModDomNodes(mod.id);
      const storageBytes = storage.byMod.get(mod.id) || 0;
      const assetsBytes = assetBytesByMod.get(mod.id) || 0;

      totalModDom += domNodes;
      totalStyleBytes += m.styleBytes;
      totalAssetBytes += assetsBytes;
      totalRecentMsPerSec += recentMsPerSec;

      modList.push({
        id: mod.id,
        version: mod.version,
        running: running.has(mod.id),
        activateMs: round2(m.activateMs),
        watchCalls: m.watchCalls,
        watchAvgMs: m.watchCalls ? round2(m.watchTotalMs / m.watchCalls) : 0,
        watchMaxMs: round2(m.watchMaxMs),
        watchTotalMs: round2(m.watchTotalMs),
        recentMsPerSec: round2(recentMsPerSec),
        recentCallsPerSec: round2(recentCallsPerSec),
        domNodes,
        styleKB: round2(m.styleBytes / 1024),
        storageKB: round2(storageBytes / 1024),
        assetsKB: round2(assetsBytes / 1024),
        errors: errorCounts.get(mod.id) || 0,
        faulted: faulted.get(mod.id) || null,
      });
    }

    modList.sort((a, b) => (b.recentMsPerSec - a.recentMsPerSec) || (b.watchTotalMs - a.watchTotalMs));

    return {
      ok: true,
      runtimeVersion: 3,
      collectedAt: new Date(now).toISOString(),
      uptimeSec: Math.max(0, Math.round((now - runtimeStartedAt) / 1000)),
      heap: readHeapSnapshot(),
      page: {
        domNodes: document.getElementsByTagName("*").length,
        modDomNodes: totalModDom,
        modStyleKB: round2(totalStyleBytes / 1024),
        localStorageCdmKB: round2(storage.totalBytes / 1024),
        sharedStorageKB: round2(storage.sharedBytes / 1024),
        assetsKB: round2(totalAssetBytes / 1024),
        recentWatchMsPerSec: round2(totalRecentMsPerSec),
      },
      mods: modList,
      faulted: Object.fromEntries(faulted),
    };
  };

  const resetStats = () => {
    const now = Date.now();
    for (const m of modMetrics.values()) {
      m.startedAt = now;
      m.watchCalls = 0;
      m.watchTotalMs = 0;
      m.watchMaxMs = 0;
      m.lastWatchMs = 0;
      m.ringSec.fill(0);
      m.ringMs.fill(0);
      m.ringCalls.fill(0);
    }
    return { ok: true, resetAt: new Date(now).toISOString() };
  };

  const printStats = () => {
    const s = collectStats();
    const heapStr = s.heap ? `JS Heap ${s.heap.usedMB}/${s.heap.totalMB} MB (limit ${s.heap.limitMB} MB)` : "JS Heap N/A";
    console.log(
      `[CDM Stats] ${heapStr} | Mod DOM ${s.page.modDomNodes}/${s.page.domNodes} | `
      + `CSS ${s.page.modStyleKB} KB | Storage ${s.page.localStorageCdmKB} KB | Assets ${s.page.assetsKB} KB | `
      + `Watch ${s.page.recentWatchMsPerSec} ms/s`
    );
    if (typeof console.table === "function") {
      console.table(s.mods.map((m) => ({
        mod: `${m.id}@${m.version}`,
        "ms/s": m.recentMsPerSec,
        "avg ms": m.watchAvgMs,
        "max ms": m.watchMaxMs,
        calls: m.watchCalls,
        "init ms": m.activateMs,
        DOM: m.domNodes,
        "CSS KB": m.styleKB,
        "LS KB": m.storageKB,
        "Assets KB": m.assetsKB,
      })));
    }
    return s;
  };

  const measureMod = (id, opts = {}) => {
    const mod = modRegistry.get(id);
    if (!mod) return { ok: false, error: `mod not found: ${id}` };
    const before = collectStats();
    const modBefore = before.mods.find((m) => m.id === id) || null;
    if (!opts?.unloadCheck) {
      return { ok: true, id, mod: modBefore, heap: before.heap };
    }
    const wasRunning = running.has(id);
    if (wasRunning) stopMod(id);
    const unloaded = collectStats();
    if (wasRunning) start(mod);
    const after = collectStats();
    return {
      ok: true,
      id,
      domDelta: before.page.domNodes - unloaded.page.domNodes,
      modDomDelta: (modBefore?.domNodes || 0) - (unloaded.mods.find((m) => m.id === id)?.domNodes || 0),
      styleKBDelta: round2(before.page.modStyleKB - unloaded.page.modStyleKB),
      heapBeforeMB: before.heap?.usedMB ?? null,
      heapUnloadedMB: unloaded.heap?.usedMB ?? null,
      heapAfterReloadMB: after.heap?.usedMB ?? null,
    };
  };

  window.__cdm = {
    runtimeVersion: 3,
    get mods() {
      return listRunningMods();
    },
    get faulted() {
      return Object.fromEntries(faulted);
    },
    stats: collectStats,
    printStats,
    resetStats,
    measureMod,
    upsertMod(mod, modBuiltAt = Date.now()) {
      if (!mod || !mod.id || typeof mod.activate !== "function") {
        return { ok: false, error: "invalid mod payload" };
      }
      stopMod(mod.id);
      start(mod, modBuiltAt);
      const ok = running.has(mod.id);
      return {
        ok,
        id: mod.id,
        version: mod.version,
        mods: listRunningMods(),
        error: ok ? null : (faulted.get(mod.id) || "activate failed"),
      };
    },
    removeMod(id) {
      stopMod(id);
      modRegistry.delete(id);
      modMetrics.delete(id);
      assetBytesByMod.delete(id);
      errorCounts.delete(id);
      faulted.delete(id);
      return { ok: true, id, mods: listRunningMods() };
    },
    configure(changes) {
      for (const [id, settings] of Object.entries(changes)) {
        const mod = modRegistry.get(id);
        if (!mod) continue;
        const live = { ...liveSettings(mod), ...settings };
        localStorage.setItem(liveKey(mod), JSON.stringify({ at: Date.now(), settings: live }));
        stopMod(id);
        start(mod);
      }
    },
    destroy() {
      observer.disconnect();
      cancelAnimationFrame(pending);
      [...running.keys()].reverse().forEach(stopMod);
      modRegistry.clear();
      modMetrics.clear();
      assetBytesByMod.clear();
      delete window.__cdmStats;
    },
  };
  window.__cdmStats = collectStats;
}
