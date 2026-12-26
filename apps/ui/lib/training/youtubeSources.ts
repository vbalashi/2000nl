import type { TrainingFilterSource } from "@/lib/types";

export const VIDEO_LABEL_BATCH = 8;
export const TRAINING_SOURCE_LIMIT = 50;
export type VideoLabel = { channelId: string | null; channel: string; title: string };

// Match the scheduler's YouTube predicate, but never send URLs or free-form
// source data to a provider. The internal source ID remains the filter identity.
export function youtubeIdOf(source: Pick<TrainingFilterSource, "kind" | "provider" | "externalId">) {
  const video = source.kind === "youtube_video" || source.kind === "youtube" || source.provider === "youtube";
  return video && typeof source.externalId === "string" && /^[\w-]{11}$/.test(source.externalId)
    ? source.externalId : undefined;
}

export function videoText(value: unknown) {
  if (typeof value !== "string" || value.length > 512) return null;
  return value.replace(/[\u202a-\u202e\u2066-\u2069]/g, "").trim().replace(/\s+/g, " ") || null;
}

export function trainingSourceOption(source: TrainingFilterSource) {
  const youtubeId = youtubeIdOf(source);
  return {
    value: `source:${source.sourceId}`,
    label: youtubeId ? videoText(source.title) || youtubeId : source.label,
    youtubeId,
  };
}
