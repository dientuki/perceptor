import type { CandidateKind, SearchCandidate, TrackQuery } from './candidate';

// Spec 126, REQ-3 AC-18
export const MATCH_THRESHOLD = 0.85;
export const DURATION_TOLERANCE_MIN_MS = 3_000;
export const DURATION_TOLERANCE_RATIO = 0.02;
export const MAX_KEPT_CANDIDATES = 5;

export const ARTIST_IN_TITLE_SCORE = 0.5;
export const VERSION_MISMATCH_PENALTY = 0.5;

export type ScoredCandidate = SearchCandidate & { score: number; passed: boolean };

export type MatchOptions = {
  threshold: number;
  toleranceMinMs: number;
  toleranceRatio: number;
};

export const DEFAULT_MATCH_OPTIONS: MatchOptions = {
  threshold: MATCH_THRESHOLD,
  toleranceMinMs: DURATION_TOLERANCE_MIN_MS,
  toleranceRatio: DURATION_TOLERANCE_RATIO,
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

const VERSION_MARKERS = [
  'live', 'en vivo', 'ao vivo', 'en directo', 'unplugged', 'acoustic', 'acustico', 'cover',
  'covers', 'karaoke', 'instrumental', 'remix', 'rmx', 'demo', 'tribute', 'tributo', 'homenaje',
  'sped up', 'slowed', 'reverb', 'nightcore', '8d', 'lofi', 'lo fi', 'mashup', 'reaction',
  'tutorial', 'lesson', 'piano', 'orchestral', 'symphonic', 'rehearsal', 'bootleg', 'session',
  'sessions', 'take', 'outtake', 'originally performed', 'in the style of', 'made famous',
  'lullaby', 'music box', '8 bit', 'parody', 'chipmunk', 'backing track', 'drumless', 'reversed',
  'reverse', '432hz', '432 hz', '528hz', 'bass boosted', 'pitched',
];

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
  const unbracketed = folded.replace(/[([{]([^()[\]{}]*)[)\]}]/g, (_match, inner: string) => {
    const content = inner.trim();
    if (FEAT_PREFIX.test(content) || isNoise(content)) return ' ';
    kept.push(content);
    return ' ';
  });
  const dashSegments = unbracketed
    .split(/\s+-\s+|\s*\|\s*/)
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

function titleSimilarity(trackTitle: string, candidate: NormalizedTitle, artist: string): number {
  const variants = new Set<string>([candidate.full, ...candidate.segments]);
  if (candidate.segments.length > 1) {
    const withoutArtist = candidate.segments.filter((s) => artistSimilarity(artist, s) < 0.9);
    variants.add(withoutArtist.join(' '));
  }
  return Math.max(0, ...[...variants].filter(Boolean).map((v) => dice(trackTitle, v)));
}

function hasMarker(text: string, marker: string): boolean {
  return ` ${text} `.includes(` ${marker} `);
}

function versionMismatch(track: TrackQuery, candidate: SearchCandidate, title: NormalizedTitle): boolean {
  const allowed = `${words(fold(track.trackTitle))} ${words(fold(track.albumTitle))}`;
  const observed = `${title.everything} ${candidate.channel ? words(fold(candidate.channel)) : ''}`;
  return VERSION_MARKERS.some((m) => hasMarker(observed, m) && !hasMarker(allowed, m));
}

export function durationToleranceMs(trackMs: number, options: MatchOptions = DEFAULT_MATCH_OPTIONS): number {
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
  const trackTitle = normalizeTitle(track.trackTitle).full;
  const artist = normalizeArtist(track.artistName);
  const title = normalizeTitle(candidate.title);

  const titleScore = titleSimilarity(trackTitle, title, artist);
  const artistInTitle = title.segments.some((s) => artistSimilarity(artist, s) >= 0.9);
  const artistScore = Math.max(
    channelSimilarity(artist, candidate.channel),
    artistInTitle ? ARTIST_IN_TITLE_SCORE : 0,
  );

  let durationOk = true;
  let score: number;
  if (track.durationMs !== null) {
    let durationScore = 0;
    if (candidate.durationMs === null) {
      durationOk = false;
    } else {
      const tolerance = durationToleranceMs(track.durationMs, options);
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
