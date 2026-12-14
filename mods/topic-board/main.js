// Topic Board: Bubble-inspired full-page Topic workspace inside Claude Desktop.
// Adds a native-feeling "Topics" entry at the top of the sidebar and opens a
// squarified-treemap / bento Topic space above an unassigned-sessions pool,
// supporting drag-and-drop into, between, and out of Topics with live status sync.
function activate(api) {
  const { sidebar } = api;
  const DEFAULT_LAYOUT = api.settings.defaultLayout ?? "bubble";
  const DEFAULT_APPEARANCE = api.settings.appearance ?? "auto";
  const TOGGLE_SHORTCUT = api.settings.toggleShortcut ?? "Alt+KeyT";
  const CLOSE_ON_OPEN = api.settings.closeOnOpenSession !== false;

  // 9 semantic nature palettes harmonised with Bubble (Herbarium light + Night dark)
  const NATURES = [
    { id: "work",         label: "工作", light: "#B4C3CC", lightHi: "#DCE5EA", dark: "#6B8FA6", darkHi: "#283E4D" },
    { id: "creation",     label: "创作", light: "#DFB899", lightHi: "#F3E1D1", dark: "#C98F6A", darkHi: "#4A3226" },
    { id: "tools",        label: "工具", light: "#A3C4CE", lightHi: "#D6E8EE", dark: "#6FA9BA", darkHi: "#24404A" },
    { id: "exploration",  label: "探索", light: "#A5C9BE", lightHi: "#D5EAE3", dark: "#6BAE9E", darkHi: "#223F38" },
    { id: "learning",     label: "学习", light: "#C5B7D4", lightHi: "#E5DDF0", dark: "#9F8BC0", darkHi: "#352C47" },
    { id: "expression",   label: "表达", light: "#E5C876", lightHi: "#F7E9BF", dark: "#CBA856", darkHi: "#463A1F" },
    { id: "relationship", label: "关系", light: "#E0AFA3", lightHi: "#F5DDD7", dark: "#CB877A", darkHi: "#492D29" },
    { id: "care",         label: "照顾", light: "#BCCB93", lightHi: "#E3EBCD", dark: "#93AD66", darkHi: "#303D23" },
    { id: "mixed",        label: "综合", light: "#DDD6BC", lightHi: "#F1ECE0", dark: "#A8A086", darkHi: "#39362C" },
  ];
  const NATURE_MAP = new Map(NATURES.map((n) => [n.id, n]));

  const STATUS_COLORS = {
    failed: "#EF4444",
    waiting: "#F59E0B",
    running: "#38BDF8",
    background: "#A855F7",
    unread: "#22C55E",
    idle: "#94A3B8",
  };
  const STATUS_LABELS = {
    failed: "出错",
    waiting: "等你",
    running: "运行",
    background: "后台",
    unread: "未读",
    idle: "空闲",
  };

  // ---- Shortcut parser (shares format with Session Status Glow / ShortcutRecorder) ----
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

  // ---- Persistent Board State ----
  const stored = api.storage.get("board") || {};
  const board = {
    topics: Array.isArray(stored.topics) ? stored.topics : [],
    // sessionKey -> topicId
    assignments: stored.assignments && typeof stored.assignments === "object" ? { ...stored.assignments } : {},
    // sessionKey -> last known title (keeps assigned sessions readable even when collapsed in sidebar)
    titles: stored.titles && typeof stored.titles === "object" ? { ...stored.titles } : {},
    layout: stored.layout || DEFAULT_LAYOUT,
    appearance: stored.appearance || DEFAULT_APPEARANCE,
  };

  // ---- Squarified Treemap Layout (pure JS, proportional rectangular containers like Bubble) ----
  function computeTreemap(items, width, height) {
    if (!items.length || width <= 0 || height <= 0) return [];
    const total = items.reduce((s, it) => s + it.value, 0) || 1;
    const area = width * height;
    const sorted = [...items]
      .sort((a, b) => b.value - a.value)
      .map((it) => ({ ...it, area: (it.value / total) * area }));

    const rects = [];
    let x = 0, y = 0, w = width, h = height;

    function worst(row, side) {
      if (!row.length || side <= 0) return Infinity;
      let sum = 0, maxA = 0, minA = Infinity;
      for (const r of row) {
        sum += r.area;
        if (r.area > maxA) maxA = r.area;
        if (r.area < minA) minA = r.area;
      }
      if (minA <= 0 || sum <= 0) return Infinity;
      const s2 = side * side;
      const sum2 = sum * sum;
      return Math.max((s2 * maxA) / sum2, sum2 / (s2 * minA));
    }

    function layoutRow(row) {
      const sum = row.reduce((s, r) => s + r.area, 0);
      if (w >= h) {
        const colW = h > 0 ? sum / h : 0;
        let cy = y;
        for (const r of row) {
          const rh = colW > 0 ? r.area / colW : 0;
          rects.push({ item: r, x, y: cy, w: colW, h: rh });
          cy += rh;
        }
        x += colW;
        w = Math.max(0, w - colW);
      } else {
        const rowH = w > 0 ? sum / w : 0;
        let cx = x;
        for (const r of row) {
          const rw = rowH > 0 ? r.area / rowH : 0;
          rects.push({ item: r, x: cx, y, w: rw, h: rowH });
          cx += rw;
        }
        y += rowH;
        h = Math.max(0, h - rowH);
      }
    }

    let row = [];
    for (const node of sorted) {
      const side = Math.min(w, h);
      if (!row.length) {
        row.push(node);
        continue;
      }
      if (worst([...row, node], side) <= worst(row, side)) {
        row.push(node);
      } else {
        layoutRow(row);
        row = [node];
      }
    }
    if (row.length) layoutRow(row);
    return rects;
  }

  // ---- Styles ----
  api.css(`
    /* Sidebar top entry button (sits cleanly above .dframe-nav-scroll so it never collides with sticky status bar) */
    [data-tb-entry] {
      all: unset; box-sizing: border-box;
      display: flex; align-items: center; gap: 8px; flex-shrink: 0;
      width: calc(100% - 16px); padding: 7px 10px; margin: 4px 8px 6px;
      border-radius: 10px; cursor: pointer;
      font: 500 12.5px/1.2 -apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif;
      color: var(--cds-text-primary, currentColor);
      background: color-mix(in srgb, var(--cds-surface-2, #888) 12%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 11%, transparent);
      transition: background-color 140ms ease, border-color 140ms ease, transform 100ms ease;
    }
    [data-tb-entry]:hover {
      background: color-mix(in srgb, currentColor 9%, transparent);
      border-color: color-mix(in srgb, currentColor 20%, transparent);
    }
    [data-tb-entry][data-open="1"] {
      background: color-mix(in srgb, #7FA3B8 20%, transparent);
      border-color: color-mix(in srgb, #7FA3B8 48%, transparent);
    }
    [data-tb-entry]:active { transform: scale(0.985); }
    [data-tb-entry] .tb-e-ico {
      width: 18px; height: 18px; border-radius: 5px; flex-shrink: 0;
      display: inline-grid; grid-template-columns: 1fr 1fr; gap: 1.5px; padding: 3px;
      background: color-mix(in srgb, #7FA3B8 24%, transparent);
    }
    [data-tb-entry] .tb-e-ico i { border-radius: 1.5px; display: block; }
    [data-tb-entry] .tb-e-meta {
      margin-left: auto; display: inline-flex; align-items: center; gap: 5px;
      font-size: 10.5px; opacity: 0.72;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    [data-tb-entry] .tb-e-kbd {
      padding: 1.5px 4.5px; border-radius: 4px; font-size: 9.5px;
      background: color-mix(in srgb, currentColor 8%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
    }

    /* Full-page Topic Board workspace overlay (leaves sidebar visible on the left!) */
    [data-tb-overlay] {
      position: fixed; top: 0; right: 0; bottom: 0; left: var(--tb-left, 280px);
      z-index: 2147483000;
      display: flex; flex-direction: column;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
      -webkit-app-region: no-drag;
      app-region: no-drag;
      animation: tb-fade-in 170ms cubic-bezier(0.22, 1, 0.36, 1);
      overflow: hidden;
    }
    [data-tb-overlay] button,
    [data-tb-overlay] input,
    [data-tb-overlay] .tb-seg,
    [data-tb-overlay] .tb-btn,
    [data-tb-overlay] .tb-tile,
    [data-tb-overlay] .tb-pool-card {
      -webkit-app-region: no-drag !important;
      app-region: no-drag !important;
    }
    @keyframes tb-fade-in {
      from { opacity: 0; transform: translateY(6px); }
      to   { opacity: 1; transform: translateY(0); }
    }

    /* Herbarium (light paper) & Night (deep slate) themes */
    [data-tb-overlay][data-theme="light"] {
      --tb-bg: #F4F1E6;
      --tb-bg-grad: radial-gradient(ellipse at 12% 0%, rgba(245, 225, 184, 0.38), transparent 50%), #F4F1E6;
      --tb-surface: #FBF9F1;
      --tb-surface-2: #EFECE0;
      --tb-ink: #2E3A32;
      --tb-muted: #666F63;
      --tb-line: rgba(68, 86, 70, 0.14);
      --tb-tile-ink: #27342B;
      --tb-tile-muted: rgba(39, 52, 43, 0.68);
      --tb-tile-stroke: rgba(255, 251, 240, 0.88);
      --tb-chip-bg: rgba(255, 253, 247, 0.72);
      --tb-chip-hover: rgba(255, 253, 247, 0.96);
      --tb-shadow: 0 12px 32px rgba(45, 58, 46, 0.10);
    }
    [data-tb-overlay][data-theme="dark"] {
      --tb-bg: #151C21;
      --tb-bg-grad: radial-gradient(ellipse at 18% 0%, rgba(58, 92, 112, 0.24), transparent 52%), #141A1F;
      --tb-surface: #1C252C;
      --tb-surface-2: #222D35;
      --tb-ink: #EAEFE9;
      --tb-muted: #98A9AE;
      --tb-line: rgba(182, 204, 212, 0.14);
      --tb-tile-ink: #F1F5F2;
      --tb-tile-muted: rgba(235, 243, 239, 0.70);
      --tb-tile-stroke: rgba(255, 255, 255, 0.13);
      --tb-chip-bg: rgba(15, 23, 28, 0.44);
      --tb-chip-hover: rgba(15, 23, 28, 0.72);
      --tb-shadow: 0 16px 40px rgba(0, 0, 0, 0.36);
    }
    [data-tb-overlay] {
      background: var(--tb-bg-grad);
      color: var(--tb-ink);
      border-left: 1px solid var(--tb-line);
    }

    /* Header bar (top padding clears macOS Electron titlebar drag strip so buttons are 100% clickable) */
    .tb-header {
      position: relative; z-index: 5;
      display: flex; align-items: center; gap: 12px; flex-shrink: 0;
      padding: 40px 26px 14px;
      border-bottom: 1px solid var(--tb-line);
      background: color-mix(in srgb, var(--tb-surface) 82%, transparent);
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      -webkit-app-region: no-drag;
      app-region: no-drag;
    }
    .tb-header::before {
      /* Thin top drag handle so the user can still drag the Claude window from the very top edge */
      content: "";
      position: absolute; top: 0; left: 0; right: 0; height: 28px;
      -webkit-app-region: drag;
      app-region: drag;
      pointer-events: none;
    }
    .tb-brand { display: flex; align-items: center; gap: 10px; }
    .tb-brand-mark {
      width: 28px; height: 28px; border-radius: 8px;
      display: grid; grid-template-columns: 1fr 1fr; gap: 2.5px; padding: 5px;
      background: color-mix(in srgb, var(--tb-ink) 8%, transparent);
      border: 1px solid var(--tb-line);
    }
    .tb-brand-mark i { border-radius: 2px; display: block; }
    .tb-title { font-size: 16px; font-weight: 650; letter-spacing: -0.015em; }
    .tb-subtitle { font-size: 12px; color: var(--tb-muted); margin-top: 1px; }
    .tb-actions {
      margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      position: relative; z-index: 6;
    }

    .tb-seg {
      display: inline-flex; padding: 3px; border-radius: 9px;
      background: var(--tb-surface-2); border: 1px solid var(--tb-line);
      user-select: none;
    }
    .tb-seg button {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      padding: 5px 11px; min-height: 26px; border-radius: 6.5px;
      font-size: 12px; font-weight: 500; color: var(--tb-muted);
      transition: background-color 120ms ease, color 120ms ease;
    }
    .tb-seg button:hover { color: var(--tb-ink); }
    .tb-seg button[data-active="1"] {
      background: var(--tb-surface); color: var(--tb-ink);
      box-shadow: 0 1px 3px rgba(0,0,0,0.12);
    }
    .tb-btn {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      padding: 6px 13px; min-height: 30px; border-radius: 8px;
      font-size: 12px; font-weight: 550; user-select: none;
      color: var(--tb-ink); background: var(--tb-surface);
      border: 1px solid var(--tb-line);
      transition: background-color 120ms ease, transform 90ms ease, border-color 120ms ease;
    }
    .tb-btn:hover { background: var(--tb-surface-2); }
    .tb-btn:active { transform: scale(0.97); }
    .tb-btn.primary {
      background: var(--tb-ink); color: var(--tb-bg); border-color: transparent;
    }
    .tb-btn.primary:hover { opacity: 0.9; background: var(--tb-ink); }

    /* Scrollable workspace body */
    .tb-body {
      flex: 1; min-height: 0; overflow-y: auto;
      padding: 20px 26px 32px;
      display: flex; flex-direction: column; gap: 22px;
    }
    .tb-section-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      margin-bottom: 10px;
    }
    .tb-section-title {
      font-size: 12.5px; font-weight: 600; color: var(--tb-muted);
      letter-spacing: 0.01em; display: flex; align-items: center; gap: 8px;
    }
    .tb-section-count {
      font: 500 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
      padding: 2px 6px; border-radius: 999px;
      background: var(--tb-surface-2); color: var(--tb-muted);
    }

    /* Upper area: Bubble Treemap or Bento Grid */
    .tb-canvas-frame {
      position: relative;
      width: 100%;
      border-radius: 16px;
      padding: 8px;
      background: color-mix(in srgb, var(--tb-surface) 65%, transparent);
      border: 1px solid var(--tb-line);
      box-shadow: var(--tb-shadow);
    }
    .tb-treemap {
      position: relative;
      width: 100%;
      height: var(--tb-map-h, 430px);
    }
    .tb-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: 10px;
    }

    /* Individual Topic Tile (Bubble aesthetic: soft gradient surface, crisp light hairline, smooth lift) */
    .tb-tile {
      position: relative;
      border-radius: 13px;
      padding: 12px 13px 11px;
      display: flex; flex-direction: column; gap: 8px;
      overflow: hidden;
      background: linear-gradient(148deg, var(--tile-hi) 0%, var(--tile-base) 100%);
      border: 1px solid var(--tb-tile-stroke);
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.22);
      transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
                  box-shadow 180ms ease, border-color 140ms ease, left 360ms cubic-bezier(0.22, 1, 0.36, 1),
                  top 360ms cubic-bezier(0.22, 1, 0.36, 1), width 360ms cubic-bezier(0.22, 1, 0.36, 1),
                  height 360ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .tb-treemap .tb-tile {
      position: absolute;
    }
    .tb-grid .tb-tile {
      min-height: 180px;
    }
    .tb-tile::before {
      content: ""; position: absolute; inset: 0; pointer-events: none;
      background: radial-gradient(ellipse at 12% 0%, rgba(255, 250, 232, 0.24), transparent 55%);
    }
    .tb-tile[data-drop-over="1"] {
      transform: scale(1.012);
      border-color: var(--tb-ink);
      box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--tb-ink) 55%, transparent),
                  0 14px 32px rgba(0,0,0,0.22);
      z-index: 6;
    }

    .tb-tile-head {
      display: flex; align-items: flex-start; gap: 8px; position: relative; z-index: 1;
    }
    .tb-tile-name {
      font-size: 14px; font-weight: 650; color: var(--tb-tile-ink);
      letter-spacing: -0.01em; line-height: 1.25;
      word-break: break-word;
    }
    .tb-tile-note {
      font-size: 11.5px; color: var(--tb-tile-muted); line-height: 1.35;
      margin-top: 2px;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
    }
    .tb-tile-share {
      margin-left: auto; flex-shrink: 0;
      font: 550 10.5px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--tb-tile-muted);
      padding: 3px 6px; border-radius: 6px;
      background: var(--tb-chip-bg);
    }
    .tb-tile-tools {
      position: absolute; top: 8px; right: 8px; z-index: 4;
      display: inline-flex; align-items: center; gap: 3px;
      padding: 2px; border-radius: 8px;
      background: color-mix(in srgb, var(--tb-surface) 92%, transparent);
      border: 1px solid var(--tb-line);
      box-shadow: 0 4px 12px rgba(0,0,0,0.14);
      opacity: 0; pointer-events: none; transition: opacity 130ms ease;
    }
    .tb-tile:hover .tb-tile-tools, .tb-tile:focus-within .tb-tile-tools {
      opacity: 1; pointer-events: auto;
    }
    .tb-tile-tools button {
      all: unset; cursor: pointer;
      width: 22px; height: 22px; border-radius: 6px;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 11.5px; color: var(--tb-ink);
    }
    .tb-tile-tools button:hover { background: var(--tb-surface-2); }
    .tb-tile-tools button.danger:hover { background: rgba(239,68,68,0.18); color: #EF4444; }

    .tb-tile-badges {
      display: flex; flex-wrap: wrap; gap: 4px; position: relative; z-index: 1;
    }
    .tb-mini-badge {
      display: inline-flex; align-items: center; gap: 3.5px;
      padding: 2px 6px; border-radius: 999px;
      font-size: 10px; font-weight: 600;
      background: var(--tb-chip-bg); color: var(--tb-tile-ink);
    }
    .tb-mini-badge i { width: 5.5px; height: 5.5px; border-radius: 50%; display: block; }

    .tb-tile-list {
      flex: 1; min-height: 0; overflow-y: auto;
      display: flex; flex-direction: column; gap: 4px;
      position: relative; z-index: 1;
      padding-right: 2px;
    }
    .tb-empty-drop {
      flex: 1; min-height: 44px;
      display: flex; align-items: center; justify-content: center;
      border-radius: 9px; border: 1px dashed color-mix(in srgb, var(--tb-tile-ink) 22%, transparent);
      font-size: 11.5px; color: var(--tb-tile-muted); text-align: center; padding: 8px;
    }

    /* Draggable Session Chip inside a Topic Tile */
    .tb-sess {
      display: flex; align-items: center; gap: 7px;
      padding: 5.5px 8px; border-radius: 8px;
      background: var(--tb-chip-bg);
      color: var(--tb-tile-ink);
      cursor: grab; user-select: none;
      font-size: 12px; line-height: 1.25;
      border: 1px solid transparent;
      transition: background-color 120ms ease, transform 100ms ease, border-color 120ms ease;
    }
    .tb-sess:hover {
      background: var(--tb-chip-hover);
      border-color: color-mix(in srgb, var(--tb-tile-ink) 14%, transparent);
    }
    .tb-sess:active { cursor: grabbing; }
    .tb-sess[data-dragging="1"] { opacity: 0.42; transform: scale(0.98); }
    .tb-sess[data-missing="1"] { opacity: 0.55; }
    .tb-sess-dot {
      width: 6.5px; height: 6.5px; border-radius: 50%; flex-shrink: 0;
    }
    .tb-sess-title {
      flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      font-weight: 450;
    }
    .tb-sess-rm {
      all: unset; cursor: pointer; flex-shrink: 0;
      width: 18px; height: 18px; border-radius: 5px;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 12px; opacity: 0; color: var(--tb-tile-muted);
      transition: opacity 110ms ease, background-color 110ms ease;
    }
    .tb-sess:hover .tb-sess-rm { opacity: 0.85; }
    .tb-sess-rm:hover { opacity: 1 !important; background: color-mix(in srgb, currentColor 14%, transparent); }

    /* Empty Topics onboarding state */
    .tb-zero {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      text-align: center; gap: 10px;
      padding: 46px 24px; border-radius: 14px;
      border: 1px dashed var(--tb-line);
      background: color-mix(in srgb, var(--tb-surface) 60%, transparent);
    }
    .tb-zero h3 { font-size: 15px; font-weight: 650; }
    .tb-zero p { font-size: 12.5px; color: var(--tb-muted); max-width: 440px; line-height: 1.5; }
    .tb-zero-btns { display: flex; gap: 8px; margin-top: 4px; flex-wrap: wrap; justify-content: center; }

    /* Lower area: Unassigned Sessions Pool (also a drop target to remove from Topics!) */
    .tb-pool-wrap {
      border-radius: 16px;
      padding: 14px 16px 16px;
      background: color-mix(in srgb, var(--tb-surface) 72%, transparent);
      border: 1px solid var(--tb-line);
      transition: border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
    }
    .tb-pool-wrap[data-drop-over="1"] {
      border-color: var(--tb-ink);
      background: color-mix(in srgb, var(--tb-surface-2) 90%, transparent);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--tb-ink) 35%, transparent);
    }
    .tb-pool-controls {
      display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    }
    .tb-search {
      width: 210px; padding: 5px 10px; border-radius: 8px;
      font: 12px/1.3 inherit; color: var(--tb-ink);
      background: var(--tb-surface-2); border: 1px solid var(--tb-line);
      outline: none;
    }
    .tb-search:focus { border-color: var(--tb-ink); }
    .tb-pool-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
      gap: 8px;
    }
    .tb-pool-card {
      display: flex; align-items: center; gap: 8px;
      padding: 8px 10px; border-radius: 10px;
      background: var(--tb-surface);
      border: 1px solid var(--tb-line);
      cursor: grab; user-select: none;
      transition: transform 110ms ease, border-color 120ms ease, background-color 120ms ease, box-shadow 120ms ease;
    }
    .tb-pool-card:hover {
      transform: translateY(-1px);
      border-color: color-mix(in srgb, var(--tb-ink) 26%, transparent);
      box-shadow: 0 6px 16px rgba(0,0,0,0.08);
    }
    .tb-pool-card:active { cursor: grabbing; }
    .tb-pool-card[data-dragging="1"] { opacity: 0.4; }
    .tb-pool-card .tb-pc-main { flex: 1; min-width: 0; }
    .tb-pool-card .tb-pc-title {
      font-size: 12.5px; font-weight: 500; color: var(--tb-ink);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .tb-pool-card .tb-pc-sub {
      font-size: 10.5px; color: var(--tb-muted); margin-top: 1.5px;
      display: flex; align-items: center; gap: 6px;
    }
    .tb-pc-assign {
      all: unset; cursor: pointer; flex-shrink: 0;
      width: 22px; height: 22px; border-radius: 6px;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 13px; color: var(--tb-muted);
      background: var(--tb-surface-2); opacity: 0;
      transition: opacity 120ms ease, background-color 120ms ease;
    }
    .tb-pool-card:hover .tb-pc-assign { opacity: 1; }
    .tb-pc-assign:hover { color: var(--tb-ink); background: color-mix(in srgb, var(--tb-ink) 12%, transparent); }

    /* Quick-assign popover & Create/Edit Topic Modal */
    .tb-modal-shade {
      position: fixed; inset: 0; z-index: 2147483100;
      background: rgba(0, 0, 0, 0.36);
      backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
      display: flex; align-items: center; justify-content: center; padding: 20px;
    }
    .tb-modal {
      width: 390px; max-width: 100%; border-radius: 16px;
      padding: 18px 20px;
      background: var(--tb-surface); color: var(--tb-ink);
      border: 1px solid var(--tb-line);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.38);
      display: flex; flex-direction: column; gap: 13px;
    }
    .tb-modal h3 { font-size: 15px; font-weight: 650; }
    .tb-field label { display: block; font-size: 11.5px; font-weight: 550; color: var(--tb-muted); margin-bottom: 5px; }
    .tb-field input[type="text"] {
      width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 9px;
      font: 13px/1.3 inherit; color: var(--tb-ink);
      background: var(--tb-surface-2); border: 1px solid var(--tb-line); outline: none;
    }
    .tb-field input[type="text"]:focus { border-color: var(--tb-ink); }
    .tb-nature-grid {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
    }
    .tb-nature-opt {
      all: unset; box-sizing: border-box; cursor: pointer;
      display: flex; align-items: center; gap: 7px;
      padding: 6px 8px; border-radius: 8px;
      font-size: 12px; color: var(--tb-ink);
      background: var(--tb-surface-2); border: 1.5px solid transparent;
    }
    .tb-nature-opt[data-selected="1"] {
      border-color: var(--tb-ink);
      background: color-mix(in srgb, var(--opt-color) 28%, var(--tb-surface));
    }
    .tb-nature-opt i { width: 13px; height: 13px; border-radius: 4px; background: var(--opt-color); flex-shrink: 0; }
    .tb-modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }

    .tb-assign-menu {
      position: fixed; z-index: 2147483200; min-width: 170px; max-width: 240px;
      padding: 5px; border-radius: 10px;
      background: var(--tb-surface); color: var(--tb-ink);
      border: 1px solid var(--tb-line);
      box-shadow: 0 12px 32px rgba(0,0,0,0.28);
      display: flex; flex-direction: column; gap: 2px;
    }
    .tb-assign-menu button {
      all: unset; cursor: pointer; display: flex; align-items: center; gap: 7px;
      padding: 6px 8px; border-radius: 7px; font-size: 12px; color: var(--tb-ink);
    }
    .tb-assign-menu button:hover { background: var(--tb-surface-2); }
    .tb-assign-menu button i { width: 9px; height: 9px; border-radius: 3px; flex-shrink: 0; }
  `);

  // ---- Helpers ----
  let isOpen = false;
  let overlayEl = null;
  let entryEl = null;
  let modalEl = null;
  let assignMenuEl = null;
  let searchQuery = "";
  let poolFilter = "all"; // "all" | "active"
  let draggingKey = null;
  let isPointerDown = false;
  let pointerInHeader = false;
  let openedHref = "";
  let openedSelectedKey = "";
  let boardRev = 0;
  let lastRenderSig = "";

  function currentSelectedRowKey() {
    for (const row of sidebar.rows()) {
      const target = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
      if (target.hasAttribute("data-selected")) return row.getAttribute("data-row-key") || "";
    }
    return "";
  }

  function persist() {
    boardRev += 1;
    api.storage.set("board", board);
  }

  function cleanRowTitle(row) {
    const raw = row.querySelector("[data-row-main-button]")?.textContent?.trim() || "";
    return raw.replace(/\s*(Running|Awaiting input|Unread response|Waiting)\b.*$/i, "").replace(/[-]/g, "").trim();
  }

  function detectDarkMode() {
    if (board.appearance === "herbarium") return false;
    if (board.appearance === "night") return true;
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
    return w > 120 && w < 520 ? w : 0;
  }

  function collectLiveSessions() {
    const list = [];
    const byKey = new Map();
    for (const row of sidebar.rows()) {
      const key = row.getAttribute("data-row-key") || "";
      if (!key) continue;
      const title = cleanRowTitle(row) || board.titles[key] || "未命名会话";
      const state = sidebar.rowState(row);
      const section = row.closest("[data-group-section]");
      const folder = section ? sidebar.label(section) : "";
      const item = { key, title, state, folder, row };
      list.push(item);
      byKey.set(key, item);
      if (title && board.titles[key] !== title) board.titles[key] = title;
    }
    return { list, byKey };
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
    if (CLOSE_ON_OPEN) closeBoard();
  }

  function assignSession(sessionKey, topicId) {
    if (!sessionKey) return;
    if (!topicId) {
      delete board.assignments[sessionKey];
    } else {
      board.assignments[sessionKey] = topicId;
    }
    persist();
    renderBoard();
    updateEntry();
  }

  function createTopic({ name, note, nature, weight }) {
    const id = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    board.topics.push({
      id,
      name: name.trim(),
      note: (note || "").trim(),
      nature: NATURE_MAP.has(nature) ? nature : "work",
      weight: Math.max(1, Math.min(10, Number(weight) || 3)),
      createdAt: Date.now(),
    });
    persist();
    renderBoard();
    updateEntry();
    return id;
  }

  function updateTopic(id, patch) {
    const t = board.topics.find((item) => item.id === id);
    if (!t) return;
    if (typeof patch.name === "string" && patch.name.trim()) t.name = patch.name.trim();
    if (typeof patch.note === "string") t.note = patch.note.trim();
    if (patch.nature && NATURE_MAP.has(patch.nature)) t.nature = patch.nature;
    if (patch.weight !== undefined) t.weight = Math.max(1, Math.min(10, Number(patch.weight) || 3));
    persist();
    renderBoard();
    updateEntry();
  }

  function deleteTopic(id) {
    board.topics = board.topics.filter((t) => t.id !== id);
    for (const [k, v] of Object.entries(board.assignments)) {
      if (v === id) delete board.assignments[k];
    }
    persist();
    renderBoard();
    updateEntry();
  }

  function seedStarterTopics() {
    if (board.topics.length) return;
    const starters = [
      { name: "核心工作", note: "日常交付、排期与线上跟进", nature: "work", weight: 5 },
      { name: "产品与创作", note: "正在打磨的独立项目与内容", nature: "creation", weight: 4 },
      { name: "工具与效率", note: "自动化脚本、工作流与环境改造", nature: "tools", weight: 3 },
      { name: "研究与探索", note: "调研、阅读笔记与新方向试水", nature: "exploration", weight: 3 },
    ];
    for (const s of starters) createTopic(s);
  }

  // ---- Modal for Create / Edit Topic ----
  function closeModal() {
    modalEl?.remove();
    modalEl = null;
  }

  function openTopicModal(existing = null) {
    closeModal();
    closeAssignMenu();
    const isEdit = Boolean(existing);
    let selectedNature = existing?.nature || "work";
    let weight = existing?.weight || 3;

    modalEl = document.createElement("div");
    modalEl.className = "tb-modal-shade";
    modalEl.addEventListener("mousedown", (e) => { if (e.target === modalEl) closeModal(); });

    const card = document.createElement("div");
    card.className = "tb-modal";
    card.innerHTML = `
      <h3>${isEdit ? "编辑 Topic" : "新建 Topic"}</h3>
      <div class="tb-field">
        <label>名称</label>
        <input type="text" data-tb-name placeholder="例如：核心交付、Pocket、小火炉…" maxlength="40">
      </div>
      <div class="tb-field">
        <label>一句话焦点（可选）</label>
        <input type="text" data-tb-note placeholder="当前最关注的目标或阶段" maxlength="80">
      </div>
      <div class="tb-field">
        <label>性质配色（Bubble 色系）</label>
        <div class="tb-nature-grid" data-tb-natures></div>
      </div>
      <div class="tb-field">
        <label>关注权重（决定 Bubble 面积）：<span data-tb-wval>${weight}</span></label>
        <input type="range" min="1" max="10" value="${weight}" data-tb-weight style="width:100%;">
      </div>
      <div class="tb-modal-foot">
        <button type="button" class="tb-btn" data-tb-cancel>取消</button>
        <button type="button" class="tb-btn primary" data-tb-save>${isEdit ? "保存修改" : "创建 Topic"}</button>
      </div>
    `;

    const nameInput = card.querySelector("[data-tb-name]");
    const noteInput = card.querySelector("[data-tb-note]");
    const natureGrid = card.querySelector("[data-tb-natures]");
    const weightInput = card.querySelector("[data-tb-weight]");
    const weightVal = card.querySelector("[data-tb-wval]");
    nameInput.value = existing?.name || "";
    noteInput.value = existing?.note || "";

    const dark = detectDarkMode();
    function renderNatures() {
      natureGrid.innerHTML = "";
      for (const n of NATURES) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "tb-nature-opt";
        btn.style.setProperty("--opt-color", dark ? n.dark : n.light);
        btn.setAttribute("data-selected", n.id === selectedNature ? "1" : "0");
        const swatch = document.createElement("i");
        btn.appendChild(swatch);
        btn.append(n.label);
        btn.addEventListener("click", () => {
          selectedNature = n.id;
          renderNatures();
        });
        natureGrid.appendChild(btn);
      }
    }
    renderNatures();

    weightInput.addEventListener("input", () => {
      weight = Number(weightInput.value) || 3;
      weightVal.textContent = String(weight);
    });

    function submit() {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.focus();
        return;
      }
      if (isEdit) updateTopic(existing.id, { name, note: noteInput.value, nature: selectedNature, weight });
      else createTopic({ name, note: noteInput.value, nature: selectedNature, weight });
      closeModal();
    }

    card.querySelector("[data-tb-cancel]").addEventListener("click", closeModal);
    card.querySelector("[data-tb-save]").addEventListener("click", submit);
    card.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") closeModal();
      if (e.key === "Enter" && !e.isComposing) submit();
    });

    modalEl.appendChild(card);
    (overlayEl || document.body).appendChild(modalEl);
    nameInput.focus();
    nameInput.select();
  }

  // ---- Quick-assign popover for unassigned cards ----
  function closeAssignMenu() {
    assignMenuEl?.remove();
    assignMenuEl = null;
    document.removeEventListener("mousedown", onOutsideAssign, true);
  }
  function onOutsideAssign(e) {
    if (assignMenuEl && !assignMenuEl.contains(e.target)) closeAssignMenu();
  }
  function openAssignMenu(sessionKey, anchorEl) {
    closeAssignMenu();
    if (!board.topics.length) {
      openTopicModal();
      return;
    }
    assignMenuEl = document.createElement("div");
    assignMenuEl.className = "tb-assign-menu";
    const dark = detectDarkMode();
    for (const t of board.topics) {
      const n = NATURE_MAP.get(t.nature) || NATURES[0];
      const btn = document.createElement("button");
      btn.type = "button";
      const dot = document.createElement("i");
      dot.style.background = dark ? n.dark : n.light;
      btn.appendChild(dot);
      btn.append(t.name);
      btn.addEventListener("click", () => {
        assignSession(sessionKey, t.id);
        closeAssignMenu();
      });
      assignMenuEl.appendChild(btn);
    }
    (overlayEl || document.body).appendChild(assignMenuEl);
    const rect = anchorEl.getBoundingClientRect();
    assignMenuEl.style.left = `${Math.min(rect.left, window.innerWidth - 200)}px`;
    assignMenuEl.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - assignMenuEl.offsetHeight - 10)}px`;
    document.addEventListener("mousedown", onOutsideAssign, true);
  }

  // ---- Render Full-Page Topic Board ----
  function renderBoard(force = true) {
    if (!isOpen || !overlayEl) return;
    if (draggingKey) return; // Don't clobber DOM mid-drag

    const dark = detectDarkMode();
    const sbW = sidebarWidthPx();
    const { list: liveSessions, byKey } = collectLiveSessions();
    const sig = [
      boardRev,
      dark ? "d" : "l",
      sbW,
      window.innerWidth,
      window.innerHeight,
      board.layout,
      board.appearance,
      poolFilter,
      searchQuery,
      liveSessions.map((s) => `${s.key}:${s.state}:${s.title}`).join("|"),
    ].join("§");
    if (!force && sig === lastRenderSig) return;
    lastRenderSig = sig;

    overlayEl.setAttribute("data-theme", dark ? "dark" : "light");
    overlayEl.style.setProperty("--tb-left", `${sbW}px`);
    const validTopicIds = new Set(board.topics.map((t) => t.id));
    // Build topic -> session items map
    const topicSessions = new Map(board.topics.map((t) => [t.id, []]));
    for (const [sKey, tId] of Object.entries(board.assignments)) {
      if (!validTopicIds.has(tId)) continue;
      const live = byKey.get(sKey);
      if (live) {
        topicSessions.get(tId).push({ ...live, missing: false });
      } else {
        topicSessions.get(tId).push({
          key: sKey,
          title: board.titles[sKey] || sKey.replace(/^code:/, ""),
          state: "idle",
          folder: "",
          missing: true,
        });
      }
    }

    // Sort sessions inside each topic by urgency: failed -> waiting -> running -> background -> unread -> idle
    const stateRank = { failed: 0, waiting: 1, running: 2, background: 3, unread: 4, idle: 5 };
    for (const arr of topicSessions.values()) {
      arr.sort((a, b) => (stateRank[a.state] ?? 9) - (stateRank[b.state] ?? 9));
    }

    const unassignedAll = liveSessions.filter((s) => !validTopicIds.has(board.assignments[s.key]));
    const activeTotal = liveSessions.filter((s) => s.state !== "idle").length;

    const q = searchQuery.trim().toLowerCase();
    const unassignedFiltered = unassignedAll.filter((s) => {
      if (poolFilter === "active" && s.state === "idle") return false;
      if (q && !s.title.toLowerCase().includes(q) && !s.folder.toLowerCase().includes(q)) return false;
      return true;
    });

    // Save focus state if typing in search box
    const activeSearch = document.activeElement?.matches?.(".tb-search");
    const selStart = activeSearch ? document.activeElement.selectionStart : null;

    overlayEl.innerHTML = "";

    // 1. Header
    const header = document.createElement("div");
    header.className = "tb-header";
    header.innerHTML = `
      <div class="tb-brand">
        <span class="tb-brand-mark" aria-hidden="true">
          <i style="background:#7FA3B8"></i><i style="background:#DFB899"></i>
          <i style="background:#A5C9BE"></i><i style="background:#C5B7D4"></i>
        </span>
        <div>
          <div class="tb-title">Topics · 关注空间</div>
          <div class="tb-subtitle">${board.topics.length} 个 Topic · ${activeTotal} 条活跃 · ${unassignedAll.length} 条未归类</div>
        </div>
      </div>
      <div class="tb-actions">
        <div class="tb-seg" data-tb-layout-seg>
          <button type="button" data-val="bubble" data-active="${board.layout === "bubble" ? "1" : "0"}">Bubble 面积</button>
          <button type="button" data-val="grid" data-active="${board.layout === "grid" ? "1" : "0"}">规整网格</button>
        </div>
        <div class="tb-seg" data-tb-theme-seg>
          <button type="button" data-val="auto" data-active="${board.appearance === "auto" ? "1" : "0"}">自动</button>
          <button type="button" data-val="herbarium" data-active="${board.appearance === "herbarium" ? "1" : "0"}">纸面</button>
          <button type="button" data-val="night" data-active="${board.appearance === "night" ? "1" : "0"}">静夜</button>
        </div>
        <button type="button" class="tb-btn primary" data-tb-new>+ 新建 Topic</button>
        <button type="button" class="tb-btn" data-tb-close title="关闭面板（也可直接点击左侧任意会话切回）">关闭</button>
      </div>
    `;
    header.addEventListener("pointerenter", () => { pointerInHeader = true; });
    header.addEventListener("pointerleave", () => { pointerInHeader = false; });
    header.querySelectorAll("[data-tb-layout-seg] button").forEach((b) => {
      b.addEventListener("click", () => { board.layout = b.dataset.val; persist(); renderBoard(); });
    });
    header.querySelectorAll("[data-tb-theme-seg] button").forEach((b) => {
      b.addEventListener("click", () => { board.appearance = b.dataset.val; persist(); renderBoard(); });
    });
    header.querySelector("[data-tb-new]").addEventListener("click", () => openTopicModal());
    header.querySelector("[data-tb-close]").addEventListener("click", closeBoard);
    overlayEl.appendChild(header);

    // 2. Scrollable Body
    const body = document.createElement("div");
    body.className = "tb-body";

    // ---- Upper Section: Topics Bubble Area ----
    const topSec = document.createElement("section");
    const topHead = document.createElement("div");
    topHead.className = "tb-section-head";
    topHead.innerHTML = `
      <div class="tb-section-title">
        <span>正在关注的 Topics</span>
        <span class="tb-section-count">${board.topics.length}</span>
      </div>
      <div style="font-size:11.5px; color:var(--tb-muted);">拖入下方会话即可归类 · 拖回下方移出 · 悬停右上角调整权重或编辑</div>
    `;
    topSec.appendChild(topHead);

    if (!board.topics.length) {
      const zero = document.createElement("div");
      zero.className = "tb-zero";
      zero.innerHTML = `
        <h3>还没有建立任何 Topic</h3>
        <p>像文件夹一样建几个你正在持续推进的主题（例如核心交付、独立产品、工具研究），然后把下方的会话拖进去，就能一眼看清注意力分布与活跃进展。</p>
        <div class="tb-zero-btns">
          <button type="button" class="tb-btn primary" data-tb-zero-new>+ 手动新建第一个 Topic</button>
          <button type="button" class="tb-btn" data-tb-zero-seed>先用 4 个默认方向起手</button>
        </div>
      `;
      zero.querySelector("[data-tb-zero-new]").addEventListener("click", () => openTopicModal());
      zero.querySelector("[data-tb-zero-seed]").addEventListener("click", seedStarterTopics);
      topSec.appendChild(zero);
    } else {
      const frame = document.createElement("div");
      frame.className = "tb-canvas-frame";

      const container = document.createElement("div");
      container.className = board.layout === "bubble" ? "tb-treemap" : "tb-grid";

      const weighted = board.topics.map((t) => {
        const items = topicSessions.get(t.id) || [];
        // Effective area blends user's attention weight + live session count smoothly
        const val = Math.max(1.5, (Number(t.weight) || 3) + items.length * 0.75);
        return { topic: t, items, value: val };
      });
      const sumVal = weighted.reduce((s, w) => s + w.value, 0) || 1;

      function buildTile(entry, rectStyle = null) {
        const { topic, items, value } = entry;
        const nature = NATURE_MAP.get(topic.nature) || NATURES[0];
        const tile = document.createElement("div");
        tile.className = "tb-tile";
        tile.setAttribute("data-tb-topic", topic.id);
        tile.style.setProperty("--tile-base", dark ? nature.darkHi : nature.light);
        tile.style.setProperty("--tile-hi", dark ? `color-mix(in srgb, ${nature.dark} 34%, ${nature.darkHi})` : nature.lightHi);

        if (rectStyle) {
          const gap = 8;
          tile.style.left = `${rectStyle.x + gap / 2}px`;
          tile.style.top = `${rectStyle.y + gap / 2}px`;
          tile.style.width = `${Math.max(0, rectStyle.w - gap)}px`;
          tile.style.height = `${Math.max(0, rectStyle.h - gap)}px`;
        }

        const pct = Math.round((value / sumVal) * 100);
        const head = document.createElement("div");
        head.className = "tb-tile-head";
        const titleBox = document.createElement("div");
        titleBox.style.minWidth = "0";
        const nameEl = document.createElement("div");
        nameEl.className = "tb-tile-name";
        nameEl.textContent = topic.name;
        titleBox.appendChild(nameEl);
        if (topic.note) {
          const noteEl = document.createElement("div");
          noteEl.className = "tb-tile-note";
          noteEl.textContent = topic.note;
          titleBox.appendChild(noteEl);
        }
        head.appendChild(titleBox);

        const share = document.createElement("span");
        share.className = "tb-tile-share";
        share.textContent = `${pct}% · ${items.length}`;
        head.appendChild(share);
        tile.appendChild(head);

        // Hover action toolbar (weight -/+, edit, delete)
        const tools = document.createElement("div");
        tools.className = "tb-tile-tools";
        const decBtn = document.createElement("button");
        decBtn.type = "button"; decBtn.textContent = "−"; decBtn.title = "缩小关注面积";
        decBtn.addEventListener("click", (e) => { e.stopPropagation(); updateTopic(topic.id, { weight: Math.max(1, (topic.weight || 3) - 1) }); });
        const incBtn = document.createElement("button");
        incBtn.type = "button"; incBtn.textContent = "+"; incBtn.title = "放大关注面积";
        incBtn.addEventListener("click", (e) => { e.stopPropagation(); updateTopic(topic.id, { weight: Math.min(10, (topic.weight || 3) + 1) }); });
        const editBtn = document.createElement("button");
        editBtn.type = "button"; editBtn.textContent = "✎"; editBtn.title = "编辑 Topic";
        editBtn.addEventListener("click", (e) => { e.stopPropagation(); openTopicModal(topic); });
        const delBtn = document.createElement("button");
        delBtn.type = "button"; delBtn.className = "danger"; delBtn.textContent = "×"; delBtn.title = "删除 Topic（会话移回下方）";
        delBtn.addEventListener("click", (e) => { e.stopPropagation(); deleteTopic(topic.id); });
        tools.append(decBtn, incBtn, editBtn, delBtn);
        tile.appendChild(tools);

        // Status summary mini-badges inside this Topic
        const stCounts = { failed: 0, waiting: 0, running: 0, background: 0, unread: 0 };
        for (const s of items) if (s.state in stCounts) stCounts[s.state] += 1;
        const activeBadges = Object.entries(stCounts).filter(([, c]) => c > 0);
        if (activeBadges.length) {
          const bRow = document.createElement("div");
          bRow.className = "tb-tile-badges";
          for (const [st, cnt] of activeBadges) {
            const b = document.createElement("span");
            b.className = "tb-mini-badge";
            const dot = document.createElement("i");
            dot.style.background = STATUS_COLORS[st];
            b.appendChild(dot);
            b.append(`${cnt} ${STATUS_LABELS[st]}`);
            bRow.appendChild(b);
          }
          tile.appendChild(bRow);
        }

        // Sessions list inside Topic
        const listEl = document.createElement("div");
        listEl.className = "tb-tile-list";
        if (!items.length) {
          const empty = document.createElement("div");
          empty.className = "tb-empty-drop";
          empty.textContent = "把下方会话拖到这里";
          listEl.appendChild(empty);
        } else {
          for (const s of items) {
            const rowEl = document.createElement("div");
            rowEl.className = "tb-sess";
            rowEl.draggable = true;
            rowEl.setAttribute("data-tb-session", s.key);
            if (s.missing) rowEl.setAttribute("data-missing", "1");

            const dot = document.createElement("span");
            dot.className = "tb-sess-dot";
            dot.style.background = STATUS_COLORS[s.state] || STATUS_COLORS.idle;
            const titleEl = document.createElement("span");
            titleEl.className = "tb-sess-title";
            titleEl.textContent = s.title;
            titleEl.title = s.title;
            const rmBtn = document.createElement("button");
            rmBtn.type = "button";
            rmBtn.className = "tb-sess-rm";
            rmBtn.textContent = "×";
            rmBtn.title = "移出此 Topic";
            rmBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              assignSession(s.key, null);
            });

            rowEl.append(dot, titleEl, rmBtn);
            rowEl.addEventListener("click", () => { if (!s.missing) jumpToSession(s.key); });
            rowEl.addEventListener("dragstart", (e) => {
              draggingKey = s.key;
              rowEl.setAttribute("data-dragging", "1");
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", s.key);
            });
            rowEl.addEventListener("dragend", () => {
              draggingKey = null;
              rowEl.removeAttribute("data-dragging");
              overlayEl?.querySelectorAll("[data-drop-over]").forEach((el) => el.removeAttribute("data-drop-over"));
            });
            listEl.appendChild(rowEl);
          }
        }
        tile.appendChild(listEl);

        // Drop target handlers (move session into this Topic)
        tile.addEventListener("dragover", (e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          tile.setAttribute("data-drop-over", "1");
        });
        tile.addEventListener("dragleave", (e) => {
          if (!tile.contains(e.relatedTarget)) tile.removeAttribute("data-drop-over");
        });
        tile.addEventListener("drop", (e) => {
          e.preventDefault();
          tile.removeAttribute("data-drop-over");
          const key = e.dataTransfer.getData("text/plain") || draggingKey;
          draggingKey = null;
          if (key) assignSession(key, topic.id);
        });

        return tile;
      }

      if (board.layout === "bubble") {
        // Compute responsive width/height for treemap
        const availW = Math.max(480, window.innerWidth - sidebarWidthPx() - 72);
        const mapH = Math.max(360, Math.min(540, Math.round(window.innerHeight * 0.48)));
        container.style.setProperty("--tb-map-h", `${mapH}px`);
        const rects = computeTreemap(weighted, availW, mapH);
        for (const r of rects) {
          container.appendChild(buildTile(r.item, r));
        }
      } else {
        for (const entry of weighted) {
          container.appendChild(buildTile(entry, null));
        }
      }

      frame.appendChild(container);
      topSec.appendChild(frame);
    }
    body.appendChild(topSec);

    // ---- Lower Section: Unassigned Sessions Pool ----
    const poolWrap = document.createElement("section");
    poolWrap.className = "tb-pool-wrap";
    poolWrap.setAttribute("data-tb-pool", "");

    const poolHead = document.createElement("div");
    poolHead.className = "tb-section-head";
    poolHead.innerHTML = `
      <div class="tb-section-title">
        <span>未归类会话</span>
        <span class="tb-section-count">${unassignedFiltered.length}${unassignedFiltered.length !== unassignedAll.length ? ` / ${unassignedAll.length}` : ""}</span>
      </div>
      <div class="tb-pool-controls">
        <div class="tb-seg" data-tb-pool-seg>
          <button type="button" data-val="all" data-active="${poolFilter === "all" ? "1" : "0"}">全部</button>
          <button type="button" data-val="active" data-active="${poolFilter === "active" ? "1" : "0"}">仅活跃</button>
        </div>
        <input type="search" class="tb-search" placeholder="筛选未归类会话…">
      </div>
    `;
    const searchInput = poolHead.querySelector(".tb-search");
    searchInput.value = searchQuery;
    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      renderBoard();
    });
    poolHead.querySelectorAll("[data-tb-pool-seg] button").forEach((b) => {
      b.addEventListener("click", () => { poolFilter = b.dataset.val; renderBoard(); });
    });
    poolWrap.appendChild(poolHead);

    if (!unassignedFiltered.length) {
      const empty = document.createElement("div");
      empty.style.cssText = "padding: 20px; text-align: center; font-size: 12px; color: var(--tb-muted);";
      empty.textContent = unassignedAll.length ? "没有匹配筛选条件的未归类会话" : "太棒了，所有会话都已经归入 Topic！把上方会话拖到这里可移出 Topic。";
      poolWrap.appendChild(empty);
    } else {
      const grid = document.createElement("div");
      grid.className = "tb-pool-grid";
      for (const s of unassignedFiltered) {
        const card = document.createElement("div");
        card.className = "tb-pool-card";
        card.draggable = true;
        card.setAttribute("data-tb-session", s.key);

        const dot = document.createElement("span");
        dot.className = "tb-sess-dot";
        dot.style.background = STATUS_COLORS[s.state] || STATUS_COLORS.idle;

        const main = document.createElement("div");
        main.className = "tb-pc-main";
        const t = document.createElement("div");
        t.className = "tb-pc-title";
        t.textContent = s.title;
        t.title = s.title;
        const sub = document.createElement("div");
        sub.className = "tb-pc-sub";
        sub.textContent = [s.state !== "idle" ? STATUS_LABELS[s.state] : "", s.folder].filter(Boolean).join(" · ") || "拖入上方 Topic";
        main.append(t, sub);

        const assignBtn = document.createElement("button");
        assignBtn.type = "button";
        assignBtn.className = "tb-pc-assign";
        assignBtn.textContent = "+";
        assignBtn.title = "快速归入某个 Topic";
        assignBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          openAssignMenu(s.key, assignBtn);
        });

        card.append(dot, main, assignBtn);
        card.addEventListener("click", () => jumpToSession(s.key));
        card.addEventListener("dragstart", (e) => {
          draggingKey = s.key;
          card.setAttribute("data-dragging", "1");
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", s.key);
        });
        card.addEventListener("dragend", () => {
          draggingKey = null;
          card.removeAttribute("data-dragging");
          overlayEl?.querySelectorAll("[data-drop-over]").forEach((el) => el.removeAttribute("data-drop-over"));
        });
        grid.appendChild(card);
      }
      poolWrap.appendChild(grid);
    }

    // Pool itself is a drop target: dragging any session out of a Topic drops it back here!
    poolWrap.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      poolWrap.setAttribute("data-drop-over", "1");
    });
    poolWrap.addEventListener("dragleave", (e) => {
      if (!poolWrap.contains(e.relatedTarget)) poolWrap.removeAttribute("data-drop-over");
    });
    poolWrap.addEventListener("drop", (e) => {
      e.preventDefault();
      poolWrap.removeAttribute("data-drop-over");
      const key = e.dataTransfer.getData("text/plain") || draggingKey;
      draggingKey = null;
      if (key) assignSession(key, null);
    });

    body.appendChild(poolWrap);
    overlayEl.appendChild(body);

    if (activeSearch) {
      const nextInput = overlayEl.querySelector(".tb-search");
      if (nextInput) {
        nextInput.focus();
        if (selStart !== null) nextInput.setSelectionRange(selStart, selStart);
      }
    }
  }

  function openBoard() {
    if (isOpen) return;
    isOpen = true;
    openedHref = location.href;
    openedSelectedKey = currentSelectedRowKey();
    pointerInHeader = false;
    overlayEl = document.createElement("div");
    overlayEl.setAttribute("data-tb-overlay", "");
    overlayEl.setAttribute("aria-label", "Topic Board");
    document.body.appendChild(overlayEl);
    renderBoard();
    updateEntry();
  }

  function closeBoard() {
    if (!isOpen) return;
    isOpen = false;
    pointerInHeader = false;
    closeModal();
    closeAssignMenu();
    overlayEl?.remove();
    overlayEl = null;
    updateEntry();
  }

  function toggleBoard() {
    isOpen ? closeBoard() : openBoard();
  }

  // Close Topic Board seamlessly whenever the user clicks another session / navigation item
  // in the sidebar, uses Recent Sessions, status summary pills, or jumps via triage shortcut.
  function onDocumentPointerDown(e) {
    isPointerDown = true;
    if (!isOpen) return;
    const target = e.target;
    if (!target || overlayEl?.contains(target) || modalEl?.contains(target) || assignMenuEl?.contains(target)) return;
    if (target.closest?.("[data-tb-entry]")) return;
    const navTrigger = target.closest?.(
      '[data-row-key^="code:"], [data-row-key^="scheduled-task:"], [data-row-main-button], '
      + '[data-ssg-pill], [data-ssg-next-btn], [data-rs-key], '
      + 'a[href*="/new"], a[href*="/chat/"], a[href*="/code/"], [data-testid*="new-session"], [data-testid*="new-chat"]'
    );
    if (navTrigger) {
      // Let Claude's own click handler run, then close the board immediately without locking.
      requestAnimationFrame(() => closeBoard());
    }
  }

  function onDocumentPointerUp() {
    isPointerDown = false;
  }

  function checkExternalNavigation() {
    if (!isOpen) return false;
    const curHref = location.href;
    const curSel = currentSelectedRowKey();
    if ((openedHref && curHref !== openedHref) || (curSel && curSel !== openedSelectedKey)) {
      closeBoard();
      return true;
    }
    return false;
  }

  // ---- Sidebar Entry Button ----
  function updateEntry() {
    const navScroll = document.querySelector(".dframe-nav-scroll");
    const host = navScroll?.parentElement ?? sidebar.sections()[0]?.parentElement ?? null;
    if (!host) return;
    if (!entryEl || !entryEl.isConnected) {
      entryEl = document.createElement("button");
      entryEl.type = "button";
      entryEl.setAttribute("data-tb-entry", "");
      entryEl.addEventListener("click", toggleBoard);
      if (navScroll && navScroll.parentElement === host) host.insertBefore(entryEl, navScroll);
      else host.prepend(entryEl);
    } else if (navScroll && entryEl.nextElementSibling !== navScroll && navScroll.parentElement === host) {
      host.insertBefore(entryEl, navScroll);
    }
    entryEl.setAttribute("data-open", isOpen ? "1" : "0");
    const countText = board.topics.length ? `${board.topics.length}` : "新建";
    const sig = `${isOpen}|${countText}|${SHORTCUT_LABEL}`;
    if (entryEl.dataset.sig === sig) return;
    entryEl.dataset.sig = sig;
    entryEl.innerHTML = `
      <span class="tb-e-ico" aria-hidden="true">
        <i style="background:#7FA3B8"></i><i style="background:#DFB899"></i>
        <i style="background:#A5C9BE"></i><i style="background:#C5B7D4"></i>
      </span>
      <span>Topics</span>
      <span class="tb-e-meta">
        <span>${countText}</span>
        ${SHORTCUT_LABEL ? `<span class="tb-e-kbd">${SHORTCUT_LABEL}</span>` : ""}
      </span>
    `;
  }

  // ---- Keyboard Shortcut & Resize ----
  let modTap = null;
  let lastModTapAt = 0;

  function onKeyDown(e) {
    if (e.key === "Escape" && isOpen && !modalEl) {
      e.preventDefault();
      closeBoard();
      return;
    }
    if (!PARSED_SHORTCUT) return;
    if (PARSED_SHORTCUT.kind === "solo-mod" || PARSED_SHORTCUT.kind === "double-mod") {
      if (e.code === PARSED_SHORTCUT.code) {
        if (e.repeat) { if (modTap) modTap.dirty = true; return; }
        modTap = { code: e.code, at: Date.now(), dirty: false };
      } else if (modTap) {
        modTap.dirty = true;
      }
      return;
    }
    if (e.repeat) return;
    const s = PARSED_SHORTCUT;
    if (e.metaKey === s.meta && e.ctrlKey === s.ctrl && e.altKey === s.alt && e.shiftKey === s.shift && e.code === s.code) {
      if (e.isComposing && !e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      toggleBoard();
    }
  }

  function onKeyUp(e) {
    if (!PARSED_SHORTCUT || !modTap || e.code !== modTap.code) return;
    const tap = modTap;
    modTap = null;
    if (tap.dirty || Date.now() - tap.at > 280) return;
    if (PARSED_SHORTCUT.kind === "solo-mod") toggleBoard();
    else if (PARSED_SHORTCUT.kind === "double-mod") {
      const now = Date.now();
      if (now - lastModTapAt <= 340) { lastModTapAt = 0; toggleBoard(); }
      else lastModTapAt = now;
    }
  }

  function onResize() {
    if (isOpen && board.layout === "bubble") renderBoard();
  }

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("resize", onResize);
  window.addEventListener("pointerdown", onDocumentPointerDown, true);
  window.addEventListener("pointerup", onDocumentPointerUp, true);
  window.addEventListener("pointercancel", onDocumentPointerUp, true);
  window.addEventListener("popstate", checkExternalNavigation);
  window.addEventListener("hashchange", checkExternalNavigation);

  function importBoard(data, { openAfter = false } = {}) {
    if (!data || typeof data !== "object") return { ok: false, error: "invalid payload" };
    if (Array.isArray(data.topics)) {
      board.topics = data.topics
        .filter((t) => t && typeof t.id === "string" && typeof t.name === "string" && t.name.trim())
        .map((t) => ({
          id: t.id,
          name: t.name.trim(),
          note: typeof t.note === "string" ? t.note.trim() : "",
          nature: NATURE_MAP.has(t.nature) ? t.nature : "work",
          weight: Math.max(1, Math.min(10, Number(t.weight) || 3)),
          createdAt: Number(t.createdAt) || Date.now(),
        }));
    }
    if (data.assignments && typeof data.assignments === "object") {
      board.assignments = { ...data.assignments };
    }
    if (data.titles && typeof data.titles === "object") {
      board.titles = { ...board.titles, ...data.titles };
    }
    if (data.layout === "bubble" || data.layout === "grid") board.layout = data.layout;
    if (["auto", "herbarium", "night"].includes(data.appearance)) board.appearance = data.appearance;
    persist();
    updateEntry();
    if (openAfter) openBoard();
    else if (isOpen) renderBoard(true);
    return {
      ok: true,
      topicCount: board.topics.length,
      assignedCount: Object.keys(board.assignments).length,
    };
  }

  // Diagnostic / verification hook for DevTools & dev_loop.py
  window.__cdmTopicBoard = {
    open: openBoard,
    close: closeBoard,
    toggle: toggleBoard,
    importBoard,
    exportBoard: () => JSON.parse(JSON.stringify(board)),
    state: () => ({
      isOpen,
      entryMounted: Boolean(entryEl && entryEl.isConnected),
      topicCount: board.topics.length,
      assignedCount: Object.keys(board.assignments).length,
      layout: board.layout,
      appearance: board.appearance,
    }),
  };

  function tick() {
    updateEntry();
    if (checkExternalNavigation()) return;
    if (isOpen && !draggingKey && !isPointerDown && !pointerInHeader && !modalEl && !assignMenuEl) {
      renderBoard(false);
    }
  }

  function onPageMutation() {
    updateEntry();
    checkExternalNavigation();
  }

  const poll = setInterval(tick, 2200);
  api.watch(onPageMutation);
  api.onCleanup(() => {
    clearInterval(poll);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("pointerdown", onDocumentPointerDown, true);
    window.removeEventListener("pointerup", onDocumentPointerUp, true);
    window.removeEventListener("pointercancel", onDocumentPointerUp, true);
    window.removeEventListener("popstate", checkExternalNavigation);
    window.removeEventListener("hashchange", checkExternalNavigation);
    delete window.__cdmTopicBoard;
    closeBoard();
    entryEl?.remove();
    entryEl = null;
    document.querySelectorAll("[data-tb-entry], [data-tb-overlay]").forEach((el) => el.remove());
  });
  updateEntry();
}
