import type { NextRequest } from "next/server";
import { queueJourney } from "@/lib/analytics/journeyServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: NextRequest) {
  if (!request.headers.has("transfer-encoding") && (request.headers.get("content-length") ?? "0") === "0") {
    queueJourney(request);
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
