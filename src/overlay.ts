import "./styles";
import { api, escapeKeys, formatClock, inTauri, type LockState } from "./api";
import { wireHold } from "./hold";
import { icon, themeDarkSceneSvg, themeLightSceneSvg, themeMoonFaceSvg, themeSunFaceSvg } from "./icons";
import { loadSettings } from "./settings";
import { timingMs } from "./tokens";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const CAUTION_MS = timingMs("caution-window");
const BOOT_TIMEOUT_MS = 600;
const MAP_SR_THROTTLE_MS = 5000;
const TRAIL_THROTTLE_MS = 45;
const TRAIL_TYPING_PAUSE_MS = 600;
const MAX_TRAIL_DOTS = 12;
const THEME_PRESS_MS = timingMs("motion-toggle-press");
const THEME_SWEEP_MS = timingMs("motion-toggle-sweep");
const THEME_TYPING_PAUSE_MS = 1200;
const MAX_DECORATIVE_ACTIVE = 2;

const settings = loadSettings();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// ---------- Icons ----------
$("theme-scene-light").innerHTML = themeLightSceneSvg();
$("theme-scene-dark").innerHTML = themeDarkSceneSvg();
$("theme-sun").innerHTML = themeSunFaceSvg();
$("theme-moon").innerHTML = themeMoonFaceSvg();
$("hold-icon").innerHTML = icon("square-unlock-02");
$("error-icon").innerHTML = icon("alert-02");

// ---------- Theme Toggle (session-local for smudge inspection) ----------
const root = document.documentElement;
const osDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
const themeToggle = $("theme-toggle") as HTMLButtonElement;
const themeKnobPress = $("theme-knob-press");

let themeSweepActive = false;
let themeTypingPaused = false;
let themeSweepTimer: number | undefined;
let themePressTimer: number | undefined;
let themeTypingTimer: number | undefined;

function activeTheme(): "light" | "dark" {
  const explicit = root.dataset.theme;
  if (explicit === "dark" || explicit === "light") return explicit;
  return osDarkQuery.matches ? "dark" : "light";
}

// ---------- Motion Budget (max 2 decorative effects at once) ----------
type DecorativeKind = "tile" | "trail" | "sweep";
let activeDecorative = 0;

function syncThemeTwinkle() {
  const shouldPause =
    activeTheme() !== "dark" ||
    reducedMotion.matches ||
    themeSweepActive ||
    themeTypingPaused ||
    activeDecorative >= MAX_DECORATIVE_ACTIVE;
  if (shouldPause) {
    themeToggle.dataset.twinkle = "paused";
  } else {
    delete themeToggle.dataset.twinkle;
  }
}

function clearThemeSweep() {
  window.clearTimeout(themeSweepTimer);
  themeSweepTimer = undefined;
  themeSweepActive = false;
  delete themeToggle.dataset.sweep;
  syncThemeTwinkle();
}

function triggerThemeSweep() {
  clearThemeSweep();
  if (reducedMotion.matches || !acquireDecorative("sweep", THEME_SWEEP_MS)) {
    syncThemeTwinkle();
    return;
  }
  themeSweepActive = true;
  themeToggle.dataset.sweep = "true";
  syncThemeTwinkle();
  themeSweepTimer = window.setTimeout(() => {
    clearThemeSweep();
  }, THEME_SWEEP_MS);
}

function pauseThemeTwinkleForTyping() {
  themeTypingPaused = true;
  syncThemeTwinkle();
  window.clearTimeout(themeTypingTimer);
  themeTypingTimer = window.setTimeout(() => {
    themeTypingPaused = false;
    syncThemeTwinkle();
  }, THEME_TYPING_PAUSE_MS);
}

function syncThemeButton() {
  const dark = activeTheme() === "dark";
  themeToggle.setAttribute("aria-checked", String(dark));
  syncThemeTwinkle();
}

themeToggle.addEventListener("pointerdown", () => {
  if (reducedMotion.matches) return;
  themeKnobPress.dataset.pressing = "true";
  window.clearTimeout(themePressTimer);
  themePressTimer = window.setTimeout(() => {
    delete themeKnobPress.dataset.pressing;
  }, THEME_PRESS_MS);
});

