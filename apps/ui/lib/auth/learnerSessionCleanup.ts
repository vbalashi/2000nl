import { browserSupabaseConfig } from "@/lib/runtime/publicConfig";

// The SDK normally removes the session. If logout fails, only remove the
// unchanged learner record we saw before the request, never a later sign-in.
export function captureLearnerSessionCleanup(userId: string): () => void {
  const skip = () => {};
  try {
    const { url } = browserSupabaseConfig();
    if (!url || typeof window === "undefined") return skip;
    const key = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
    const storage = window.localStorage;
    const original = storage.getItem(key);
    if (!original || JSON.parse(original)?.user?.id !== userId) return skip;
    return () => {
      try {
        if (storage.getItem(key) === original) storage.removeItem(key);
      } catch {
        // The user may have disabled storage while logout was in progress.
      }
    };
  } catch {
    return skip;
  }
}
