import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { auditReview, requireFeedbackReviewer, reviewPageSize, supportStatuses, reviewId } from "@/lib/admin/supportReview";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

export async function GET(request: Request) {
  try {
    const operator = await requireFeedbackReviewer(request);
    const params = new URL(request.url).searchParams;
    const page = Number(params.get("page") || 1);
    const status = params.get("status");
    const account = params.get("account");
    const attachment = params.get("attachment");
    if (!Number.isInteger(page) || page < 1 || page > 10000 ||
        (status && !supportStatuses.some(value => value === status)) ||
        (account && !reviewId.test(account)) || (attachment && attachment !== "yes" && attachment !== "no")) {
      return jsonNoStore({ error: "invalid_filter" }, 400);
    }
    const offset = (page - 1) * reviewPageSize;
    const db = createAdminServiceClient();
    const now = new Date().toISOString();
    let query = db.from("support_requests")
      .select("id,user_id,description,status,created_at,issue_url,attachment_count")
      .gt("expires_at", now);
    if (status) query = query.eq("status", status);
    if (account) query = query.eq("user_id", account);
    if (attachment === "yes") query = query.gt("attachment_count", 0);
    if (attachment === "no") query = query.eq("attachment_count", 0);
    const [{ data, error }, newItems] = await Promise.all([
      query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + reviewPageSize),
      db.from("support_requests").select("id", { head: true, count: "exact" }).eq("status", "new").gt("expires_at", now),
    ]);
    if (error || newItems.error) throw error ?? newItems.error;
    await auditReview(operator, "support_registry", String(page), "feedback.registry.read");
    return jsonNoStore({ items: data.slice(0, reviewPageSize).map(row => ({ ...row, description: row.description.slice(0, 200) })), hasNext: data.length > reviewPageSize, newCount: newItems.count ?? 0 });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
