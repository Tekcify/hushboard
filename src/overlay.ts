import "./styles";
import { api, escapeKeys, formatClock, inTauri, type LockState } from "./api";
import { wireHold } from "./hold";
import { icon, themeDarkSceneSvg, themeLightSceneSvg, themeMoonFaceSvg, themeSunFaceSvg } from "./icons";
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
const MAP_SR_THROTTLE_MS = 5000;
const TRAIL_THROTTLE_MS = 45;
const TRAIL_TYPING_PAUSE_MS = 600;
const STACK_SETTLE_MS = timingMs("motion-stack-settle");
const MAX_TRAIL_DOTS = 12;
const EARLY_RELEASE_MIN_MS = 40;
const EARLY_FEEDBACK_HOLD_MS = 1200;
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
type DecorativeKind = "bubble" | "tile" | "trail" | "sweep";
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
let lastSwallowedAt = 0;
let lastKeyCount = 0;
let inCaution = false;
let unlocking = false;
let bootFailed = false;

type ProgressMode = "timed" | "never";
const progressEl = $("progress");
const progressFrameEl = $("progress-frame");
const progressSlotsEl = $("progress-slots");
const progressIncomingEl = $("progress-incoming");
const compactProgressQuery = window.matchMedia("(max-width: 319px)");
let progressSlotCount = 0;
let progressBlocks: HTMLElement[] = [];
let progressSlots: HTMLElement[] = [];
let progressMode: ProgressMode | null = null;
let progressTotalMs: number | null = null;
let progressLastLeft: number | null = null;
let incomingTilt = 0;
let lastTiltAt = 0;

function ensureProgressSlots() {
  const nextCount = compactProgressQuery.matches ? 6 : 10;
  if (progressSlotCount === nextCount && progressBlocks.length === nextCount) return;

  progressSlotCount = nextCount;
  progressBlocks = [];
  progressSlots = [];
  progressSlotsEl.replaceChildren();
  progressSlotsEl.style.setProperty("--progress-slot-count", String(nextCount));

  for (let i = 0; i < nextCount; i += 1) {
    const slot = document.createElement("span");
    slot.className = "hb-progress-stack__slot";
    slot.dataset.index = String(i);
    const block = document.createElement("span");
    block.className = "hb-key hb-progress-stack__block";
    block.dataset.filled = "false";
    block.setAttribute("aria-hidden", "true");
    slot.append(block);
    progressSlotsEl.append(slot);
    progressSlots.push(slot);
    progressBlocks.push(block);
  }
}

function resetProgressBlocks(filled = false) {
  progressBlocks.forEach((block) => {
    block.dataset.filled = filled ? "true" : "false";
    block.dataset.settling = "false";
    block.dataset.ripple = "false";
    block.style.removeProperty("--stack-ripple-delay");
    block.style.removeProperty("transform");
    block.style.removeProperty("opacity");
  });
  progressSlots.forEach((slot) => {
    if (filled) slot.dataset.filled = "true";
    else slot.removeAttribute("data-filled");
  });
}

function fillProgressBlock(logicalIndex: number, settle: boolean) {
  const physicalIndex = progressSlotCount - 1 - logicalIndex;
  const block = progressBlocks[physicalIndex];
  const slot = progressSlots[physicalIndex];
  if (!block || !slot || block.dataset.filled === "true") return;

  block.dataset.filled = "true";
  slot.dataset.filled = "true";
  block.style.removeProperty("transform");
  block.style.removeProperty("opacity");
  if (settle && !reducedMotion.matches) {
    block.dataset.settling = "true";
    window.setTimeout(() => {
      block.dataset.settling = "false";
    }, STACK_SETTLE_MS);
  }
}