themeToggle.addEventListener("click", () => {
  root.classList.add("hb-overlay-theme-fade");
  const next = activeTheme() === "dark" ? "light" : "dark";
  const osTheme = osDarkQuery.matches ? "dark" : "light";
  if (next === osTheme) {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = next;
  }
  syncThemeButton();
  if (next === "dark" && !reducedMotion.matches) {
    triggerThemeSweep();
  } else {
    clearThemeSweep();
  }
});

osDarkQuery.addEventListener("change", () => {
  if (!root.dataset.theme) syncThemeButton();
});
reducedMotion.addEventListener("change", syncThemeTwinkle);
syncThemeButton();

function acquireDecorative(_kind: DecorativeKind, durationMs: number): boolean {
  if (reducedMotion.matches) return false;
  if (activeDecorative >= MAX_DECORATIVE_ACTIVE) return false;
  activeDecorative += 1;
  syncThemeTwinkle();
  window.setTimeout(() => {
    activeDecorative = Math.max(0, activeDecorative - 1);
    syncThemeTwinkle();
  }, durationMs);
  return true;
}

// ---------- Primary Monitor Check ----------
async function detectPrimaryOverlay(): Promise<boolean> {
  if (!inTauri) return true;
  try {
    const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const label = getCurrentWebviewWindow().label;
    return label === "overlay-0" || !label.startsWith("overlay-");
  } catch {
    return true;
  }
}

// ---------- Wipe Map Definition (Full 78-key realistic ANSI laptop layout) ----------
type KeyAlign = "left" | "right";
type KeyKind = "fn" | "mod" | "space" | "arrow" | "power";

interface MapTile {
  id: string;
  label: string;
  sub?: string;
  u?: number;
  align?: KeyAlign;
  kind?: KeyKind;
  homing?: boolean;
  stack?: [MapTile, MapTile];
}

function buildMapRows(platform: string): MapTile[][] {
  const isMac = platform === "macos";

  const fnRow: MapTile[] = [
    { id: "esc", label: "esc", u: 1.5, align: "left", kind: "fn" },
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `F${i + 1}`,
      label: `F${i + 1}`,
      u: 1,
      kind: "fn" as const,
    })),
    isMac
      ? { id: "power", label: "", u: 1.5, kind: "power" }
      : { id: "del", label: "del", u: 1.5, align: "right", kind: "fn" },
  ];

  const numRow: MapTile[] = [
    { id: "`", label: "`", sub: "~" },
    ...(
      [
        ["1", "!"],
        ["2", "@"],
        ["3", "#"],
        ["4", "$"],
        ["5", "%"],
        ["6", "^"],
        ["7", "&"],
        ["8", "*"],
        ["9", "("],
        ["0", ")"],
      ] as const
    ).map(([main, sub]) => ({ id: main, label: main, sub })),
    { id: "-", label: "-", sub: "_" },
    { id: "=", label: "=", sub: "+" },
    { id: "backspace", label: isMac ? "delete" : "backspace", u: 2, align: "right", kind: "mod" },
  ];

  const qwertyRow: MapTile[] = [
    { id: "tab", label: "tab", u: 1.5, align: "left", kind: "mod" },
    ..."QWERTYUIOP".split("").map((k) => ({ id: k, label: k })),
    { id: "[", label: "[", sub: "{" },
    { id: "]", label: "]", sub: "}" },
    { id: "\\", label: "\\", sub: "|", u: 1.5 },
  ];

  const homeRow: MapTile[] = [
    { id: "caps", label: "caps lock", u: 1.75, align: "left", kind: "mod" },
    ..."ASDFGHJKL".split("").map((k) => ({ id: k, label: k, homing: k === "F" || k === "J" })),
    { id: ";", label: ";", sub: ":" },
    { id: "'", label: "'", sub: '"' },
    { id: "return", label: isMac ? "return" : "enter", u: 2.25, align: "right", kind: "mod" },
  ];

  const bottomAlphaRow: MapTile[] = [
    { id: "shift", label: "shift", u: 2.25, align: "left", kind: "mod" },
    ..."ZXCVBNM".split("").map((k) => ({ id: k, label: k })),
    { id: ",", label: ",", sub: "<" },
    { id: ".", label: ".", sub: ">" },
    { id: "/", label: "/", sub: "?" },
    { id: "rshift", label: "shift", u: 2.75, align: "right", kind: "mod" },
  ];

  const arrowStack: MapTile = {
    id: "arrows-ud",
    label: "",
    u: 1,
    kind: "arrow",
    stack: [
      { id: "up", label: "▲", kind: "arrow" },
      { id: "down", label: "▼", kind: "arrow" },
    ],
  };

  const bottomRow: MapTile[] = isMac
    ? [
        { id: "fn", label: "fn", u: 1, align: "left", kind: "mod" },
        { id: "ctrl", label: "control", sub: "⌃", u: 1, align: "left", kind: "mod" },
        { id: "alt", label: "option", sub: "⌥", u: 1, align: "left", kind: "mod" },
        { id: "cmd", label: "command", sub: "⌘", u: 1.25, align: "right", kind: "mod" },
        { id: "space", label: "", u: 5.5, kind: "space" },
        { id: "rcmd", label: "command", sub: "⌘", u: 1.25, align: "left", kind: "mod" },
        { id: "ralt", label: "option", sub: "⌥", u: 1, align: "left", kind: "mod" },
        { id: "left", label: "◀", u: 1, kind: "arrow" },
        arrowStack,
        { id: "right", label: "▶", u: 1, kind: "arrow" },
      ]
    : [
        { id: "ctrl", label: "ctrl", u: 1.25, align: "left", kind: "mod" },
        { id: "meta", label: platform === "windows" ? "⊞" : "super", u: 1, align: "left", kind: "mod" },
        { id: "alt", label: "alt", u: 1.25, align: "left", kind: "mod" },
        { id: "space", label: "", u: 5.5, kind: "space" },
        { id: "ralt", label: "alt", u: 1, align: "left", kind: "mod" },
        { id: "fn", label: "fn", u: 1, align: "left", kind: "mod" },
        { id: "rctrl", label: "ctrl", u: 1, align: "right", kind: "mod" },
        { id: "left", label: "◀", u: 1, kind: "arrow" },
        arrowStack,
        { id: "right", label: "▶", u: 1, kind: "arrow" },
      ];

  return [fnRow, numRow, qwertyRow, homeRow, bottomAlphaRow, bottomRow];
}

