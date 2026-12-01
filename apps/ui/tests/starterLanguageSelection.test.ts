import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { initialize } = vi.hoisted(() => ({ initialize: vi.fn() }));
vi.mock("@/lib/training/setups/client", () => ({ initializeStarterTraining: initialize }));

const reload = async () => {
  vi.resetModules();
  return import("@/lib/training/setups/starterSelection");
};

beforeEach(() => {
  window.sessionStorage.clear();
  initialize.mockReset().mockResolvedValue("pending");
});

afterEach(() => { vi.restoreAllMocks(); });

test("replays only the signed-in account's unacknowledged choices after a reload", async () => {
  let queue = await reload();
  queue.announceStarterLanguageSelection("first", "de");
  queue.announceStarterLanguageSelection("first", "fr");
  queue.announceStarterLanguageSelection("second", "en");

  queue = await reload();
  expect(queue.nextStarterLanguage("second")).toBe("en");
  expect(queue.nextStarterLanguage("third")).toBeUndefined();
  expect(queue.nextStarterLanguage("first")).toBe("de");
  queue.announceStarterLanguageSelection("first", "de");
  const accept = initialize.mock.lastCall?.[3];
  accept();

  queue = await reload();
  expect(queue.nextStarterLanguage("first")).toBe("fr");
  queue.acknowledgeStarterLanguage("first", "fr");
  expect((await reload()).nextStarterLanguage("first")).toBeUndefined();
  expect(queue.nextStarterLanguage("second")).toBe("en");
});

test("works in memory if the browser blocks storage", async () => {
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => { throw new Error("blocked"); });
  const queue = await reload();
  queue.announceStarterLanguageSelection("first", "de");
  expect(queue.nextStarterLanguage("first")).toBe("de");
  queue.acknowledgeStarterLanguage("first", "de");
  expect(queue.nextStarterLanguage("first")).toBeUndefined();
});
