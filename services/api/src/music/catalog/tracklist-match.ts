import { MusicCatalogSource } from '@prisma/client';
import { normalizeAlbumTitle } from './album-match';
import {
  inPlayingOrder,
  LayoutTrack,
  withinDurationWindow,
} from './musicbrainz-release-match';

export interface TracklistTrack extends LayoutTrack {
  title: string;
}

export interface TracklistAlbum {
  source: MusicCatalogSource;
  title: string;
  tracks: readonly TracklistTrack[];
}

const TRAILING_BRACKETED = /\s*(\([^()]*\)|\[[^[\]]*\])\s*$/;
const TRAILING_DASH_SUFFIX = /\s+[-–]\s+.*$/;

function dropWhileTrailing(title: string, patterns: readonly RegExp[]): string {
  let current = title.trim();
  for (;;) {
    const next = patterns
      .map((pattern) => current.replace(pattern, '').trim())
      .find((candidate) => candidate !== '' && candidate !== current);
    if (next === undefined) return current;
    current = next;
  }
}

// Spec 150, REQ-1
export function trackTitleKey(title: string): string {
  return normalizeAlbumTitle(
    dropWhileTrailing(title, [TRAILING_BRACKETED, TRAILING_DASH_SUFFIX]),
  );
}

function unbracketedKey(title: string): string {
  return normalizeAlbumTitle(dropWhileTrailing(title, [TRAILING_BRACKETED]));
}

// Spec 150, REQ-1
function sameTrack(a: TracklistTrack, b: TracklistTrack): boolean {
  const sameTitle =
    trackTitleKey(a.title) === trackTitleKey(b.title) ||
    unbracketedKey(a.title) === unbracketedKey(b.title);
  return sameTitle && withinDurationWindow(a.durationMs, b.durationMs);
}

// Spec 150, REQ-1
export function sameTracklist(
  a: readonly TracklistTrack[],
  b: readonly TracklistTrack[],
): boolean {
  if (a.length < 2 || a.length !== b.length) return false;
  const theirs = inPlayingOrder(b);
  const matched = inPlayingOrder(a).filter((mine, index) =>
    sameTrack(mine, theirs[index]),
  ).length;
  return matched * 10 >= a.length * 9;
}

// Spec 150, REQ-2
export function sameSingle(a: TracklistAlbum, b: TracklistAlbum): boolean {
  return (
    a.tracks.length === 1 &&
    b.tracks.length === 1 &&
    normalizeAlbumTitle(a.title) === normalizeAlbumTitle(b.title) &&
    sameTrack(a.tracks[0], b.tracks[0])
  );
}

// Spec 150, REQ-3
export function sameRelease(a: TracklistAlbum, b: TracklistAlbum): boolean {
  return (
    a.source !== b.source &&
    (sameTracklist(a.tracks, b.tracks) || sameSingle(a, b))
  );
}
