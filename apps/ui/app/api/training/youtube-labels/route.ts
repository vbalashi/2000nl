import { readBoundedJson } from "@/lib/http/readBoundedJson";
import { getAuthenticatedSupabase, jsonNoStore, requirePlatformScope } from "@/lib/platform/serverSupabase";
import {
  TRAINING_SOURCE_LIMIT, VIDEO_LABEL_BATCH, videoText, youtubeIdOf, type VideoLabel,
} from "@/lib/training/youtubeSources";

export const runtime = "nodejs";

const sourceId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

// A local backstop for the optional lookup. Keep only counters, never video
// histories. One account may load all recent titles and retry one batch.
const active = new Set<string>();
const usage = new Map<string, number>();
let minute = 0;
let starts = 0;
function admit(owner: string, count: number) {
  const window = Math.floor(Date.now() / 60_000);
  if (minute !== window) {
    usage.clear();
    minute = window;
    starts = 0;
  }
  const total = (usage.get(owner) ?? 0) + count;
  if (active.has(owner) || active.size >= 4 || starts + count > 300 ||
      total > TRAINING_SOURCE_LIMIT + VIDEO_LABEL_BATCH) return false;
  active.add(owner);
  usage.set(owner, total);
  starts += count;
  return true;
}

function channelId(url: unknown) {
  if (typeof url !== "string") return null;
  const match = /^https:\/\/(?:www\.)?youtube\.com\/(?:channel\/(UC[\w-]{22})|(@[\p{L}\p{M}\p{N}_.-]{1,100}))\/?$/u.exec(url);
  return match?.[1] ?? match?.[2] ?? null;
}

async function loadLabel(videoId: string, signal: AbortSignal): Promise<VideoLabel | null> {
  const endpoint = new URL("https://www.youtube.com/oembed");
  endpoint.searchParams.set("url", "https://www.youtube.com/watch?v=" + videoId);
  endpoint.searchParams.set("format", "json");
  const response = await fetch(endpoint, {
    redirect: "error", credentials: "omit", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
  });
  if (!response.ok || !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    return null;
  }
  const parsed = await readBoundedJson(response, 32_768);
  if ("error" in parsed) return null;
  const data = parsed.body as {title?: unknown; author_name?: unknown; author_url?: unknown} | null;
  const title = videoText(data?.title);
  const channel = videoText(data?.author_name);
  return title && channel ? { channelId: channelId(data?.author_url), channel, title } : null;
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if (auth instanceof Response) return auth;
  if (auth.principal.authKind !== "first_party") return jsonNoStore({error: "first_party_required"}, 403);
  const denied = requirePlatformScope(auth, "platform:read");
  if (denied) return denied;
  const parsed = await readBoundedJson(request, 1024);
  if ("error" in parsed) return jsonNoStore({error: "invalid_request"}, parsed.error === "too_large" ? 413 : 400);
  const ids = parsed.body;
  if (!Array.isArray(ids) || !ids.length || ids.length > VIDEO_LABEL_BATCH ||
      ids.some(id => typeof id !== "string" || !sourceId.test(id)) || new Set(ids).size !== ids.length)
    return jsonNoStore({error: "invalid_sources"}, 400);

  const owner = auth.principal.userId;
  const {data, error} = await auth.supabase.rpc("get_training_filter_sources", {
    p_user_id: owner, p_limit: TRAINING_SOURCE_LIMIT,
  }).abortSignal(request.signal);
  if (error || !Array.isArray(data)) return jsonNoStore({error: "sources_unavailable"}, 503);
  const allowed = new Map<string, string>();
  for (const source of data) {
    const videoId = source && youtubeIdOf(source);
    if (videoId && ids.includes(source.sourceId)) allowed.set(source.sourceId, videoId);
  }
  if (!allowed.size) return jsonNoStore({});
  if (!admit(owner, allowed.size)) return jsonNoStore({error: "rate_limited"}, 429);
  try {
    const labels: Record<string, VideoLabel> = {};
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(6000)]);
    const queue = allowed.entries();
    async function worker() {
      while (!signal.aborted) {
        const next = queue.next();
        if (next.done) break;
        const [id, videoId] = next.value;
        const label = await loadLabel(videoId, signal).catch(() => null);
        if (label) labels[id] = label;
      }
    }
    await Promise.all([worker(), worker()]);
    return jsonNoStore(labels);
  } finally {
    active.delete(owner);
  }
}
