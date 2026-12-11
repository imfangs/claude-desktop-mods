// Session Status Glow: color-codes individual sidebar session rows by live state
// (running, background command, waiting/needs-input, unread, failed), adds a sticky
// top status summary bar with one-click jump, subtle elapsed duration badges with
// stale alerts, and moving-light / shimmer / pulse / breathing / bar / sparks animations.
function activate(api) {
  const { sidebar } = api;
  const ANIMATION = api.settings.runningAnimation;
  const BG_ANIMATION = api.settings.backgroundAnimation ?? "breathe";
  const ROW_STYLE = api.settings.rowStyle;
  const PALETTE_KEY = api.settings.palette;
  const INTENSITY_KEY = api.settings.intensity;
  const SHOW_SUMMARY = api.settings.showSummaryBar !== false;
  const SHOW_ELAPSED = api.settings.showElapsed !== false;
  const STALE_MINUTES = Number(api.settings.staleMinutes ?? 15);
  const WAITING_PULSE = api.settings.waitingPulse;
  const TINT_TITLE = api.settings.tintTitle;

  const PALETTES = {
    traffic: {
      running: "#38BDF8",
      background: "#A855F7",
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
    subtle: { bg: 8, bgSelected: 16, bgBreathe: 18, border: 26, glow: 20, shimmer: 20, text: 22 },
    medium: { bg: 13, bgSelected: 22, bgBreathe: 28, border: 38, glow: 34, shimmer: 30, text: 32 },
    vivid: { bg: 20, bgSelected: 30, bgBreathe: 38, border: 55, glow: 48, shimmer: 42, text: 44 },
  };

  const SUMMARY_ORDER = [
    { key: "waiting", label: "等你" },
    { key: "failed", label: "出错" },
    { key: "running", label: "运行" },
    { key: "background", label: "后台" },
    { key: "unread", label: "未读" },
  ];

  const TIMED_STATES = new Set(["running", "background", "waiting"]);

  const colors = PALETTES[PALETTE_KEY] ?? PALETTES.traffic;
  const level = INTENSITIES[INTENSITY_KEY] ?? INTENSITIES.medium;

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

  function animCss(stateName, kind, slow) {
    const sel = `[data-ssg-state="${stateName}"]`;
    const durPulse = slow ? "2.8s" : "2.0s";
    const durShimmer = slow ? "2.8s" : "2.1s";
    const durBreathe = slow ? "3.2s" : "2.4s";
    const durBar = slow ? "2.2s" : "1.5s";
    switch (kind) {
      case "pulse":
        return `
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-pulse ${durPulse} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ssg-color) 70%, transparent); }
          }`;
      case "shimmer":
        return `
          ${sel} {
            background-image: linear-gradient(
              105deg,
              transparent 32%,
              color-mix(in srgb, var(--ssg-color) ${level.shimmer}%, transparent) 50%,
              transparent 68%
            ) !important;
            background-size: 240% 100% !important;
            background-repeat: no-repeat !important;
          }
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-shimmer ${durShimmer} linear infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { background-color: color-mix(in srgb, var(--ssg-color) ${level.bgBreathe}%, transparent) !important; }
          }`;
      case "breathe":
        return `
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-breathe ${durBreathe} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} { background-color: color-mix(in srgb, var(--ssg-color) ${level.bgBreathe}%, transparent) !important; }
          }`;
      case "bar":
        return `
          ${sel} {
            background-image: linear-gradient(90deg, transparent, var(--ssg-color), transparent) !important;
            background-size: 42% 2px !important;
            background-position: -70% 100% !important;
            background-repeat: no-repeat !important;
          }
          @media (prefers-reduced-motion: no-preference) {
            ${sel} { animation: ssg-bar ${durBar} ease-in-out infinite; }
          }
          @media (prefers-reduced-motion: reduce) {
            ${sel} {
              background-image: linear-gradient(var(--ssg-color), var(--ssg-color)) !important;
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

    /* Right-side compact meta container (elapsed timer + background breathing dot). */
    [data-ssg-meta] {
      position: absolute; right: 10px; top: 50%; transform: translateY(-50%);
      display: inline-flex; align-items: center; gap: 5px;
      pointer-events: none; z-index: 3;
      transition: opacity 140ms ease;
    }
    /* When the row has Claude's native right-side status dot ([data-row-decoration]), sit cleanly to its left. */
    [data-ssg-state="running"] > [data-ssg-meta],
    [data-ssg-state="waiting"] > [data-ssg-meta],
    [data-ssg-state]:has([data-row-decoration]) > [data-ssg-meta] {
      right: 30px;
    }
    /* Reserve room on the main title button so long titles ellipsize cleanly before the timer chip. */
    [data-ssg-has-meta="1"] [data-row-main-button] {
      padding-right: 52px !important;
    }
    [data-ssg-has-meta="1"]:is([data-ssg-state="running"], [data-ssg-state="waiting"], :has([data-row-decoration])) [data-row-main-button] {
      padding-right: 72px !important;
    }
    /* Hide meta on row hover so native more-options/archive controls stay unobstructed. */
    [data-ssg-state]:hover > [data-ssg-meta],
    [data-ssg-state]:focus-within > [data-ssg-meta] {
      opacity: 0;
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
    [data-ssg-pill] {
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
    [data-ssg-pill]:hover {
      background: color-mix(in srgb, var(--pill-color) 24%, transparent);
      border-color: color-mix(in srgb, var(--pill-color) 52%, transparent);
    }
    [data-ssg-pill]:active { transform: scale(0.96); }
    [data-ssg-pill] i {
      width: 6px; height: 6px; border-radius: 50%;
      background: var(--pill-color); flex-shrink: 0;
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ssg-pill="running"] i, [data-ssg-pill="background"] i {
        animation: ssg-bg-dot 1.8s ease-in-out infinite;
      }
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
    ${animCss("running", ANIMATION, false)}
    ${animCss("background", BG_ANIMATION, true)}
    ${WAITING_CSS}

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

  function updateMeta(row, state, rowKey, now) {
    const wantDot = state === "background";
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

    let meta = row.querySelector(":scope > [data-ssg-meta]");
    if (!wantDot && !timerText) {
      meta?.remove();
      row.removeAttribute("data-ssg-has-meta");
      return;
    }
    row.setAttribute("data-ssg-has-meta", "1");
    if (!meta) {
      meta = document.createElement("span");
      meta.setAttribute("data-ssg-meta", "");
      meta.setAttribute("aria-hidden", "true");
      row.appendChild(meta);
    }

    let dot = meta.querySelector(":scope > [data-ssg-bg-dot]");
    if (wantDot && !dot) {
      dot = document.createElement("span");
      dot.setAttribute("data-ssg-bg-dot", "");
      dot.title = "Background command running";
      meta.prepend(dot);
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
  }

  // Track cycle index per status for one-click jump in the top summary bar.
  const jumpCursor = new Map();
  let summaryEl = null;

  function revealRow(row) {
    // Expand collapsed native section if needed
    const section = row.closest("[data-group-section]");
    if (section) {
      const toggle = section.querySelector("[data-group-toggle]");
      if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
      // Also expand Color Tabs "Show more" if row is hidden behind it
      if (section.hasAttribute("data-ct-section") && !section.hasAttribute("data-ct-expanded")) {
        const more = section.querySelector("[data-ct-more]");
        if (more && getComputedStyle(row).display === "none") more.click();
      }
    }
    const target = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
    requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.removeAttribute("data-ssg-flash");
      void target.offsetWidth;
      target.setAttribute("data-ssg-flash", "");
      setTimeout(() => target.removeAttribute("data-ssg-flash"), 1200);
      const mainBtn = row.querySelector("[data-row-main-button]");
      if (mainBtn && !target.hasAttribute("data-selected")) mainBtn.click();
    });
  }

  function jumpToState(stateKey) {
    const matches = sidebar.rows().filter((row) => sidebar.rowState(row) === stateKey);
    if (!matches.length) return;
    let idx = (jumpCursor.get(stateKey) ?? -1) + 1;
    if (idx >= matches.length) idx = 0;
    // Skip currently selected row when there are multiple matches
    if (matches.length > 1) {
      const candidate = matches[idx];
      const target = candidate.matches("[data-row]") ? candidate : (candidate.querySelector(":scope > [data-row]") ?? candidate);
      if (target.hasAttribute("data-selected")) idx = (idx + 1) % matches.length;
    }
    jumpCursor.set(stateKey, idx);
    revealRow(matches[idx]);
  }

  function summaryMountHost() {
    const navScroll = document.querySelector(".dframe-nav-scroll");
    if (navScroll) return navScroll;
    const firstSection = sidebar.sections()[0];
    return firstSection?.parentElement?.parentElement ?? firstSection?.parentElement ?? null;
  }

  function updateSummaryBar(counts) {
    if (!SHOW_SUMMARY) {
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
      host.prepend(summaryEl);
    } else if (summaryEl.parentElement !== host) {
      host.prepend(summaryEl);
    }

    const activeItems = SUMMARY_ORDER.filter((item) => (counts[item.key] || 0) > 0);
    if (!activeItems.length) {
      summaryEl.hidden = true;
      return;
    }
    summaryEl.hidden = false;

    const sig = activeItems.map((it) => `${it.key}:${counts[it.key]}`).join(",");
    if (summaryEl.dataset.sig === sig) return;
    summaryEl.dataset.sig = sig;
    summaryEl.innerHTML = "";
    for (const item of activeItems) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-ssg-pill", item.key);
      btn.style.setProperty("--pill-color", colors[item.key]);
      btn.title = `点击跳转到下一条「${item.label}」会话`;
      const dot = document.createElement("i");
      btn.appendChild(dot);
      btn.append(`${counts[item.key]} ${item.label}`);
      btn.addEventListener("click", () => jumpToState(item.key));
      summaryEl.appendChild(btn);
    }
  }

  function apply() {
    const now = Date.now();
    const activeRows = new Set();
    const seenKeys = new Set();
    const counts = { running: 0, background: 0, waiting: 0, unread: 0, failed: 0 };

    for (const row of sidebar.rows()) {
      const rowKey = row.getAttribute("data-row-key") || "";
      if (rowKey) seenKeys.add(rowKey);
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

      updateMeta(target, state, rowKey, now);
    }

    for (const stale of document.querySelectorAll("[data-ssg-state]")) {
      if (!activeRows.has(stale)) {
        stale.removeAttribute("data-ssg-state");
        stale.querySelector(":scope > [data-ssg-orbit]")?.remove();
        stale.querySelector(":scope > [data-ssg-sparks]")?.remove();
        stale.querySelector(":scope > [data-ssg-meta]")?.remove();
      }
    }

    updateSummaryBar(counts);
    flushSince();
  }

  // Helpful read-only diagnostic helper in DevTools Console: __cdmStatusDebug()
  window.__cdmStatusDebug = () => sidebar.rows().map((row) => {
    const key = row.getAttribute("data-row-key");
    const rec = key ? stateSince.get(key) : null;
    return {
      key,
      title: row.querySelector("[data-row-main-button]")?.textContent?.trim()?.slice(0, 40) || "",
      state: sidebar.rowState(row),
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
    clearInterval(bgPoll);
    cancelAnimationFrame(orbitFrame);
    delete window.__cdmStatusDebug;
    summaryEl?.remove();
    summaryEl = null;
    document.querySelectorAll("[data-ssg-summary], [data-ssg-orbit], [data-ssg-sparks], [data-ssg-meta]").forEach((el) => el.remove());
    document.querySelectorAll("[data-ssg-state]").forEach((el) => el.removeAttribute("data-ssg-state"));
    document.querySelectorAll("[data-ssg-has-meta]").forEach((el) => el.removeAttribute("data-ssg-has-meta"));
    document.querySelectorAll("[data-ssg-flash]").forEach((el) => el.removeAttribute("data-ssg-flash"));
  });
  apply();
}
