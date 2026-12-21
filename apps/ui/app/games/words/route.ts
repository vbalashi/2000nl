import type { NextRequest } from "next/server";
import { jsonNoStore } from "@/lib/platform/serverSupabase";
import { gameAccount } from "../server";

export async function GET(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;
  try {
    const { data, error } = await auth.supabase.rpc("word_games_library_v1")
      .abortSignal(AbortSignal.timeout(12000));
    if (!error && Array.isArray(data)) return jsonNoStore(data);
  } catch {
    // Match the Library's unavailable state without exposing database errors.
  }
  return jsonNoStore({ error: "library_unavailable" }, 503);
}
