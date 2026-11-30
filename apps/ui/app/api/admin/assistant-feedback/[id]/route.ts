import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { auditReview, requireFeedbackReviewer, reviewId } from "@/lib/admin/supportReview";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const operator = await requireFeedbackReviewer(request);
    const { id } = await context.params;
    if (!reviewId.test(id)) return jsonNoStore({ error: "invalid_id" }, 400);
    const { data, error } = await createAdminServiceClient().from("assistant_reply_feedback").select("*").eq("reply_id", id).maybeSingle();
    if (error) throw error;
    if (!data) return jsonNoStore({ error: "not_found" }, 404);
    await auditReview(operator, "assistant_feedback", id, "feedback.detail.read");
    return jsonNoStore({ item: data });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
