import type { AuthenticatedSupabase } from "./serverSupabase";
import { copyUuid } from "./independentEntryCopyContract";

const validText = (value:unknown,max:number): value is string => typeof value==="string" && value.length<=max && !value.includes("\0");

export async function readAvailableDictionaryCatalog(auth: AuthenticatedSupabase, languageCode: string, signal = AbortSignal.timeout(10000)) {
  const { data, error } = await auth.supabase.rpc("get_available_dictionary_sources", { p_user_id: auth.user.id, p_language_code: languageCode }).abortSignal(signal);
  if (error) return { error: "dictionary_catalog_unavailable" as const };
  if (!Array.isArray(data) || data.length > 1000 || !data.every(row => row && typeof row === "object" && copyUuid(row.id) && validText(row.name, 1000) && validText(row.language_code, 16) && validText(row.kind, 100) && Number.isSafeInteger(row.entry_count) && row.entry_count>=0)) return { error: "dictionary_catalog_contract_invalid" as const };
  return { dictionaries: data.map(row => ({ id: row.id, name: row.name, languageCode: row.language_code, kind: row.kind, visibility: typeof row.visibility === "string" ? row.visibility : null, entryCount: row.entry_count })) };
}
