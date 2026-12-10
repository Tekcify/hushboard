import "./styles";
import { api, escapeKeys, formatClock, inTauri, type LockState } from "./api";
import { wireHold } from "./hold";
import { icon } from "./icons";
import { loadSettings } from "./settings";
import { timingMs } from "./tokens";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const CAUTION_MS = timingMs("caution-window");
const BOOT_TIMEOUT_MS = 600;
const MAX_BUBBLES = 6;
const BUBBLE_IDLE_MS = 2400;
const BUBBLE_RISE_MS = timingMs("motion-bubble-rise");
const BUBBLE_POP_MS = timingMs("motion-fast");
const FRESH_MS = 600;
const BURST_WINDOW_MS = 120;
const BURST_LIMIT = 4;
const HELD_DEBOUNCE_MS = 150;
const STUCK_KEY_MS = 5000;
const STUCK_GAP_MS = 450;
const MICROCOPY_COOLDOWN_MS = 6000;
const MICROCOPY_POP_GUARD_MS = 1500;
const MAP_SR_THROTTLE_MS = 5000;
const TRAIL_THROTTLE_MS = 45;
const TRAIL_TYPING_PAUSE_MS = 600;
const MAX_TRAIL_DOTS = 12;
const EARLY_RELEASE_MIN_MS = 40;
const EARLY_FEEDBACK_HOLD_MS = 1200;
const MAX_DECORATIVE_ACTIVE = 2;

const settings = loadSettings();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// ---------- Icons ----------
$("theme-icon").innerHTML = icon("moon-02");
$("hold-icon").innerHTML = icon("square-unlock-02");
$("error-icon").innerHTML = icon("alert-02");

// ---------- Theme Toggle (session-local for smudge inspection) ----------
const root = document.documentElement;
const osDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function activeTheme(): "light" | "dark" {
  const explicit = root.dataset.theme;
  if (explicit === "dark" || explicit === "light") return explicit;
  return osDarkQuery.matches ? "dark" : "light";
}

function syncThemeButton() {
  const dark = activeTheme() === "dark";
  const btn = $("theme-toggle") as HTMLButtonElement;
  btn.setAttribute("aria-pressed", String(dark));
  $("theme-label").textContent = dark ? "Light screen" : "Dark screen";
}

$("theme-toggle").addEventListener("click", () => {
  root.classList.add("hb-overlay-theme-fade");
  const next = activeTheme() === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  syncThemeButton();
});
osDarkQuery.addEventListener("change", () => {
  if (!root.dataset.theme) syncThemeButton();
});
syncThemeButton();

// ---------- Motion Budget (max 2 decorative effects at once) ----------
type DecorativeKind = "bubble" | "tile" | "trail" | "microcopy";
let activeDecorative = 0;

