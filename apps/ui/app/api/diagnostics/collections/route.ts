import { isCollectionMilestone, type CollectionMilestone } from "@/lib/diagnostics/collectionMilestones";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Fixed cardinality and at most one log line per minute per process.
// Best effort only: a restart can lose the unfinished window.
const counts = new Map<CollectionMilestone, number>();
function flush() {
  if (process.env.COLLECTION_DIAGNOSTICS_ENABLED === "true") {
    console.info("collection_milestones", Object.fromEntries(counts));
  }
  counts.clear();
}

export async function POST(request: Request) {
  const headers = request.headers;
  const name = headers.get("x-collection-milestone");
  if (process.env.COLLECTION_DIAGNOSTICS_ENABLED === "true" &&
      headers.get("sec-fetch-site") === "same-origin" &&
      headers.get("dnt") !== "1" && headers.get("sec-gpc") !== "1" &&
      !headers.has("authorization") && !headers.has("cookie") &&
      !headers.has("transfer-encoding") && (headers.get("content-length") ?? "0") === "0" &&
      isCollectionMilestone(name)) {
    if (!counts.size) setTimeout(flush, 60_000).unref();
    counts.set(name, Math.min(100_000, (counts.get(name) ?? 0) + 1));
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
