# LockOverlay

The full-screen view shown while the keyboard is locked. Calm, clear at arm's length, and lightly playful—built strictly on Clay & Sand tokens, with the pointer exit anchored at the bottom.

**Order, top to bottom:**
1. **Top utility bar (`.hb-overlay__top`):** low-contrast pointer-only `"Dark screen"` / `"Light screen"` toggle (`data-theme`) so users in OS Light Mode can inspect smudges on a dark surface without changing system settings.
2. **Status pill (`.hb-overlay__status`) + Reassurance (`.hb-overlay__reassure`):** `"Keyboard locked"` with a breathing `seal` dot (`"Unlocking soon"` in `caution` during the final 10 s), paired with `"Key presses are ignored · Your mouse and trackpad still work"`.
3. **Hero countdown (`.hb-overlay__timer`):** tabular `mono` clock (`1:42`) + `240 × 4 px` `surface-sunken` track with `seal` fill (`caution` in the last `caution-window` 10 s). When duration is `Never`, `.hb-overlay__forever-wrap` shows `"Unlock when you're done"` and a quiet ignored-key count.
4. **Playful layer (`.hb-overlay__play`, primary overlay only):**
   - **Bubble Pop (`.hb-overlay__bubbles`):** up to 6 rising translucent bubbles holding `.hb-key--swallowed` keycaps (auto-cleared after 2400 ms idle, debounced for held keys, batched on bursts).
   - **Wipe Map (`.hb-wipe-map`):** compact 30-tile keyboard silhouette that lights pressed keys in `suds` with a `"n / 30 keys wiped"` counter and a one-time `"Squeaky clean"` shimmer on completion. Hidden on viewports `< 700 px` tall or `< 340 px` wide.
   - **Microcopy (`.hb-overlay__caption`):** calm rotating line (`>= 6 s` cooldown).
5. **Exit group (`.hb-overlay__exit`):** full-spec `HoldButton` (`>= 248 × 56 px`, `2 px` `seal` border, `square-unlock-02` icon, `"Hold to unlock"` → `"Keep holding…"` → `"Unlocking"`), early-release hint (`"Hold for 1.5 s to unlock"`), and `"or press"` shortcut chips.

**Rules:**
- The overlay covers every display on top of all windows, but it is NOT a security lock screen. No password; the pointer stays live (leaving a subtle `suds` pointer trail while not typing).
- Timer, status, and `HoldButton` never shift while bubbles or map tiles animate.
- Motion budget caps simultaneous decorative animations at 2. Under `prefers-reduced-motion: reduce`, decorative motion stops while `HoldButton` progress fill and the timer track glide remain active.
- Boot waits for `permissions()` and `getState()` in parallel (`data-ready="false"` prevents `–:––` flash) and surfaces an inline `danger` banner (`Retry` + `Force unlock`) if IPC fails or stalls past 600 ms.
- Key labels live in DOM memory only (max 6, `<= 2400 ms`); nothing typed is ever persisted or logged.
