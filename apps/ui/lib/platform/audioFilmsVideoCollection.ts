import { isAudioFilmsWebClient } from "@/lib/connect/audioFilmsClient";
import { dailyExerciseLimitReached } from "@/lib/training/dailyExerciseAllowance";
import type { LearningReadFilters } from "./learningReadApi";
import { asRecord, asString, asUuid, type PlatformOperationResult } from "./platformApiContracts";
import type { AuthenticatedSupabase } from "./serverSupabase";

export type VideoCollection = {
  videoId: string;
  title: string | null;
  channel: string | null;
  channelId: string | null;
};

function isDisplayName(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit && !!value.trim() &&
    !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(value);
}

function isVideoLanguage(value: unknown): value is string {
  return typeof value === "string" && value !== "off" &&
    /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/.test(value);
}

// Display metadata never supplies the source identity or enters the action fingerprint.
export function parseVideoCollection(
  value: unknown,
  normalizedContext: Record<string, unknown> | null,
): VideoCollection | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some((key) => !["title", "channel", "channelId"].includes(key))) return;
  const { title, channel, channelId } = asRecord(value);
  if (title !== undefined && !isDisplayName(title, 300)) return;
  if (channel !== undefined && !isDisplayName(channel, 150)) return;
  if (channelId !== undefined &&
      (typeof channelId !== "string" || !/^UC[A-Za-z0-9_-]{22}$/.test(channelId))) return;

  const source = asRecord(normalizedContext?.source);
  if (normalizedContext?.contractVersion !== "source-context-v2" ||
      source.kind !== "youtube_video" || source.provider !== "youtube" ||
      typeof source.externalId !== "string" || !isVideoLanguage(source.languageCode)) return;

  return {
    videoId: source.externalId,
    title: asString(title),
    channel: asString(channel),
    channelId: channelId ?? null,
  };
}

type VideoCollectionSummary = { id: string; title: string; videoId: string; languageCode: string };

// Collections describe the whole video, even on a later or empty page of events.
export async function readAudioFilmsVideoCollections(
  auth: AuthenticatedSupabase,
  filters: LearningReadFilters,
): Promise<{ videoCollections?: VideoCollectionSummary[] } | PlatformOperationResult> {
  const { principal } = auth;
  const videoId = filters.sourceExternalId;
  if (principal.authKind !== "connected_client" || !isAudioFilmsWebClient(principal.connectedClientId) ||
      !principal.scopes.has("platform:read") || filters.action !== "start-learning" ||
      filters.sourceKind !== "youtube_video" || !videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId) ||
      (filters.sourceProvider !== undefined && filters.sourceProvider !== "youtube")) return {};

  // Use the learner's signed session, never the activity service's privileged client.
  const { data, error } = await auth.supabase.rpc("get_audiofilms_video_collections_v1", {
    p_user_id: auth.user.id,
    p_connected_client_id: principal.connectedClientId,
    p_video_id: videoId,
  });
  if (error?.message === "unauthorized" || error?.message === "invalid_video_collection") {
    return collectionFailure(error.message);
  }
  const unavailable = { payload: { error: "video_collection_unavailable" }, status: 503 };
  if (error || !Array.isArray(data)) return unavailable;
  const videoCollections: VideoCollectionSummary[] = [];
  for (const raw of data) {
    const row = asRecord(raw);
    const id = asUuid(row.id);
    if (!id || row.videoId !== videoId || !isDisplayName(row.title, 300) ||
        !isVideoLanguage(row.languageCode)) return unavailable;
    videoCollections.push({ id, videoId, title: row.title.trim(), languageCode: row.languageCode });
  }
  return { videoCollections };
}

function collectionFailure(error?: string): PlatformOperationResult {
  switch (error) {
    case "invalid_video_collection":
      return { payload: { error }, status: 400 };
    case "unauthorized":
    case "entry_not_accessible":
      return { payload: { error }, status: 403 };
    case "platform_action_idempotency_conflict":
      return { payload: { error: "idempotency_conflict", detail: error }, status: 409 };
    case dailyExerciseLimitReached:
    case "collection_audience_confirmation_required":
    case "video_collection_unavailable":
      return { payload: { error }, status: 409 };
    default:
      return { payload: { error: "start-learning_failed" }, status: 500 };
  }
}

export async function startAudioFilmsVideoLearning(
  auth: AuthenticatedSupabase,
  params: {
    entryId: string;
    clientEventId: string;
    sourceContext: Record<string, unknown> | null;
    videoCollection: VideoCollection;
  },
): Promise<PlatformOperationResult> {
  const { entryId, clientEventId, sourceContext, videoCollection } = params;
  const cardTypeId = "word-to-definition";
  const { data, error } = await auth.supabase.rpc("start_audiofilms_video_learning_v1", {
    p_user_id: auth.user.id,
    p_entry_id: entryId,
    p_card_type_id: cardTypeId,
    p_client_event_id: clientEventId,
    p_source_context: sourceContext,
    p_auth_kind: auth.principal.authKind,
    p_connected_client_id: auth.principal.connectedClientId,
    p_video_title: videoCollection.title,
    p_channel_name: videoCollection.channel,
    p_channel_id: videoCollection.channelId,
  });
  if (error) return collectionFailure(error.message);

  const result = asRecord(data);
  const collection = asRecord(result.collection);
  const id = asUuid(collection.id);
  const title = asString(collection.name);
  const provenance = asRecord(result.provenance);
  if (!id || !title || !asString(provenance.eventId) ||
      (provenance.status !== "accepted" && provenance.status !== "duplicate")) {
    return collectionFailure();
  }

  return {
    status: 200,
    payload: {
      ok: true,
      action: "start-learning",
      entryId,
      cardTypeId,
      clientEventId,
      provenance,
      videoCollection: { id, title, videoId: videoCollection.videoId },
    },
  };
}
