import { NextRequest } from "next/server";
import { getAuthenticatedSupabase, jsonNoStore } from "@/lib/platform/serverSupabase";
import { copyUuid } from "@/lib/platform/independentEntryCopyContract";
import { selectableDictionaries } from "../dictionarySearch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request:NextRequest) {
  const auth=await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind!=="first_party") return jsonNoStore({error:"first_party_required"},403);
  const id=request.nextUrl.searchParams.get("id"),language=request.nextUrl.searchParams.get("languageCode")??"";
  if (!copyUuid(id) || !/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(language) || language.length>16) return jsonNoStore({error:"invalid_dictionary"},400);
  try {
    const rows=await selectableDictionaries(auth,language,AbortSignal.any([request.signal,AbortSignal.timeout(10000)]));
    return rows.some(row=>row.id===id) ? jsonNoStore({id,languageCode:language}) : jsonNoStore({error:"dictionary_unavailable"},404);
  } catch {
    return jsonNoStore({error:"dictionary_catalog_unavailable"},503);
  }
}
