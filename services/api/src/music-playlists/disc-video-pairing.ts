import { ERROR_KEYS, ErrorKey } from '@/i18n/error-keys';
import { isJapanese } from '@/music/readable-names';
import { normalizeTitle } from './recording-match';
import type { DiscVideoSegment } from './disc-video-segments';
import { videoFits } from './playlist-video-fit';

export interface DiscVideoTrack {
  title: string;
  titleOverride: string | null;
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

// Spec 162, REQ-21
export function outOfWindowCount(
  segments: TimedSegment[],
  tracks: DiscVideoTrack[],
): number {
  let count = 0;
  for (let i = 0; i < tracks.length && i < segments.length; i += 1) {
    const trackMs = tracks[i].durationMs;
    if (trackMs === null || trackMs <= 0) continue;
    const segmentMs = segments[i].endMs - segments[i].startMs;
    if (Math.abs(segmentMs - trackMs) > segmentWindowMs(trackMs)) count += 1;
  }
  return count;
}

function titleKey(raw: string | null): string | null {
  if (raw === null || isJapanese(raw)) return null;
  const full = normalizeTitle(raw).full;
  return full === '' ? null : full;
}

// Spec 162, REQ-21
export function pairSegmentsByTitle(
  segments: DiscVideoSegment[],
  tracks: DiscVideoTrack[],
): TimedSegment[] | null {
  if (segments.length !== tracks.length) return null;
  const trackKeys = tracks.map((t) => {
    const keys = new Set<string>();
    const catalog = titleKey(t.title);
    if (catalog !== null) keys.add(catalog);
    const readable = titleKey(t.titleOverride);
    if (readable !== null) keys.add(readable);
    return keys;
  });
  const segmentKeys = segments.map((s) => titleKey(s.title));
  const trackOfSegment: (number | null)[] = segments.map(() => null);
  const segmentOfTrack: (number | null)[] = tracks.map(() => null);
  segmentKeys.forEach((key, s) => {
    if (key === null) return;
    const owners = trackKeys.flatMap((keys, t) => (keys.has(key) ? [t] : []));
    if (owners.length !== 1) return;
    const t = owners[0];
    const rivals = segmentKeys.some(
      (other, o) => o !== s && other !== null && trackKeys[t].has(other),
    );
    if (rivals) return;
    trackOfSegment[s] = t;
    segmentOfTrack[t] = s;
  });
  if (trackOfSegment.every((t) => t === null)) return null;
  const freeSegments = segments
    .map((_, s) => s)
    .filter((s) => trackOfSegment[s] === null);
  let next = 0;
  const paired = tracks.map((_, t) => {
    const s = segmentOfTrack[t] ?? freeSegments[next++];
    return { startMs: segments[s].startMs, endMs: segments[s].endMs };
  });
  const sameAsOrder = paired.every(
    (p, i) =>
      p.startMs === segments[i].startMs && p.endMs === segments[i].endMs,
  );
  return sameAsOrder ? null : paired;
}

function containsRun(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    if (needle.every((word, k) => haystack[i + k] === word)) return true;
  }
  return false;
}

