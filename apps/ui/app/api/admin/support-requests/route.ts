import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { auditReview, requireFeedbackReviewer, supportStatuses, reviewId } from "@/lib/admin/supportReview";
import { parseReportPage, reportPage, reportPageSize } from "@/lib/admin/reportPagination";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

export async function GET(request: Request) {
  try {
    const operator = await requireFeedbackReviewer(request);
    const params = new URL(request.url).searchParams;
    const page = parseReportPage(params);
    const status = params.get("status");
    const archived = params.get("archived") ?? "false";
    const account = params.get("account");
    const id = params.get("id");
    const search = params.get("q")?.trim() ?? "";
    const attachment = params.get("attachment");
    if (page === null || search.length > 500 || search.includes("\0") ||
        (status && !supportStatuses.some(value => value === status)) ||
        !["true", "false", "all"].includes(archived) ||
        (id !== null && !reviewId.test(id)) ||
        (account && !reviewId.test(account)) || (attachment && attachment !== "yes" && attachment !== "no")) {
      return jsonNoStore({ error: "invalid_filter" }, 400);
    }
    const offset = (page - 1) * reportPageSize;
    const db = createAdminServiceClient();
    const now = new Date().toISOString();
    let query = db.from("support_requests")
      .select("id,user_id,description,status,created_at,issue_url,attachment_count,archived_at,expires_at,waiting_for_actor,waiting_for_question")
      .gt("expires_at", now);
    if (archived === "true") query = query.not("archived_at", "is", null);
    if (archived === "false") query = query.is("archived_at", null);
    if (status) query = query.eq("status", status);
    if (id) query = query.eq("id", id);
    if (account) query = query.eq("user_id", account);
    if (attachment === "yes") query = query.gt("attachment_count", 0);
    if (attachment === "no") query = query.eq("attachment_count", 0);
    const number = /^(sup-)?([a-f0-9]{1,8})$/i.exec(search);
    if (reviewId.test(search)) {
      query = query.eq("id", search.toLowerCase());
    } else if (number && (number[1] || number[2].length === 8)) {
      // The display number is the first eight hex digits of the UUID.
      const prefix = number[2].toLowerCase();
      const first = `${prefix.padEnd(8, "0")}-0000-0000-0000-000000000000`;
      const last = `${prefix.padEnd(8, "f")}-ffff-ffff-ffff-ffffffffffff`;
      query = number[1]
        ? query.gte("id", first).lte("id", last)
        : query.or(`description.imatch.***=${prefix},and(id.gte.${first},id.lte.${last})`);
    } else if (search) {
      // PostgreSQL's ***= director treats the remaining pattern as literal text.
      query = query.filter("description", "imatch", `***=${search}`);
    }
    const [{ data, error }, newItems] = await Promise.all([
      query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + reportPageSize),
      db.from("support_requests").select("id", { head: true, count: "exact" }).eq("status", "new").is("archived_at", null).gt("expires_at", now),
    ]);
    if (error || newItems.error) throw error ?? newItems.error;
    const result = reportPage(data, page);
    const ids = result.items.map(row => row.id);
    const candidateByRequest = new Map<string, { id: string; revision: number }>();
    if (ids.length) {
      const { data: candidates, error: candidateError } = await db.from("support_request_candidates")
        .select("id,request_id,revision").in("request_id", ids).order("revision", { ascending: false });
      if (candidateError) throw candidateError;
      for (const candidate of candidates) if (!candidateByRequest.has(candidate.request_id)) {
        candidateByRequest.set(candidate.request_id, { id: candidate.id, revision: candidate.revision });
      }
    }
    await auditReview(operator, "support_registry", String(page), "feedback.registry.read");
    const nowMs = Date.parse(now);
    return jsonNoStore({ ...result, items: result.items.map(row => ({
      ...row,
      description: row.description.slice(0, 200),
      expires_in_days: Math.max(0, Math.ceil((Date.parse(row.expires_at) - nowMs) / 86400000)),
      candidate_id: candidateByRequest.get(row.id)?.id ?? null,
      candidate_revision: candidateByRequest.get(row.id)?.revision ?? null,
    })), newCount: newItems.count ?? 0 });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
