// Hold-to-unlock: fills while the pointer is held and fires after the `hold-to-unlock` token
// (1.5 s), so a cloth brushing the trackpad can't end a lock. Shared by the island and the
// full-screen view.
import { timingMs } from "./tokens";

const HOLD_MS = timingMs("hold-to-unlock");

export interface WireHoldOptions {
  onStart?: () => void;
  onEnd?: () => void;
  onEarlyRelease?: (heldMs: number) => void;
}

/** Wire a `.hb-hold` button. `label` (optional) reads "Unlocking" once it fires. */
export function wireHold(
  button: HTMLButtonElement,
  onDone: () => void,
  label?: HTMLElement,
  options?: WireHoldOptions,
): void {
  let start = 0;
  let raf = 0;
  let activePointerId: number | null = null;
  const idleLabel = label?.textContent ?? "";

  const reset = (notifyEarly: boolean) => {
    cancelAnimationFrame(raf);
    const heldMs = start > 0 ? performance.now() - start : 0;
    const wasHolding = activePointerId !== null;
    activePointerId = null;
    start = 0;
    button.dataset.holding = "false";
    button.style.setProperty("--hb-progress", "0");
    if (label && button.dataset.done !== "true") label.textContent = idleLabel;
    options?.onEnd?.();
    if (notifyEarly && wasHolding) options?.onEarlyRelease?.(heldMs);
  };

  const tick = (t: number) => {
    const p = Math.min(1, (t - start) / HOLD_MS);
    button.style.setProperty("--hb-progress", String(p));
    if (p < 1) {
      raf = requestAnimationFrame(tick);
      return;
    }
    activePointerId = null;
    button.dataset.holding = "false";
    button.dataset.done = "true";
    button.disabled = true;
    options?.onEnd?.();
    if (label) label.textContent = "Unlocking";
    onDone();
  };

  button.addEventListener("pointerdown", (e) => {
    if (button.dataset.done === "true" || button.disabled) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    activePointerId = e.pointerId;
    try {
      button.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer events in tests may not have an active pointer id */
    }
    button.dataset.holding = "true";
    start = performance.now();
    options?.onStart?.();
    raf = requestAnimationFrame(tick);
  });

  for (const ev of ["pointerup", "pointercancel", "pointerleave"] as const) {
    button.addEventListener(ev, (e) => {
      if (button.dataset.done === "true") return;
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      reset(true);
    });
  }
}