function acquireDecorative(_kind: DecorativeKind, durationMs: number): boolean {
  if (reducedMotion.matches) return false;
  if (activeDecorative >= MAX_DECORATIVE_ACTIVE) return false;
  activeDecorative += 1;
  window.setTimeout(() => {
    activeDecorative = Math.max(0, activeDecorative - 1);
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

// ---------- Wipe Map Definition (30 tiles per layout) ----------
interface MapTile {
  id: string;
  label: string;
  wide?: boolean;
  space?: boolean;
}

function buildMapRows(platform: string): MapTile[][] {
  const modTile: MapTile =
    platform === "macos"
      ? { id: "cmd", label: "⌘", wide: true }
      : { id: "ctrl", label: "ctrl", wide: true };

  return [
    ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"].map((k) => ({ id: k, label: k })),
    ["A", "S", "D", "F", "G", "H", "J", "K", "L"].map((k) => ({ id: k, label: k })),
    ["Z", "X", "C", "V", "B", "N", "M"].map((k) => ({ id: k, label: k })),
    [
      modTile,
      { id: "space", label: "space", space: true },
      { id: "return", label: "return", wide: true },
      { id: "other", label: "···", wide: true },
    ],
  ];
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
  meta: "⌘",
  "⌘": "⌘",
  "⊞": "⊞",
  "⌫": "⌫",
  backspace: "⌫",
  tab: "tab",
  esc: "esc",
  escape: "esc",
};

function normalizeKey(raw: string): { display: string; tileId: string; isModifier: boolean } {
  const lower = raw.trim().toLowerCase();
  const display = FRIENDLY_LABELS[lower] ?? (raw === " " ? "space" : raw);
  const upper = raw.toUpperCase();
  if (/^[A-Z]$/.test(upper)) return { display: upper, tileId: upper, isModifier: false };
  if (display === "space") return { display: "space", tileId: "space", isModifier: false };
  if (display === "return") return { display: "return", tileId: "return", isModifier: false };
  if (display === "⌘") return { display: "⌘", tileId: "cmd", isModifier: true };
  if (display === "ctrl") return { display: "ctrl", tileId: "ctrl", isModifier: true };
  const isModifier = ["shift", "alt", "⊞"].includes(display);
  return { display, tileId: "other", isModifier };
}

// ---------- State ----------
let isPrimary = true;
let totalMapTiles = 30;
let mapBuilt = false;
let mapCompletePlayed = false;
let lastAnnounced = 0;
let lastMapSrAt = 0;
let lastMicrocopyAt = 0;
let lastBubblePopAt = 0;
let currentMicrocopy = "Wipe freely. Ignored keys show up here.";
let lastSwallowedAt = 0;
let lastKeyCount = 0;
let inCaution = false;
let unlocking = false;
let bootFailed = false;

const wipedTiles = new Set<string>();
const tileElements = new Map<string, HTMLElement>();

function initWipeMap(platform: string) {
  if (mapBuilt) return;
  mapBuilt = true;
  const mapEl = $("wipe-map");
  mapEl.dataset.labels = settings.showKeys ? "true" : "false";
  const rows = buildMapRows(platform);
  totalMapTiles = rows.reduce((sum, r) => sum + r.length, 0);

  mapEl.replaceChildren();
  tileElements.clear();

  for (const row of rows) {
    const rowEl = document.createElement("div");
    rowEl.className = "hb-wipe-map__row";
    for (const tile of row) {
      const el = document.createElement("span");
      el.className = `hb-key hb-wipe-map__tile${tile.space ? " hb-key--space" : tile.wide ? " hb-key--wide" : ""}`;
      el.dataset.tileId = tile.id;
      el.textContent = settings.showKeys ? tile.label : "";
      rowEl.append(el);
      tileElements.set(tile.id, el);
    }
    mapEl.append(rowEl);
  }
  updateWipeCounter();
}

function updateWipeCounter() {
  const n = wipedTiles.size;
  $("wipe-count").textContent = `${n} / ${totalMapTiles} keys wiped`;
  const now = Date.now();
  if (n > 0 && now - lastMapSrAt >= MAP_SR_THROTTLE_MS) {
    lastMapSrAt = now;
    $("map-live").textContent = `${n} of ${totalMapTiles} keys wiped`;
  }
}

// ---------- Microcopy ----------
let microcopyTimer: number | undefined;
function setMicrocopy(next: string, force = false) {
  if (next === currentMicrocopy) return;
  const now = Date.now();
  if (!force) {
    if (now - lastMicrocopyAt < MICROCOPY_COOLDOWN_MS) return;
    if (now - lastBubblePopAt < MICROCOPY_POP_GUARD_MS) return;
  }
  currentMicrocopy = next;
  lastMicrocopyAt = now;
  const el = $("strip-caption");
  const animate = acquireDecorative("microcopy", timingMs("motion-medium"));
  if (!animate) {
    el.textContent = next;
    return;
  }
  el.dataset.swapping = "true";
  window.clearTimeout(microcopyTimer);
  microcopyTimer = window.setTimeout(() => {
    el.textContent = next;
    el.dataset.swapping = "false";
  }, timingMs("motion-medium") / 2);
}

function pickMicrocopy(stuckMessage: string | null) {
  if (stuckMessage) {
    setMicrocopy(stuckMessage, true);
    return;
  }
  if (inCaution) {
    setMicrocopy("Almost done. Unlocking soon.");
    return;
  }
  if (wipedTiles.size >= totalMapTiles && totalMapTiles > 0) {
    setMicrocopy("Squeaky clean.");
    return;
  }
  if (wipedTiles.size >= Math.ceil(totalMapTiles / 2)) {
    setMicrocopy("Halfway. Corners next.");
    return;
  }
  if (lastKeyCount >= 10) {
    setMicrocopy("Nice. Don't forget under the spacebar.");
    return;
  }
  if (lastKeyCount >= 1) {
    setMicrocopy("Got it. That one's ignored.");
    return;
  }
  setMicrocopy("Wipe freely. Ignored keys show up here.");
}

// ---------- Bubble Pop + Key Handling ----------
const bubblesEl = $("bubbles");
let clearBubblesTimer: number | undefined;
const recentArrivals: number[] = [];
const lastBubbleByKey = new Map<string, number>();

let stuckKey = "";
let stuckSince = 0;
let stuckLastAt = 0;
let stuckActive = false;

function removeBubble(bubble: HTMLElement) {
  if (!bubble.isConnected || bubble.dataset.popping === "true") return;
  bubble.dataset.popping = "true";
  lastBubblePopAt = Date.now();
  if (reducedMotion.matches) {
    bubble.remove();
    return;
  }
  window.setTimeout(() => bubble.remove(), BUBBLE_POP_MS);
}

function spawnBubble(display: string, tileId: string, isModifier: boolean) {
  if (!settings.showKeys || !isPrimary) return;
  if (!acquireDecorative("bubble", BUBBLE_SPAWN_GUARD())) return;

  const bubble = document.createElement("span");
  bubble.className = "hb-bubble";
  const cap = document.createElement("span");
  const isWide = display === "space" || display.length > 1 || isModifier;
  cap.className = `hb-key hb-key--swallowed hb-key--fresh${display === "space" ? " hb-key--space" : isWide ? " hb-key--wide" : ""}`;
  cap.textContent = display;
  bubble.append(cap);

  // Align bubble above matching Wipe Map tile when visible.
  const tileEl = tileElements.get(tileId);
  const stripRect = bubblesEl.getBoundingClientRect();
  if (tileEl && stripRect.width > 0 && tileEl.offsetParent !== null) {
    const tileRect = tileEl.getBoundingClientRect();
    const relX = tileRect.left + tileRect.width / 2 - stripRect.left;
    const clampedX = Math.max(40, Math.min(stripRect.width - 40, relX));
    bubble.style.left = `${clampedX}px`;
  } else {
    bubble.style.left = "50%";
  }

  bubblesEl.append(bubble);
  while (bubblesEl.children.length > MAX_BUBBLES) {
    const oldest = bubblesEl.firstElementChild as HTMLElement | null;
    if (!oldest) break;
    oldest.remove();
  }

  window.setTimeout(() => cap.classList.remove("hb-key--fresh"), FRESH_MS);
  window.setTimeout(() => removeBubble(bubble), BUBBLE_RISE_MS);
}

function BUBBLE_SPAWN_GUARD(): number {
  return timingMs("motion-bubble-spawn");
}

function scheduleBubbleClear() {
  window.clearTimeout(clearBubblesTimer);
  clearBubblesTimer = window.setTimeout(() => {
    for (const child of Array.from(bubblesEl.children) as HTMLElement[]) {
      removeBubble(child);
    }
    if (!stuckActive) pickMicrocopy(null);
  }, BUBBLE_IDLE_MS);
}

function lightMapTile(tileId: string) {
  if (!isPrimary) return;
  const tile = tileElements.get(tileId) ?? tileElements.get("other");
  if (!tile) return;

  const firstLit = !wipedTiles.has(tileId);
  if (firstLit) {
    wipedTiles.add(tileId);
    tile.dataset.wiped = "true";
    updateWipeCounter();
  }

  if (acquireDecorative("tile", timingMs("motion-reset"))) {
    tile.dataset.pressing = "true";
    window.setTimeout(() => {
      tile.dataset.pressing = "false";
    }, timingMs("motion-reset"));
  }

  if (!mapCompletePlayed && wipedTiles.size >= totalMapTiles && totalMapTiles > 0) {
    mapCompletePlayed = true;
    $("wipe-map").dataset.complete = "true";
    setMicrocopy("Squeaky clean.", true);
  }
}

let burstBatch: { display: string; tileId: string; isModifier: boolean }[] = [];
let burstTimer: number | undefined;

function flushBurst() {
  burstTimer = undefined;
  if (!burstBatch.length) return;
  const tail = burstBatch.slice(-2);
  burstBatch = [];
  for (const item of tail) {
    spawnBubble(item.display, item.tileId, item.isModifier);
  }
}

function onKeySwallowed(rawLabel: string) {
  const now = Date.now();
  lastSwallowedAt = now;
  lastKeyCount += 1;

  const { display, tileId, isModifier } = normalizeKey(rawLabel);

  // Stuck key detection (> 5 s continuous repeat of the same key)
  if (rawLabel === stuckKey && now - stuckLastAt <= STUCK_GAP_MS) {
    stuckLastAt = now;
    if (!stuckActive && now - stuckSince >= STUCK_KEY_MS) {
      stuckActive = true;
      pickMicrocopy("A key seems stuck. That's fine, it's ignored.");
    }
  } else {
    stuckKey = rawLabel;
    stuckSince = now;
    stuckLastAt = now;
    stuckActive = false;
  }

  // Always light map tile and keep counter accurate.
  lightMapTile(tileId);
  scheduleBubbleClear();

  if (stuckActive) return;

  // Held-key debounce (same key within 150 ms does not spawn duplicate bubbles).
  const prevKeyAt = lastBubbleByKey.get(rawLabel) ?? 0;
  if (now - prevKeyAt < HELD_DEBOUNCE_MS) return;
  lastBubbleByKey.set(rawLabel, now);

  // Burst batching (> 4 keys within 120 ms spawns only the 2 most recent bubbles).
  while (recentArrivals.length && now - recentArrivals[0] > BURST_WINDOW_MS) {
    recentArrivals.shift();
  }
  recentArrivals.push(now);

  if (recentArrivals.length > BURST_LIMIT) {
    burstBatch.push({ display, tileId, isModifier });
    if (burstTimer === undefined) {
      burstTimer = window.setTimeout(flushBurst, BURST_WINDOW_MS);
    }
  } else {
    spawnBubble(display, tileId, isModifier);
  }

  pickMicrocopy(null);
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
    if (!inTauri) location.href = "index.html";
    return;
  }

  if (s.phase === "arming") {
    $("arming").hidden = false;
    $("countdown").hidden = true;
    $("forever").hidden = true;
    $("play").hidden = true;
    $("status-label").textContent = "Locking soon…";
    const secs = Math.max(1, Math.ceil((s.armingMsLeft ?? 0) / 1000));
    $("arming-count").textContent = `${secs} s`;
    return;
  }

  // Locked
  $("arming").hidden = true;
  $("play").hidden = !isPrimary;
  $("wipe-map-wrap").hidden = !isPrimary;
  $("bubbles").hidden = !settings.showKeys || !isPrimary;

  lastKeyCount = Math.max(lastKeyCount, s.keysIgnored);

  const timed = s.totalMs != null && s.remainingMs != null;
  $("countdown").hidden = !timed;
  $("forever").hidden = timed;

  if (!timed) {
    inCaution = false;
    $("status").classList.remove("hb-overlay__status--caution");
    $("status-label").textContent = "Keyboard locked";
    const fc = $("forever-count");
    fc.hidden = lastKeyCount === 0;
    if (lastKeyCount > 0) {
      fc.textContent = lastKeyCount === 1 ? "1 key ignored" : `${lastKeyCount} keys ignored`;
    }
    return;
  }

  const left = s.remainingMs!;
  inCaution = left <= CAUTION_MS;
  $("countdown").classList.toggle("hb-overlay__timer--caution", inCaution);
  $("status").classList.toggle("hb-overlay__status--caution", inCaution);
  $("status-label").textContent = inCaution ? "Unlocking soon" : "Keyboard locked";

  $("time").textContent = formatClock(left);
  $("bar").style.transform = `scaleX(${Math.max(0, Math.min(1, left / s.totalMs!))})`;

  if (inCaution) pickMicrocopy(null);

  // Screen readers: every 10 s, every second in the caution window.
  const step = inCaution ? 1000 : 10_000;
  const bucket = Math.ceil(left / step);
  if (bucket !== lastAnnounced) {
    lastAnnounced = bucket;
    $("countdown").setAttribute("aria-label", `${formatClock(left)} left`);
  }
}

// ---------- Hold to Unlock ----------
let feedbackTimer: number | undefined;
function showEarlyFeedback() {
  const fb = $("hold-feedback");
  fb.dataset.visible = "true";
  window.clearTimeout(feedbackTimer);
  feedbackTimer = window.setTimeout(() => {
    fb.dataset.visible = "false";
  }, EARLY_FEEDBACK_HOLD_MS);
}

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
wireHold($("hold") as HTMLButtonElement, triggerUnlock, holdLabel, {
  onStart() {
    $("hold-feedback").dataset.visible = "false";
    holdLabel.textContent = "Keep holding…";
  },
  onEarlyRelease(heldMs) {
    if (heldMs > EARLY_RELEASE_MIN_MS) showEarlyFeedback();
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
    $("escape-keys").innerHTML = escapeKeys(p.platform).map((k) => `<kbd>${k}</kbd>`).join("");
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
