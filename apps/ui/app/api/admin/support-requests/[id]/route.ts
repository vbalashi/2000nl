import { isAdminMutationOrigin } from "@/lib/admin/learnerConfiguration";
import { adminErrorResponse } from "@/lib/admin/adminAccess";
import { createAdminServiceClient } from "@/lib/admin/adminServerClient";
import { auditReview, requireFeedbackReviewer, reviewId, supportStatuses } from "@/lib/admin/supportReview";
import { supportRunStatus, parseSupportCursor, supportHistory } from "@/lib/admin/supportHistory";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { jsonNoStore } from "@/lib/platform/serverSupabase";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const operator = await requireFeedbackReviewer(request);
    const { id } = await context.params;
    if (!reviewId.test(id)) return jsonNoStore({ error: "invalid_id" }, 400);
    const params = new URL(request.url).searchParams;
    const view = params.get("view");
    const cursor = parseSupportCursor(params.get("before") ?? "");
    if (view !== null && view !== "status" && view !== "events" && view !== "runs" ||
        params.has("before") && (!cursor || (view !== "events" && view !== "runs"))) {
      return jsonNoStore({ error: "invalid_history_query" }, 400);
    }
    const paged = request.headers.get("X-Support-History") === "paged";
    const db = createAdminServiceClient();
    // Sample the poll baseline before reading any detail that a run can update.
    const activeStatus = paged && view === null ? await supportRunStatus(db, id) : undefined;
    const { data: row, error } = await db.from("support_requests").select(view ? "id" : "*").eq("id", id)
      .gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw error;
    if (!row) return jsonNoStore({ error: "not_found" }, 404);
    if (view) {
      const result = view === "status" ? await supportRunStatus(db, id)
        : await supportHistory(db, id, view, true, cursor);
      await auditReview(operator, "support_request", id, "feedback.detail.read");
      return jsonNoStore(result);
    }
    const [{ data: files, error: fileError }, events, { data: candidates, error: candidateError }, runs] = await Promise.all([
      db.from("support_request_attachments").select("*").eq("request_id", id).order("id"),
      supportHistory(db, id, "events", paged),
      db.from("support_request_candidates").select("id,revision,state,summary,commit_sha,code_url,pr_url,issue_url,test_evidence,decision,decided_at")
        .eq("request_id", id).order("revision", { ascending: false }).limit(1),
      supportHistory(db, id, "runs", paged),
    ]);
    if (fileError || candidateError) throw fileError ?? candidateError;
    const attachments = files.map(file => ({
      id: file.id, name: file.name, size: file.size,
      url: `/api/admin/support-requests/${id}/attachments/${file.id}`,
    }));
    let waitingActorRole: string | null = null;
    if (paged && row.status === "waiting_for_reply" && row.waiting_for_actor === "owner") {
      const { data, error } = await db.from("support_request_events").select("actor_role").eq("request_id", id)
        .in("kind", ["waiting_changed", "waiting_for_reply"])
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1);
      if (error) throw error;
      waitingActorRole = data[0]?.actor_role ?? null;
    }
    await auditReview(operator, "support_request", id, "feedback.detail.read");
    const candidate = candidates[0] ?? null;
    const item = {
      ...row,
      expires_in_days: Math.max(0, Math.ceil((Date.parse(row.expires_at) - Date.now()) / 86400000)),
      candidate_id: candidate?.id ?? null,
      candidate_revision: candidate?.revision ?? null,
    };
    return jsonNoStore({ item, attachments, events: events.rows, candidate, runs: runs.rows,
      ...(paged && { ...activeStatus, waitingActorRole, before: { events: events.before, runs: runs.before } }),
    });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    if (!isAdminMutationOrigin(request)) return jsonNoStore({ error: "invalid_origin" }, 403);
    const operator = await requireFeedbackReviewer(request);
    const { id } = await context.params;
    const parsed = await readBoundedJson(request, 16 * 1024);
    const input = "body" in parsed ? parsed.body as Record<string, unknown> | null : null;
    if (!reviewId.test(id) || !input || Object.keys(input).some(key =>
      !["status", "issueUrl", "archived", "waitingFor", "statusNote", "candidateRevision", "candidateDecision"].includes(key)) ||
        Object.keys(input).length === 0 ||
        (input.status !== undefined && !supportStatuses.some(status => status === input.status)) ||
        (input.issueUrl !== undefined && input.issueUrl !== null &&
          (typeof input.issueUrl !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*$/.test(input.issueUrl))) ||
        (input.archived !== undefined && typeof input.archived !== "boolean") ||
        (input.statusNote !== undefined && (typeof input.statusNote !== "string" || !input.statusNote.trim() || input.statusNote.length > 1200 || input.status === undefined)) ||
        (input.waitingFor !== undefined && input.waitingFor !== null && !validWaitingFor(input.waitingFor)) ||
        (input.candidateRevision !== undefined && !validCandidateRevision(input.candidateRevision)) ||
        (input.candidateDecision !== undefined && !validCandidateDecision(input.candidateDecision)) ||
        (input.candidateRevision !== undefined && input.candidateDecision !== undefined)) {
      return jsonNoStore({ error: "invalid_update" }, 400);
    }
    const db = createAdminServiceClient();
    const patch: Record<string, unknown> = {};
    for (const key of ["status", "issueUrl", "archived", "waitingFor", "statusNote", "candidateRevision", "candidateDecision"] as const) {
      if (key in input) patch[key] = input[key];
    }
    const { data, error } = await db.rpc("update_support_request_v2", {
      p_id: id, p_patch: patch, p_actor_role: "owner", p_actor_label: "Owner",
      p_operator: operator.userId, p_request: operator.requestId,
      p_ip: operator.clientContext.clientIp, p_agent: operator.clientContext.userAgent,
    });
    if (error) throw error;
    if (!data) return jsonNoStore({ error: "not_found" }, 404);
    if (data.error === "stale_candidate") return jsonNoStore({ error: data.error }, 409);
    if (data.error) return jsonNoStore({ error: data.error }, data.error === "archive_requires_closed" ? 409 : 422);
    return jsonNoStore(data);
  } catch (error) {
    return adminErrorResponse(error);
  }
}

