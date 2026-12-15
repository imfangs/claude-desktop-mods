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

  const sidebar = {
    sections: () => [...document.querySelectorAll("[data-group-section]")],
    rows: (root = document) => [...root.querySelectorAll('[data-row-key^="code:"]')],
    title: (section) => section.querySelector("[data-group-name]") ?? section.querySelector("h3 button > span"),
    routines: () => document.querySelector('[data-select-domain="scheduled"]'),
    isCustomGroup: (section) => Boolean(section.getAttribute("data-group-list")?.startsWith("cg-")),
    label(section) {
      const title = sidebar.title(section);
      return section.getAttribute("data-group-label") || (title ? title.textContent.trim() : "");
    },
    isOpen: (section) => section.querySelector("[data-group-toggle]")?.getAttribute("aria-expanded") !== "false",
    rowList: (section) => [...section.children].find((child) => child.querySelector('[data-row-key^="code:"]')),
    nativeShowMore: (rowList) => rowList.querySelector(':scope > [data-row-key^="label:showmore:"]'),
    rowBackground: (row) => readFiberBackground(row),
    rowState(row) {
      if (!row) return "idle";
      // 1. Explicit data attributes / Claude 5 running class
      if (row.querySelector('[data-attention="failed"], [data-attention="error"], .df-tab-dot-error, .df-tab-dot-failed')) return "failed";
      if (row.querySelector('[data-attention="needs_input"], [data-attention="waiting"], [data-attention="approval"], [data-attention="question"], .df-tab-dot-waiting, .df-tab-dot-attention, .df-tab-dot-needs-input')) return "waiting";
      if (row.querySelector('.df-tab-dot-running, [data-attention="working"], [data-attention="running"]')) return "running";
      if (row.querySelector('[data-attention="unread"], .df-tab-dot-unread')) return "unread";

      // 2. Accessible status labels on dots/indicators (English & Chinese).
      //    Skip bare child-rollup dots inside [data-row-decoration] (no [data-attention] and not inside
      //    [data-row-main-button]): Claude renders those on an idle collapsed parent row when one of its
      //    nested child sessions has an unread/active status, so they do not represent the parent's own state.
      const isChildRollupDot = (el) => {
        const dec = el.closest?.("[data-row-decoration]");
        if (!dec) return false;
        if (el.closest?.("[data-attention]")) return false;
        if (el.matches?.('[class*="df-tab-dot"]') || el.querySelector?.('[class*="df-tab-dot"]')) return false;
        const mainBtn = row.querySelector("[data-row-main-button]");
        return Boolean(mainBtn && !mainBtn.contains(el));
      };
      const indicators = [...row.querySelectorAll('[role="status"][aria-label], [role="img"][aria-label], .status-dot, [data-cds="Pulse"], [data-row-decoration] [aria-label], [class*="df-tab-dot"], [style*="cds-fill-"], .text-warning, .text-git-removed')]
        .filter((el) => !isChildRollupDot(el));
      for (const el of indicators) {
        const label = el.getAttribute("aria-label") || el.getAttribute("title") || "";
        if (label) {
          for (const [state, pattern] of Object.entries(STATUS_PATTERNS)) {
            if (pattern.test(label)) return state;
          }
        }
      }

      // 3. Semantic class or computed dot color fallback (for localized or unlabeled status dots)
      for (const el of indicators) {
        const byClass = dotClassState(el);
        if (byClass) return byClass;
      }
      for (const el of indicators) {
        const byColor = colorHueState(el);
        if (byColor) return byColor;
      }

      // 4. Background shell command / background task activity from React Fiber session state
      if (readFiberBackground(row).active) return "background";

      return "idle";
    },
    isRunning: (section) => Boolean(section.querySelector('.df-tab-dot-running, [data-attention="working"]'))
      || sidebar.rows(section).some((row) => sidebar.rowState(row) === "running"),
  };

  const MAX_MOD_ERRORS = 3;
  const errorCounts = new Map();
  const faulted = new Map();
  const running = new Map();
  const modRegistry = new Map();

  const stopMod = (id) => {
    const stop = running.get(id);
    if (!stop) return;
    running.delete(id);
    stop();
  };

  const safely = (mod, fn, allowTrip = false) => {
    try {
      fn();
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
    }
  };

  // One observer for every mod; each mod's callbacks run once per frame, before paint.
  const watchers = new Set();
  let pending = null;
  const observer = new MutationObserver(() => {
    pending ??= requestAnimationFrame(() => {
      pending = null;
      for (const watcher of [...watchers]) {
        if (running.has(watcher.mod.id)) safely(watcher.mod, watcher.callback, true);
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
    const cached = (assetCache[mod.id] ??= {});
    const resolved = {};
    for (const [name, value] of Object.entries(mod.assets ?? {})) {
      if (value !== null && value !== undefined) {
        cached[name] = value;
        resolved[name] = value;
      } else if (cached[name] !== undefined) {
        resolved[name] = cached[name];
      }
    }
    return resolved;
  };

  const start = (mod, refBuiltAt = builtAt) => {
    modRegistry.set(mod.id, mod);
    errorCounts.set(mod.id, 0);
    faulted.delete(mod.id);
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
        cleanups.push(() => style.remove());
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
    try {
      mod.activate(api);
    } catch (error) {
      console.error(`[Claude Desktop Mods] ${mod.id} ${mod.version} didn't start:`, error);
      faulted.set(mod.id, String(error?.message || error));
      stopMod(mod.id);
    }
  };
  mods.forEach((mod) => start(mod, builtAt));

  const listRunningMods = () => [...modRegistry.values()]
    .filter((mod) => running.has(mod.id))
    .map((mod) => `${mod.id}@${mod.version}`);

  window.__cdm = {
    runtimeVersion: 2,
    get mods() {
      return listRunningMods();
    },
    get faulted() {
      return Object.fromEntries(faulted);
    },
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
    },
  };
}