function fillProgressBlocks(count: number, settleLast = false) {
  for (let i = 0; i < progressSlotCount; i += 1) {
    if (i < count) {
      fillProgressBlock(i, settleLast && i === count - 1);
    } else {
      const physicalIndex = progressSlotCount - 1 - i;
      const block = progressBlocks[physicalIndex];
      const slot = progressSlots[physicalIndex];
      if (block && slot) {
        block.dataset.filled = "false";
        block.dataset.settling = "false";
        block.dataset.ripple = "false";
        block.style.removeProperty("transform");
        block.style.removeProperty("opacity");
        slot.removeAttribute("data-filled");
      }
    }
  }
}

function renderTimedExit(left: number, totalMs: number) {
  const ratio = totalMs > 0 ? Math.max(0, Math.min(1, left / totalMs)) : 0;
  $("bar").style.transform = `scaleX(${ratio.toFixed(4)})`;

  const exactRemaining = ratio * progressSlotCount;
  const activeIndex = exactRemaining >= progressSlotCount ? -1 : Math.floor(exactRemaining);
  const slotDuration = progressSlotCount > 0 ? totalMs / progressSlotCount : totalMs;
  const fadeWindowMs = Math.min(1500, slotDuration * 0.45);
  const slotRemainingMs = activeIndex >= 0 ? (exactRemaining - activeIndex) * slotDuration : 0;
  const exitProgress =
    activeIndex >= 0 && fadeWindowMs > 0 && slotRemainingMs <= fadeWindowMs
      ? Math.max(0, Math.min(1, 1 - slotRemainingMs / fadeWindowMs))
      : 0;

  for (let i = 0; i < progressSlotCount; i += 1) {
    const block = progressBlocks[i];
    const slot = progressSlots[i];
    if (!block || !slot) continue;

    if (left <= 0 || (activeIndex >= 0 && i > activeIndex)) {
      block.dataset.filled = "false";
      slot.removeAttribute("data-filled");
      block.style.removeProperty("transform");
      block.style.removeProperty("opacity");
    } else if (i === activeIndex && exitProgress > 0) {
      block.dataset.filled = "true";
      slot.dataset.filled = "true";
      if (reducedMotion.matches) {
        block.style.removeProperty("transform");
      } else {
        const lift = -14 * exitProgress;
        const scale = 1 - 0.08 * exitProgress;
        const tilt = incomingTilt * exitProgress;
        block.style.transform = `translateY(${lift.toFixed(2)}px) scale(${scale.toFixed(3)}) rotate(${tilt.toFixed(2)}deg)`;
      }
      block.style.opacity = Math.max(0, 1 - exitProgress).toFixed(3);
    } else {
      block.dataset.filled = "true";
      slot.dataset.filled = "true";
      block.style.removeProperty("transform");
      block.style.removeProperty("opacity");
    }
  }
}

function syncTimedProgress(left: number, totalMs: number) {
  ensureProgressSlots();
  if (progressMode !== "timed" || progressTotalMs !== totalMs) {
    resetProgressBlocks(true);
    progressMode = "timed";
    progressTotalMs = totalMs;
    progressIncomingEl.dataset.never = "false";
    progressIncomingEl.style.animation = "none";
  }

  progressLastLeft = left;
  progressIncomingEl.hidden = true;
  renderTimedExit(left, totalMs);
}

function syncNeverProgress(keyCount: number) {
  ensureProgressSlots();
  if (progressMode !== "never" || progressTotalMs !== null) {
    resetProgressBlocks(false);
    progressMode = "never";
    progressTotalMs = null;
    progressIncomingEl.dataset.never = "true";
    progressIncomingEl.style.animation = "";
    progressIncomingEl.style.opacity = "1";
    progressIncomingEl.style.removeProperty("transform");
  }

  const blockCount = Math.floor(keyCount / 10) % (progressSlotCount + 1);
  fillProgressBlocks(blockCount);
  progressIncomingEl.hidden = false;
}

