import { formatTrackDuration } from "@/lib/music-duration";

const MS_PARAMS = ["segment", "track", "video", "tracks"] as const;

// Spec 162, GraphQL Contract Delta: mismatch params carry milliseconds
export function formatDiscVideoErrorParams(
  key: string | undefined,
  params: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!params) return params;
  const isDuration =
    key === "error.music.youtube_disc_segment_duration_mismatch" ||
    key === "error.music.youtube_disc_video_duration_mismatch";
  if (!isDuration) return params;
  const formatted: Record<string, unknown> = { ...params };
  for (const name of MS_PARAMS) {
    const value = Number(params[name]);
    if (name in params && Number.isFinite(value)) {
      formatted[name] = formatTrackDuration(value);
    }
  }
  return formatted;
}
