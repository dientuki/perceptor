import { AlbumOrigin, EditionCandidate, pickEdition } from '../edition';
import { normalizeAlbumTitle } from './album-match';

export interface LayoutTrack {
  discNumber: number;
  position: number;
  durationMs: number | null;
}

export interface ReleaseCandidate<
  T extends LayoutTrack = LayoutTrack,
> extends EditionCandidate {
  releaseGroupMbid: string;
  title: string;
  tracks: T[];
}

const LIVE_VENUE = /\s*[([]\s*live\s+(?:in|at|from)\b[^)\]]*[)\]]/gi;

// Spec 142, REQ-23
export function withoutArtistPrefix(
  title: string,
  artistName: string | null | undefined,
): string {
  const artist = artistName?.trim();
  if (!artist) return title;
  const escaped = artist
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+');
  const prefix = new RegExp(
    `^\\s*${escaped}(?:['’]s\\s+|\\s*[-–—:]\\s+)`,
    'iu',
  );
  const rest = title.replace(prefix, '').trim();
  return rest === '' || rest === title.trim() ? title : rest;
}

// Spec 142, REQ-18 REQ-23
export function sameReleaseTitle(
  album: string,
  release: string,
  artistName?: string | null,
): boolean {
  const theirs = normalizeAlbumTitle(release);
  const bare = withoutArtistPrefix(album, artistName);
  return [album, bare].some(
    (title) =>
      normalizeAlbumTitle(title) === theirs ||
      normalizeAlbumTitle(title.replace(LIVE_VENUE, '')) === theirs,
  );
}

// Spec 142, REQ-8
export function withinDurationWindow(
  mine: number | null,
  theirs: number | null,
): boolean {
  if (mine === null || theirs === null) return false;
  return Math.abs(mine - theirs) <= Math.max(3_000, mine * 0.02);
}

export function inPlayingOrder<T extends LayoutTrack>(
  tracks: readonly T[],
): T[] {
  return [...tracks].sort(
    (a, b) => a.discNumber - b.discNumber || a.position - b.position,
  );
}

function slot(track: LayoutTrack): string {
  return `${track.discNumber}:${track.position}`;
}

function discCount(tracks: readonly LayoutTrack[]): number {
  return new Set(tracks.map((track) => track.discNumber)).size;
}

// Spec 142, REQ-8 REQ-24
export function matchTracks<A extends LayoutTrack, R extends LayoutTrack>(
  album: readonly A[],
  release: readonly R[],
): [A, R][] {
  const inWindow = ([mine, theirs]: [A, R]) =>
    withinDurationWindow(mine.durationMs, theirs.durationMs);
  if (
    album.length === release.length &&
    discCount(album) !== discCount(release)
  ) {
    const ordered = inPlayingOrder(release);
    return inPlayingOrder(album)
      .map((mine, index): [A, R] => [mine, ordered[index]])
      .filter(inWindow);
  }
  const bySlot = new Map(release.map((track) => [slot(track), track]));
  return album
    .flatMap((mine): [A, R][] => {
      const theirs = bySlot.get(slot(mine));
      return theirs ? [[mine, theirs]] : [];
    })
    .filter(inWindow);
}

// Spec 142, REQ-11
export function sameDurations(
  durations: readonly (number | null)[],
  tracks: readonly LayoutTrack[],
): boolean {
  if (durations.length === 0 || durations.length !== tracks.length)
    return false;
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

// Spec 142, REQ-8 REQ-17 REQ-23; Spec 150, REQ-14
export function chooseRelease<R extends ReleaseCandidate>(
  album: {
    title: string;
    tracks: readonly LayoutTrack[];
    artistName?: string | null;
  },
  releases: readonly R[],
  barcodeHits: ReadonlySet<string> = new Set(),
  origin?: AlbumOrigin,
  {
    titleKnown = false,
    allowExtraTracks = false,
  }: { titleKnown?: boolean; allowExtraTracks?: boolean } = {},
): R | null {
  const byBarcode = releases.filter((release) => barcodeHits.has(release.mbid));
  const candidates = byBarcode.length
    ? byBarcode
    : releases.filter(
        (release) =>
          album.tracks.length > 0 &&
          (titleKnown ||
            sameReleaseTitle(album.title, release.title, album.artistName)) &&
          // Spec 167, REQ-4
          (allowExtraTracks
            ? release.tracks.length >= album.tracks.length
            : release.tracks.length === album.tracks.length) &&
          matchTracks(album.tracks, release.tracks).length ===
            album.tracks.length,
      );
  return preferredOfOneGroup(candidates, origin);
}
