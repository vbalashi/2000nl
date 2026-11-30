import { isAdminMutationOrigin } from "@/lib/admin/learnerConfiguration";
import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { auditReview, requireFeedbackReviewer, reviewId, supportStatuses } from "@/lib/admin/supportReview";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const operator = await requireFeedbackReviewer(request);
    const { id } = await context.params;
    if (!reviewId.test(id)) return jsonNoStore({ error: "invalid_id" }, 400);
    const db = createAdminServiceClient();
    const { data: item, error } = await db.from("support_requests").select("*").eq("id", id)
      .gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw error;
    if (!item) return jsonNoStore({ error: "not_found" }, 404);
    const { data: files, error: fileError } = await db.from("support_request_attachments").select("*").eq("request_id", id).order("id");
    if (fileError) throw fileError;
    const attachments = files.map(file => ({
      id: file.id, name: file.name, size: file.size,
      url: `/api/admin/support-requests/${id}/attachments/${file.id}`,
    }));
    await auditReview(operator, "support_request", id, "feedback.detail.read");
    return jsonNoStore({ item, attachments });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    if (!isAdminMutationOrigin(request)) return jsonNoStore({ error: "invalid_origin" }, 403);
    const operator = await requireFeedbackReviewer(request);
    const { id } = await context.params;
    const parsed = await readBoundedJson(request, 1024);
    const input = "body" in parsed ? parsed.body as { status?: unknown; issueUrl?: unknown } | null : null;
    if (!reviewId.test(id) || !input || !supportStatuses.some(status => status === input.status) ||
        (input.issueUrl !== undefined && input.issueUrl !== null &&
          (typeof input.issueUrl !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*$/.test(input.issueUrl)))) {
      return jsonNoStore({ error: "invalid_update" }, 400);
    }
    const db = createAdminServiceClient();
    const { data, error } = await db.rpc("update_support_request_v1", {
      p_id: id, p_status: input.status, p_set_issue_url: input.issueUrl !== undefined, p_issue_url: input.issueUrl ?? null,
      p_operator: operator.userId, p_request: operator.requestId,
      p_ip: operator.clientContext.clientIp, p_agent: operator.clientContext.userAgent,
    });
    if (error) throw error;
    return data ? jsonNoStore({ item: data }) : jsonNoStore({ error: "not_found" }, 404);
  } catch (error) {
    return adminErrorResponse(error);
  }
}
