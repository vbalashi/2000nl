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
    // Both child lookups use descending index order and return at most one row
    // per visible request. Timeline payloads and candidate evidence stay in detail.
    const { data: summaries, error: summaryError } = ids.length
      ? await db.from("support_requests")
        .select("id,latest_event:support_request_events(created_at),latest_candidate:support_request_candidates(id,revision)")
        .in("id", ids)
        .order("created_at", { referencedTable: "latest_event", ascending: false })
        .limit(1, { referencedTable: "latest_event" })
        .order("revision", { referencedTable: "latest_candidate", ascending: false })
        .limit(1, { referencedTable: "latest_candidate" })
      : { data: [], error: null };
    if (summaryError) throw summaryError;
    const summaryByRequest = new Map((summaries ?? []).map(summary => [summary.id, summary]));
    await auditReview(operator, "support_registry", String(page), "feedback.registry.read");
    const nowMs = Date.parse(now);
    const items = result.items.map(row => {
      const summary = summaryByRequest.get(row.id);
      const candidate = summary?.latest_candidate[0];
      return {
        ...row,
        description: row.description.slice(0, 200),
        expires_in_days: Math.max(0, Math.ceil((Date.parse(row.expires_at) - nowMs) / 86400000)),
        last_activity_at: summary?.latest_event[0]?.created_at ?? null,
        candidate_id: candidate?.id ?? null,
        candidate_revision: candidate?.revision ?? null,
      };
    });
    return jsonNoStore({ ...result, items, newCount: newItems.count ?? 0 });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
