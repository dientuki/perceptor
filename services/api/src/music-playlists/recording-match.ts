import type { MbRecording, MbReleaseGroup } from '@/clients/musicbrainz/types';

// Spec 129, REQ-4
export const MATCH_THRESHOLD = 0.85;
export const DURATION_TOLERANCE_MIN_MS = 3_000;
export const DURATION_TOLERANCE_RATIO = 0.02;

export type PlaylistEntryQuery = {
  title: string;
  artistLine: string;
  durationMs: number | null;
};

export type EditionTrack = {
  id: number;
  recordingMbid: string | null;
  discNumber: number;
  position: number;
  title: string;
  durationMs: number | null;
};

export type ReleaseGroupChoice = {
  releaseGroupMbid: string;
  recordingMbid: string;
};

// Spec 129, REQ-4
const NOISE_WORDS = new Set([
  'official',
  'officiel',
  'oficial',
  'audio',
  'video',
  'videoclip',
  'clip',
  'music',
  'musical',
  'lyric',
  'lyrics',
  'letra',
  'visualizer',
  'visualiser',
  'remaster',
  'remastered',
  'remastering',
  'remasterizado',
  'remasterizada',
  'remasterised',
  'digital',
  'digitally',
  'mix',
  'stereo',
  'mono',
  'hd',
  'hq',
  '4k',
  'explicit',
  'clean',
  'album',
  'single',
  'version',
  'deluxe',
  'edition',
  'bonus',
  'track',
  'anniversary',
  'expanded',
  'original',
  'full',
  'quality',
  'high',
  'sound',
  'from',
  'the',
  'and',
  'of',
  'st',
  'nd',
  'rd',
  'th',
  'remasterizacion',
]);

