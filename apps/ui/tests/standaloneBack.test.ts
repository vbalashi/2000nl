import {fireEvent} from "@testing-library/react";
import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {listenForStandaloneBack} from "@/components/navigation/standaloneBack";

let controller: AbortController;
beforeEach(() => {
  controller = new AbortController();
  history.replaceState({__2000nlAppPosition: 1}, "", "/?destination=library");
  vi.spyOn(history, "back").mockImplementation(() => {});
});
afterEach(() => {
  controller.abort();
  Reflect.deleteProperty(navigator, "standalone");
  vi.restoreAllMocks();
});
function install() {
  Object.defineProperty(navigator, "standalone", {configurable:true, value:true});
  listenForStandaloneBack(controller.signal);
}
const touch = (clientX:number, clientY = 100) => ({clientX, clientY, identifier:1});
function swipe(x:number, end:number, target:HTMLElement = document.body) {
  fireEvent.touchStart(target, {touches:[touch(x)]});
  fireEvent.touchEnd(target, {touches:[], changedTouches:[touch(end)]});
}

test("ordinary tabs and Android leave the system gesture alone", () => {
  listenForStandaloneBack(controller.signal);
  swipe(1,200);
  expect(history.back).not.toHaveBeenCalled();
});
test("Home Screen handles only a deliberate single swipe inside the app", () => {
  install();
  swipe(32,200);
  swipe(1,45);
  const input = document.body.appendChild(document.createElement("input"));
  swipe(2,180,input);
  input.remove();
  history.replaceState({__2000nlAppPosition:0}, "", "/");
  swipe(2,180);
  expect(history.back).not.toHaveBeenCalled();
  history.replaceState({__2000nlAppPosition:0, __backLayer:1}, "", "/");
  swipe(2,180);
  expect(history.back).toHaveBeenCalledOnce();
});
test("a cancelled, diagonal, multitouch or already navigated gesture cannot double-close", () => {
  install();
  for (const interrupt of [
    () => fireEvent.touchCancel(window),
    () => fireEvent.touchMove(window, {touches:[touch(65,180)]}),
    () => fireEvent.touchStart(window, {touches:[touch(2),touch(18)]}),
    () => window.dispatchEvent(new PopStateEvent("popstate")),
    () => history.replaceState({__2000nlAppPosition:2}, "", "/?destination=settings"),
  ]) {
    fireEvent.touchStart(window, {touches:[touch(1)]});
    interrupt();
    fireEvent.touchEnd(window, {touches:[], changedTouches:[touch(200)]});
  }
  expect(history.back).not.toHaveBeenCalled();
});

test("the right edge only revisits a known in-app browsing step", () => {
  Object.defineProperty(navigator, "standalone", {configurable:true, value:true});
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  let available = false;
  listenForStandaloneBack(controller.signal, () => available);
  swipe(window.innerWidth - 3, window.innerWidth - 130);
  expect(forward).not.toHaveBeenCalled();
  available = true;
  swipe(window.innerWidth - 3, window.innerWidth - 130);
  expect(forward).toHaveBeenCalledOnce();
  expect(history.back).not.toHaveBeenCalled();
});

test("only adjacent same-origin collection pages support a standalone cross-document Back", () => {
  install();
  const origin = location.origin;
  const entry = {index: 1, url: origin + "/collections/garden"};
  history.replaceState({}, "", entry.url);
  const previous = {url: origin + "/collections/market"};
  const navigation = {currentEntry:entry, entries:() => [previous,entry]};
  Object.defineProperty(window, "navigation", {configurable:true, value:navigation});
  try {
    for (const url of ["https://example.invalid/collections/market", origin + "/", entry.url,
      origin + "/collections/market/other", origin + "/collections/market?token=test", ""]) {
      previous.url = url;
      swipe(2,180);
    }
    previous.url = origin + "/collections/market";
    entry.index = 0;
    swipe(2,180);
    expect(history.back).not.toHaveBeenCalled();
    entry.index = 1;
    swipe(2,180);
    expect(history.back).toHaveBeenCalledOnce();
  } finally {
    Reflect.deleteProperty(window, "navigation");
  }
});
