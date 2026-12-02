import {catalogIndex, readCatalogRevision, readInterfaceSnapshot} from "@/lib/i18n/serverSnapshot";
import {validRevision} from "@/lib/i18n/catalogDelivery";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const headers = {"Cache-Control": "no-store"};
  const snapshot = await readInterfaceSnapshot();
  const contract = params.get("contract");
  if (contract && contract !== snapshot.contract) return Response.json({error: "incompatible_catalog_contract"}, {status: 409, headers});
  const language = params.get("locale");
  if (language !== null) {
    const wanted = params.get("revision");
    if (!validRevision(wanted) || !/^[a-z]{2,3}$/.test(language)) return Response.json({error: "invalid_catalog_selection"}, {status: 400, headers});
    const selected = snapshot.revision === wanted ? snapshot : await readCatalogRevision(wanted);
    if (!selected || !Object.hasOwn(selected.catalogs, language)) return Response.json({error: "catalog_unavailable"}, {status: 404, headers});
    return Response.json(selected.catalogs[language], {headers: {"Cache-Control": "public, max-age=31536000, immutable"}});
  }
  if (params.get("index") === "1") return Response.json(catalogIndex(snapshot), {headers});
  // Preserve the full operator/export API and its conditional read.
  const fullHeaders = {...headers, ETag: `"${snapshot.revision}"`};
  if (request.headers.get("if-none-match") === fullHeaders.ETag) return new Response(null, {status: 304, headers: fullHeaders});
  return Response.json(snapshot, {headers: fullHeaders});
}
