import type { TorrentResult } from '@/clients/indexer/types';
import {
  normalizeArtist,
  normalizeTitle,
} from '@/music-playlists/recording-match';
import { MusicReleaseFormat } from './entities/music-release-format.enum';
import { MusicTorrentResult } from './entities/music-torrent-result.entity';

// Spec 131, REQ-3; Spec 132, REQ-1
export type MusicRankingContext = { artist: string; album: string | null };

const FORMAT_ORDER: readonly MusicReleaseFormat[] = [
  MusicReleaseFormat.LOSSLESS_HIRES,
  MusicReleaseFormat.LOSSLESS,
  MusicReleaseFormat.MP3_320,
  MusicReleaseFormat.MP3_V0,
  MusicReleaseFormat.LOSSY_OTHER,
  MusicReleaseFormat.UNKNOWN,
];

const B = '(?<![a-z0-9])';
const E = '(?![a-z0-9])';

function marker(body: string): RegExp {
  return new RegExp(`${B}(?:${body})${E}`, 'g');
}

// Spec 131, REQ-3
const HIRES = marker(
  [
    '24\\s*-?\\s*bits?',
    '24\\s*[-/]\\s*(?:44(?:\\.1)?|48|88(?:\\.2)?|96|176(?:\\.4)?|192)(?:\\s*khz)?',
    'hi\\s*-?\\s*res',
  ].join('|'),
);
const LOSSLESS = marker('flac|alac|ape|wavpack|wv|wav|lossless');
const MP3_320 = marker(
  '(?:cbr\\s*)?320(?:\\s*kbps|\\s*kbit/?s|\\s*k)?(?:\\s*cbr)?',
);
const MP3_V0 = marker('(?:vbr\\s*)?v0');
const LOSSY_OTHER = marker(
  [
    '(?:32|64|96|112|128|160|192|224|256)(?:\\s*kbps|\\s*kbit/?s|\\s*k)?',
    '\\d{2,3}\\s*kbps',
    'mp3',
    'aac',
    'ogg',
    'vorbis',
    'opus',
    'm4a',
    'wma',
    'vbr',
    'v2',
  ].join('|'),
);

const PACK_WORDS = marker(
  'discography|discografia|anthology|collection|complete|box\\s*-?\\s*set|albums',
);
const YEAR_RANGE =
  /(?<![0-9])(?:19|20)\d{2}\s*[-‐-―]\s*(?:19|20)\d{2}(?![0-9])/;

function fold(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['‘’ʼ`´]/g, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function withoutNames(folded: string, names: string[]): string {
  let text = folded;
  for (const name of names) {
    const tokens = name.split(' ').filter(Boolean);
    if (tokens.length === 0) continue;
    const run = tokens.map(escapeRegExp).join('[^a-z0-9]+');
    text = text.replace(marker(run), ' ');
  }
  return text;
}

function nameRuns(names?: MusicRankingContext): string[] {
  if (!names) return [];
  const runs = [normalizeArtist(names.artist)];
  // Spec 132, REQ-1
  if (names.album !== null) runs.push(normalizeTitle(names.album).everything);
  return runs.sort((a, b) => b.length - a.length);
}

function hits(pattern: RegExp, text: string): boolean {
  pattern.lastIndex = 0;
  return pattern.test(text);
}

// Spec 131, REQ-3
export function musicFormat(
  title: string | null,
  names?: MusicRankingContext,
): MusicReleaseFormat {
  if (!title) return MusicReleaseFormat.UNKNOWN;
  const text = withoutNames(fold(title), nameRuns(names));
  const hires = hits(HIRES, text);
  const rest = text.replace(HIRES, ' ');
  if (hits(LOSSLESS, rest)) {
    return hires
      ? MusicReleaseFormat.LOSSLESS_HIRES
      : MusicReleaseFormat.LOSSLESS;
  }
  if (hits(MP3_320, rest)) return MusicReleaseFormat.MP3_320;
  if (hits(MP3_V0, rest)) return MusicReleaseFormat.MP3_V0;
  if (hits(LOSSY_OTHER, rest)) return MusicReleaseFormat.LOSSY_OTHER;
  return MusicReleaseFormat.UNKNOWN;
}

// Spec 131, REQ-3
export function isPack(
  title: string | null,
  names?: MusicRankingContext,
): boolean {
  if (!title) return false;
  const text = withoutNames(fold(title), nameRuns(names));
  return hits(PACK_WORDS, text) || YEAR_RANGE.test(text);
}

// Spec 132, REQ-6
export function containsRun(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

// Spec 131, REQ-3; Spec 132, REQ-1
export function isMusicCandidate(
  result: TorrentResult,
  names: MusicRankingContext,
): boolean {
  if (result.seeders < 1 || !result.title) return false;
  const haystack = normalizeTitle(result.title).everything;
  if (!containsRun(haystack, normalizeArtist(names.artist))) return false;
  return (
    names.album === null ||
    containsRun(haystack, normalizeTitle(names.album).everything)
  );
}

// Spec 131, REQ-3
export function compareMusicResults(
  a: Pick<MusicTorrentResult, 'format' | 'seeders' | 'leechers'>,
  b: Pick<MusicTorrentResult, 'format' | 'seeders' | 'leechers'>,
): number {
  return (
    FORMAT_ORDER.indexOf(a.format) - FORMAT_ORDER.indexOf(b.format) ||
    b.seeders - a.seeders ||
    b.leechers - a.leechers
  );
}

// Spec 131, REQ-3
export function rankMusicResults(
  results: TorrentResult[],
  names: MusicRankingContext,
): MusicTorrentResult[] {
  const ranked: MusicTorrentResult[] = results
    .map((result) => ({
      ...result,
      format: musicFormat(result.title, names),
      pack: isPack(result.title, names),
      candidate: isMusicCandidate(result, names),
      candidateRank: null,
    }))
    .sort(compareMusicResults);

  let rank = 0;
  for (const entry of ranked) {
    if (entry.candidate) entry.candidateRank = ++rank;
  }
  return ranked;
}
