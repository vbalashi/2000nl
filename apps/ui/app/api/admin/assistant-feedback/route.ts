import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { auditReview, requireFeedbackReviewer, reviewPageSize } from "@/lib/admin/supportReview";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

export async function GET(request: Request) {
  try {
    const operator = await requireFeedbackReviewer(request);
    const params = new URL(request.url).searchParams;
    const page = Number(params.get("page") || 1);
    const vote = params.get("vote");
    if (!Number.isInteger(page) || page < 1 || page > 10000 || (vote && vote !== "up" && vote !== "down")) {
      return jsonNoStore({ error: "invalid_filter" }, 400);
    }
    const offset = (page - 1) * reviewPageSize;
    let query = createAdminServiceClient().from("assistant_reply_feedback")
      .select("reply_id,user_id,journey,language_code,vote,reason,comment,created_at,updated_at");
    if (vote) query = query.eq("vote", vote);
    const { data, error } = await query.order("updated_at", { ascending: false }).order("reply_id", { ascending: false }).range(offset, offset + reviewPageSize);
    if (error) throw error;
    await auditReview(operator, "assistant_feedback_registry", String(page), "feedback.registry.read");
    return jsonNoStore({ items: data.slice(0, reviewPageSize), hasNext: data.length > reviewPageSize });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
