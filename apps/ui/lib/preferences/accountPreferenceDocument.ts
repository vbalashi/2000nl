import { supabase } from "@/lib/supabaseClient";

type Document = Record<string, unknown>;
type Row = { preferences: Document | null } | null;

export async function readPreferenceDocument(userId: string, signal: AbortSignal): Promise<Row> {
  const { data, error } = await supabase.from("user_settings")
    .select("preferences").eq("user_id", userId).abortSignal(signal).maybeSingle();
  if (error) throw error;
  return data as Row;
}

// A false return means another device changed the document. Re-read before
// applying an edit so a language or shortcut change cannot be overwritten.
export async function replacePreferenceDocument(
  userId: string, row: Row, preferences: Document, signal: AbortSignal,
): Promise<boolean> {
  if (!row) {
    const { error } = await supabase.from("user_settings")
      .insert({ user_id: userId, preferences }).abortSignal(signal);
    if (error && error.code !== "23505") throw error;
    return !error;
  }
  const update = supabase.from("user_settings").update({ preferences }).eq("user_id", userId);
  const match = row.preferences === null
    ? update.is("preferences", null)
    : update.eq("preferences", JSON.stringify(row.preferences));
  const { data, error } = await match.select("user_id").abortSignal(signal).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
