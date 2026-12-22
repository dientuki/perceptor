import { normalizeArtistName } from '@/music/catalog/album-match';
import { primaryArtist } from './recording-match';
import { cleanChannelName } from './youtube-entry-cleanup';

const VARIOUS_ARTISTS = 'Various Artists';
const MIN_COVERAGE = 0.8;
const MIN_ARTIST_EVIDENCE = 0.5;
const MIN_COMPACT_LENGTH = 8;

export interface ListEntry {
  videoId: string;
  title: string;
  artistLine: string;
  artistIsMusicArtist: boolean;
  durationMs?: number | null;
}

export interface ListTrack {
  title: string;
  artistCredit: string | null;
  artists?: { name: string }[];
  durationMs: number | null;
}

export interface ListFit {
  coverage: number;
  artistEvidence: number;
  durationFits: number;
}

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const withoutBrackets = (text: string): string =>
  text
    .replace(/\([^)]*\)|\[[^\]]*\]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim() || text.trim();

const contains = (text: string, part: string): boolean => {
  if (part === '') return false;
  if (` ${text} `.includes(` ${part} `)) return true;
  const compact = part.replaceAll(' ', '');
  return (
    compact.length >= MIN_COMPACT_LENGTH &&
    text.replaceAll(' ', '').includes(compact)
  );
};

const artistNames = (track: ListTrack): string[] =>
  [
    ...(track.artists ?? []).map((artist) => artist.name),
    track.artistCredit ?? '',
    primaryArtist(track.artistCredit ?? ''),
  ]
    .map(fold)
    .filter(Boolean);

const namesArtist = (text: string, track: ListTrack): boolean =>
  artistNames(track).some((name) => contains(text, name));

// Spec 161, REQ-20
export function albumOfYoutubeList(
  listTitle: string,
  entries: readonly ListEntry[],
): { albumTitle: string; albumArtist: string } {
  const artists = entries
    .filter((entry) => entry.videoId !== '')
    .map((entry) => {
      const official =
        entry.artistIsMusicArtist ||
        cleanChannelName(entry.artistLine) !== entry.artistLine.trim();
      return official
        ? primaryArtist(cleanChannelName(entry.artistLine)).trim()
        : '';
    });
  const names = new Set(artists.map((artist) => normalizeArtistName(artist)));
  return {
    albumTitle: listTitle.trim(),
    albumArtist: names.size === 1 && artists[0] ? artists[0] : VARIOUS_ARTISTS,
  };
}

// Spec 161, REQ-20
export function searchTermsOfList(album: {
  albumTitle: string;
  albumArtist: string;
}): string[] {
  const title = withoutBrackets(album.albumTitle).replace(/\s+[-–—]\s+/gu, ' ');
  if (title === '') return [];
  return album.albumArtist === VARIOUS_ARTISTS ||
    contains(fold(title), fold(album.albumArtist))
    ? [title]
    : [`${album.albumArtist} ${title}`, title];
}

// Spec 161, REQ-20
export function pairListWithTracks<E extends ListEntry>(
  entries: readonly E[],
  tracks: readonly ListTrack[],
): (E | null)[] {
  const free = entries
    .map((entry, index) => ({
      entry,
      index,
      title: fold(entry.title),
      text: fold(`${entry.title} ${entry.artistLine}`),
    }))
    .filter(({ entry }) => entry.videoId !== '');
  const wanted = tracks
    .map((track, index) => ({
      track,
      index,
      title: fold(withoutBrackets(track.title)),
    }))
    .sort((a, b) => b.title.length - a.title.length || a.index - b.index);

  const pairs: (E | null)[] = tracks.map(() => null);
  for (const { track, index, title } of wanted) {
    const found = free
      .filter((candidate) => contains(candidate.title, title))
      .sort(
        (a, b) =>
          Number(namesArtist(b.text, track)) -
            Number(namesArtist(a.text, track)) ||
          Math.abs(a.index - index) - Math.abs(b.index - index),
      )[0];
    if (!found) continue;
    pairs[index] = found.entry;
    free.splice(free.indexOf(found), 1);
  }
  return pairs;
}

// Spec 161, REQ-20
export function fitOfList(
  listTitle: string,
  entries: readonly ListEntry[],
  tracks: readonly ListTrack[],
): ListFit | null {
  const usable = entries.filter((entry) => entry.videoId !== '');
  if (usable.length === 0 || tracks.length === 0) return null;
  const paired = pairListWithTracks(usable, tracks).flatMap((entry, index) =>
    entry ? [{ entry, track: tracks[index] }] : [],
  );
  const coverage = paired.length / Math.max(usable.length, tracks.length);
  const artistEvidence =
    paired.filter(({ entry, track }) =>
      namesArtist(
        fold(`${entry.title} ${entry.artistLine} ${listTitle}`),
        track,
      ),
    ).length / Math.max(paired.length, 1);
  if (coverage < MIN_COVERAGE || artistEvidence < MIN_ARTIST_EVIDENCE)
    return null;
  return {
    coverage,
    artistEvidence,
    durationFits: paired.filter(
      ({ entry, track }) =>
        entry.durationMs != null &&
        track.durationMs !== null &&
        Math.abs(entry.durationMs - track.durationMs) <= 3_000,
    ).length,
  };
}

export function countCouldFit(entries: number, tracks: number): boolean {
  return Math.min(entries, tracks) / Math.max(entries, tracks) >= MIN_COVERAGE;
}

export function betterFit(a: ListFit, b: ListFit): number {
  return (
    b.coverage - a.coverage ||
    b.artistEvidence - a.artistEvidence ||
    b.durationFits - a.durationFits
  );
}
