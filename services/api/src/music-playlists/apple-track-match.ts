import { CatalogSong } from '@/music/catalog/types';
import { hasEditionMarker } from '@/music/catalog/album-match';
import {
  durationToleranceMs,
  MATCH_THRESHOLD,
  normalizeArtist,
  normalizeTitle,
  PlaylistEntryQuery,
  primaryArtist,
  titleScore,
  versionMismatch,
} from './recording-match';

const SHORT_RELEASE = /\s+-\s+(single|ep)\s*$/i;

function sameArtist(artistLine: string, songArtist: string): boolean {
  const mine = normalizeArtist(primaryArtist(artistLine));
  const theirs = [songArtist, songArtist.split(/,\s|\s&\s/u)[0]].map(
    normalizeArtist,
  );
  return mine !== '' && theirs.includes(mine);
}

function inWindow(entryMs: number | null, otherMs: number | null): boolean {
  if (entryMs === null) return true;
  return (
    otherMs !== null &&
    Math.abs(entryMs - otherMs) <= durationToleranceMs(entryMs)
  );
}

// Spec 142, REQ-12
export function chooseAppleSong(
  entry: PlaylistEntryQuery,
  songs: readonly CatalogSong[],
): CatalogSong | null {
  const rank = (song: CatalogSong) => [
    -titleScore(entry.title, song.title),
    Number(song.compilation === true),
    Number(SHORT_RELEASE.test(song.collectionTitle)),
    Number(hasEditionMarker(song.collectionTitle)),
    Math.abs((entry.durationMs ?? 0) - (song.durationMs ?? 0)),
    Number(song.collectionId),
  ];
  const qualifying = songs.filter(
    (song) =>
      sameArtist(entry.artistLine, song.artistName) &&
      inWindow(entry.durationMs, song.durationMs) &&
      titleScore(entry.title, song.title) >= MATCH_THRESHOLD &&
      !versionMismatch(entry.title, song.title),
  );
  qualifying.sort((a, b) => {
    const left = rank(a);
    const right = rank(b);
    const index = left.findIndex((value, i) => value !== right[i]);
    return index === -1 ? 0 : left[index] - right[index];
  });
  return qualifying[0] ?? null;
}

// Spec 142, REQ-12
export function matchAppleTrack<
  T extends {
    sourceTrackId: string | null;
    title: string;
    durationMs: number | null;
  },
>(
  entry: PlaylistEntryQuery,
  song: CatalogSong,
  tracks: readonly T[],
): T | null {
  const title = normalizeTitle(song.title).everything;
  return (
    tracks.find((track) => track.sourceTrackId === song.sourceTrackId) ??
    tracks.find(
      (track) =>
        normalizeTitle(track.title).everything === title &&
        inWindow(entry.durationMs, track.durationMs),
    ) ??
    null
  );
}
