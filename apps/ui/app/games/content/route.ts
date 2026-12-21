import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { NextRequest } from "next/server";
import { jsonNoStore } from "@/lib/platform/serverSupabase";
import { gameAccount, gameCatalog } from "../server";

export async function GET(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;
  const language = new URL(request.url).searchParams.get("lang") === "ru" ? "ru" : "en";
  try {
    const [catalog, bindings] = await Promise.all([
      gameCatalog(language),
      readFile(join(process.env.WORD_GAMES_DIR!, "bindings.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "{}";
        throw error;
      }),
    ]);
    return jsonNoStore({ ...catalog, bindings: JSON.parse(bindings) });
  } catch {
    return jsonNoStore({ error: "catalog_unavailable" }, 503);
  }
}
