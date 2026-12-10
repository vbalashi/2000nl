import type { createAdminServiceClient } from "./adminServerClient";
import { reviewId } from "./supportReview";

export type HistoryKind = "events" | "runs";
type Client = ReturnType<typeof createAdminServiceClient>;
const pageSize = 50;
const timestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;
const fields = {
  events: "id,kind,actor_role,actor_label,created_at,payload",
  runs: "id,owner_message,status,agent_response,error_code,created_at,started_at,completed_at",
} as const;

export function parseSupportCursor(value: string) {
  const [at, id, ...extra] = value.split("|");
  if (extra.length || !timestamp.test(at) || !reviewId.test(id)) return null;
  const day = at.slice(0, 10);
  const midnight = new Date(day + "T00:00:00Z");
  if (day.startsWith("0000") || !Number.isFinite(midnight.valueOf()) || midnight.toISOString().slice(0, 10) !== day) return null;
  return { at, id };
}

export async function supportRunStatus(db: Client, id: string) {
  const [active, latest] = await Promise.all([
    db.from("support_request_runs").select("id", { count: "exact" })
      .eq("request_id", id).in("status", ["queued", "running"]).order("id").limit(pageSize),
    db.from("support_request_runs").select("id").eq("request_id", id)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1),
  ]);
  if (active.error || latest.error) throw active.error ?? latest.error;
  const activeRunCount = active.count ?? active.data.length;
  return {
    activeRunCount,
    activeRunIds: activeRunCount === active.data.length ? active.data.map(run => run.id) : null,
    latestRunId: latest.data?.[0]?.id ?? null,
  };
}

export async function supportHistory(db: Client, id: string, kind: HistoryKind, paged: boolean,
  cursor?: ReturnType<typeof parseSupportCursor>) {
  let query = (kind === "events" ? db.from("support_request_events").select(fields.events)
    : db.from("support_request_runs").select(fields.runs)).eq("request_id", id)
    .order("created_at", { ascending: !paged }).order("id", { ascending: !paged });
  if (cursor) {
    query = query.or(`created_at.lt.${cursor.at},and(created_at.eq.${cursor.at},id.lt.${cursor.id})`);
  }
  if (paged) query = query.limit(pageSize + 1);
  const { data, error } = await query;
  if (error) throw error;
  if (!paged) return { rows: data, before: null };
  const rows = data.slice(0, pageSize).reverse();
  return { rows, before: data.length > pageSize ? `${rows[0].created_at}|${rows[0].id}` : null };
}