const FRIENDLY_LABELS: Record<string, string> = {
  " ": "space",
  space: "space",
  "⏎": "return",
  enter: "return",
  return: "return",
  "·": "key",
  shift: "shift",
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  meta: "⌘",
  command: "⌘",
  cmd: "⌘",
  "⌘": "⌘",
  "⊞": "⊞",
  win: "⊞",
  super: "⊞",
  "⌫": "⌫",
  backspace: "⌫",
  del: "del",
  delete: "del",
  tab: "tab",
  esc: "esc",
  escape: "esc",
  caps: "caps",
  capslock: "caps",
  "caps lock": "caps",
  fn: "fn",
  arrowleft: "◀",
  left: "◀",
  "◀": "◀",
  arrowup: "▲",
  up: "▲",
  "▲": "▲",
  arrowdown: "▼",
  down: "▼",
  "▼": "▼",
  arrowright: "▶",
  right: "▶",
  "▶": "▶",
};

const SYMBOL_TILE_IDS: Record<string, string> = {
  "`": "`",
  "~": "`",
  "!": "1",
  "@": "2",
  "#": "3",
  $: "4",
  "%": "5",
  "^": "6",
  "&": "7",
  "*": "8",
  "(": "9",
  ")": "0",
  "-": "-",
  _: "-",
  "=": "=",
  "+": "=",
  "[": "[",
  "{": "[",
  "]": "]",
  "}": "]",
  "\\": "\\",
  "|": "\\",
  ";": ";",
  ":": ";",
  "'": "'",
  '"': "'",
  ",": ",",
  "<": ",",
  ".": ".",
  ">": ".",
  "/": "/",
  "?": "/",
};

function resolveTileId(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  const display = FRIENDLY_LABELS[lower] ?? (raw === " " ? "space" : trimmed || raw);
  const upper = trimmed.toUpperCase();
  if (/^[A-Z0-9]$/.test(upper)) return upper;
  if (/^F([1-9]|1[0-2])$/.test(upper)) return upper;
  if (SYMBOL_TILE_IDS[trimmed]) return SYMBOL_TILE_IDS[trimmed];
  if (display === "space") return "space";
  if (display === "return") return "return";
  if (display === "⌫") return "backspace";
  if (display === "del") return "del";
  if (display === "esc") return "esc";
  if (display === "tab") return "tab";
  if (display === "caps") return "caps";
  if (display === "◀") return "left";
  if (display === "▲") return "up";
  if (display === "▼") return "down";
  if (display === "▶") return "right";
  if (display === "⌘") return tileElements.has("cmd") ? "cmd" : "meta";
  if (display === "ctrl") return "ctrl";
  if (display === "shift") return "shift";
  if (display === "alt") return "alt";
  if (display === "⊞") return "meta";
  if (display === "fn") return "fn";
  return "other";
}

