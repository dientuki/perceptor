import type { CandidateKind, SearchCandidate, TrackQuery } from './candidate';

// Spec 126, REQ-3 AC-18
export const MATCH_THRESHOLD = 0.85;
export const DURATION_TOLERANCE_MIN_MS = 3_000;
export const DURATION_TOLERANCE_RATIO = 0.02;
// Spec 139, REQ-6
export const SONG_DURATION_TOLERANCE_MIN_MS = 8_000;
export const SONG_DURATION_TOLERANCE_RATIO = 0.04;
export const SAME_ALBUM_TOLERANCE_RATIO = 0.08;
export const MAX_KEPT_CANDIDATES = 5;

export const ARTIST_IN_TITLE_SCORE = 0.5;
export const VERSION_MISMATCH_PENALTY = 0.5;

export type ScoredCandidate = SearchCandidate & { score: number; passed: boolean };

export type MatchOptions = {
  threshold: number;
  toleranceMinMs: number;
  toleranceRatio: number;
  songToleranceMinMs: number;
  songToleranceRatio: number;
  sameAlbumToleranceRatio: number;
};

export const DEFAULT_MATCH_OPTIONS: MatchOptions = {
  threshold: MATCH_THRESHOLD,
  toleranceMinMs: DURATION_TOLERANCE_MIN_MS,
  toleranceRatio: DURATION_TOLERANCE_RATIO,
  songToleranceMinMs: SONG_DURATION_TOLERANCE_MIN_MS,
  songToleranceRatio: SONG_DURATION_TOLERANCE_RATIO,
  sameAlbumToleranceRatio: SAME_ALBUM_TOLERANCE_RATIO,
};

export type MatchResult = {
  candidates: ScoredCandidate[];
  chosen: ScoredCandidate | null;
};

const KIND_RANK: Record<CandidateKind, number> = { SONG: 0, VIDEO: 1, UPLOAD: 2 };

const NOISE_WORDS = new Set([
  'official', 'officiel', 'oficial', 'audio', 'video', 'videoclip', 'clip', 'music', 'musical',
  'lyric', 'lyrics', 'letra', 'visualizer', 'visualiser', 'remaster', 'remastered', 'remastering',
  'remasterizado', 'remasterizada', 'remasterised', 'digital', 'digitally', 'mix', 'stereo', 'mono',
  'hd', 'hq', '4k', 'explicit', 'clean', 'album', 'single', 'version', 'deluxe', 'edition',
  'bonus', 'track', 'anniversary', 'expanded', 'original', 'full', 'quality', 'high', 'sound',
  'from', 'the', 'and', 'of', 'st', 'nd', 'rd', 'th', 'remasterizacion',
]);

