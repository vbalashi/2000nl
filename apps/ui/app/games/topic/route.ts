import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { jsonNoStore } from "@/lib/platform/serverSupabase";
import { materialOptions } from "../materialOptions";
import { gameAccount, gameBindings, gameCatalog } from "../server";

const entryId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function POST(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;

  const parsed = await readBoundedJson(request, 1024 * 1024);
  const body = "body" in parsed ? parsed.body : null;
  const ids = body && typeof body === "object" && "ids" in body ? body.ids : null;
  if (!Array.isArray(ids) || !ids.length ||
    !ids.every(id => typeof id === "string" && entryId.test(id))) {
    return jsonNoStore({error: "invalid_topic"}, 400);
  }

  try {
    const [catalog, bindings] = await Promise.all([gameCatalog("en"), gameBindings()]);
    const options = materialOptions({...catalog, bindings}, new Set<string>(ids));
    const questions = new Set<string>();
    const meanings = new Set<string>();
    for (const option of options) {
      for (const id of option.ids) {
        questions.add(catalog.items[id].key);
        const binding = bindings[id];
        meanings.add(binding.entryId);
        if (binding.partnerEntryId) meanings.add(binding.partnerEntryId);
      }
    }
    return jsonNoStore({
      questions: questions.size, meanings: meanings.size,
      groups: options.map(({id, count}) => ({id, count})),
    });
  } catch {
    return jsonNoStore({error: "catalog_unavailable"}, 503);
  }
}