// Spec 161, REQ-17
export function pairEntriesByTitle(
  entries: { title: string }[],
  tracks: DiscVideoTrack[],
): number[] | null {
  if (entries.length !== tracks.length) return null;
  const trackWords = tracks.map((t) => {
    const keys: string[][] = [];
    for (const raw of [t.title, t.titleOverride]) {
      const key = titleKey(raw);
      if (key !== null) keys.push(key.split(' '));
    }
    return keys;
  });
  const trackOfEntry: number[] = [];
  for (const entry of entries) {
    if (isJapanese(entry.title)) return null;
    const words = normalizeTitle(entry.title).everything.split(' ');
    let best = 0;
    let owners: number[] = [];
    trackWords.forEach((keys, t) => {
      const len = Math.max(
        0,
        ...keys.filter((k) => containsRun(words, k)).map((k) => k.length),
      );
      if (len === 0 || len < best) return;
      if (len > best) owners = [];
      best = len;
      owners.push(t);
    });
    if (owners.length !== 1) return null;
    trackOfEntry.push(owners[0]);
  }
  if (new Set(trackOfEntry).size !== tracks.length) return null;
  const entryOfTrack: number[] = [];
  trackOfEntry.forEach((t, e) => {
    entryOfTrack[t] = e;
  });
  return entryOfTrack;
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
  for (let i = 0; i < segments.length; i += 1) {
    const { startMs, endMs } = segments[i];
    if (startMs < 0 || endMs > videoDurationMs || startMs >= endMs) {
      return invalid(i + 1);
    }
  }
  const byStart = segments
    .map((_, i) => i)
    .sort((a, b) => segments[a].startMs - segments[b].startMs || a - b);
  for (let k = 1; k < byStart.length; k += 1) {
    if (segments[byStart[k]].startMs < segments[byStart[k - 1]].endMs) {
      return invalid(byStart[k] + 1);
    }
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

export interface AlbumDiscTrack extends DiscVideoTrack {
  discNumber: number;
}

// Spec 161, REQ-17; Spec 162, REQ-5 REQ-6
export function discRunOffset(
  albumTracks: { discNumber: number }[],
  discNumber: number,
  itemCount: number,
): number | null {
  const discCount = albumTracks.filter(
    (track) => track.discNumber === discNumber,
  ).length;
  if (itemCount === discCount) return 0;
  if (itemCount !== albumTracks.length) return null;
  return albumTracks.findIndex((track) => track.discNumber === discNumber);
}

function fittingStarts(
  durations: (number | null)[],
  run: { durationMs: number | null }[],
): number[] {
  const starts: number[] = [];
  for (let start = 0; start + run.length <= durations.length; start += 1) {
    const fits = run.every((track, index) =>
      videoFits(durations[start + index], track.durationMs, 'playlist'),
    );
    if (fits) starts.push(start);
  }
  return starts;
}

// Spec 161, REQ-17 AC-23
export function playlistDiscOffset(
  albumTracks: { discNumber: number; durationMs: number | null }[],
  discNumber: number,
  durations: (number | null)[],
): number | null {
  const exact = discRunOffset(albumTracks, discNumber, durations.length);
  if (exact !== null) return exact;
  const firstOfDisc = albumTracks.findIndex(
    (track) => track.discNumber === discNumber,
  );
  if (firstOfDisc < 0) return null;
  const albumStarts = fittingStarts(durations, albumTracks);
  if (albumStarts.length === 1) return albumStarts[0] + firstOfDisc;
  if (albumStarts.length > 1) return null;
  const discStarts = fittingStarts(
    durations,
    albumTracks.filter((track) => track.discNumber === discNumber),
  );
  return discStarts.length === 1 ? discStarts[0] : null;
}

export type DiscCatalogCut =
  | { ok: true; segments: TimedSegment[]; totalMs: number }
  | { ok: false; key: ErrorKey; params: Record<string, string | number> };

function totalOf(tracks: DiscVideoTrack[]): number {
  return tracks.reduce((sum, track) => sum + (track.durationMs ?? 0), 0);
}

// Spec 162, REQ-6 AC-30
export function catalogCutForDisc(
  albumTracks: AlbumDiscTrack[],
  discNumber: number,
  videoDurationMs: number,
): DiscCatalogCut {
  const discTracks = albumTracks.filter(
    (track) => track.discNumber === discNumber,
  );
  const disc = buildCatalogDurationSegments(discTracks, videoDurationMs);
  if (disc.ok) return { ...disc, totalMs: totalOf(discTracks) };
  if (discTracks.length === albumTracks.length) return disc;
  const album = buildCatalogDurationSegments(albumTracks, videoDurationMs);
  if (!album.ok) return disc;
  const offset = albumTracks.findIndex(
    (track) => track.discNumber === discNumber,
  );
  return {
    ok: true,
    segments: album.segments.slice(offset, offset + discTracks.length),
    totalMs: totalOf(albumTracks),
  };
}
