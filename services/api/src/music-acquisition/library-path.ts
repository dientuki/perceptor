import type { MUSIC_LIBRARY_LAYOUTS } from '@/settings/settings.catalog';

export type MusicLibraryLayout = (typeof MUSIC_LIBRARY_LAYOUTS)[number];

// Spec 128, REQ-4
export const VARIOUS_ARTISTS_MBID = '89ad4ac3-39f7-470e-963a-56509c546377';

const MAX_SEGMENT_BYTES = 255;
const EXTENSION_RESERVE_BYTES = 8;

export function isVariousArtists(
  artistMbid: string | null | undefined,
): boolean {
  return artistMbid === VARIOUS_ARTISTS_MBID;
}

function utf8Bytes(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function trimSpacesAndDots(value: string): string {
  return value.replace(/^[\s.]+|[\s.]+$/g, '');
}

function cutToBytes(value: string, maxBytes: number): string {
  if (utf8Bytes(value) <= maxBytes) return value;
  let out = '';
  let used = 0;
  for (const codePoint of value) {
    const size = utf8Bytes(codePoint);
    if (used + size > maxBytes) break;
    out += codePoint;
    used += size;
  }
  return out;
}

// Spec 128, REQ-5
export function safeSegment(
  name: string,
  maxBytes: number = MAX_SEGMENT_BYTES,
): string {
  const cleaned = trimSpacesAndDots(
    name
      .replace(/[:\-'#]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ''),
  );
  const cut = trimSpacesAndDots(cutToBytes(cleaned, Math.max(1, maxBytes)));
  return cut === '' ? '_' : cut;
}

export interface AlbumFolderInput {
  layout: MusicLibraryLayout;
  artistName: string;
  compilation: boolean;
  albumTitle: string;
  year: number | null;
  compilationsFolder: string;
}

// Spec 171, REQ-2 REQ-3
export function albumParentSegment(
  input: Pick<
    AlbumFolderInput,
    'compilation' | 'compilationsFolder' | 'artistName'
  >,
): string {
  return input.compilation
    ? safeSegment(input.compilationsFolder)
    : safeSegment(input.artistName);
}

// Spec 128, REQ-3 REQ-4 REQ-5; Spec 154, REQ-3
export function albumFolder(input: AlbumFolderInput): string {
  const artist = albumParentSegment(input);
  const withYear = input.layout !== 'perceptor' && input.year !== null;
  const yearSuffix = withYear ? ` (${input.year})` : '';
  const album = safeSegment(
    input.albumTitle,
    MAX_SEGMENT_BYTES - utf8Bytes(yearSuffix),
  );
  return `${artist}/${album}${yearSuffix}`;
}

export interface TrackNumberInput {
  layout: MusicLibraryLayout;
  multiDisc: boolean;
  disc: number;
  position: number;
  padWidth: number;
}

export interface TrackStemInput extends TrackNumberInput {
  title: string;
}

// Spec 128, REQ-3
export function padWidthFor(tracksOnDisc: number): number {
  return tracksOnDisc >= 100 ? 3 : 2;
}

function numberPrefix(input: TrackNumberInput): {
  dir: string;
  prefix: string;
} {
  const nn = String(input.position).padStart(input.padWidth, '0');
  if (!input.multiDisc) {
    return {
      dir: '',
      prefix: input.layout === 'perceptor' ? `${nn} ` : `${nn} - `,
    };
  }
  switch (input.layout) {
    case 'perceptor':
      return { dir: '', prefix: `${input.disc}-${nn} ` };
    case 'album_year':
      return { dir: '', prefix: `${input.disc}-${nn} - ` };
    case 'disc_folders':
      return { dir: `Disc ${input.disc}/`, prefix: `${nn} - ` };
  }
}

// Spec 128, REQ-3 REQ-5
export function trackStem(input: TrackStemInput): string {
  const { dir, prefix } = numberPrefix(input);
  const titleBudget =
    MAX_SEGMENT_BYTES - EXTENSION_RESERVE_BYTES - utf8Bytes(prefix);
  return `${dir}${prefix}${safeSegment(input.title, titleBudget)}`;
}

// Spec 128, REQ-10
export function heldPrefixes(input: TrackNumberInput): string[] {
  return [numberPrefix(input).prefix];
}

// Spec 173, REQ-11
export function renamedStem(
  currentStem: string,
  title: string,
  prefixes: string[],
): string | null {
  const slash = currentStem.lastIndexOf('/');
  const dir = currentStem.slice(0, slash + 1);
  const base = currentStem.slice(slash + 1);
  const prefix = prefixes.find((candidate) => base.startsWith(candidate));
  if (prefix === undefined) return null;
  const titleBudget =
    MAX_SEGMENT_BYTES - EXTENSION_RESERVE_BYTES - utf8Bytes(prefix);
  const next = `${dir}${prefix}${safeSegment(title, titleBudget)}`;
  return next === currentStem ? null : next;
}
