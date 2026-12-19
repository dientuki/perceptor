import { MusicCatalogSource } from '@prisma/client';

export interface MatchableAlbum {
  source: MusicCatalogSource;
  title: string;
  artistName: string;
  year: number | null;
  barcode: string | null;
}

export interface AlbumMatchOptions {
  // Spec 140, REQ-5
  withinArtist?: boolean;
}

const RELEASE_SUFFIX = /\s+[-–—]\s+(single|ep)\s*$/i;
// Spec 140, REQ-5
const SOUNDTRACK_SUFFIX =
  /(?:(?:\s*:|\s+[-–—])\s+(?:original\s+(?:(?:game|video game|motion picture)\s+)?)?|\s+original\s+(?:(?:game|video game|motion picture)\s+)?)soundtrack\s*$/i;
const DASH_SUFFIX = /^(.*\S)\s+[-–—]\s+([^-–—]+)$/;
// Spec 140, REQ-5
const MEANINGFUL_NON_LATIN =
  /インスト|リミックス|ライブ|ライヴ|アコースティック|デモ|カラオケ|バージョン|ヴァージョン|リマスター|サウンドトラック|伴奏|纯音乐|純音樂|混音|现场|現場|演唱|不插电|不插電|版|第|編|篇|章|巻|卷|盤|[上下一二三四五六七八九十]$|반주|리믹스|라이브|어쿠스틱|데모|инструмент|ремикс|концерт|акуст|демо|минус|караоке|верси|часть|том/iu;
const BRACKETED = /\(([^()]*)\)|\[([^[\]]*)\]/g;
const EDITION_MARKER =
  /\b(deluxe|remaster(ed)?|expanded|anniversary|bonus tracks?|edition|version|mix\s*\/\s*master)\b|\boriginal\b.*\bsoundtrack\b/i;
// Spec 142, REQ-6
const DEFAULT_EDITION_MARKER =
  /\b(deluxe|remaster(ed)?|expanded|anniversary|bonus tracks?|edition|version|mix\s*\/\s*master)\b/i;
const OTHER_RECORDING =
  /\b(instrumentals?|acoustic|live|remix(es|ed)?|karaoke|demos?)\b/i;
// Spec 150, REQ-16
const LEADING_BRACKET = /^\s*\[([^[\]]+)\]\s*(?=\S)/;
// Spec 150, REQ-16
const DASHED_SUFFIX = /\s+[-–—]\s*([^-–—]*?)\s*[-–—]\s*$/;
// Spec 150, REQ-16
const SOUNDTRACK_PHRASE =
  /\boriginal\s+(?:(?:game|video game|motion picture)\s+)?soundtrack\b/gi;
// Spec 150, REQ-16
const APOSTROPHE_BREAK =
  /(?<=\p{L})['’](?=\p{L})(?!(?:s|t|d|m|ll|re|ve)(?![\p{L}\p{N}]))/giu;

function fold(value: string): string {
  const words = value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '')
    .replace(/\bvol\b/g, 'volume');
  return words === '' ? value.trim().toLowerCase() : words;
}

export function normalizeArtistName(name: string): string {
  return fold(name);
}

function stripDecorations(title: string): string {
  const stripped = title
    .replace(RELEASE_SUFFIX, '')
    .replace(BRACKETED, (group: string, round?: string, square?: string) => {
      const inner = round ?? square ?? '';
      const rest = inner.replace(SOUNDTRACK_PHRASE, ' ');
      if (rest !== inner) {
        const kept = rest.replace(/^[\s\-–—:,]+|[\s\-–—:,]+$/g, '');
        return kept === '' ||
          (EDITION_MARKER.test(kept) && !OTHER_RECORDING.test(kept))
          ? ' '
          : ` ${kept} `;
      }
      return EDITION_MARKER.test(inner) && !OTHER_RECORDING.test(inner)
        ? ' '
        : group;
    })
    .replace(LEADING_BRACKET, '$1 ')
    .replace(DASHED_SUFFIX, (group: string, inner: string) =>
      EDITION_MARKER.test(inner) && !OTHER_RECORDING.test(inner) ? ' ' : group,
    )
    .trim()
    .replace(SOUNDTRACK_SUFFIX, '')
    .replace(SOUNDTRACK_PHRASE, ' ')
    .trim();
  return stripped === '' ? title : stripped;
}

// Spec 150, REQ-19
const AMPERSAND = /&/g;
// Spec 150, REQ-19
const N_CONNECTOR = /(?<=\p{L}{2}) n (?=\p{L}{2})/gu;

function foldTitle(title: string): string {
  return fold(
    title.replace(APOSTROPHE_BREAK, ' ').replace(AMPERSAND, ' and '),
  ).replace(N_CONNECTOR, ' and ');
}

export function normalizeAlbumTitle(title: string): string {
  return foldTitle(stripDecorations(title));
}

// Spec 142, REQ-6
export function hasEditionMarker(title: string): boolean {
  return [...title.matchAll(BRACKETED)].some(([, round, square]) =>
    DEFAULT_EDITION_MARKER.test(round ?? square ?? ''),
  );
}

function withoutTranslation(title: string): string | null {
  const [, base, suffix] = DASH_SUFFIX.exec(stripDecorations(title)) ?? [];
  if (base === undefined || !/\p{Script=Latin}/u.test(base)) return null;
  const translated =
    /\p{L}/u.test(suffix) &&
    !/[\p{Script=Latin}\p{N}]/u.test(suffix) &&
    !MEANINGFUL_NON_LATIN.test(suffix.trim());
  return translated ? foldTitle(base) : null;
}

// Spec 140, REQ-5
function sameTitle(a: string, b: string): boolean {
  const left = normalizeAlbumTitle(a);
  const right = normalizeAlbumTitle(b);
  if (left === right) return true;
  const leftBase = withoutTranslation(a);
  const rightBase = withoutTranslation(b);
  if (leftBase !== null && rightBase !== null) return false;
  return leftBase === right || rightBase === left;
}

export function normalizeBarcode(barcode: string | null): string | null {
  const digits = (barcode ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return digits === '' ? null : digits;
}

function reissueYears(a: MatchableAlbum, b: MatchableAlbum): boolean {
  if (a.year === null || b.year === null || a.year === b.year) return true;
  const later = a.year > b.year ? a : b;
  return later.source !== MusicCatalogSource.MUSICBRAINZ;
}

// Spec 140, REQ-5
export function sameAlbum(
  a: MatchableAlbum,
  b: MatchableAlbum,
  options: AlbumMatchOptions = {},
): boolean {
  if (
    a.source === MusicCatalogSource.MUSICBRAINZ &&
    b.source === MusicCatalogSource.MUSICBRAINZ
  ) {
    return false;
  }
  const barcode = normalizeBarcode(a.barcode);
  if (barcode !== null && barcode === normalizeBarcode(b.barcode)) return true;
  if (!sameTitle(a.title, b.title)) return false;
  if (options.withinArtist) return reissueYears(a, b);
  return (
    a.year !== null &&
    a.year === b.year &&
    normalizeArtistName(a.artistName) === normalizeArtistName(b.artistName)
  );
}
