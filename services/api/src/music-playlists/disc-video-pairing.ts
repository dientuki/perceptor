import { ERROR_KEYS, ErrorKey } from '@/i18n/error-keys';

export interface DiscVideoTrack {
  title: string;
  durationMs: number | null;
}

export interface TimedSegment {
  startMs: number;
  endMs: number;
}

export type DiscVideoPairing =
  | { ok: true; segments: TimedSegment[] }
  | { ok: false; key: ErrorKey; params: Record<string, string | number> };

export const SEGMENT_WINDOW_FLOOR_MS = 8_000;
export const SEGMENT_WINDOW_RATIO = 0.08;
export const CATALOG_SUM_WINDOW_FLOOR_MS = 10_000;
export const CATALOG_SUM_WINDOW_RATIO = 0.02;

export function formatClock(ms: number): string {
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  return `${minutes}:${ss}`;
}

// Spec 162, REQ-5
export function segmentWindowMs(trackMs: number): number {
  return Math.max(SEGMENT_WINDOW_FLOOR_MS, trackMs * SEGMENT_WINDOW_RATIO);
}

// Spec 162, REQ-5
export function pairSegmentsWithTracks(
  segments: TimedSegment[],
  tracks: DiscVideoTrack[],
): DiscVideoPairing {
  if (segments.length !== tracks.length) {
    return {
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_COUNT_MISMATCH,
      params: { segments: segments.length, tracks: tracks.length },
    };
  }
  for (let i = 0; i < tracks.length; i += 1) {
    const trackMs = tracks[i].durationMs;
    if (trackMs === null || trackMs <= 0) continue;
    const segmentMs = segments[i].endMs - segments[i].startMs;
    if (Math.abs(segmentMs - trackMs) > segmentWindowMs(trackMs)) {
      return {
        ok: false,
        key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_DURATION_MISMATCH,
        params: {
          position: i + 1,
          title: tracks[i].title,
          segment: formatClock(segmentMs),
          track: formatClock(trackMs),
        },
      };
    }
  }
  return {
    ok: true,
    segments: segments.map((s) => ({ startMs: s.startMs, endMs: s.endMs })),
  };
}

// Spec 162, REQ-19
export function validateReviewedSegments(
  segments: TimedSegment[],
  tracks: DiscVideoTrack[],
  videoDurationMs: number,
  acceptOutOfWindow: boolean,
): DiscVideoPairing {
  const invalid = (position: number): DiscVideoPairing => ({
    ok: false,
    key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID,
    params: { position },
  });
  if (segments.length !== tracks.length) {
    return invalid(Math.min(segments.length, tracks.length) + 1);
  }
  let previousEnd = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const { startMs, endMs } = segments[i];
    if (
      startMs < 0 ||
      endMs > videoDurationMs ||
      startMs >= endMs ||
      startMs < previousEnd
    ) {
      return invalid(i + 1);
    }
    previousEnd = endMs;
  }
  if (acceptOutOfWindow) {
    return {
      ok: true,
      segments: segments.map((s) => ({ startMs: s.startMs, endMs: s.endMs })),
    };
  }
  return pairSegmentsWithTracks(segments, tracks);
}

// Spec 162, REQ-6
export function buildCatalogDurationSegments(
  tracks: DiscVideoTrack[],
  videoDurationMs: number,
): DiscVideoPairing {
  if (tracks.some((t) => t.durationMs === null || t.durationMs <= 0)) {
    return {
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_TRACK_DURATION_UNKNOWN,
      params: {},
    };
  }
  const segments: TimedSegment[] = [];
  let cursor = 0;
  for (const track of tracks) {
    const durationMs = track.durationMs as number;
    segments.push({ startMs: cursor, endMs: cursor + durationMs });
    cursor += durationMs;
  }
  const window = Math.max(
    CATALOG_SUM_WINDOW_FLOOR_MS,
    videoDurationMs * CATALOG_SUM_WINDOW_RATIO,
  );
  if (Math.abs(cursor - videoDurationMs) > window) {
    return {
      ok: false,
      key: ERROR_KEYS.MUSIC_YOUTUBE_DISC_VIDEO_DURATION_MISMATCH,
      params: {
        video: formatClock(videoDurationMs),
        tracks: formatClock(cursor),
      },
    };
  }
  return { ok: true, segments };
}