const waitingActors = ["owner", "editor", "developer", "user"] as const;
function validWaitingFor(value: unknown): value is { actor: string; question: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).every(key => key === "actor" || key === "question") &&
    waitingActors.includes(record.actor as typeof waitingActors[number]) &&
    typeof record.question === "string" && Boolean(record.question.trim()) && record.question.length <= 2000;
}

const githubCodeUrl = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[A-Za-z0-9._/-]+$/;
const githubPrUrl = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/;
const githubIssueUrl = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*$/;
const githubEvidenceUrl = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(actions\/runs\/[1-9]\d*|commit\/[0-9a-f]{40})$/;
function validCandidateRevision(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !["expectedRevision", "state", "summary", "commitSha", "codeUrl", "prUrl", "issueUrl", "testEvidence"].includes(key)) ||
      !(row.expectedRevision === null || (Number.isSafeInteger(row.expectedRevision) && (row.expectedRevision as number) >= 1)) ||
      !(row.state === "draft" || row.state === "ready") || typeof row.summary !== "string" || !row.summary.trim() || row.summary.length > 3000 ||
      !(row.commitSha === null || row.commitSha === undefined || (typeof row.commitSha === "string" && /^[0-9a-f]{40}$/.test(row.commitSha))) ||
      !(row.codeUrl === null || row.codeUrl === undefined || (typeof row.codeUrl === "string" && githubCodeUrl.test(row.codeUrl))) ||
      !(row.prUrl === null || row.prUrl === undefined || (typeof row.prUrl === "string" && githubPrUrl.test(row.prUrl))) ||
      !(row.issueUrl === null || row.issueUrl === undefined || (typeof row.issueUrl === "string" && githubIssueUrl.test(row.issueUrl))) ||
      !Array.isArray(row.testEvidence) || row.testEvidence.length > 6) return false;
  const evidenceOk = row.testEvidence.every(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const evidence = item as Record<string, unknown>;
    return Object.keys(evidence).every(key => ["label", "command", "result", "url"].includes(key)) &&
      typeof evidence.label === "string" && Boolean(evidence.label.trim()) && evidence.label.length <= 120 &&
      typeof evidence.command === "string" && Boolean(evidence.command.trim()) && evidence.command.length <= 300 &&
      typeof evidence.result === "string" && Boolean(evidence.result.trim()) && evidence.result.length <= 800 &&
      (evidence.url === undefined || evidence.url === null || (typeof evidence.url === "string" && evidence.url.length <= 180 && githubEvidenceUrl.test(evidence.url)));
  });
  return evidenceOk && (row.state === "draft" || (
    typeof row.commitSha === "string" && Boolean(row.codeUrl || row.prUrl || row.issueUrl) && row.testEvidence.length > 0
  ));
}
function validCandidateDecision(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).every(key => ["candidateId", "revision", "decision"].includes(key)) &&
    typeof row.candidateId === "string" && reviewId.test(row.candidateId) &&
    Number.isSafeInteger(row.revision) && (row.revision as number) >= 1 &&
    (row.decision === "accept" || row.decision === "reject");
}