const FEAT_PREFIX = /^(feat|ft|featuring|with|con)\b/;
const FEAT_CLAUSE = /\s\(?(feat|ft|featuring)\b\.?.*$/;

const VERSION_MARKERS = [
  'live',
  'en vivo',
  'ao vivo',
  'en directo',
  'unplugged',
  'acoustic',
  'acustico',
  'cover',
  'covers',
  'karaoke',
  'instrumental',
  'remix',
  'rmx',
  'demo',
  'tribute',
  'tributo',
  'homenaje',
  'sped up',
  'slowed',
  'reverb',
  'nightcore',
  '8d',
  'lofi',
  'lo fi',
  'mashup',
  'reaction',
  'tutorial',
  'lesson',
  'piano',
  'orchestral',
  'symphonic',
  'rehearsal',
  'bootleg',
  'session',
  'sessions',
  'take',
  'outtake',
  'originally performed',
  'in the style of',
  'made famous',
  'lullaby',
  'music box',
  '8 bit',
  'parody',
  'chipmunk',
  'backing track',
  'drumless',
  'reversed',
  'reverse',
  '432hz',
  '432 hz',
  '528hz',
  'bass boosted',
  'pitched',
];

function fold(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‐-―−]/g, '-')
    .replace(/[〈-〛（［]/g, '(')
    .replace(/[）］]/g, ')')
    .replace(/[‘’ʼ`´]/g, "'");
}

function words(value: string): string {
  return value
    .replace(/&/g, ' and ')
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function isNoise(segment: string): boolean {
  const tokens = words(segment).split(' ').filter(Boolean);
  return tokens.every((t) => NOISE_WORDS.has(t) || /^\d+$/.test(t));
}

export type NormalizedTitle = {
  full: string;
  segments: string[];
  everything: string;
};

export function normalizeTitle(raw: string): NormalizedTitle {
  const folded = fold(raw);
  const everything = words(folded);
  const kept: string[] = [];
  const unbracketed = folded.replace(
    /[([{]([^()[\]{}]*)[)\]}]/g,
    (_match, inner: string) => {
      const content = inner.trim();
      if (FEAT_PREFIX.test(content) || isNoise(content)) return ' ';
      kept.push(content);
      return ' ';
    },
  );
  const dashSegments = unbracketed
    .split(/\s+-\s+|\s*\|\s*/)
    .map((s) => s.replace(FEAT_CLAUSE, ''))
    .filter((s, i) => i === 0 || !isNoise(s));
  const segments = [...dashSegments, ...kept].map(words).filter(Boolean);
  const titleSegments = dashSegments.map(words).filter(Boolean);
  const full = [...titleSegments, ...kept.map(words)].join(' ').trim();
  return {
    full,
    segments: titleSegments.length > 0 ? titleSegments : segments,
    everything,
  };
}

export function normalizeArtist(raw: string): string {
  return words(fold(raw).replace(FEAT_CLAUSE, ''));
}

function tokenSet(value: string): Set<string> {
  return new Set(value.split(' ').filter(Boolean));
}

function dice(a: string, b: string): number {
  const left = tokenSet(a);
  const right = tokenSet(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

function withoutArticle(value: string): string {
  return value.replace(/^the /, '');
}

function squashed(value: string): string[] {
  return [
    ...new Set([value, withoutArticle(value)].map((v) => v.replace(/ /g, ''))),
  ].filter(Boolean);
}

function hasMarker(text: string, marker: string): boolean {
  return ` ${text} `.includes(` ${marker} `);
}

// Spec 129, REQ-4
export function durationToleranceMs(trackMs: number): number {
  return Math.max(
    DURATION_TOLERANCE_MIN_MS,
    trackMs * DURATION_TOLERANCE_RATIO,
  );
}

function artistSimilarity(artist: string, other: string): number {
  if (!artist || !other) return 0;
  const names = squashed(artist);
  if (squashed(other).some((o) => names.includes(o))) return 1;
  return dice(withoutArticle(artist), withoutArticle(other));
}

// Spec 129, REQ-4
const SEARCH_FEAT_CLAUSE =
  /\s*[([](?:feat|ft|featuring|with|con)\b[^)\]]*[)\]]/giu;

// Spec 129, REQ-4
export function baseTitle(raw: string): string {
  const base = raw
    .split(/\s+-\s+/u)[0]
    .replace(SEARCH_FEAT_CLAUSE, '')
    .trim();
  return base === '' ? raw : base;
}

export function primaryArtist(artistLine: string): string {
  return artistLine.split(/,\s/u)[0].trim();
}

function titleVariants(raw: string): string[] {
  const title = normalizeTitle(raw);
  return [title.full, title.segments[0] ?? ''].filter(Boolean);
}

export function titleScore(entryTitle: string, otherTitle: string): number {
  const right = titleVariants(otherTitle);
  return Math.max(
    0,
    ...titleVariants(entryTitle).flatMap((l) => right.map((r) => dice(l, r))),
  );
}

function artistScore(artistLine: string, recording: MbRecording): number {
  const mine = [artistLine, primaryArtist(artistLine)].map(normalizeArtist);
  const theirs = [recording.artistCredit, recording.firstArtistName ?? ''].map(
    normalizeArtist,
  );
  return Math.max(
    0,
    ...mine.flatMap((a) => theirs.map((b) => artistSimilarity(a, b))),
  );
}

function markersOf(
  text: string,
  list: readonly string[] = VERSION_MARKERS,
): Set<string> {
  const normalized = words(fold(text));
  return new Set(list.filter((m) => hasMarker(normalized, m)));
}

export function hasVersionMarker(text: string): boolean {
  return markersOf(text).size > 0;
}

export function versionMismatch(
  entryTitle: string,
  recordingText: string,
): boolean {
  const entry = markersOf(entryTitle);
  const recording = markersOf(recordingText);
  for (const marker of recording) if (!entry.has(marker)) return true;
  for (const marker of entry) if (!recording.has(marker)) return true;
  return false;
}

function durationOk(entryMs: number | null, otherMs: number | null): boolean {
  if (entryMs === null || otherMs === null) return true;
  return Math.abs(entryMs - otherMs) <= durationToleranceMs(entryMs);
}

// Spec 129, REQ-4
export function qualifies(
  entry: PlaylistEntryQuery,
  recording: MbRecording,
): boolean {
  const recordingText = `${recording.title} ${recording.disambiguation ?? ''}`;
  return (
    titleScore(entry.title, recording.title) >= MATCH_THRESHOLD &&
    artistScore(entry.artistLine, recording) >= MATCH_THRESHOLD &&
    !versionMismatch(entry.title, recordingText) &&
    durationOk(entry.durationMs, recording.durationMs)
  );
}

function typeRank(
  primaryType: string | null,
  secondaryTypes: string[],
): number {
  if (primaryType === 'Album' && secondaryTypes.length === 0) return 0;
  if (primaryType === 'EP') return 1;
  if (primaryType === 'Single') return 2;
  return 3;
}

function earlier(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a <= b ? a : b;
}

function compareTypeAndDate(
  a: { type: number; date: string | null },
  b: { type: number; date: string | null },
): number {
  return (
    a.type - b.type ||
    (a.date === b.date
      ? 0
      : a.date === null
        ? 1
        : b.date === null
          ? -1
          : a.date < b.date
            ? -1
            : 1)
  );
}

// Spec 129, REQ-4
export function chooseReleaseGroup(
  qualifying: MbRecording[],
): ReleaseGroupChoice | null {
  const groupDate = new Map<string, string | null>();
  for (const recording of qualifying) {
    for (const release of recording.releases) {
      const known = groupDate.get(release.releaseGroupMbid) ?? null;
      groupDate.set(
        release.releaseGroupMbid,
        earlier(known, earlier(release.firstReleaseDate, release.date)),
      );
    }
  }
  const candidates = qualifying.flatMap((recording) =>
    recording.releases.map((release) => ({
      official: release.status === 'Official' ? 0 : 1,
      type: typeRank(release.primaryType, release.secondaryTypes),
      date: groupDate.get(release.releaseGroupMbid) ?? null,
      releaseGroupMbid: release.releaseGroupMbid,
      recordingMbid: recording.mbid,
    })),
  );
  candidates.sort(
    (a, b) =>
      a.official - b.official ||
      compareTypeAndDate(a, b) ||
      a.releaseGroupMbid.localeCompare(b.releaseGroupMbid) ||
      a.recordingMbid.localeCompare(b.recordingMbid),
  );
  const best = candidates[0];
  return best
    ? {
        releaseGroupMbid: best.releaseGroupMbid,
        recordingMbid: best.recordingMbid,
      }
    : null;
}

// Spec 129, REQ-5
export function matchInEdition<T extends EditionTrack>(
  entry: PlaylistEntryQuery,
  recordingMbid: string,
  tracks: T[],
): T | null {
  const ordered = [...tracks].sort(
    (a, b) => a.discNumber - b.discNumber || a.position - b.position,
  );
  const byRecording = ordered.find(
    (track) => track.recordingMbid === recordingMbid,
  );
  if (byRecording) return byRecording;
  let best: { track: T; score: number } | null = null;
  for (const track of ordered) {
    if (!durationOk(entry.durationMs, track.durationMs)) continue;
    const score = titleScore(entry.title, track.title);
    if (score >= MATCH_THRESHOLD && (best === null || score > best.score))
      best = { track, score };
  }
  return best?.track ?? null;
}

// Spec 129, REQ-15
export const ALBUM_VERSION_MARKERS = [
  ...VERSION_MARKERS,
  'deluxe',
  'remaster',
  'remastered',
  'anniversary',
  'edition',
];

export type SpotifyAlbumQuery = {
  name: string;
  artistLine: string;
};

function albumArtistScore(artistLine: string, group: MbReleaseGroup): number {
  const mine = [artistLine, primaryArtist(artistLine)].map(normalizeArtist);
  const theirs = [group.artistName, group.firstArtistName ?? ''].map(
    normalizeArtist,
  );
  return Math.max(
    0,
    ...mine.flatMap((a) => theirs.map((b) => artistSimilarity(a, b))),
  );
}

function albumMarkerMismatch(name: string, groupTitle: string): boolean {
  const mine = markersOf(name, ALBUM_VERSION_MARKERS);
  const theirs = markersOf(groupTitle, ALBUM_VERSION_MARKERS);
  for (const marker of theirs) if (!mine.has(marker)) return true;
  for (const marker of mine) if (!theirs.has(marker)) return true;
  return false;
}

// Spec 129, REQ-15
export function chooseAlbumReleaseGroup(
  spotify: SpotifyAlbumQuery,
  candidates: MbReleaseGroup[],
): MbReleaseGroup | null {
  const scores = new Map(
    candidates.map((group) => [group, titleScore(spotify.name, group.title)]),
  );
  const qualifying = candidates.filter(
    (group) =>
      (scores.get(group) ?? 0) >= MATCH_THRESHOLD &&
      albumArtistScore(spotify.artistLine, group) >= MATCH_THRESHOLD &&
      !albumMarkerMismatch(spotify.name, group.title),
  );
  // Spec 129, REQ-15
  qualifying.sort(
    (a, b) =>
      (scores.get(b) ?? 0) - (scores.get(a) ?? 0) ||
      compareTypeAndDate(
        {
          type: typeRank(a.primaryType, a.secondaryTypes),
          date: a.firstReleaseDate,
        },
        {
          type: typeRank(b.primaryType, b.secondaryTypes),
          date: b.firstReleaseDate,
        },
      ) ||
      a.mbid.localeCompare(b.mbid),
  );
  return qualifying[0] ?? null;
}
