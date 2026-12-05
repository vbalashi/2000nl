const idleAfterMs = 5 * 60_000;

export function watchCatalogActivity(onReturn: () => void) {
  let lastInput = Date.now();
  let hidden = document.visibilityState === "hidden";
  let lastReturn = -Infinity;
  const wake = () => {
    if (Date.now() - lastReturn < 1000) return;
    lastReturn = Date.now();
    onReturn();
  };
  const idle = () => Date.now() - lastInput >= idleAfterMs;
  const input = (event: Event) => {
    if (!event.isTrusted || document.visibilityState === "hidden") return;
    if (idle()) wake();
    lastInput = Date.now();
  };
  const visible = () => {
    if (document.visibilityState === "hidden") {
      hidden = true;
      lastReturn = -Infinity;
    } else if (hidden) {
      hidden = false;
      wake();
    }
  };
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted && document.visibilityState !== "hidden") {
      wake();
    }
  };
  const focused = () => {
    if (document.visibilityState !== "hidden" && idle()) {
      wake();
    }
  };
  const events = ["pointerdown", "keydown", "click", "touchstart", "wheel"];
  for (const type of events) window.addEventListener(type, input, { capture: true, passive: true });
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("pageshow", restored);
  window.addEventListener("focus", focused);
  return {
    idle,
    dispose() {
      for (const type of events) window.removeEventListener(type, input, true);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("focus", focused);
    },
  };
}