const FEAT_PREFIX = /^(feat|ft|featuring|with|con)\b/;
const FEAT_CLAUSE = /\s\(?(feat|ft|featuring)\b\.?.*$/;
const FEAT_NAME_SEPARATOR = /[,&]|\sand\s/;
const BRACKETED = /[([{]([^()[\]{}]*)[)\]}]/g;
const SEGMENT_SEPARATOR = /\s+-\s+|\s*\|\s*/;

const VERSION_MARKERS = [
  'live', 'en vivo', 'ao vivo', 'en directo', 'unplugged', 'acoustic', 'acustico', 'cover',
  'covers', 'karaoke', 'instrumental', 'remix', 'rmx', 'demo', 'tribute', 'tributo', 'homenaje',
  'sped up', 'slowed', 'reverb', 'nightcore', '8d', 'lofi', 'lo fi', 'mashup', 'reaction',
  'tutorial', 'lesson', 'piano', 'orchestral', 'symphonic', 'rehearsal', 'bootleg', 'session',
  'sessions', 'take', 'outtake', 'originally performed', 'in the style of', 'made famous',
  'lullaby', 'music box', '8 bit', 'parody', 'chipmunk', 'backing track', 'drumless', 'reversed',
  'reverse', '432hz', '432 hz', '528hz', 'bass boosted', 'pitched',
  // Spec 139, REQ-10a
  'radio mix', 'club mix', 'house mix', 'extended mix', 'dance mix', 'dub mix',
  // Spec 139, REQ-17
  'rerecorded',
];

const RERECORDING_TEXT = /\bre[- ]?record(?:ed|ing)?\b/g;
const RERECORDING = /\bre ?record(?:ed|ing)?\b/g;

const ROMAN: Record<string, string> = {
  i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10',
};

const PART_NUMBER = /\b(?:part|pt)(?:\.\s*|\s+)([ivx]+|\d+)\b/g;
const LIST_MARKER = /(^|[:/(])(\s*)([ivx]+)\.(?=\s|$)/g;

const CHANNEL_NOISE = new Set(['topic', 'vevo', 'official', 'oficial', 'officiel', 'channel', 'tv']);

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

// Spec 139, REQ-2
function canonicalNumbering(value: string): string {
  return value
    .replace(PART_NUMBER, (match, number: string) => {
      const arabic = /^\d+$/.test(number) ? String(Number(number)) : ROMAN[number];
      return arabic === undefined ? match : ` pt ${arabic} `;
    })
    .replace(LIST_MARKER, (match, before: string, space: string, numeral: string) =>
      ROMAN[numeral] === undefined ? match : `${before}${space}`,
    );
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
  const folded = canonicalNumbering(fold(raw)).replace(RERECORDING_TEXT, 'rerecorded');
  const everything = words(folded);
  const kept: string[] = [];
  const unbracketed = folded.replace(BRACKETED, (_match, inner: string) => {
    const content = inner.trim();
    if (FEAT_PREFIX.test(content) || isNoise(content)) return ' ';
    kept.push(content);
    return ' ';
  });
  const dashSegments = unbracketed
    .split(SEGMENT_SEPARATOR)
    .map((s) => s.replace(FEAT_CLAUSE, ''))
    .filter((s, i) => i === 0 || !isNoise(s));
  const segments = [...dashSegments, ...kept].map(words).filter(Boolean);
  const titleSegments = dashSegments.map(words).filter(Boolean);
  const full = [...titleSegments, ...kept.map(words)].join(' ').trim();
  return { full, segments: titleSegments.length > 0 ? titleSegments : segments, everything };
}

export function normalizeArtist(raw: string): string {
  return words(fold(raw).replace(FEAT_CLAUSE, ''));
}

// Spec 139, REQ-10
function featuredNames(raw: string): string[] {
  const folded = fold(raw);
  const bracketed = [...folded.matchAll(BRACKETED)]
    .map((match) => match[1].trim())
    .filter((content) => FEAT_PREFIX.test(content));
  const trailing = folded
    .replace(BRACKETED, ' ')
    .split(SEGMENT_SEPARATOR)
    .flatMap((segment) => FEAT_CLAUSE.exec(segment)?.[0].trim().replace(/^\(/, '') ?? []);
  return [...bracketed, ...trailing]
    .map((clause) => clause.replace(FEAT_PREFIX, '').replace(/^\./, '').trim())
    .flatMap((clause) => [clause, ...clause.split(FEAT_NAME_SEPARATOR)]);
}

function tokenSet(value: string): Set<string> {
  return new Set(value.split(' ').filter(Boolean));
}

const TYPO_MIN_LENGTH = 5;

function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    // Spec 139, REQ-13
    if (a.length === b.length && a[i] === b[j + 1] && a[i + 1] === b[j]) {
      return edits === 0 && a.slice(i + 2) === b.slice(j + 2);
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function dice(a: string, b: string, tolerateTypos = false): number {
  const left = tokenSet(a);
  const right = tokenSet(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  if (tolerateTypos) {
    // Spec 139, REQ-4
    const free = [...right].filter((token) => !left.has(token) && token.length >= TYPO_MIN_LENGTH);
    for (const token of left) {
      if (right.has(token) || token.length < TYPO_MIN_LENGTH) continue;
      const index = free.findIndex((other) => oneEditApart(token, other));
      if (index === -1) continue;
      shared += 1;
      free.splice(index, 1);
    }
  }
  return (2 * shared) / (left.size + right.size);
}

// Spec 139, REQ-3
function withoutArticle(value: string): string {
  return value.replace(/^(the|a|an) /, '');
}

function squashed(value: string): string[] {
  return [...new Set([value, withoutArticle(value)].map((v) => v.replace(/ /g, '')))].filter(Boolean);
}

function artistSimilarity(artist: string, other: string): number {
  if (!artist || !other) return 0;
  const names = squashed(artist);
  const channels = squashed(other.split(' ').filter((t) => !CHANNEL_NOISE.has(t)).join(' '));
  if (names.some((a) => channels.includes(a))) return 1;
  const raw = squashed(other);
  const suffixed = names.some((a) => a.length >= 4 && raw.some((o) => o.startsWith(a) && CHANNEL_NOISE.has(o.slice(a.length))));
  if (suffixed) return 0.9;
  return dice(withoutArticle(artist), withoutArticle(other));
}

function channelSimilarity(artist: string, channel: string | null): number {
  if (!channel) return 0;
  const names = [channel, ...channel.split(/,\s*/)].map(normalizeArtist);
  return Math.max(...names.map((name) => artistSimilarity(artist, name)));
}

function withArticleVariants(values: Iterable<string>): string[] {
  return [...new Set([...values].flatMap((v) => [v, withoutArticle(v)]))].filter(Boolean);
}

// Spec 139, REQ-1 REQ-3
function trackTitleVariants(raw: string): string[] {
  const parts = fold(raw).split(':');
  const tails = parts.slice(1).map((_part, i) => normalizeTitle(parts.slice(i + 1).join(':')).full);
  return withArticleVariants([normalizeTitle(raw).full, ...tails]);
}

function titleSimilarity(trackTitles: string[], candidate: NormalizedTitle, artists: string[]): number {
  const variants = new Set<string>([candidate.full, ...candidate.segments]);
  if (candidate.segments.length > 1) {
    const withoutArtist = candidate.segments.filter((s) => artists.every((a) => artistSimilarity(a, s) < 0.9));
    variants.add(withoutArtist.join(' '));
  }
  const candidates = withArticleVariants(variants);
  return Math.max(0, ...trackTitles.flatMap((t) => candidates.map((v) => dice(t, v, true))));
}

function hasMarker(text: string, marker: string): boolean {
  return ` ${text} `.includes(` ${marker} `);
}

// Spec 139, REQ-5
function versionMismatch(track: TrackQuery, candidate: SearchCandidate, title: NormalizedTitle): boolean {
  const disambiguation = words(fold(track.recordingDisambiguation ?? ''));
  const allowed = `${words(fold(track.trackTitle))} ${words(fold(track.albumTitle))} ${disambiguation}`.replace(RERECORDING, 'rerecorded');
  const observed = `${title.everything} ${candidate.channel ? words(fold(candidate.channel)) : ''}`.replace(RERECORDING, 'rerecorded');
  return VERSION_MARKERS.some((m) => hasMarker(observed, m) && !hasMarker(allowed, m));
}

// Spec 139, REQ-6a
export function sameAlbum(track: TrackQuery, candidate: SearchCandidate, threshold = MATCH_THRESHOLD): boolean {
  if (candidate.kind !== 'SONG' || !candidate.album || !track.albumTitle) return false;
  const expected = withArticleVariants([normalizeTitle(track.albumTitle).full]);
  const observed = withArticleVariants([normalizeTitle(candidate.album).full]);
  return expected.some((a) => observed.some((b) => dice(a, b) >= threshold));
}

const SOUNDTRACK_SUFFIX =
  /[\s:\-–—([]+(?:original\s+(?:(?:video\s+)?game\s+|motion\s+picture\s+)?(?:soundtrack|score)|(?:(?:video\s+)?game\s+|motion\s+picture\s+)?soundtrack|ost)[)\]]?(?=\s*(?:[([]|$))/i;

const YEAR_RANGE_SUFFIX = /[\s,:\-–—([]+(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2}[)\]]?\s*$/;

// Spec 139, REQ-6a REQ-12
export function shortAlbumName(title: string): string {
  return title.replace(SOUNDTRACK_SUFFIX, '').replace(YEAR_RANGE_SUFFIX, '').trim() || title;
}

export function sameArtist(track: TrackQuery, channel: string | null): boolean {
  return channelSimilarity(normalizeArtist(track.artistName), channel) >= MATCH_THRESHOLD;
}

// Spec 139, REQ-15 REQ-16
export function trackArtists(track: TrackQuery): string[] {
  const album = normalizeArtist(track.artistName);
  const own = track.compilation || !track.trackArtistName ? '' : normalizeArtist(track.trackArtistName);
  if (!own || channelSimilarity(album, own) >= MATCH_THRESHOLD) return [album];
  return [own, album];
}

// Spec 139, REQ-5 REQ-6a
export function plausibleRecord(track: TrackQuery, albumTitle: string): boolean {
  const expected = withArticleVariants([normalizeTitle(shortAlbumName(track.albumTitle)).full]);
  const observed = withArticleVariants([normalizeTitle(shortAlbumName(albumTitle)).full]);
  if (!expected.some((a) => observed.some((b) => dice(a, b) >= MATCH_THRESHOLD))) return false;
  const album = { title: albumTitle, channel: null } as SearchCandidate;
  return !versionMismatch(track, album, normalizeTitle(albumTitle));
}

// Spec 139, REQ-6 REQ-6a
export function durationToleranceMs(
  trackMs: number,
  kind: CandidateKind,
  options: MatchOptions = DEFAULT_MATCH_OPTIONS,
  onSameAlbum = false,
): number {
  if (kind === 'SONG') {
    const ratio = onSameAlbum ? Math.max(options.songToleranceRatio, options.sameAlbumToleranceRatio) : options.songToleranceRatio;
    return Math.max(options.songToleranceMinMs, trackMs * ratio);
  }
  return Math.max(options.toleranceMinMs, trackMs * options.toleranceRatio);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function scoreCandidate(
  track: TrackQuery,
  candidate: SearchCandidate,
  options: MatchOptions = DEFAULT_MATCH_OPTIONS,
): ScoredCandidate {
  const trackTitles = trackTitleVariants(track.trackTitle);
  const artists = trackArtists(track);
  const title = normalizeTitle(candidate.title);

  const titleScore = titleSimilarity(trackTitles, title, artists);
  const featured = featuredNames(candidate.title);
  const artistScore = Math.max(
    ...artists.map((artist) =>
      Math.max(
        channelSimilarity(artist, candidate.channel),
        ...featured.map((name) => channelSimilarity(artist, name)),
        title.segments.some((s) => artistSimilarity(artist, s) >= 0.9) ? ARTIST_IN_TITLE_SCORE : 0,
      ),
    ),
  );

  let durationOk = true;
  let score: number;
  if (track.durationMs !== null) {
    let durationScore = 0;
    if (candidate.durationMs === null) {
      durationOk = false;
    } else {
      const onSameAlbum = sameAlbum(track, candidate, options.threshold);
      const tolerance = durationToleranceMs(track.durationMs, candidate.kind, options, onSameAlbum);
      const diff = Math.abs(candidate.durationMs - track.durationMs);
      durationOk = diff <= tolerance;
      durationScore = durationOk ? 1 : Math.max(0, 1 - (diff - tolerance) / (4 * tolerance));
    }
    score = 0.5 * titleScore + 0.3 * artistScore + 0.2 * durationScore;
  } else {
    score = 0.6 * titleScore + 0.4 * artistScore;
  }

  const mismatch = versionMismatch(track, candidate, title);
  if (mismatch) score *= VERSION_MISMATCH_PENALTY;

  const passed =
    !mismatch && durationOk && titleScore >= options.threshold && artistScore >= options.threshold;
  return { ...candidate, score: round2(score), passed };
}

// Spec 126, REQ-3 REQ-4
export function scoreCandidates(
  track: TrackQuery,
  candidates: SearchCandidate[],
  options: MatchOptions = DEFAULT_MATCH_OPTIONS,
): MatchResult {
  const ranked = candidates
    .map((candidate, index) => ({ scored: scoreCandidate(track, candidate, options), index }))
    .sort(
      (a, b) =>
        Number(b.scored.passed) - Number(a.scored.passed) ||
        b.scored.score - a.scored.score ||
        KIND_RANK[a.scored.kind] - KIND_RANK[b.scored.kind] ||
        a.index - b.index,
    )
    .map((entry) => entry.scored);
  const kept = ranked.slice(0, MAX_KEPT_CANDIDATES);
  const chosen = kept[0]?.passed ? kept[0] : null;
  return { candidates: kept, chosen };
}
