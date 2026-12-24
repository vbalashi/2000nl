/**
 * Home Screen web apps on iOS have no browser toolbar. Only act on a
 * completed, unclaimed edge gesture. Native navigation cancels the touch or
 * changes the entry. A normal browser or Android owns the gesture itself.
 */
export function listenForStandaloneBack(signal: AbortSignal) {
  if (!(navigator as Navigator & {standalone?: boolean}).standalone) return;
  let start: {x:number; y:number; id:number; state:unknown; url:string} | undefined;
  const cancel = () => {start = undefined;};
  const options = {signal, passive: true, capture: true};
  window.addEventListener("popstate", cancel, options);
  window.addEventListener("touchcancel", cancel, options);
  window.addEventListener("touchstart", event => {
    cancel();
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.clientX > 24) return;
    const state = history.state;
    if (!(state?.__backLayer || state?.__2000nlAppPosition > 0 || state?.wordGames)) return;
    for (const element of event.composedPath()) {
      if (!(element instanceof HTMLElement)) continue;
      if (element.matches("input,textarea,select,[contenteditable=true],[role=slider]")) return;
      if (element.scrollWidth > element.clientWidth && /auto|scroll/.test(getComputedStyle(element).overflowX)) return;
    }
    start = {x:touch.clientX, y:touch.clientY, id:touch.identifier, state, url:location.href};
  }, options);
  window.addEventListener("touchmove", event => {
    if (!start) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.clientX < start.x - 8 ||
      Math.abs(touch.clientY - start.y) > 48) cancel();
  }, options);
  window.addEventListener("touchend", event => {
    const origin = start;
    cancel();
    if (!origin || event.defaultPrevented || event.touches.length) return;
    const end = event.changedTouches[0];
    if (!end || end.identifier !== origin.id || end.clientX - origin.x < 80 ||
      Math.abs(end.clientY - origin.y) > 48) return;
    if (history.state === origin.state && location.href === origin.url) history.back();
  }, {signal, passive:true});
}
