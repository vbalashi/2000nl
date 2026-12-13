import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { requireFeedbackReviewer, reviewId } from "@/lib/admin/supportReview";
import { isAdminMutationOrigin } from "@/lib/admin/learnerConfiguration";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

type Context = { params: Promise<{ id: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request, context: Context) {
  try {
    if (!isAdminMutationOrigin(request)) return jsonNoStore({ error: "invalid_origin" }, 403);
    const operator = await requireFeedbackReviewer(request);
    const { id } = await context.params;
    // The editor permits 4,000 UTF-16 units. A JSON escape takes up to six
    // bytes per unit, plus the small message envelope.
    const parsed = await readBoundedJson(request, 24 * 1024);
    const input = "body" in parsed ? parsed.body as Record<string, unknown> | null : null;
    const key = request.headers.get("idempotency-key");
    if (!reviewId.test(id) || !input || Object.keys(input).some(name => name !== "message") ||
        typeof input.message !== "string" || !input.message.trim() || input.message.includes("\0") || input.message.length > 4000 ||
        !key || !uuid.test(key)) {
      return jsonNoStore({ error: "invalid_run" }, 400);
    }
    const db = createAdminServiceClient();
    const { data, error } = await db.rpc("start_support_request_run_v1", {
      p_request: id, p_idempotency: key, p_message: input.message,
      p_owner: operator.userId, p_audit_request: operator.requestId,
      p_ip: operator.clientContext.clientIp, p_agent: operator.clientContext.userAgent,
    });
    if (error) throw error;
    if (!data) return jsonNoStore({ error: "not_found" }, 404);
    if (data.error === "request_not_active" || data.error === "idempotency_conflict") {
      return jsonNoStore({ error: data.error }, 409);
    }
    return jsonNoStore({ run: data }, 202);
  } catch (error) {
    return adminErrorResponse(error);
  }
}