function updateIncomingTilt(e: PointerEvent) {
  if (reducedMotion.matches || progressEl.hidden || progressMode !== "timed") return;
  const now = performance.now();
  if (now - lastTiltAt < TRAIL_THROTTLE_MS) return;
  lastTiltAt = now;

  const rect = progressFrameEl.getBoundingClientRect();
  const dx = Math.max(rect.left - e.clientX, 0, e.clientX - rect.right);
  const dy = Math.max(rect.top - e.clientY, 0, e.clientY - rect.bottom);
  if (Math.hypot(dx, dy) > 80) {
    incomingTilt = 0;
  } else {
    const offset = Math.max(-1, Math.min(1, (e.clientY - (rect.top + rect.height / 2)) / 80));
    incomingTilt = offset * 6;
  }
  if (progressLastLeft !== null && progressTotalMs !== null) {
    renderTimedExit(progressLastLeft, progressTotalMs);
  }
}

compactProgressQuery.addEventListener("change", () => {
  if (progressMode === "timed" && progressTotalMs !== null) {
    ensureProgressSlots();
    syncTimedProgress(progressLastLeft ?? progressTotalMs, progressTotalMs);
  } else if (progressMode === "never") {
    ensureProgressSlots();
    syncNeverProgress(lastKeyCount);
  }
});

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
  const ratio = totalMapTiles > 0 ? Math.min(1, n / totalMapTiles) : 0;
  $("wipe-stage").style.setProperty("--wipe-progress", ratio.toFixed(3));
  const now = Date.now();
  if (n > 0 && now - lastMapSrAt >= MAP_SR_THROTTLE_MS) {
    lastMapSrAt = now;
    $("map-live").textContent = `${n} of ${totalMapTiles} keys wiped`;
  }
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
    const stage = $("wipe-stage");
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
  if (progressMode === "never" && !progressEl.hidden) syncNeverProgress(lastKeyCount);
  pauseThemeTwinkleForTyping();

  const { display, tileId, isModifier } = normalizeKey(rawLabel);

  // Stuck key detection (> 5 s continuous repeat of the same key)
  if (rawLabel === stuckKey && now - stuckLastAt <= STUCK_GAP_MS) {
    stuckLastAt = now;
    if (!stuckActive && now - stuckSince >= STUCK_KEY_MS) {
      stuckActive = true;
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

}

// ---------- Suds Trail ----------
const trailEl = $("suds-trail");
let lastTrailAt = 0;

window.addEventListener("pointermove", (e) => {
  if (!isPrimary || unlocking || reducedMotion.matches) return;
  updateIncomingTilt(e);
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
  $("progress").hidden = true;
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
  $("shortcut-hint").hidden = false;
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
    $("progress").hidden = true;
    if (!inTauri) location.href = "index.html";
    return;
  }

  if (s.phase === "arming") {
    $("arming").hidden = false;
    $("countdown").hidden = true;
    $("progress").hidden = true;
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
  $("bubbles").hidden = !settings.showKeys || !isPrimary;
  $("progress").hidden = false;

  lastKeyCount = Math.max(lastKeyCount, s.keysIgnored);

  const timed = s.totalMs != null && s.remainingMs != null;
  $("countdown").hidden = !timed;
  $("forever").hidden = timed;

  if (!timed) {
    inCaution = false;
    $("overlay").dataset.caution = "false";
    $("progress").dataset.mode = "never";
    $("progress").dataset.caution = "false";
    $("bar").style.transform = "scaleX(0)";
    syncNeverProgress(lastKeyCount);
    const fc = $("forever-count");
    fc.hidden = false;
    fc.textContent = lastKeyCount === 1 ? "1 key ignored" : `${lastKeyCount} keys ignored`;
    return;
  }

  const left = s.remainingMs!;
  inCaution = left <= CAUTION_MS;
  $("overlay").dataset.caution = String(inCaution);
  $("countdown").classList.toggle("hb-overlay__timer--caution", inCaution);
  $("progress").dataset.mode = "timed";
  $("progress").dataset.caution = String(inCaution);

  $("time").textContent = formatClock(left);
  $("bar").style.transform = `scaleX(${Math.max(0, Math.min(1, left / s.totalMs!))})`;
  syncTimedProgress(left, s.totalMs!);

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
