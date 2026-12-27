import type { NextRequest } from "next/server";
import { platformCorsPreflight } from "@/lib/platform/serverSupabase";
import { handleTextTranslation } from "@/lib/platform/textTranslationRequest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export function OPTIONS(request: NextRequest) { return platformCorsPreflight(request); }
export function POST(request: NextRequest) { return handleTextTranslation(request, "translate"); }
