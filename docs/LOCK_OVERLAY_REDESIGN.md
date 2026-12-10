# Lock Overlay Redesign: Final Spec (Calm, Clear, Playful)

**Vertical slice:** Full-screen lock overlay (`overlay.html`, `src/overlay.ts`, `LockOverlay`)  
**Goal:** A lock screen that reads at arm's length, can't be exited by accident, and makes wiping a keyboard feel a little delightful. It stays 100% inside the Clay & Sand design system.

> **Status:** This is a specification. Nothing here has been built or run yet. All timings in Section 5 are starting values to tune on a real screen, not measured results.

---

## 1. Project Context (Verify Before Editing)

- **Stack (`package.json`):** Vite (`^8.3.0`), TypeScript (`^7.0.2`), Tauri 2 (`@tauri-apps/api ^2.12.0`, `@tauri-apps/cli ^2.12.0`), bundled Fontsource fonts (`bricolage-grotesque`, `instrument-sans`, `onest`, `jetbrains-mono`). No Tailwind, Zod, or `src/components/ui/`. Hushboard uses a token-driven CSS design system.
- **Authoritative docs:**
  - [design-system/project/README.md](file:///C:/Dev/hushboard/design-system/project/README.md) (voice, tone, safety timings, iconography)
  - [design-system/project/tokens.json](file:///C:/Dev/hushboard/design-system/project/tokens.json) (installed at runtime by [src/tokens.ts](file:///C:/Dev/hushboard/src/tokens.ts))
  - [design-system/project/components/LockOverlay/README.md](file:///C:/Dev/hushboard/design-system/project/components/LockOverlay/README.md) and [preview.html](file:///C:/Dev/hushboard/design-system/project/components/LockOverlay/preview.html)
  - [design-system/project/components/HoldButton/README.md](file:///C:/Dev/hushboard/design-system/project/components/HoldButton/README.md)
  - [design-system/project/components/Keycap/README.md](file:///C:/Dev/hushboard/design-system/project/components/Keycap/README.md)
- **Files in scope:** [overlay.html](file:///C:/Dev/hushboard/overlay.html), [src/overlay.ts](file:///C:/Dev/hushboard/src/overlay.ts), [src/hold.ts](file:///C:/Dev/hushboard/src/hold.ts), [src/icons.ts](file:///C:/Dev/hushboard/src/icons.ts), [src/api.ts](file:///C:/Dev/hushboard/src/api.ts), [design-system/project/components/bundle.css](file:///C:/Dev/hushboard/design-system/project/components/bundle.css), [src/app.css](file:///C:/Dev/hushboard/src/app.css), and [design-system/project/tokens.json](file:///C:/Dev/hushboard/design-system/project/tokens.json) (if adding motion tokens).
- **Read-only backend reference:** [src-tauri/src/lib.rs](file:///C:/Dev/hushboard/src-tauri/src/lib.rs#L153-L320) (`open_overlays`, `close_overlays`, `TICK = 200 ms`, `SwallowedPayload`) and [crates/keylock/src/lib.rs](file:///C:/Dev/hushboard/crates/keylock/src/lib.rs#L90-L97) (`Event::Swallowed { label }`).
- **Leave untouched:** `package-lock.json` (already modified before this work).

### Codebase Integration Notes (Checked Against Current Repo)
- **Swallowed key labels (`key-swallowed`):** Currently, Rust emits `{ label: String }` where `label` is `"A"`, `"space"`, `"⏎"`, or `"·"` when there is no simple legend ([crates/keylock/src/lib.rs](file:///C:/Dev/hushboard/crates/keylock/src/lib.rs#L92-L94)).
  - Keeping this vertical slice frontend-only means `"·"` should map gracefully to `"key"` and light the generic `"other"` tile on the Wipe Map (and printable/known labels map to their matching tiles).
  - In the browser simulator ([src/api.ts](file:///C:/Dev/hushboard/src/api.ts#L161)), we can also map `Shift`, `Control`, `Alt`, `Meta`, `Backspace`, `Tab`, and `Escape` to friendly labels so all Bubble Pop and Wipe Map rules can be exercised in `npm run dev`. *(Optional follow-up outside this slice: emit richer non-character key labels in `crates/keylock` if desired on desktop.)*
- **Primary vs. secondary monitors:** [src-tauri/src/lib.rs](file:///C:/Dev/hushboard/src-tauri/src/lib.rs#L159) names overlay windows `overlay-0`, `overlay-1`, etc., with `focused(i == 0)`. In Tauri, `getCurrentWebviewWindow().label === "overlay-0"` identifies the primary overlay (default `true` in browser mode).

---

## 2. How It Works

Hushboard sits between the keyboard and the OS and swallows every key press. The overlay is a full-screen window per display. It never blocks the pointer, so the user always has a way out:

1. **Hold the button for 1.5 s.** The hold is deliberate, so a cloth brush can't trigger it.
2. **Press `Ctrl + Alt + U`** (`⌃⌥U` on macOS).
3. **Let the timer run out.** A timed lock never exceeds 10 minutes (`MAX_LOCK` in `lib.rs`).

The overlay answers three questions at a glance:

| Question | Answer on screen |
|---|---|
| **Is it locked?** | Status pill with a breathing `--seal` dot, plus `"Key presses are ignored · Your mouse and trackpad still work"` |
| **When does it end?** | Large tabular countdown and a slim progress track, shifting to `--caution` in the last `10 s` |
| **How do I get out?** | A full-size `HoldButton` with icon, fill sweep, and shortcut hint |

---

## 3. Design Audit: What the Current Screen Gets Wrong

1. **No "pointer still works" reassurance.** [design-system/project/README.md](file:///C:/Dev/hushboard/design-system/project/README.md#L9) requires it. The screen only says `"Keyboard locked"`, so first-time users may think the laptop froze.
2. **Cryptic key strip** (e.g. `H U G · · 4`). Keycap borders and backgrounds are stripped in `bundle.css`, and non-character keys show as `·`. It never auto-clears (whereas `island.ts` clears after `2400 ms`), and `LockState.keysIgnored` is never shown.
3. **Undersized HoldButton.** [HoldButton/README.md](file:///C:/Dev/hushboard/design-system/project/components/HoldButton/README.md) says at least `240 × 56 px` with icon and label. The overlay shrinks it to `200 × 44 px`, drops the border and icon, and gives no hint that you must *hold*.
4. **Progress timing mismatch.** The bar uses a `1 s` linear transition while updates arrive every `200 ms` (in both Rust `TICK` and browser sim). The caution window never updates the status text to `"Unlocking soon"`.
5. **Boot flash and no failure states.** `boot()` awaits `permissions()` then `getState()` in series, so `–:––` and an empty shortcut chip flash. There is no `try/catch`, no `arming` handling, and no recovery UI.
6. **Smudge inspection on light screens.** A dark surface shows smudges better. Light-mode users get bright sand (`#f7f3ed`) by default.

---

## 4. Target Design

### 4.1 Layout (Single Calm Composition)

`grid-template-rows: auto 1fr auto`

```text
┌───────────────────────────────────────────┐
│                            [☾ Dark screen]│  Top bar (quiet)
│                                           │
│            ● Keyboard locked              │  Status pill
│   Key presses ignored · mouse still works │  Reassurance
│                                           │
│                  0:46                     │  Hero timer
│               ▬▬▬▬▬▬▬▬▬▬                  │  240 × 4 track
│                                           │
│        (H)  (U)  (G)    ← bubbles         │  Fixed-height strip
│      ┌ keyboard wipe map  23/30 ┐         │
│                                           │
│       [ 🔓  Hold to unlock ]              │  HoldButton ≥ 248 × 56
│        or press ⌃ ⌥ U                     │
└───────────────────────────────────────────┘
```

**Rules:**
- The **timer, status, and HoldButton never move.** Strip and map have reserved heights, so nothing causes layout shift.
- Center stack: `max-width: 560px`, `gap: var(--space-4)`.
- The top bar is low-contrast. Its only control is the pointer-only **Dark screen / Light screen** toggle, which sets `data-theme` locally on `document.documentElement` and leaves OS and app settings untouched.

### 4.2 The Playful Layer

- **Bubble Pop (keys become soap bubbles):** Each swallowed key spawns a translucent bubble containing a real keycap (`.hb-key--swallowed`: `--suds` face, `--on-suds` text, `--seal` border). It rises, then pops.
  - Max **6 live bubbles**. Older ones fade progressively.
  - Friendly names replace `·`: Space → `"space"`, Enter → `"return"`, Shift → `"shift"`, Cmd/Win → `"⌘"` / `"⊞"`, fallback unknown → `"key"`.
  - Each bubble is removed `2400 ms` after the last key press (matching [src/island.ts](file:///C:/Dev/hushboard/src/island.ts#L89-L92)).
- **Wipe Map (the game loop):** A compact keyboard silhouette lights each key with a suds sheen as it is pressed. A quiet counter reads `"23 / 30 keys wiped"`. When every key is lit, a one-time `"Squeaky clean"` moment plays.
  - **Honest framing:** The map tracks keys *pressed*, not dirt removed. Copy says `"keys wiped"`, never `"keyboard is clean"`.
  - Separate layouts for macOS and Windows/Linux. Unknown or unmapped keys light a generic `"other"` tile.
- **Suds Trail:** The pointer leaves a faint, quickly fading trail of small `--suds` dots. The mouse still works, so it gets something to do.
- **Microcopy:** One quiet line rotates no faster than every `6 s`:

| Moment | Line |
|---|---|
| Nothing pressed yet | `"Wipe freely. Ignored keys show up here."` |
| First key | `"Got it. That one's ignored."` |
| 10+ keys | `"Nice. Don't forget under the spacebar."` |
| 50% of the map | `"Halfway. Corners next."` |
| Map complete | `"Squeaky clean."` |
| Last 10 s | `"Almost done. Unlocking soon."` |

- **Optional future extras (out of scope for this slice, all off by default):** A soft pop sound (Settings only), a 2-second session recap on unlock (counts only, never stored as history), and a weekly clean-up streak on the main panel (count only).

---

## 5. Interaction and Motion Spec

> Durations and easings below are **starting values**. Map each to the nearest existing token in `design-system/project/tokens.json`. If none exists, add a named motion token there rather than hard-coding a value in CSS or TS.

### 5.1 Motion Budget (The Restraint Rules)

1. **At most two decorative things move at once.** Priority, highest first: HoldButton progress, caution transitions, bubbles, map tile sheen, suds trail, microcopy crossfade. When the budget is full, lower-priority effects are skipped, not queued.
2. **The suds trail pauses while the user is typing** (any key swallowed in the last `600 ms`) and resumes after.
3. **The `"Squeaky clean"` shimmer plays once per lock session.**
4. **Functional motion is never suppressed:** The HoldButton fill and the timer track always run, even under `prefers-reduced-motion: reduce`.
5. **The microcopy crossfade never plays within `1.5 s` of a bubble pop** on the same screen region.

### 5.2 Choreography Table

| Element | Trigger | Motion | Duration | Easing |
|---|---|---|---|---|
| Boot reveal | `data-ready="true"` | Opacity `0 → 1`, `8 px` rise on center stack | `240 ms` (`motion-slow`) | `ease-out` |
| Status dot | Locked | Slow scale pulse `1 → 1.25 → 1` | `2400 ms` loop | `ease-in-out` |
| Timer digits | Each second | No animation (tabular numerals, instant swap) | n/a | n/a |
| Progress fill | Each `200 ms` update | `transform: scaleX` glide | `180 ms` | `linear` |
| Caution shift | `remainingMs <= CAUTION_MS` | Color crossfade on timer, track, dot | `320 ms` | `ease-in-out` |
| Bubble spawn | Key swallowed | Scale `0.6 → 1`, opacity `0 → 1` | `220 ms` | `ease-out` |
| Bubble rise | After spawn | Translate up `24 px` with slight sway | `1600 ms` | `ease-out` |
| Bubble pop | End of life or overflow | Scale `1 → 1.15`, opacity `1 → 0` | `120 ms` (`motion-fast`) | `ease-in` |
| Fresh keycap flash | Newest key | `.hb-key--fresh` highlight, then removed | `600 ms` | `ease-out` |
| Map tile press | Key swallowed | Tile moves down `2 px` and sheen sweeps across | `160 ms` | `ease-out` |
| Map complete | All keys lit | Single shimmer sweep across the map, dot pulses once | `900 ms` | `ease-in-out` |
| Microcopy swap | Context change | Crossfade | `200 ms` | `linear` |
| Hold fill | Pointer down | `--hb-progress` sweep left to right | `1500 ms` (`hold-to-unlock`) | `linear` |
| Hold reset | Early release | Fill returns to `0` | `160 ms` | `ease-out` |
| Early-release hint | Early release | Fade in, hold `1200 ms`, fade out | `160 / 1200 / 160 ms` | `ease-out` |
| Error banner | IPC failure | Fade and `8 px` rise | `200 ms` | `ease-out` |
| Unlocking | Hold complete | Label swap and fade of overlay | `240 ms` (`motion-slow`) | `ease-in` |

### 5.3 Key-Press Feedback

- Bubbles **spawn above the corresponding map tile** when the key is on the map, so cause and effect are visible. Otherwise they spawn at a neutral center point.
- **Fast typists get batching:** If more than `4` keys arrive within `120 ms`, spawn only the `2` most recent bubbles and light *all* the map tiles. Counters still count every key.
- **Held keys:** Repeats of the same key within `150 ms` do not spawn new bubbles. The tile stays lit and the count increases.
- **Stuck key:** If one key repeats for more than `5 s`, stop spawning bubbles for it and show a single quiet line `"A key seems stuck. That's fine, it's ignored."` The lock is unaffected.
- **Modifier-only presses** (`Shift`, `Ctrl`, `Alt`, `Cmd`/`Win`) show a pill labeled with the modifier name rather than a single glyph.

### 5.4 HoldButton Behavior

- Size `min-width: 248px; min-height: 56px`, `2 px` `--seal` border, pill radius (`--radius-pill`), `square-unlock-02` Nucleo Glass icon.
- **Pointer down:** Label becomes `"Keep holding…"`. `--seal` sweeps left to right while text flips to `--on-seal`.
- **Early release (`> 40 ms` and `< 1500 ms`):** Progress snaps back and the hint `"Hold for 1.5 s to unlock"` appears.
- **Pointer leaves the button or `pointercancel`:** Hold cancels and resets.
- **Completion:** Label `"Unlocking"`, button disabled, further `api.unlock()` calls blocked.
- **Keyboard users:** The button itself is not keyboard-activatable for unlock (the keyboard is locked). Focus styling still applies for pointer-plus-assistive-tech users, and the shortcut hint is the keyboard path.

### 5.5 Edge Cases

| Case | Behavior |
|---|---|
| Small display (`< 700 px` tall) | Hide the Wipe Map, keep timer, bubbles, and hold. Never hide the exit. |
| Narrow window | Wipe Map scales down, never below `280 px` wide, otherwise hidden. |
| Multi-monitor | Each overlay window renders its own timer and exit. Bubbles, suds trail, and map are shown on the **primary** overlay (`overlay-0`) only, to avoid duplicated motion. Hold works on any overlay. |
| Unlock from another overlay | All overlays close together via `close_overlays`. |
| IPC returns late | Show boot placeholder only for the first `600 ms`, then show the error banner with **Retry** and **Force unlock**. |
| Phase `arming` | Show `"Locking soon…"` with the `3 s` countdown. No bubbles or map. |
| `showKeys` off | Bubbles and key labels hidden. The map can still light tiles **without labels** (decorative only). |
| Timer reaches `0` | Overlay closes and the app returns to `index.html`. No recap blocks the unlock. |
| Theme toggle during a lock | Colors crossfade over `320 ms`. No layout shift. |

---

## 6. Required UI States

| State | Trigger | Behavior |
|---|---|---|
| **Boot** | Page opens before IPC resolves | `data-ready="false"`: hide `#countdown` and `#forever`, so `–:––` never flashes. `Promise.all([api.permissions(), api.getState()])` resolves, then `data-ready="true"`. |
| **Arming** | `phase === "arming"` | Calm `"Locking soon…"` state with `3 s` countdown. |
| **Empty** | `keysIgnored === 0` | Helper text in a reserved `52 px` strip (`"Wipe freely. Ignored keys show up here."`). |
| **Locked (timed)** | `totalMs != null` | Live countdown, glide track, bubbles, map, HoldButton. |
| **Caution (`<= 10 s`)** | `remainingMs <= timingMs("caution-window")` | Timer, track, and dot move to `--caution`. Status reads `"Unlocking soon"`. |
| **Locked (untimed)** | `totalMs == null` | `"Unlock when you're done"`, plus a quiet count (hidden at `0`). |
| **Map complete** | All keys lit | One-time `"Squeaky clean"` moment. |
| **Error** | IPC rejects, times out (`> 600 ms`), or `s.error != null` | `--danger` banner with `alert-02` icon, **Retry** and **Force unlock** buttons. |
| **Unlocking** | Hold completes or shortcut pressed | `data-done="true"`, disabled, label `"Unlocking"`. |

---

## 7. Accessibility, Theme, and Privacy

- **Semantic tokens only:** Every color, space, radius, font, and timing comes from `var(--*)`. No raw hex or rgb in CSS or TS.
- **Native controls:** `<button type="button">` for hold, theme toggle, Retry, and Force unlock. Never clickable `<div>` or `<span>`.
- **Focus:** `:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }`. Ring contrast `>= 3:1` in both themes.
- **Screen readers:**
  - `role="timer"` with a throttled `aria-label` (every `10 s`, then every `1 s` in the caution window).
  - `aria-live="polite"` on status, microcopy/stuck-key notice, and unlock feedback.
  - Bubbles, trail, map tiles, and track are `aria-hidden="true"`.
  - One throttled polite line for map progress (for example, `"23 of 30 keys wiped"`, at most every `5 s`).
- **Reduced motion:** Under `@media (prefers-reduced-motion: reduce)`, remove bubble drift and pop, tile press, trail, shimmer, and boot rise. **Keep** the HoldButton fill and the timer track glide, since they are functional feedback.
- **Privacy invariant:** Key labels exist only in DOM memory for `<= 2400 ms` (max `6`). The wipe map keeps key *ids* in an in-memory session `Set` discarded on unlock. Nothing goes to console, `localStorage`, or disk.

---

## 8. Implementation Steps

Keep changes scoped to the LockOverlay vertical slice.

### Step 1 — Markup ([overlay.html](file:///C:/Dev/hushboard/overlay.html))
- Add `.hb-overlay__top` with `#theme-toggle` (`type="button"`, `aria-pressed="false"`, icon + label span).
- Add `.hb-overlay__center` containing:
  - `#status` (`aria-live="polite"`)
  - `.hb-overlay__reassure` (`"Key presses are ignored · Your mouse and trackpad still work"`)
  - `#countdown` (`role="timer"`, `hidden`) with `#time` and `#bar`
  - `#forever` (`hidden`) with `"Unlock when you're done"` + `#forever-count`
  - `#overlay-error` (`role="alert"`, `hidden`) with icon slot, error text, `#retry-btn`, and `#force-unlock-btn`
  - `.hb-overlay__play` (reserved fixed height) containing `#bubbles` (`aria-hidden="true"`), `#wipe-map` (`aria-hidden="true"`), `#wipe-count`, `#map-live` (polite SR summary), and `#strip-caption` (`aria-live="polite"`)
- Add `.hb-overlay__suds` (`aria-hidden="true"`) overlay layer for pointer trail dots.
- Add `.hb-overlay__exit` with `#hold` (`aria-describedby="hold-hint"`, `#hold-icon` + `#hold-label`), `#hold-feedback` (`aria-live="polite"`), and `#hold-hint` (`or press` + `#escape-keys`).

### Step 2 — Hold Polish ([src/hold.ts](file:///C:/Dev/hushboard/src/hold.ts))
- Extend `wireHold` with an optional fourth `options?: { onStart?: () => void; onEarlyRelease?: (heldMs: number) => void; resetMs?: number }` parameter so [src/island.ts](file:///C:/Dev/hushboard/src/island.ts) keeps working unchanged.
- On `pointerdown`: call `onStart?.()`, set `data-holding="true"`.
- On early release (`pointerup`, `pointercancel`, `pointerleave` before `HOLD_MS`): reset `--hb-progress` to `0` (respecting smooth reset CSS) and call `onEarlyRelease?.(performance.now() - start)`.
- On completion (`p >= 1`): set `button.disabled = true`, `data-done="true"`, label `"Unlocking"`, and invoke `onDone()` once.

### Step 3 — Logic ([src/overlay.ts](file:///C:/Dev/hushboard/src/overlay.ts))
- **Icons via `src/icons.ts` only:** `square-unlock-02`, `moon-02`, `alert-02`. Never raw `<svg>`.
- **Primary monitor detection:** Check Tauri window label (`overlay-0`) when `inTauri === true` (default `true` in browser sim) so bubbles, map, and suds trail run only on the primary display.
- **Parallel boot + 600 ms IPC guard:** Wrap boot in `try/catch`, race `Promise.all([api.permissions(), api.getState()])` against a `600 ms` timeout to show `#overlay-error` if IPC stalls or rejects, and wire **Retry** (`boot()`) and **Force unlock** (`api.unlock()`). Handle `arming` cleanly.
- **Caution & timer rendering:** `CAUTION_MS = timingMs("caution-window")` toggles `--caution` class, updates `#status` (`"Keyboard locked"` ↔ `"Unlocking soon"`), and throttles `role="timer"` `aria-label`.
- **Motion budget controller:** Small helper tracking active decorative animations (max `2` simultaneous) using the Section 5.1 priority order, skipping lower-priority decorative animations when full.
- **Bubble Pop manager:** `MAX_BUBBLES = 6`, `2400 ms` inactivity clear, friendly label normalization (`" "` → `"space"`, `"⏎"` → `"return"`, `"·"` → `"key"`, modifier pills), `120 ms` burst batching (`> 4` keys → spawn `2` bubbles, light all map tiles), `150 ms` held-key debounce, and `5 s` stuck-key detection.
- **Wipe Map:** Compact macOS vs. Windows/Linux keycap grid + `"other"` tile, backed by a session `Set<string>` of lit tile IDs, one-time `"Squeaky clean"` shimmer on completion, and `5 s`-throttled `#map-live` updates. Respects `settings.showKeys` (hides labels/bubbles when off, optionally keeps unlabeled decorative tile glow).
- **Suds Trail:** Throttled `pointermove` spawning capped `--suds` dots, automatically paused for `600 ms` after any swallowed key.
- **Microcopy rotator:** Context-aware line with `>= 6 s` cooldown and `>= 1.5 s` clearance from bubble pops.
- **Theme toggle:** Switches `document.documentElement.dataset.theme` between `"dark"` and OS default / `"light"` (`aria-pressed`), session-local only.

### Step 4 — Styling & Tokens ([tokens.json](file:///C:/Dev/hushboard/design-system/project/tokens.json), [bundle.css](file:///C:/Dev/hushboard/design-system/project/components/bundle.css), [src/app.css](file:///C:/Dev/hushboard/src/app.css))
- Add any missing motion/timing tokens to `design-system/project/tokens.json` (e.g., `motion-caution`, `motion-bubble-rise`, `motion-tile`, `motion-shimmer`, `motion-track`) rather than hard-coding durations in CSS or TS.
- Use `var(--*)` tokens exclusively (animate `transform` and `opacity` only):
  - `.hb-overlay__time`: `clamp(84px, 12vw, 152px)`, `font-variant-numeric: tabular-nums`.
  - `.hb-overlay__bar`: `240px × 4px`, `--surface-sunken` background, `--seal` fill, `transition: transform var(--motion-track, 180ms) linear`.
  - Restore physical `.hb-key` + `.hb-key--swallowed` inside `#bubbles` and `#wipe-map` (`--key-face`, `--key-edge`, `--key-rest`, `--radius-key`, `--suds`, `--on-suds`, `--seal`, `translateY(2px)`).
  - Full-spec `.hb-overlay__hold` (`>= 248 × 56 px`, `2px solid var(--seal)`, `--on-seal` contrast in both Light and Dark themes, crisp `:focus-visible`).
  - Responsive rules hiding `#wipe-map` below `700 px` viewport height or `< 280 px` width while always keeping timer, bubbles, and exit visible.
  - `@media (prefers-reduced-motion: reduce)` suppressing decorative motion while keeping HoldButton fill and timer track glide active.

### Step 5 — Simulator & Docs ([src/api.ts](file:///C:/Dev/hushboard/src/api.ts), [LockOverlay/README.md](file:///C:/Dev/hushboard/design-system/project/components/LockOverlay/README.md), [LockOverlay/preview.html](file:///C:/Dev/hushboard/design-system/project/components/LockOverlay/preview.html))
- Enhance browser simulator `keydown` label mapping in `src/api.ts` so `Shift`, `Control`, `Alt`, `Meta`, `Backspace`, `Tab`, and `Escape` produce friendly labels during `npm run dev` testing.
- Update `LockOverlay/README.md` and `preview.html` to reflect the finalized markup, classes, states, and motion spec.

---

## 9. Testing Playbook

### A. Static Checks (from `C:\Dev\hushboard`)
- `npm run build` — zero `tsc` errors and a clean Vite bundle of `index.html`, `overlay.html`, `island.html`, and `welcome.html`.
- `cargo clippy --workspace --all-targets` (if Rust is installed) — zero warnings.

### B. Browser Simulator (`npm run dev` → `http://localhost:1420`)
1. **Zero-flash boot:** With `"Cover the screen"` on, lock for `30 s`. After the `3 s` arming delay, verify no `–:––` flash and no empty shortcut chip.
2. **Caution window:** In the last `10 s`, verify timer, track, and dot transition smoothly (`320 ms`) to `--caution`, status reads `"Unlocking soon"`, and the overlay returns to `index.html` at `0:00`.
3. **Untimed lock:** Choose `Never`. Verify `#countdown` is hidden, `#forever` shows, and the ignored count rises with each press.
4. **Bubble Pop:** With `"Show the keys you press"` on, press 7+ keys quickly. Verify bubbles never exceed `6`, the newest is brightest, the timer never moves, and after `2.5 s` idle the strip clears back to helper copy. With the setting off, verify bubbles and key labels stay hidden.
5. **Batching and held keys:** Mash 5+ keys within `120 ms` and confirm at most `2` bubbles spawn while all map tiles light. Hold one key and confirm no bubble spam.
6. **Wipe Map:** Verify tiles light and `"n / total keys wiped"` updates. Complete the map and confirm `"Squeaky clean"` fires once. Re-press a lit key and confirm the count does not double.
7. **Motion budget & Suds Trail:** Move the pointer while typing and confirm the trail pauses (`600 ms`) and at most two decorative effects run simultaneously.
8. **HoldButton:**
   - Quick click (`< 500 ms`): progress resets, lock holds, `"Hold for 1.5 s to unlock"` hint appears.
   - Press, drag off, and release: lock holds, progress resets.
   - Full hold (`1500 ms`): `--seal` sweeps, text flips to `--on-seal`, label reads `"Unlocking"`, overlay unlocks with no duplicate `api.unlock()` calls.
9. **Shortcut keycaps:** Verify `?platform=macos` (`⌃ ⌥ U`), `?platform=windows` (`Ctrl Alt U`), and `?platform=linux` (`Ctrl Alt U`), and confirm `Ctrl+Alt+U` unlocks immediately.
10. **Themes:** Test Light and Dark themes. Toggle **Dark screen / Light screen** mid-lock and confirm a `320 ms` crossfade with zero layout shift and full contrast.
11. **Reduced motion:** Enable `prefers-reduced-motion: reduce`; verify bubbles, tile press, trail, and shimmer stop while HoldButton fill and track glide still run.
12. **Keyboard & screen reader:** Tab through controls (crisp `:focus-visible` ring, never clipped). Check `aria-live` regions, throttled timer `aria-label`, `5 s`-throttled map progress line, and `aria-describedby` on `#hold`.
13. **Edge cases:** Shrink viewport height `< 700 px` (map hides, exit stays). Hold one key `> 5 s` (stuck-key message appears, bubbles stop for that key, lock holds).
14. **Error path:** Simulate a rejected or `> 600 ms` stalled `api.getState()`; verify `#overlay-error` appears with working **Retry** and **Force unlock**.
15. **Perf sanity:** Mash the keyboard for `30 s`; verify DOM node count stays bounded (`<= 6` bubbles, capped trail dots) and frame rate holds.
16. **Design-system card:** Open [design-system/project/components/LockOverlay/preview.html](file:///C:/Dev/hushboard/design-system/project/components/LockOverlay/preview.html) and verify it matches.

### C. Desktop (`npm run tauri dev`)
- **Multi-monitor:** `overlay-0`, `overlay-1`, … cover each display edge to edge and stay `always_on_top`. Bubbles, map, and trail show on `overlay-0` only; HoldButton works on any overlay.
- **Real hardware:** `Win`/`Cmd`, `Space`, `Enter`, and `Backspace` are swallowed with no OS shortcuts leaking. Bubbles and map follow without lag.
- **Unlock paths:** Native shortcut and `1.5 s` hold both close all overlay windows cleanly, and normal typing resumes at once.
- **Tuning pass:** Watch choreography on a real display, tune Section 5.2 timings, and record final values in `design-system/project/tokens.json`.

---

## 10. Definition of Done

- [ ] `npm run build` passes with zero errors
- [ ] No raw color, spacing, font, or timing values (tokens only)
- [ ] Timer, status, and HoldButton never shift while bubbles or the map animate
- [ ] Motion budget (max two decorative effects) enforced and tested
- [ ] Every playful element is decorative-only for assistive tech
- [ ] Reduced motion honored; HoldButton fill and track glide preserved
- [ ] Edge cases in Section 5.5 each tested
- [ ] No key content ever persisted or logged
- [ ] Motion timings tuned on a real screen and recorded in `design-system/project/tokens.json`
- [ ] `LockOverlay/README.md` and `preview.html` updated
- [ ] `package-lock.json` left untouched
