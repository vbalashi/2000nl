import { createContext, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { parseLearningLanguageChoices } from "@/lib/training/material/model";
import { withPreferenceDeadline } from "./requestDeadline";

export type LearningLanguageChoice = { code: string; paused: boolean };
const QUESTION_REFRESH_MS = 30_000;
const QUESTION_LEASE_MS = 60_000;

const TrainingQuestionFeature = createContext(true);
export const TrainingQuestionFeatureProvider = TrainingQuestionFeature.Provider;
export const useTrainingQuestionFeature = () => useContext(TrainingQuestionFeature);

type Snapshot = {
  userId: string;
  trainingQuestionReminder: boolean;
  learningLanguageChoices: LearningLanguageChoice[] | null;
};

export function useLearnerConfiguration(userId: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const completedChoice = useRef<string>();
  const refreshChoice = useRef<() => Promise<void>>();
  useEffect(() => {
    let active = true;
    let pending = false;
    let lease: ReturnType<typeof setTimeout> | undefined;

    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const { data, error } = await withPreferenceDeadline(signal =>
          supabase.rpc("read_learner_configuration_v1").abortSignal(signal));
        if (error || typeof data?.trainingQuestionReminder !== "boolean") throw new Error("configuration_unavailable");
        if (!active) return;
        const options = parseLearningLanguageChoices(data.learningLanguageChoices);
        if (data.learningLanguageChoices !== null && !options) throw new Error("invalid_learning_language_offer");
        const trainingQuestionReminder = data.trainingQuestionReminder;
        setSnapshot(current => {
          const learningLanguageChoices = completedChoice.current === userId ? null : options;
          if (current?.userId === userId && current.trainingQuestionReminder === trainingQuestionReminder &&
              JSON.stringify(current.learningLanguageChoices) === JSON.stringify(learningLanguageChoices)) return current;
          return { userId, trainingQuestionReminder, learningLanguageChoices };
        });
        clearTimeout(lease);
        if (trainingQuestionReminder) {
          lease = setTimeout(() => {
            setSnapshot(current => current?.userId === userId && current.trainingQuestionReminder
              ? { ...current, trainingQuestionReminder: false } : current);
          }, QUESTION_LEASE_MS);
        }
      } catch {
        if (active) setSnapshot(current => {
          if (current?.userId === userId) {
            return current.trainingQuestionReminder ? { ...current, trainingQuestionReminder: false } : current;
          }
          return null;
        });
      } finally {
        pending = false;
      }
    };

    const refreshVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    refreshChoice.current = refresh;
    void refresh();
    const interval = setInterval(refreshVisible, QUESTION_REFRESH_MS);
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      active = false;
      refreshChoice.current = undefined;
      clearInterval(interval);
      clearTimeout(lease);
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [userId]);

  const confirmLanguages = async (codes: string[], addedCodes: string[] = []) => {
    const { data, error } = await withPreferenceDeadline(signal => {
      const request = addedCodes.length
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
    trainingQuestionReminder: current?.trainingQuestionReminder ?? false,
    learningLanguageChoices: current?.learningLanguageChoices ?? null,
    retry: () => { void refreshChoice.current?.(); },
    confirmLanguages,
  };
}
