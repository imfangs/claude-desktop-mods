// Session Status Glow: color-codes individual sidebar session rows by live state
// (running, waiting/needs-input, unread, failed) and adds moving-light, shimmer,
// pulse, breathing, loading-bar or sparks animations to running sessions.
function activate(api) {
  const { sidebar } = api;
  const ANIMATION = api.settings.runningAnimation;
  const ROW_STYLE = api.settings.rowStyle;
  const PALETTE_KEY = api.settings.palette;
  const INTENSITY_KEY = api.settings.intensity;
  const WAITING_PULSE = api.settings.waitingPulse;
  const TINT_TITLE = api.settings.tintTitle;

  const PALETTES = {
    traffic: {
      running: "#38BDF8",
      waiting: "#F59E0B",
      unread: "#22C55E",
      failed: "#EF4444",
    },
    claude: {
      running: "#D97757",
      waiting: "#EAB308",
      unread: "#4ADE80",
      failed: "#E05252",
    },
    neon: {
      running: "#00D4FF",
      waiting: "#FFD60A",
      unread: "#00E676",
      failed: "#FF3B6B",
    },
    soft: {
      running: "#60A5FA",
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

  const colors = PALETTES[PALETTE_KEY] ?? PALETTES.traffic;
  const level = INTENSITIES[INTENSITY_KEY] ?? INTENSITIES.medium;

  const ORBIT_DASH = 56;
  const ORBIT_SPEED = 165; // px per second
  const SPARK_COUNT = 10;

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

  const RUNNING_CSS = {
    pulse: `
      @keyframes ssg-pulse {
        50% {
          box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ssg-color) 85%, transparent),
                      0 0 10px color-mix(in srgb, var(--ssg-color) ${level.glow}%, transparent);
        }
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ssg-state="running"] { animation: ssg-pulse 2.0s ease-in-out infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ssg-state="running"] {
          box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--ssg-color) 70%, transparent);
        }
      }`,
    shimmer: `
      @keyframes ssg-shimmer {
        from { background-position: 160% 0; }
        to { background-position: -60% 0; }
      }
      [data-ssg-state="running"] {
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
        [data-ssg-state="running"] { animation: ssg-shimmer 2.1s linear infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ssg-state="running"] {
          background-color: color-mix(in srgb, var(--ssg-color) ${level.bgBreathe}%, transparent) !important;
        }
      }`,
    breathe: `
      @keyframes ssg-breathe {
        50% {
          background-color: color-mix(in srgb, var(--ssg-color) ${level.bgBreathe}%, transparent);
          box-shadow: inset 3px 0 0 0 var(--ssg-color),
                      0 0 8px color-mix(in srgb, var(--ssg-color) ${Math.round(level.glow * 0.75)}%, transparent);
        }
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ssg-state="running"] { animation: ssg-breathe 2.4s ease-in-out infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ssg-state="running"] {
          background-color: color-mix(in srgb, var(--ssg-color) ${level.bgBreathe}%, transparent) !important;
        }
      }`,
    bar: `
      @keyframes ssg-bar {
        from { background-position: -70% 100%; }
        to { background-position: 170% 100%; }
      }
      [data-ssg-state="running"] {
        background-image: linear-gradient(90deg, transparent, var(--ssg-color), transparent) !important;
        background-size: 42% 2px !important;
        background-position: -70% 100% !important;
        background-repeat: no-repeat !important;
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-ssg-state="running"] { animation: ssg-bar 1.5s ease-in-out infinite; }
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ssg-state="running"] {
          background-image: linear-gradient(var(--ssg-color), var(--ssg-color)) !important;
          background-size: 100% 2px !important;
          background-position: 0 100% !important;
        }
      }`,
    sparks: `
      @keyframes ssg-ember {
        0% { bottom: -3px; transform: translateX(0) scale(1); opacity: 0; }
        20% { opacity: 0.95; }
        100% { bottom: var(--rise); transform: translateX(var(--drift)) scale(0.3); opacity: 0; }
      }
      [data-ssg-state="running"] { isolation: isolate; }
      [data-ssg-sparks] {
        position: absolute; inset: 0; z-index: 0; overflow: hidden; border-radius: inherit; pointer-events: none;
      }
      [data-ssg-sparks] i {
        position: absolute; left: var(--x); width: var(--size); height: var(--size); border-radius: 50%;
        background: var(--ssg-color); box-shadow: 0 0 5px var(--ssg-color); opacity: 0;
        animation: ssg-ember var(--duration) ease-out var(--delay) infinite;
      }
      @media (prefers-reduced-motion: reduce) {
        [data-ssg-sparks] { display: none; }
      }`,
  };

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
      [data-row-key][data-ssg-state="waiting"] [data-row-main-button],
      [data-row-key] [data-ssg-state="waiting"] [data-row-main-button],
      [data-row-key][data-ssg-state="failed"] [data-row-main-button],
      [data-row-key] [data-ssg-state="failed"] [data-row-main-button] {
        font-weight: 500 !important;
      }`
    : "";

  api.css(`
    [data-ssg-state] {
      position: relative;
      border-radius: var(--df-radius-pill, 8px);
      transition: background-color 180ms ease, box-shadow 180ms ease;
    }
    [data-ssg-state="running"] { --ssg-color: ${colors.running}; }
    [data-ssg-state="waiting"] { --ssg-color: ${colors.waiting}; }
    [data-ssg-state="unread"]  { --ssg-color: ${colors.unread}; }
    [data-ssg-state="failed"]  { --ssg-color: ${colors.failed}; }

    ${ROW_STYLE_CSS[ROW_STYLE] ?? ROW_STYLE_CSS["tint-bar"]}
    ${TITLE_TINT_CSS}
    ${RUNNING_CSS[ANIMATION] ?? ""}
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
      const phase = ((orbitPhases.get(orbit.dataset.key) || 0) + (ORBIT_SPEED * elapsed) / perimeter) % 1;
      orbitPhases.set(orbit.dataset.key, phase);
      orbit.style.setProperty("--ssg-radius", `${r}px`);
      orbit.firstChild.style.strokeDasharray = `${dash} ${Math.max(perimeter - dash, 1)}`;
      orbit.firstChild.style.strokeDashoffset = String(-phase * perimeter);
    }
    orbitFrame = orbits.length ? requestAnimationFrame(stepOrbits) : null;
    if (!orbitFrame) lastFrameTime = null;
  }

  function updateOrbit(row, isRunning, rowKey) {
    let orbit = row.querySelector(":scope > [data-ssg-orbit]");
    if (!isRunning) {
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
    if (!orbitFrame && !reducedMotion.matches) orbitFrame = requestAnimationFrame(stepOrbits);
  }

  const between = (min, max) => (min + Math.random() * (max - min)).toFixed(2);

  function updateSparks(row, isRunning) {
    let sparks = row.querySelector(":scope > [data-ssg-sparks]");
    if (!isRunning) {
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

  function apply() {
    const activeRows = new Set();
    for (const row of sidebar.rows()) {
      const rowKey = row.getAttribute("data-row-key") || "";
      const target = row.matches("[data-row]") ? row : (row.querySelector(":scope > [data-row]") ?? row);
      activeRows.add(target);
      const state = sidebar.rowState(row);
      if (state === "idle") {
        if (target.hasAttribute("data-ssg-state")) target.removeAttribute("data-ssg-state");
      } else if (target.getAttribute("data-ssg-state") !== state) {
        target.setAttribute("data-ssg-state", state);
      }
      const isRunning = state === "running";
      if (ANIMATION === "orbit") updateOrbit(target, isRunning, rowKey);
      else target.querySelector(":scope > [data-ssg-orbit]")?.remove();

      if (ANIMATION === "sparks") updateSparks(target, isRunning);
      else target.querySelector(":scope > [data-ssg-sparks]")?.remove();
    }

    for (const stale of document.querySelectorAll("[data-ssg-state]")) {
      if (!activeRows.has(stale)) {
        stale.removeAttribute("data-ssg-state");
        stale.querySelector(":scope > [data-ssg-orbit]")?.remove();
        stale.querySelector(":scope > [data-ssg-sparks]")?.remove();
      }
    }
  }

  // Helpful read-only diagnostic helper in DevTools Console: __cdmStatusDebug()
  window.__cdmStatusDebug = () => sidebar.rows().map((row) => ({
    key: row.getAttribute("data-row-key"),
    title: row.querySelector("[data-row-main-button]")?.textContent?.trim()?.slice(0, 40) || "",
    state: sidebar.rowState(row),
    dots: [...row.querySelectorAll('[role="status"], [role="img"], .status-dot, [data-cds="Pulse"], [class*="df-tab-dot"], [data-attention]')].map((el) => ({
      tag: el.tagName,
      cls: typeof el.className === "string" ? el.className : "",
      attention: el.getAttribute("data-attention"),
      ariaLabel: el.getAttribute("aria-label"),
      bg: getComputedStyle(el).backgroundColor,
    })),
  }));

  api.watch(apply);
  api.onCleanup(() => {
    cancelAnimationFrame(orbitFrame);
    delete window.__cdmStatusDebug;
    document.querySelectorAll("[data-ssg-orbit], [data-ssg-sparks]").forEach((el) => el.remove());
    document.querySelectorAll("[data-ssg-state]").forEach((el) => el.removeAttribute("data-ssg-state"));
  });
  apply();
}
