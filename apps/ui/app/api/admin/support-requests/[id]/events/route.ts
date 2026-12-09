import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { requireFeedbackReviewer, reviewId } from "@/lib/admin/supportReview";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { isAdminMutationOrigin } from "@/lib/admin/learnerConfiguration";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

type Context = { params: Promise<{ id: string }> };
const kinds = ["quote_selected", "evidence_added", "link_added"] as const;
const githubUrl = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(blob\/[A-Za-z0-9._/-]+|pull\/[1-9]\d*|issues\/[1-9]\d*|actions\/runs\/[1-9]\d*|commit\/[0-9a-f]{40})$/;

export async function POST(request: Request, context: Context) {
  try {
    if (!isAdminMutationOrigin(request)) return jsonNoStore({ error: "invalid_origin" }, 403);
    const operator = await requireFeedbackReviewer(request);
    const { id } = await context.params;
    const parsed = await readBoundedJson(request, 18000);
    const input = "body" in parsed ? parsed.body as Record<string, unknown> | null : null;
    if (!reviewId.test(id) || !input ||
        Object.keys(input).some(key => key !== "kind" && key !== "payload") ||
        !(kinds as readonly unknown[]).includes(input.kind) || !validPayload(input.kind, input.payload)) {
      return jsonNoStore({ error: "invalid_event" }, 400);
    }
    const db = createAdminServiceClient();
    const { data, error } = await db.rpc("append_support_request_event_v1", {
      p_id: id, p_kind: input.kind, p_payload: input.payload,
      p_actor_role: "owner", p_actor_label: "Owner", p_operator: operator.userId,
      p_request: operator.requestId, p_ip: operator.clientContext.clientIp,
      p_agent: operator.clientContext.userAgent,
    });
    if (error) throw error;
    if (!data) return jsonNoStore({ error: "not_found" }, 404);
    if (data.error) return jsonNoStore({ error: data.error }, 422);
    return jsonNoStore({ event: data });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

function validPayload(kind: unknown, value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  if (kind === "quote_selected") return Object.keys(payload).every(key => key === "quote" || key === "source") &&
    typeof payload.quote === "string" && Boolean(payload.quote.trim()) && payload.quote.length <= 1200 &&
    typeof payload.source === "string" && ["support_message", "agent_reply", "owner_note"].includes(payload.source);
  if (kind === "link_added") return Object.keys(payload).every(key => key === "label" || key === "url") &&
    typeof payload.label === "string" && Boolean(payload.label.trim()) && payload.label.length <= 120 &&
    typeof payload.url === "string" && githubUrl.test(payload.url) && !/actions\/runs|commit\//.test(payload.url);
  if (kind === "evidence_added") return Object.keys(payload).every(key => key === "label" || key === "result" || key === "url") &&
    typeof payload.label === "string" && Boolean(payload.label.trim()) && payload.label.length <= 160 &&
    typeof payload.result === "string" && Boolean(payload.result.trim()) && payload.result.length <= 2000 &&
    (payload.url === undefined || payload.url === null || (typeof payload.url === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(actions\/runs\/[1-9]\d*|commit\/[0-9a-f]{40})$/.test(payload.url)));
  return false;
}
