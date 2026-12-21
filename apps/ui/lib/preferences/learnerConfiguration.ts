import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { parseLearningLanguageChoices } from "@/lib/training/material/model";
import { withPreferenceDeadline } from "./requestDeadline";

export type LearningLanguageChoice = { code: string; paused: boolean };
const CONFIGURATION_REFRESH_MS = 30_000;

type Snapshot = {
  userId: string;
  learningLanguageChoices: LearningLanguageChoice[] | null;
};

export function useLearnerConfiguration(userId: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const completedChoice = useRef<string>();
  const refreshChoice = useRef<() => Promise<void>>();
  useEffect(() => {
    let active = true;
    let pending = false;

    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const { data, error } = await withPreferenceDeadline(signal =>
          supabase.rpc("read_learner_configuration_v1").abortSignal(signal));
        if (error || !data) throw new Error("configuration_unavailable");
        if (!active) return;
        const options = parseLearningLanguageChoices(data.learningLanguageChoices);
        if (data.learningLanguageChoices !== null && !options) throw new Error("invalid_learning_language_offer");
        setSnapshot(current => {
          const learningLanguageChoices = completedChoice.current === userId ? null : options;
          if (current?.userId === userId &&
              JSON.stringify(current.learningLanguageChoices) === JSON.stringify(learningLanguageChoices)) return current;
          return { userId, learningLanguageChoices };
        });
      } catch {
        if (active) setSnapshot(current => current?.userId === userId ? current : null);
      } finally {
        pending = false;
      }
    };

    const refreshVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    refreshChoice.current = refresh;
    void refresh();
    const interval = setInterval(refreshVisible, CONFIGURATION_REFRESH_MS);
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      active = false;
      refreshChoice.current = undefined;
      clearInterval(interval);
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [userId]);

  const confirmLanguages = async (codes: string[], addedCodes: string[] = [], setup?: { translation: string; startTour: boolean }) => {
    const { data, error } = await withPreferenceDeadline(signal => {
      const request = setup
        ? supabase.rpc("complete_initial_language_setup_v1", { p_language: codes[0], p_added: addedCodes.includes(codes[0]), p_translation: setup.translation, p_start_tour: setup.startTour })
        : addedCodes.length
        ? supabase.rpc("choose_initial_learning_languages_v2", { p_languages: codes, p_added_languages: addedCodes })
        : supabase.rpc("choose_initial_learning_languages_v1", { p_languages: codes });
      return request.abortSignal(signal);
    });
    if (error || !["saved", "superseded"].includes(data)) throw new Error("language_selection_failed");
    completedChoice.current = userId;
    setSnapshot(current => current?.userId === userId ? { ...current, learningLanguageChoices: null } : current);
    return data === "saved";
  };
  const current = snapshot?.userId === userId ? snapshot : null;
  return {
    ready: current !== null,
    learningLanguageChoices: current?.learningLanguageChoices ?? null,
    retry: () => { void refreshChoice.current?.(); },
    confirmLanguages,
  };
}
