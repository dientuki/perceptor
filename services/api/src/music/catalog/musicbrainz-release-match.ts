import { AlbumOrigin, EditionCandidate, pickEdition } from '../edition';
import { normalizeAlbumTitle } from './album-match';

export interface LayoutTrack {
  discNumber: number;
  position: number;
  durationMs: number | null;
}

export interface ReleaseCandidate<T extends LayoutTrack = LayoutTrack> extends EditionCandidate {
  releaseGroupMbid: string;
  title: string;
  tracks: T[];
}

const LIVE_VENUE = /\s*[([]\s*live\s+(?:in|at|from)\b[^)\]]*[)\]]/gi;

// Spec 142, REQ-18
export function sameReleaseTitle(album: string, release: string): boolean {
  const theirs = normalizeAlbumTitle(release);
  return (
    normalizeAlbumTitle(album) === theirs ||
    normalizeAlbumTitle(album.replace(LIVE_VENUE, '')) === theirs
  );
}

// Spec 142, REQ-8
export function withinDurationWindow(mine: number | null, theirs: number | null): boolean {
  if (mine === null || theirs === null) return false;
  return Math.abs(mine - theirs) <= Math.max(3_000, mine * 0.02);
}

export function inPlayingOrder<T extends LayoutTrack>(tracks: readonly T[]): T[] {
  return [...tracks].sort((a, b) => a.discNumber - b.discNumber || a.position - b.position);
}

function slot(track: LayoutTrack): string {
  return `${track.discNumber}:${track.position}`;
}

// Spec 142, REQ-8
export function matchTracks<A extends LayoutTrack, R extends LayoutTrack>(
  album: readonly A[],
  release: readonly R[],
): [A, R][] {
  const bySlot = new Map(release.map((track) => [slot(track), track]));
  return album.flatMap((mine): [A, R][] => {
    const theirs = bySlot.get(slot(mine));
    return theirs && withinDurationWindow(mine.durationMs, theirs.durationMs)
      ? [[mine, theirs]]
      : [];
  });
}

// Spec 142, REQ-11
export function sameDurations(
  durations: readonly (number | null)[],
  tracks: readonly LayoutTrack[],
): boolean {
  if (durations.length === 0 || durations.length !== tracks.length) return false;
  return inPlayingOrder(tracks).every((track, index) =>
    withinDurationWindow(durations[index], track.durationMs),
  );
}

// Spec 142, REQ-17
export function preferredOfOneGroup<R extends ReleaseCandidate>(
  candidates: readonly R[],
  origin?: AlbumOrigin,
): R | null {
  const groups = new Set(candidates.map((release) => release.releaseGroupMbid));
  return groups.size === 1 ? pickEdition(candidates, origin) : null;
}

// Spec 142, REQ-8 REQ-17
export function chooseRelease<R extends ReleaseCandidate>(
  album: { title: string; tracks: readonly LayoutTrack[] },
  releases: readonly R[],
  barcodeHits: ReadonlySet<string> = new Set(),
  origin?: AlbumOrigin,
): R | null {
  const byBarcode = releases.filter((release) => barcodeHits.has(release.mbid));
  const candidates = byBarcode.length
    ? byBarcode
    : releases.filter(
        (release) =>
          album.tracks.length > 0 &&
          sameReleaseTitle(album.title, release.title) &&
          release.tracks.length === album.tracks.length &&
          matchTracks(album.tracks, release.tracks).length === album.tracks.length,
      );
  return preferredOfOneGroup(candidates, origin);
}
