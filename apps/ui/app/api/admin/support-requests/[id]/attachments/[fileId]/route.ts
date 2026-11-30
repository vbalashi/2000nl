import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { auditReview, requireFeedbackReviewer, reviewId } from "@/lib/admin/supportReview";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

export async function GET(request: Request, context: { params: Promise<{ id: string; fileId: string }> }) {
  try {
    const operator = await requireFeedbackReviewer(request);
    const { id, fileId } = await context.params;
    if (!reviewId.test(id) || !reviewId.test(fileId)) return jsonNoStore({ error: "invalid_id" }, 400);
    const db = createAdminServiceClient();
    const { data, error } = await db.from("support_request_attachments")
      .select("object_key,support_requests!inner(expires_at)")
      .eq("request_id", id).eq("id", fileId).gt("support_requests.expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw error;
    if (!data) return jsonNoStore({ error: "not_found" }, 404);
    const file = await db.storage.from("support-attachments").download(data.object_key);
    if (file.error) throw file.error;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.data.type)) throw new Error("Unexpected attachment type");
    await auditReview(operator, "support_attachment", fileId, "feedback.detail.read");
    return new Response(file.data, { headers: {
      "Content-Type": file.data.type, "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store", Vary: "Cookie",
    } });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
