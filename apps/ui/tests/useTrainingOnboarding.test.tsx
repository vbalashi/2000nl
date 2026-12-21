import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { useTrainingOnboarding } from "@/lib/training/useTrainingOnboarding";

const rpc = vi.hoisted(() => vi.fn());
const loadLanguage = vi.hoisted(() => vi.fn<(language: string) => Promise<void>>());
vi.mock("@/lib/i18n/clientSnapshot", () => ({ ensureInterfaceLanguage: loadLanguage }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc } }));
const reply = (data: string | null, error: unknown = null) => ({
  abortSignal: () => Promise.resolve({ data, error }),
});
const settings = { onboardingLanguage: "en", unrelated: "old snapshot" };
function renderGuide(preferences = settings) {
  return renderHook(function useGuide() {
    return useTrainingOnboarding({ userId: "user-1", interfaceLanguage: "ru", preferences });
  });
}
beforeEach(() => {
  rpc.mockReset();
  loadLanguage.mockReset().mockResolvedValue(undefined);
  window.localStorage.clear();
});
test("late auto-detection uses the saved language returned by the account", async () => {
  rpc.mockReturnValue(reply("nl"));
  const { result } = renderGuide({ onboardingLanguage: "", unrelated: "old" });
  await waitFor(() => expect(result.current.onboardingLang).toBe("nl"));
  expect(rpc).toHaveBeenCalledWith("save_onboarding_preferences_v1", {
    p_user_id: "user-1", p_language: "ru", p_language_if_unset: true,
  });
  expect(window.localStorage.getItem("onboarding_language")).toBe("nl");
  expect(loadLanguage.mock.calls.map(([code]) => code)).toEqual(["ru", "nl"]);
});
test("a failed explicit language save keeps the previous choice and retries only the intended field", async () => {
  rpc.mockReturnValueOnce(reply(null, { message: "offline" })).mockReturnValueOnce(reply("nl"));
  const { result } = renderGuide();
  await act(async () => { await result.current.handleLanguageSelect("nl"); });
  expect(result.current.runTour).toBe(false);
  expect(result.current.onboardingLang).toBe("en");
  expect(window.localStorage.getItem("onboarding_language")).toBe("en");
  await act(async () => { result.current.retryLanguageSave!(); });
  expect(result.current.onboardingLang).toBe("nl");
  expect(result.current.retryLanguageSave).toBeUndefined();
  expect(rpc).toHaveBeenLastCalledWith("save_onboarding_preferences_v1", {
    p_user_id: "user-1", p_language: "nl", p_language_if_unset: false,
  });
  expect(result.current.runTour).toBe(true);
});
test("an unconfirmed completion stays open and can be saved again without writing the language", async () => {
  rpc.mockReturnValueOnce(reply(null)).mockReturnValueOnce(reply(null, new Error("offline"))).mockReturnValueOnce(reply("nl"));
  const { result } = renderGuide();
  await act(async () => { await result.current.startOnboarding(); });
  await act(async () => { await expect(result.current.completeOnboarding()).rejects.toThrow("offline"); });
  expect(result.current.onboardingCompleted).toBe(false);
  expect(result.current.runTour).toBe(true);
  await act(async () => { await result.current.completeOnboarding(); });
  expect(result.current.runTour).toBe(false);
  expect(result.current.onboardingCompleted).toBe(true);
  expect(rpc).toHaveBeenLastCalledWith("save_onboarding_preferences_v1", { p_user_id: "user-1", p_completed: true });
});
test("skipping a guide leaves completion unchanged", async () => {
  rpc.mockReturnValue(reply(null));
  const { result } = renderGuide();
  await act(async () => { await result.current.startOnboarding(); });
  await act(async () => { await result.current.handleJoyrideCallback({ status: "skipped" } as never); });
  expect(result.current.runTour).toBe(false);
  expect(result.current.onboardingCompleted).toBe(false);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("a slower catalog download cannot overwrite a later language choice", async () => {
  let finishDownload!: () => void;
  loadLanguage.mockImplementationOnce(() => new Promise<void>(resolve => { finishDownload = resolve; }));
  rpc.mockReturnValue(reply("fr"));
  const { result } = renderGuide();
  let first!: Promise<void>;
  await act(async () => { first = result.current.saveOnboardingLanguageChoice("nl"); });
  await act(async () => { await result.current.saveOnboardingLanguageChoice("fr"); });
  await act(async () => { finishDownload(); await first; });
  expect(result.current.onboardingLang).toBe("fr");
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("save_onboarding_preferences_v1", {
    p_user_id: "user-1", p_language: "fr", p_language_if_unset: false,
  });
});

test('signup detection waits for the offer and respects a concurrent explicit choice', async () => {
 rpc.mockReturnValue(reply('nl'));
 const {result,rerender}=renderHook(({ready,language})=>useTrainingOnboarding({
  userId:'user-1',interfaceLanguage:language,preferences:{},languageInitializationReady:ready,
 }),{initialProps:{ready:false,language:'en'}});
 expect(rpc).not.toHaveBeenCalled();
 rerender({ready:true,language:'ru'});
 await waitFor(()=>expect(result.current.onboardingLang).toBe('nl'));
 expect(rpc).toHaveBeenCalledWith('save_onboarding_preferences_v1',{
  p_user_id:'user-1',p_language:'ru',p_language_if_unset:true,
 });
});