// ---------- State ----------
let isPrimary = true;
let totalMapTiles = 78;
let mapBuilt = false;
let mapCompletePlayed = false;
let lastAnnounced = 0;
let lastMapSrAt = 0;
let lastSwallowedAt = 0;
let lastKeyCount = 0;
let inCaution = false;
let unlocking = false;
let bootFailed = false;

const wipedTiles = new Set<string>();
const tileElements = new Map<string, HTMLElement>();
let spaceFillEl: HTMLElement | null = null;

function setSpaceProgress(ratio: number) {
  if (!spaceFillEl) return;
  const clamped = Math.max(0, Math.min(1, ratio));
  spaceFillEl.style.setProperty("--space-progress", clamped.toFixed(4));
  spaceFillEl.dataset.empty = clamped <= 0 ? "true" : "false";
}

function createSpaceLiquid(): HTMLElement {
  const liquid = document.createElement("span");
  liquid.className = "hb-wipe-map__space-liquid";
  liquid.setAttribute("aria-hidden", "true");

  const fill = document.createElement("span");
  fill.className = "hb-wipe-map__space-fill";
  fill.dataset.empty = "true";
  fill.style.setProperty("--space-progress", "0");

  const body = document.createElement("span");
  body.className = "hb-wipe-map__space-body";

  const svgNs = "http://www.w3.org/2000/svg";
  const wave = document.createElementNS(svgNs, "svg");
  wave.setAttribute("class", "hb-wipe-map__space-wave");
  wave.setAttribute("viewBox", "0 0 12 40");
  wave.setAttribute("preserveAspectRatio", "none");
  wave.setAttribute("aria-hidden", "true");

  const track = document.createElementNS(svgNs, "g");
  track.setAttribute("class", "hb-wipe-map__space-wave-track");

  const path = document.createElementNS(svgNs, "path");
  path.setAttribute(
    "d",
    "M0 0 H8 C10.83 4.5 12 5.5 12 10 C12 14.5 10.83 15.5 8 20 C5.17 24.5 4 25.5 4 30 C4 34.5 5.17 35.5 8 40 C10.83 44.5 12 45.5 12 50 C12 54.5 10.83 55.5 8 60 C5.17 64.5 4 65.5 4 70 C4 74.5 5.17 75.5 8 80 H0 Z",
  );
  track.append(path);
  wave.append(track);

  fill.append(body, wave);
  liquid.append(fill);
  spaceFillEl = fill;
  return liquid;
}

function createMapTile(tile: MapTile): HTMLElement {
  const el = document.createElement("span");
  el.className = "hb-key hb-wipe-map__tile";
  el.style.setProperty("--key-u", String(tile.u ?? 1));
  el.dataset.tileId = tile.id;
  if (tile.kind) el.dataset.kind = tile.kind;
  if (tile.align) el.dataset.align = tile.align;
  if (tile.homing) el.dataset.homing = "true";
  if (tile.sub) el.dataset.dual = "true";

  if (tile.kind === "space") {
    el.append(createSpaceLiquid());
  } else if (settings.showKeys) {
    if (tile.kind === "power") {
      const ring = document.createElement("span");
      ring.className = "hb-wipe-map__touch-ring";
      ring.setAttribute("aria-hidden", "true");
      el.append(ring);
    } else {
      if (tile.sub) {
        const sub = document.createElement("span");
        sub.className = "hb-wipe-map__sub";
        sub.textContent = tile.sub;
        el.append(sub);
      }
      if (tile.label) {
        const main = document.createElement("span");
        main.className = "hb-wipe-map__main";
        main.textContent = tile.label;
        el.append(main);
      }
    }
  }

  tileElements.set(tile.id, el);
  return el;
}

