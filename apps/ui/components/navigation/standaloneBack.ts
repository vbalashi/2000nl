import {publicDestination} from "@/lib/collections/publicDestination";

// Guest collection changes load another document, so there is no app position.
// Only claim Back when the browser exposes the actual adjacent collection.
// A referrer or history.length alone could send a direct visitor off-site.
function hasPreviousCollection(): boolean {
  const {navigation} = window as Window & {navigation?: {
    currentEntry: {index:number; url:string | null} | null;
    entries(): {url:string | null}[];
  }};
  const current = navigation?.currentEntry;
  if (!navigation || !current || current.index < 1 || current.url !== location.href) return false;
  const previous = navigation.entries()[current.index - 1]?.url;
  const isCollection = (url:string) => {
    const path = publicDestination(url.split("/").at(-1));
    return Boolean(path && url === location.origin + path);
  };
  return !!previous && previous !== location.href && isCollection(location.href) && isCollection(previous);
}

/**
 * Home Screen web apps on iOS have no browser toolbar. Only act on a
 * completed, unclaimed edge gesture. Native navigation cancels the touch or
 * changes the entry. A normal browser or Android owns the gesture itself.
 */
export function listenForStandaloneBack(signal: AbortSignal, canForward: () => boolean = () => false) {
  if (!(navigator as Navigator & {standalone?: boolean}).standalone) return;
  let start: {x:number; y:number; id:number; state:unknown; url:string; forward:boolean} | undefined;
  const cancel = () => {start = undefined;};
  const options = {signal, passive: true, capture: true};
  window.addEventListener("popstate", cancel, options);
  window.addEventListener("touchcancel", cancel, options);
  window.addEventListener("touchstart", event => {
    cancel();
    const touch = event.touches[0];
    if (event.touches.length !== 1) return;
    const state = history.state;
    const forward = touch.clientX >= window.innerWidth - 24;
    if (forward ? !canForward() : touch.clientX > 24 ||
        !(state?.__backLayer || state?.__2000nlAppPosition > 0 || state?.wordGames || hasPreviousCollection())) return;
    for (const element of event.composedPath()) {
      if (!(element instanceof HTMLElement)) continue;
      if (element.matches("input,textarea,select,[contenteditable=true],[role=slider]")) return;
      if (element.scrollWidth > element.clientWidth && /auto|scroll/.test(getComputedStyle(element).overflowX)) return;
    }
    start = {x:touch.clientX, y:touch.clientY, id:touch.identifier, state, url:location.href, forward};
  }, options);
  window.addEventListener("touchmove", event => {
    if (!start) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || (start.forward ? start.x - touch.clientX : touch.clientX - start.x) < -8 ||
      Math.abs(touch.clientY - start.y) > 48) cancel();
  }, options);
  window.addEventListener("touchend", event => {
    const origin = start;
    cancel();
    if (!origin || event.defaultPrevented || event.touches.length) return;
    const end = event.changedTouches[0];
    if (!end || end.identifier !== origin.id || (origin.forward ? origin.x - end.clientX : end.clientX - origin.x) < 80 ||
      Math.abs(end.clientY - origin.y) > 48) return;
    if (history.state !== origin.state || location.href !== origin.url) return;
    if (!origin.forward) history.back();
    else if (canForward()) history.forward();
  }, {signal, passive:true});
}
