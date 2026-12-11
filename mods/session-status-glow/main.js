// Session Status Glow: color-codes individual sidebar session rows by live state
// (running, background command, waiting/needs-input, unread, failed) and adds moving-light,
// shimmer, pulse, breathing, loading-bar or sparks animations.
function activate(api) {
  const { sidebar } = api;
  const ANIMATION = api.settings.runningAnimation;
  const BG_ANIMATION = api.settings.backgroundAnimation ?? "breathe";
  const ROW_STYLE = api.settings.rowStyle;
  const PALETTE_KEY = api.settings.palette;
  const INTENSITY_KEY = api.settings.intensity;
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

    /* Small breathing indicator dot on the right for background-command sessions (Claude draws none). */
    [data-ssg-bg-dot] {
      position: absolute; right: 10px; top: 50%; margin-top: -3px;
      width: 6px; height: 6px; border-radius: 50%;
      background: var(--ssg-color);
      box-shadow: 0 0 6px color-mix(in srgb, var(--ssg-color) 70%, transparent);
      pointer-events: none; z-index: 2;
    }
    @media (prefers-reduced-motion: no-preference) {
      [data-ssg-bg-dot] { animation: ssg-bg-dot 2.2s ease-in-out infinite; }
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

  function updateBgDot(row, active) {
    let dot = row.querySelector(":scope > [data-ssg-bg-dot]");
    if (!active) {
      dot?.remove();
      return;
    }
    if (!dot) {
      dot = document.createElement("span");
      dot.setAttribute("data-ssg-bg-dot", "");
      dot.setAttribute("aria-hidden", "true");
      dot.title = "Background command running";
      row.appendChild(dot);
    }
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

      const wantOrbit = (state === "running" && ANIMATION === "orbit")
        || (state === "background" && BG_ANIMATION === "orbit");
      updateOrbit(target, wantOrbit, rowKey, state === "background");

      const wantSparks = state === "running" && ANIMATION === "sparks";
      updateSparks(target, wantSparks);

      updateBgDot(target, state === "background");
    }

    for (const stale of document.querySelectorAll("[data-ssg-state]")) {
      if (!activeRows.has(stale)) {
        stale.removeAttribute("data-ssg-state");
        stale.querySelector(":scope > [data-ssg-orbit]")?.remove();
        stale.querySelector(":scope > [data-ssg-sparks]")?.remove();
        stale.querySelector(":scope > [data-ssg-bg-dot]")?.remove();
      }
    }
  }

  // Helpful read-only diagnostic helper in DevTools Console: __cdmStatusDebug()
  window.__cdmStatusDebug = () => sidebar.rows().map((row) => ({
    key: row.getAttribute("data-row-key"),
    title: row.querySelector("[data-row-main-button]")?.textContent?.trim()?.slice(0, 40) || "",
    state: sidebar.rowState(row),
    bg: sidebar.rowBackground(row),
    dots: [...row.querySelectorAll('[role="status"], [role="img"], .status-dot, [data-cds="Pulse"], [class*="df-tab-dot"], [data-attention]')].map((el) => ({
      tag: el.tagName,
      cls: typeof el.className === "string" ? el.className : "",
      attention: el.getAttribute("data-attention"),
      ariaLabel: el.getAttribute("aria-label"),
      bg: getComputedStyle(el).backgroundColor,
    })),
  }));

  // Background activity flips in React state without mutating sidebar DOM, so poll lightly.
  const bgPoll = setInterval(apply, 2000);

  api.watch(apply);
  api.onCleanup(() => {
    clearInterval(bgPoll);
    cancelAnimationFrame(orbitFrame);
    delete window.__cdmStatusDebug;
    document.querySelectorAll("[data-ssg-orbit], [data-ssg-sparks], [data-ssg-bg-dot]").forEach((el) => el.remove());
    document.querySelectorAll("[data-ssg-state]").forEach((el) => el.removeAttribute("data-ssg-state"));
  });
  apply();
}
