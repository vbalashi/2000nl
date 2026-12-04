import {
  compactTrainingBindingPair,
  conflictingTrainingBinding,
  defaultTrainingBindings,
  isAssignableTrainingKey,
  normalizeTrainingBindings,
  type TrainingBindings,
  type TrainingHotkeyId,
} from "@/components/training/trainingHotkeys";
import { supabase } from "@/lib/supabaseClient";
import { withPreferenceDeadline } from "./requestDeadline";

const preferenceKey = "trainingShortcuts";

export type TrainingShortcutChange =
  | { action: TrainingHotkeyId; previousKey: string | null; key: string | null }
  | { reset: true }
  | { import: TrainingBindings };

async function read(userId: string, signal: AbortSignal) {
  const { data, error } = await supabase.from("user_settings")
    .select("preferences").eq("user_id", userId).abortSignal(signal).maybeSingle();
  if (error) throw error;
  return data as { preferences: Record<string, unknown> | null } | null;
}

export const trainingShortcutRepository = {
  async load(userId: string) {
    const row = await withPreferenceDeadline(signal => read(userId, signal));
    const saved = row?.preferences?.[preferenceKey];
    return { bindings: normalizeTrainingBindings(saved), configured: saved !== undefined };
  },

  async save(userId: string, change: TrainingShortcutChange): Promise<{
    bindings: TrainingBindings;
    conflict?: TrainingHotkeyId;
  }> {
    return withPreferenceDeadline(async signal => {
      // Only replace the JSON snapshot that was read. A concurrent language or
      // shortcut edit is read again and the same slot change is reapplied to it.
      for (let attempt = 0; attempt < 4; attempt++) {
        const row = await read(userId, signal);
        const previous = row?.preferences ?? null;
        const saved = previous?.[preferenceKey];
        const bindings = normalizeTrainingBindings(saved);
        let next: TrainingBindings = defaultTrainingBindings;

        if ("import" in change) {
          if (saved !== undefined) return { bindings };
          next = normalizeTrainingBindings(change.import);
        } else if ("action" in change) {
          const { action, previousKey, key } = change;
          if (key !== null && !isAssignableTrainingKey(key)) throw new Error("invalid_training_shortcut");
          const pair = bindings[action];
          const slot = pair.indexOf(previousKey);
          if (slot !== 0 && slot !== 1) {
            if (key === null || pair.includes(key)) return { bindings };
            throw new Error("training_shortcuts_changed_concurrently");
          }
          const conflict = key ? conflictingTrainingBinding(bindings, action, slot, key) : undefined;
          if (conflict) return { bindings, conflict };
          const edited: TrainingBindings[TrainingHotkeyId] = slot === 0 ? [key, pair[1]] : [pair[0], key];
          next = { ...bindings, [action]: compactTrainingBindingPair(edited) };
        }

        const preferences = { ...previous, [preferenceKey]: next };
        if (!row) {
          const { error } = await supabase.from("user_settings")
            .insert({ user_id: userId, preferences }).abortSignal(signal);
          if (!error) return { bindings: next };
          if (error.code !== "23505") throw error;
          continue;
        }

        const update = supabase.from("user_settings").update({ preferences }).eq("user_id", userId);
        const match = previous === null
          ? update.is("preferences", null)
          : update.eq("preferences", JSON.stringify(previous));
        const { data, error } = await match.select("user_id").abortSignal(signal).maybeSingle();
        if (error) throw error;
        if (data) return { bindings: next };
      }
      throw new Error("training_shortcuts_changed_concurrently");
    });
  },
};
