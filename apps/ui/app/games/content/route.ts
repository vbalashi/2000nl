import type { NextRequest } from "next/server";
import { jsonNoStore } from "@/lib/platform/serverSupabase";
import { gameAccount, gameBindings, gameCatalog } from "../server";

export async function GET(request: NextRequest) {
  const auth = await gameAccount(request);
  if (auth instanceof Response) return auth;
  const language = new URL(request.url).searchParams.get("lang") === "ru" ? "ru" : "en";
  try {
    const [catalog, bindings] = await Promise.all([gameCatalog(language), gameBindings()]);
    return jsonNoStore({ ...catalog, bindings });
  } catch {
    return jsonNoStore({ error: "catalog_unavailable" }, 503);
  }
}