function initWipeMap(platform: string) {
  if (mapBuilt) return;
  mapBuilt = true;
  const mapEl = $("wipe-map");
  mapEl.dataset.labels = settings.showKeys ? "true" : "false";
  const rows = buildMapRows(platform);
  totalMapTiles = rows.reduce((sum, r) => sum + r.reduce((s, t) => s + (t.stack ? t.stack.length : 1), 0), 0);

  mapEl.replaceChildren();
  tileElements.clear();
  spaceFillEl = null;

  const wellEl = document.createElement("div");
  wellEl.className = "hb-wipe-map__well";

  for (const row of rows) {
    const rowEl = document.createElement("div");
    rowEl.className = "hb-wipe-map__row";
    for (const tile of row) {
      if (tile.stack) {
        const colEl = document.createElement("div");
        colEl.className = "hb-wipe-map__arrow-col";
        colEl.style.setProperty("--key-u", String(tile.u ?? 1));
        for (const subTile of tile.stack) {
          colEl.append(createMapTile(subTile));
        }
        rowEl.append(colEl);
      } else {
        rowEl.append(createMapTile(tile));
      }
    }
    wellEl.append(rowEl);
  }
  mapEl.append(wellEl);
  updateWipeCounter();
}

function updateWipeCounter() {
  const n = wipedTiles.size;
  const ratio = totalMapTiles > 0 ? Math.min(1, n / totalMapTiles) : 0;
  $("wipe-stage").style.setProperty("--wipe-progress", ratio.toFixed(3));
  const now = Date.now();
  if (n > 0 && now - lastMapSrAt >= MAP_SR_THROTTLE_MS) {
    lastMapSrAt = now;
    $("map-live").textContent = `${n} of ${totalMapTiles} keys wiped`;
  }
}

// ---------- Key Handling ----------
function lightMapTile(tileId: string) {
  if (!isPrimary) return;
  const tile = tileElements.get(tileId);
  const stage = $("wipe-stage");

  if (!tile) {
    if (acquireDecorative("tile", timingMs("motion-stage"))) {
      stage.dataset.pulse = "true";
      window.setTimeout(() => {
        stage.dataset.pulse = "false";
      }, timingMs("motion-stage"));
    }
    return;
  }

  const firstLit = !wipedTiles.has(tileId);
  if (firstLit) {
    wipedTiles.add(tileId);
    tile.dataset.wiped = "true";
    updateWipeCounter();
  }

  if (acquireDecorative("tile", timingMs("motion-reset"))) {
    tile.dataset.pressing = "true";
    stage.dataset.pulse = "true";
    window.setTimeout(() => {
      tile.dataset.pressing = "false";
    }, timingMs("motion-reset"));
    window.setTimeout(() => {
      stage.dataset.pulse = "false";
    }, timingMs("motion-stage"));
  }

  if (!mapCompletePlayed && wipedTiles.size >= totalMapTiles && totalMapTiles > 0) {
    mapCompletePlayed = true;
    $("wipe-map").dataset.complete = "true";
  }
}

function onKeySwallowed(rawLabel: string) {
  lastSwallowedAt = Date.now();
  lastKeyCount += 1;
  pauseThemeTwinkleForTyping();
  lightMapTile(resolveTileId(rawLabel));
}

// ---------- Suds Trail ----------
const trailEl = $("suds-trail");
let lastTrailAt = 0;

window.addEventListener("pointermove", (e) => {
  if (!isPrimary || unlocking || reducedMotion.matches) return;
  const now = Date.now();
  if (now - lastSwallowedAt < TRAIL_TYPING_PAUSE_MS) return;
  if (now - lastTrailAt < TRAIL_THROTTLE_MS) return;
  if (!acquireDecorative("trail", 500)) return;
  lastTrailAt = now;

  const dot = document.createElement("span");
  dot.className = "hb-suds-dot";
  dot.style.left = `${e.clientX}px`;
  dot.style.top = `${e.clientY}px`;
  trailEl.append(dot);
  while (trailEl.children.length > MAX_TRAIL_DOTS) {
    trailEl.firstElementChild!.remove();
  }
  window.setTimeout(() => dot.remove(), 500);
});

// ---------- Error Handling ----------
function showError(message: string) {
  bootFailed = true;
  $("overlay").dataset.ready = "true";
  $("countdown").hidden = true;
  $("forever").hidden = true;
  $("arming").hidden = true;
  $("play").hidden = true;
  $("error-text").textContent = message;
  $("overlay-error").hidden = false;
}

function clearError() {
  bootFailed = false;
  $("overlay-error").hidden = true;
}

