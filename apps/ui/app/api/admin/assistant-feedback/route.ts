import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { auditReview, requireFeedbackReviewer } from "@/lib/admin/supportReview";
import { parseReportPage, reportPage, reportPageSize } from "@/lib/admin/reportPagination";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

export async function GET(request: Request) {
  try {
    const operator = await requireFeedbackReviewer(request);
    const params = new URL(request.url).searchParams;
    const page = parseReportPage(params);
    const vote = params.get("vote");
    const direction = params.get("direction") ?? "desc";
    if (page === null || (vote && vote !== "up" && vote !== "down") ||
      (direction !== "asc" && direction !== "desc")) {
      return jsonNoStore({ error: "invalid_filter" }, 400);
    }
    const offset = (page - 1) * reportPageSize;
    let query = createAdminServiceClient().from("assistant_reply_feedback")
      .select("reply_id,user_id,journey,language_code,vote,reason,comment,created_at,updated_at");
    if (vote) query = query.eq("vote", vote);
    const ascending = direction === "asc";
    const { data, error } = await query.order("updated_at", { ascending }).order("reply_id", { ascending }).range(offset, offset + reportPageSize);
    if (error) throw error;
    await auditReview(operator, "assistant_feedback_registry", String(page), "feedback.registry.read");
    return jsonNoStore(reportPage(data, page));
  } catch (error) {
    return adminErrorResponse(error);
  }
}
