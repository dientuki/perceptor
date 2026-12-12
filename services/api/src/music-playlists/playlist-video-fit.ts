export type PlaylistVideoKind = 'album' | 'playlist';

const WINDOWS: Record<PlaylistVideoKind, { floorMs: number; ratio: number }> = {
  album: { floorMs: 8_000, ratio: 0.08 },
  playlist: { floorMs: 3_000, ratio: 0.02 },
};

// Spec 161, REQ-11
export function videoFits(
  videoMs: number | null,
  trackMs: number | null,
  kind: PlaylistVideoKind,
): boolean {
  if (videoMs === null || trackMs === null || trackMs <= 0) return false;
  const { floorMs, ratio } = WINDOWS[kind];
  return Math.abs(videoMs - trackMs) <= Math.max(floorMs, trackMs * ratio);
}