function renderEscapeKeys(platform: string) {
  const keys = $("escape-keys");
  keys.replaceChildren(
    ...escapeKeys(platform).map((key) => {
      const element = document.createElement("kbd");
      element.textContent = key;
      return element;
    }),
  );
}

$("retry-btn").addEventListener("click", () => {
  clearError();
  void boot();
});

$("force-unlock-btn").addEventListener("click", () => {
  triggerUnlock();
});

// ---------- State Rendering ----------
function renderState(s: LockState) {
  if (s.error) {
    showError(s.error);
    return;
  }
  if (bootFailed) return;

  if (s.phase === "idle") {
    setSpaceProgress(0);
    if (!inTauri) location.href = "index.html";
    return;
  }

  if (s.phase === "arming") {
    setSpaceProgress(0);
    $("arming").hidden = false;
    $("countdown").hidden = true;
    $("forever").hidden = true;
    $("play").hidden = true;
    const secs = Math.max(1, Math.ceil((s.armingMsLeft ?? 0) / 1000));
    $("arming-count").textContent = `${secs} s`;
    return;
  }

  // Locked
  $("arming").hidden = true;
  $("play").hidden = !isPrimary;
  $("wipe-map-wrap").hidden = !isPrimary;

  lastKeyCount = Math.max(lastKeyCount, s.keysIgnored);

  const timed = s.totalMs != null && s.remainingMs != null;
  $("countdown").hidden = !timed;
  $("forever").hidden = timed;

  if (!timed) {
    inCaution = false;
    $("overlay").dataset.caution = "false";
    setSpaceProgress(0);
    const fc = $("forever-count");
    fc.hidden = false;
    fc.textContent = lastKeyCount === 1 ? "1 key ignored" : `${lastKeyCount} keys ignored`;
    return;
  }

  const left = s.remainingMs!;
  inCaution = left <= CAUTION_MS;
  $("overlay").dataset.caution = String(inCaution);
  $("countdown").classList.toggle("hb-overlay__timer--caution", inCaution);

  $("time").textContent = formatClock(left);
  setSpaceProgress(s.totalMs! > 0 ? (s.totalMs! - left) / s.totalMs! : 1);

  // Screen readers: every 10 s, every second in the caution window.
  const step = inCaution ? 1000 : 10_000;
  const bucket = Math.ceil(left / step);
  if (bucket !== lastAnnounced) {
    lastAnnounced = bucket;
    $("countdown").setAttribute("aria-label", `${formatClock(left)} left`);
  }
}

// ---------- Hold to Unlock ----------
function triggerUnlock() {
  if (unlocking) return;
  unlocking = true;
  $("overlay").dataset.unlocking = "true";
  void api.unlock().catch(() => {
    unlocking = false;
    delete $("overlay").dataset.unlocking;
    showError("Couldn't unlock right now. Try pressing Ctrl+Alt+U.");
  });
}

const holdLabel = $("hold-label");
const holdTooltip = $("hold-tooltip");
wireHold($("hold") as HTMLButtonElement, triggerUnlock, holdLabel, {
  onStart() {
    holdTooltip.dataset.visible = "true";
    holdTooltip.setAttribute("aria-hidden", "false");
    holdLabel.textContent = "Keep holding…";
  },
  onEnd() {
    holdTooltip.dataset.visible = "false";
    holdTooltip.setAttribute("aria-hidden", "true");
  },
});

// ---------- Boot ----------
let listenersBound = false;

async function boot() {
  const timeout = window.setTimeout(() => {
    if ($("overlay").dataset.ready !== "true") {
      showError("Lock overlay took too long to respond.");
    }
  }, BOOT_TIMEOUT_MS);

  try {
    const [p, initialState, primary] = await Promise.all([
      api.permissions(),
      api.getState(),
      detectPrimaryOverlay(),
    ]);
    window.clearTimeout(timeout);
    if (bootFailed) clearError();

    isPrimary = primary;
    $("overlay").dataset.primary = String(isPrimary);
    renderEscapeKeys(p.platform);
    if (isPrimary) initWipeMap(p.platform);

    renderState(initialState);
    $("overlay").dataset.ready = "true";

    if (!listenersBound) {
      listenersBound = true;
      await api.onState(renderState);
      await api.onKeySwallowed(onKeySwallowed);
    }
  } catch {
    window.clearTimeout(timeout);
    showError("Couldn't connect to Hushboard. You can retry or force unlock.");
  }
}

void boot();
