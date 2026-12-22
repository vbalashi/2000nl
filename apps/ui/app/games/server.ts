import {readFile, stat} from "node:fs/promises";
import {join} from "node:path";
import type {NextRequest} from "next/server";
import {getAuthenticatedSupabase, jsonNoStore} from "@/lib/platform/serverSupabase";
import type {Catalog, Language} from "./model";

export async function gameAccount(request: NextRequest) {
  if (!process.env.WORD_GAMES_DIR) {
    return jsonNoStore({error: "not_found"}, 404);
  }
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  return auth.principal.authKind === "first_party" ? auth : jsonNoStore({error: "first_party_required"}, 403);
}

// Only the fixed, externally supplied catalogues are read. No per-user data is cached.
const catalogs = new Map<string, {mtime: number; catalog: Catalog}>();
export async function gameCatalog(language: Language): Promise<Catalog> {
  const file = join(process.env.WORD_GAMES_DIR!, language + ".json");
  const {mtimeMs} = await stat(file);
  const cached = catalogs.get(file);
  if (cached?.mtime === mtimeMs) return cached.catalog;
  const catalog: Catalog = JSON.parse(await readFile(file, "utf8"));
  catalogs.set(file, {mtime: mtimeMs, catalog});
  return catalog;
}

export async function gameBindings(): Promise<Record<string, import("./matchedEntries").QuestionBinding>> {
  try {
    return JSON.parse(await readFile(join(process.env.WORD_GAMES_DIR!, "bindings.json"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}
