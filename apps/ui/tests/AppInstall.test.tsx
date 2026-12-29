import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AppInstall, AppInstallProvider } from "@/components/system/AppInstall";

function browser(userAgent: string, touches = 1, standalone = false) {
  vi.stubGlobal("navigator", {userAgent, maxTouchPoints: touches, standalone});
}

function page(home = true) {
  return <AppInstallProvider><AppInstall language="en" home={home}/></AppInstallProvider>;
}

function offer(outcome = "accepted") {
  const prompt = vi.fn(async () => ({outcome}));
  const event = Object.assign(new Event("beforeinstallprompt", {cancelable: true}), {prompt});
  fireEvent(window, event);
  expect(event.defaultPrevented).toBe(true);
  return prompt;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

test.each([
  ["Android Chrome/145", 1, "In the Chrome menu"],
  ["Android Chrome/145 EdgA/145", 1, "In the Edge menu"],
  ["iPhone Safari", 1, "You may need to sign in again."],
  ["Macintosh Safari", 5, "You may need to sign in again."],
] as const)("manual installation is available in %s without a native event", (ua, touches, expected) => {
  browser(ua, touches);
  render(page());
  const title = screen.getByText("Install 2000nl");
  fireEvent.click(title);
  expect(title.closest("details")).toHaveAttribute("open");
  expect(screen.getByText(text => text.includes(expected))).toBeVisible();
  expect(screen.getByText(/Internet access is required/)).toBeVisible();
});

test("dismissing the hint survives reopening, instructions remain in settings", () => {
  browser("iPhone Safari");
  const home = render(page());
  fireEvent.click(screen.getByRole("button", {name: "Hide installation tip"}));
  home.unmount();
  const next = render(page());
  expect(screen.queryByText("Install 2000nl")).toBeNull();
  next.rerender(page(false));
  expect(screen.getByText(/In Safari/)).toBeVisible();
});

test("a deferred offer survives startup and is consumed only on explicit action", async () => {
  browser("Android Chrome/145");
  const view = render(<AppInstallProvider>{null}</AppInstallProvider>);
  const prompt = offer();
  view.rerender(page());
  expect(prompt).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Install 2000nl"})); });
  expect(prompt).toHaveBeenCalledOnce();
  view.rerender(page(false));
  expect(screen.queryByText("Install 2000nl")).toBeNull();
});

test("declining a native offer suppresses home, settings can use a fresh offer", async () => {
  browser("Android Chrome/145");
  const view = render(page());
  offer("dismissed");
  fireEvent.click(screen.getByRole("button", {name: "Install 2000nl"}));
  await waitFor(() => expect(screen.queryByText("Install 2000nl")).toBeNull());
  const next = offer();
  expect(screen.queryByText("Install 2000nl")).toBeNull();
  view.rerender(page(false));
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Install"})); });
  expect(next).toHaveBeenCalledOnce();
});

test("settings offer manual steps even when no mobile or native flow is detected", () => {
  browser("Macintosh Safari", 0);
  const view = render(page());
  expect(screen.queryByText("Install 2000nl")).toBeNull();
  view.rerender(page(false));
  expect(screen.getByText(/Look for Install app/)).toBeVisible();
  fireEvent(window, new Event("appinstalled"));
  expect(screen.queryByText("Install 2000nl")).toBeNull();
});

test("standalone mode hides all install UI via Safari flag or display mode", () => {
  browser("iPhone Safari", 1, true);
  const view = render(page(false));
  expect(screen.queryByText("Install 2000nl")).toBeNull();
  view.unmount();
  browser("Android Chrome/145");
  const mode = Object.assign(new EventTarget(), {matches: false}) as unknown as MediaQueryList;
  vi.spyOn(window, "matchMedia").mockReturnValue(mode);
  render(page());
  expect(screen.getByText("Install 2000nl")).toBeVisible();
  Object.assign(mode, {matches: true});
  act(() => { mode.dispatchEvent(new Event("change")); });
  expect(screen.queryByText("Install 2000nl")).toBeNull();
});

test("a withdrawn prompt and unavailable storage still let the learner dismiss", async () => {
  browser("Android Chrome/145");
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw Error(); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error(); });
  render(page());
  offer().mockRejectedValueOnce(Error());
  await act(async () => { fireEvent.click(screen.getByRole("button", {name: "Install 2000nl"})); });
  fireEvent.click(screen.getByText("Install 2000nl"));
  expect(screen.getByText(/In the Chrome menu/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name: "Hide installation tip"}));
  expect(screen.queryByText("Install 2000nl")).toBeNull();
});
