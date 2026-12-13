import { supabase } from "@/lib/supabaseClient";

export const browserSessionWaitMs = 8_000;

type SessionResult = Awaited<ReturnType<typeof supabase.auth.getSession>>;
let pendingRead: Promise<SessionResult> | undefined;

// auth-js 2.86 waits for initialization and the shared Web Lock. Keep one read
// in flight per tab so a retry never adds another waiter to a frozen queue.
export function readBrowserSession(): Promise<SessionResult> {
  pendingRead ??= supabase.auth.getSession().finally(() => {
    pendingRead = undefined;
  });
  return pendingRead;
}

// For actions that must stop before sending a mutation once the wait expires.
export async function readBrowserSessionBeforeDeadline(): Promise<SessionResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      readBrowserSession(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Session check timed out")), browserSessionWaitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
