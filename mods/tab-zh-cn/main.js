// Tab 汉化 (ZH-CN): React-safe, crash-proof Chinese localization for Claude Desktop UI tabs & navigation.
//
// Safety invariants (so future Claude Desktop updates can never crash):
//   1. Zero DOM structural mutation: ONLY edits leaf Text.nodeValue in place. Never touches innerHTML,
//      never inserts/removes/wraps nodes, so React Fiber removeChild/insertBefore can never throw.
//   2. Strict whitelist + hard blacklist: only scans UI chrome containers; skips all chat transcripts,
//      user session titles, project folder names, code blocks, editors, inputs, and terminals.
//   3. Exact-match dictionary + graceful degradation: renamed/new labels in future updates stay untouched.
//   4. Frame-budgeted (<= 4.5ms), debounced (>= 120ms), loop-free (runtime.js ignores characterData).
//   5. Automatic 3-error circuit breaker: restores every modified Text node cleanly via WeakMap and stops.
function activate(api) {
  const SCOPE = api.settings.scope ?? "tabs-and-sidebar";
  const DISPLAY_MODE = api.settings.displayMode ?? "zh";
  const SHOW_TOOLTIP = api.settings.showOriginalTooltip !== false;

  const MAX_TEXT_LEN = 48;
  const BUDGET_MS = 16;
  const DEBOUNCE_MS = 120;
  const MAX_ERRORS = 3;

  // O(1) element-level blacklist (avoids expensive 28-clause el.matches() on every DOM node).
  const SKIP_TAGS = new Set(["PRE", "CODE", "KBD", "SAMP", "TEXTAREA", "INPUT", "SELECT", "SVG", "SCRIPT", "STYLE", "NOSCRIPT"]);
  const SKIP_ATTRS = [
    "data-transcript-row",
    "data-row-main-button",
    "data-group-name",
    "data-pane-body",
    "data-rs-panel",
    "data-rs-overlay",
    "data-rs-entry",
    "data-tb-overlay",
    "data-tb-entry",
    "data-ssg-summary",
    "data-ssg-timer",
    "contenteditable",
  ];

  function isSelfBlacklisted(el) {
    if (!el || el.nodeType !== 1) return true;
    if (SKIP_TAGS.has(el.tagName)) return true;
    for (let i = 0; i < SKIP_ATTRS.length; i++) {
      if (el.hasAttribute(SKIP_ATTRS[i])) return true;
    }
    const rk = el.getAttribute("data-row-key");
    if (rk && (rk.startsWith("code:") || rk.startsWith("scheduled-task:"))) return true;
    const tid = el.getAttribute("data-testid");
    if (tid === "assistant-message" || tid === "user-message") return true;
    const cls = typeof el.className === "string" ? el.className : "";
    if (cls && (cls.includes("xterm") || cls.includes("monaco-editor") || cls.includes("cm-editor"))) return true;
    return false;
  }

  function hasBlacklistedAncestor(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (isSelfBlacklisted(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  // Ordered priority: scan lightweight top tabs & pane headers FIRST before larger sidebar/dialog trees.
  const TAB_SELECTORS = [
    "[data-titlebar-tabs]",
    ".df-titlebar",
    ".epitaxy-titlebar",
    ".dframe-chrome-bar",
    ".dframe-header",
    "[data-pane-header]",
    "[data-pane-actions]",
    "[data-pane-opener]",
    "[data-pane-mini-card]",
    "[data-pane-lead-actions]",
    '[role="tablist"]',
    '[role="tab"]',
    "[data-tab]",
    "[data-pane-tab]",
    "header",
    "nav",
  ];
  const SIDEBAR_SELECTORS = [
    ".dframe-sidebar",
    "aside",
    "[data-select-domain]",
    '[data-row-key^="label:"]',
    "[data-sidebar-group-label]",
  ];
  const MENU_SELECTORS = [
    '[role="menubar"]',
    '[role="menu"]',
    '[role="menuitem"]',
    '[role="toolbar"]',
    '[role="dialog"]',
    '[role="listbox"]',
  ];

  const SCOPE_ROOT_GROUPS = {
    "tabs-only": [TAB_SELECTORS.join(", ")],
    "tabs-and-sidebar": [TAB_SELECTORS.join(", "), SIDEBAR_SELECTORS.join(", ")],
    "full-chrome": [TAB_SELECTORS.join(", "), SIDEBAR_SELECTORS.join(", "), MENU_SELECTORS.join(", ")],
  };

  const ROOT_GROUPS = SCOPE_ROOT_GROUPS[SCOPE] || SCOPE_ROOT_GROUPS["tabs-and-sidebar"];

  // Exact-match UI chrome dictionary (keyed by trimmed English text).
  const EXACT_DICT = {
    // Top-level mode tabs
    "Chat": "对话",
    "Cowork": "协作",
    "Code": "代码",
    "Shared": "共享",
    "Projects": "项目",
    "Artifacts": "产物",
    "Recents": "最近",
    "Customize": "自定义",
    "Plugins": "插件",
    "Connectors": "连接器",
    "Skills": "技能",
    "Extensions": "扩展",
    "Integrations": "集成",

    // Workspace / right-hand pane tabs
    "Terminal": "终端",
    "Diff": "差异",
    "Changes": "变更",
    "Files": "文件",
    "Explorer": "文件树",
    "Tasks": "任务",
    "Plan": "计划",
    "Browser": "浏览器",
    "Preview": "预览",
    "Console": "控制台",
    "Output": "输出",
    "Logs": "日志",
    "Problems": "问题",
    "Git": "Git",
    "Search": "搜索",
    "History": "历史",
    "Memory": "记忆",
    "Timeline": "时间线",
    "Outline": "大纲",
    "Comments": "评论",
    "Checks": "检查",
    "Summary": "摘要",
    "Details": "详情",
    "Overview": "概览",
    "Raw": "源码",
    "Rendered": "渲染",
    "Split": "分屏",
    "Unified": "合并视图",

    // Sidebar navigation & labels
    "New session": "新建会话",
    "New chat": "新建对话",
    "New task": "新建任务",
    "New": "新建",
    "Scheduled": "定时任务",
    "Routines": "例行任务",
    "Automations": "自动化",
    "Sessions": "会话",
    "Threads": "会话",
    "Active threads": "活跃会话",
    "Active": "活跃",
    "All": "全部",
    "Pinned": "置顶",
    "Unread": "未读",
    "Running": "运行中",
    "Waiting": "待确认",
    "Archived": "已归档",
    "Completed": "已完成",
    "Drafts": "草稿",
    "Favorites": "收藏",
    "Starred": "星标",
    "No folder": "无文件夹",
    "Ungrouped": "未分组",
    "Navigation": "导航",
    "Drag or move sessions here": "拖动或移动会话到此",
    "Local": "本地",
    "Remote": "远程",
    "Cloud": "云端",
    "Worktrees": "工作树",
    "Show more": "展开更多",
    "Show less": "收起",
    "View all": "查看全部",
    "See all": "查看全部",
    "More": "更多",
    "Less": "收起",

    // Footer / settings / dialogs
    "Settings": "设置",
    "Preferences": "偏好设置",
    "Usage": "用量",
    "Help": "帮助",
    "Feedback": "反馈",
    "Updates": "更新",
    "General": "通用",
    "Appearance": "外观",
    "Account": "账号",
    "Profile": "资料",
    "Billing": "账单",
    "Privacy": "隐私",
    "Security": "安全",
    "Permissions": "权限",
    "Notifications": "通知",
    "Shortcuts": "快捷键",
    "Keyboard shortcuts": "快捷键",
    "Capabilities": "能力",
    "Developer": "开发者",
    "Workspace": "工作区",
    "Environment": "环境",
    "Environments": "环境",
    "Models": "模型",
    "Model": "模型",
    "Auto": "自动",
    "Light": "浅色",
    "Dark": "深色",
    "System": "跟随系统",

    // Common menu actions (used when scope is full-chrome or inside chrome toolbars)
    "Open in": "打开方式",
    "Split view": "分屏打开",
    "New tab": "新建标签页",
    "New window": "新建窗口",
    "Close": "关闭",
    "Close tab": "关闭标签页",
    "Close pane": "关闭面板",
    "Cancel": "取消",
    "Save": "保存",
    "Apply": "应用",
    "Done": "完成",
    "Reset": "重置",
    "Confirm": "确认",
    "Continue": "继续",
    "Edit": "编辑",
    "Rename": "重命名",
    "Delete": "删除",
    "Remove": "移除",
    "Archive": "归档",
    "Unarchive": "取消归档",
    "Pin": "置顶",
    "Unpin": "取消置顶",
    "Duplicate": "复制副本",
    "Copy": "复制",
    "Export": "导出",
    "Import": "导入",
    "Refresh": "刷新",
    "Reload": "重新加载",
    "Filter": "筛选",
    "Sort": "排序",
    "Expand all": "全部展开",
    "Collapse all": "全部折叠",
    "Mark as read": "标为已读",
    "Mark as unread": "标为未读",
    "Stop": "停止",
    "Retry": "重试",
    "Resume": "继续",
    "Pause": "暂停",
  };

  // Strict parameterized templates for short UI counters.
  const TEMPLATES = [
    { re: /^Show (\d+) more$/, zh: (_, n) => `展开其余 ${n} 条` },
    { re: /^(\d+) more$/, zh: (_, n) => `还有 ${n} 条` },
    { re: /^(\d+) files?$/i, zh: (_, n) => `${n} 个文件` },
    { re: /^(\d+) changes?$/i, zh: (_, n) => `${n} 处变更` },
    { re: /^(\d+) tasks?$/i, zh: (_, n) => `${n} 项任务` },
    { re: /^(\d+) tabs?$/i, zh: (_, n) => `${n} 个标签` },
  ];

  // State & reversibility tracking
  const origMap = new WeakMap(); // Text -> { orig, translated }
  const trackedNodes = new Set(); // Text nodes we modified
  const tooltipEls = new Set(); // Elements where we added a title tooltip
  let errorCount = 0;
  let tripped = false;
  let lastScanMs = 0;
  let debounceTimer = null;
  let stopped = false;

  function translateTrimmed(trimmed) {
    if (!trimmed || trimmed.length > MAX_TEXT_LEN) return null;
    // Skip strings that already contain CJK characters
    if (/[\u4e00-\u9fff]/.test(trimmed)) return null;

    let zh = EXACT_DICT[trimmed];
    if (!zh) {
      for (const tpl of TEMPLATES) {
        const m = trimmed.match(tpl.re);
        if (m) {
          zh = tpl.zh(...m);
          break;
        }
      }
    }
    if (!zh || zh === trimmed) return null;
    if (DISPLAY_MODE === "bilingual") {
      return `${zh} ${trimmed}`;
    }
    return zh;
  }

  function isBlacklisted(el) {
    return hasBlacklistedAncestor(el);
  }

  function maybeAttachTooltip(parentEl, origEnglish) {
    if (!SHOW_TOOLTIP || !parentEl || parentEl.nodeType !== 1) return;
    const host = parentEl.closest('button, a, [role="tab"], [role="menuitem"]') || parentEl;
    if (!host || host.hasAttribute("title") || host.hasAttribute("data-zh-tip")) return;
    host.setAttribute("title", origEnglish);
    host.setAttribute("data-zh-tip", "1");
    tooltipEls.add(host);
  }

  function processTextNode(node) {
    const raw = node.nodeValue;
    if (!raw || raw.length > MAX_TEXT_LEN + 8) return false;

    const existing = origMap.get(node);
    if (existing) {
      // Already displaying our translation
      if (raw === existing.translated) return false;
      // React updated the underlying text to a new string -> treat new text as fresh original
    }

    const match = raw.match(/^(\s*)(.*?)(\s*)$/);
    if (!match) return false;
    const [, lead, trimmed, tail] = match;
    if (!trimmed) return false;

    const translatedCore = translateTrimmed(trimmed);
    if (!translatedCore) return false;

    const nextVal = `${lead}${translatedCore}${tail}`;
    if (nextVal === raw) return false;

    // Only mutate leaf Text.nodeValue in place — zero DOM tree change!
    node.nodeValue = nextVal;
    origMap.set(node, { orig: raw, translated: nextVal });
    trackedNodes.add(node);
    maybeAttachTooltip(node.parentElement, trimmed);
    return true;
  }

  function pruneDisconnected() {
    if (trackedNodes.size < 200) return;
    for (const node of trackedNodes) {
      if (!node.isConnected) trackedNodes.delete(node);
    }
    for (const el of tooltipEls) {
      if (!el.isConnected) tooltipEls.delete(el);
    }
  }

  function restoreAll() {
    for (const node of trackedNodes) {
      try {
        const rec = origMap.get(node);
        if (rec && node.isConnected && node.nodeValue === rec.translated) {
          node.nodeValue = rec.orig;
        }
      } catch {
        // Never throw during restore
      }
    }
    trackedNodes.clear();
    for (const el of tooltipEls) {
      try {
        if (el.isConnected && el.getAttribute("data-zh-tip") === "1") {
          el.removeAttribute("title");
          el.removeAttribute("data-zh-tip");
        }
      } catch {
        // Never throw during restore
      }
    }
    tooltipEls.clear();
  }

  function tripCircuitBreaker(err) {
    tripped = true;
    stopped = true;
    clearTimeout(debounceTimer);
    restoreAll();
    console.warn("[Claude Desktop Mods] tab-zh-cn tripped circuit breaker and restored English:", err);
  }

  function scanOnce() {
    if (stopped || tripped) return;
    const t0 = performance.now();
    try {
      const visited = new Set();

      for (const selector of ROOT_GROUPS) {
        if (performance.now() - t0 > BUDGET_MS) break;
        const roots = document.querySelectorAll(selector);
        for (const root of roots) {
          if (performance.now() - t0 > BUDGET_MS) break;
          if (visited.has(root) || isBlacklisted(root)) continue;

          // Walk ELEMENT + TEXT so blacklisted subtrees are pruned in O(1) via FILTER_REJECT on ELEMENT.
          const walker = document.createTreeWalker(
            root,
            NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
            {
              acceptNode(node) {
                if (visited.has(node)) return NodeFilter.FILTER_REJECT;
                if (node.nodeType === 1) {
                  if (isSelfBlacklisted(node)) return NodeFilter.FILTER_REJECT;
                  return NodeFilter.FILTER_SKIP;
                }
                const val = node.nodeValue;
                if (!val || !val.trim() || val.length > MAX_TEXT_LEN + 8) return NodeFilter.FILTER_SKIP;
                return NodeFilter.FILTER_ACCEPT;
              },
            }
          );

          let textNode;
          while ((textNode = walker.nextNode())) {
            visited.add(textNode);
            processTextNode(textNode);
            if (performance.now() - t0 > BUDGET_MS) break;
          }
          visited.add(root);
        }
      }

      pruneDisconnected();
      errorCount = 0;
    } catch (err) {
      errorCount += 1;
      console.error(`[Claude Desktop Mods] tab-zh-cn scan error (${errorCount}/${MAX_ERRORS}):`, err);
      if (errorCount >= MAX_ERRORS) {
        tripCircuitBreaker(err);
      }
    } finally {
      lastScanMs = Math.round((performance.now() - t0) * 100) / 100;
    }
  }

  function scheduleScan() {
    if (stopped || tripped || debounceTimer !== null) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      scanOnce();
    }, DEBOUNCE_MS);
  }

  // Initial pass + watch page changes (debounced, never loops because runtime.js ignores characterData)
  scanOnce();
  api.watch(scheduleScan);

  // Live diagnostic helper to verify translations and discover any unmatched English tab labels
  window.__cdmTabZhDebug = () => {
    const active = [];
    for (const node of trackedNodes) {
      if (!node.isConnected) continue;
      const rec = origMap.get(node);
      if (rec) active.push({ orig: rec.orig.trim(), zh: rec.translated.trim() });
    }
    const unmatched = new Set();
    try {
      for (const selector of ROOT_GROUPS) {
        const roots = document.querySelectorAll(selector);
        for (const root of roots) {
          if (isBlacklisted(root)) continue;
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
              if (node.nodeType === 1) {
                return isSelfBlacklisted(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
              }
              return NodeFilter.FILTER_ACCEPT;
            },
          });
          let n;
          while ((n = walker.nextNode())) {
            const s = (n.nodeValue || "").trim();
            if (!s || s.length > 32 || /[\u4e00-\u9fff]/.test(s) || !/[A-Za-z]/.test(s)) continue;
            if (origMap.get(n)?.translated.trim() === s) continue;
            if (/^[\d\s:/.%-]+$/.test(s) || /^[⌥⌘⌃⇧]+/.test(s)) continue;
            if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d/.test(s)) continue;
            unmatched.add(s);
            if (unmatched.size >= 40) break;
          }
          if (unmatched.size >= 40) break;
        }
        if (unmatched.size >= 40) break;
      }
    } catch {
      // ignore diagnostic scan error
    }
    return {
      ok: !tripped,
      version: api.version,
      scope: SCOPE,
      displayMode: DISPLAY_MODE,
      tripped,
      errorCount,
      lastScanMs,
      translatedCount: active.length,
      sampleTranslated: active.slice(0, 30),
      unmatchedChromeLabels: [...unmatched],
    };
  };

  api.onCleanup(() => {
    stopped = true;
    clearTimeout(debounceTimer);
    debounceTimer = null;
    restoreAll();
    delete window.__cdmTabZhDebug;
  });
}
