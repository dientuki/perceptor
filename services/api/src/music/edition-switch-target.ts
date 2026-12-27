import { MusicCatalogSource, Prisma } from '@prisma/client';
import { CatalogTrack } from './catalog/types';

export interface EditionSwitchAlbum {
  editionMbid?: string | null;
  editionSourceId?: string;
  editionSource?: MusicCatalogSource | null;
  mbid?: string | null;
  barcode?: string | null;
  enrichmentCheckedAt?: null;
  enrichedFrom?: MusicCatalogSource[];
}

// Spec 151, REQ-4 NFR-2
export interface EditionSwitchTarget {
  tracks: CatalogTrack[];
  album: EditionSwitchAlbum;
  enrichAfter: boolean;
}

export const PENDING_SWITCH = {
  switchAfter: true,
  switched: false,
  switchTarget: { not: Prisma.DbNull },
} satisfies Prisma.MusicAlbumCleanWhereInput;

type Check = (value: unknown) => boolean;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString: Check = (value) => typeof value === 'string';
const isNumber: Check = (value) => Number.isInteger(value);
const isStringOrNull: Check = (value) => value === null || isString(value);
const isNumberOrNull: Check = (value) =>
  value === null || typeof value === 'number';
const isStringList: Check = (value) =>
  Array.isArray(value) && value.every(isString);
const isSource: Check = (value) =>
  typeof value === 'string' && value in MusicCatalogSource;

const TRACK_SHAPE: Record<string, Check> = {
  recordingMbid: isStringOrNull,
  discNumber: isNumber,
  position: isNumber,
  title: isString,
  durationMs: isNumberOrNull,
  artistCredit: isStringOrNull,
  artistMbids: isStringList,
  recordingDisambiguation: isStringOrNull,
};

const ALBUM_SHAPE: Record<keyof EditionSwitchAlbum, Check> = {
  editionMbid: isStringOrNull,
  editionSourceId: isString,
  editionSource: (value) => value === null || isSource(value),
  mbid: isStringOrNull,
  barcode: isStringOrNull,
  enrichmentCheckedAt: (value) => value === null,
  enrichedFrom: (value) => Array.isArray(value) && value.every(isSource),
};

const isArtist: Check = (value) =>
  isObject(value) &&
  isString(value.name) &&
  isStringOrNull(value.mbid) &&
  isSource(value.source) &&
  isStringOrNull(value.sourceId) &&
  // Spec 180, NFR-2
  (value.mainName === undefined || isString(value.mainName));

function isTrack(value: unknown): boolean {
  if (!isObject(value)) return false;
  const { sourceTrackId, artists } = value;
  return (
    // Spec 154, REQ-12
    (artists === undefined ||
      (Array.isArray(artists) && artists.every(isArtist))) &&
    (sourceTrackId === undefined || isStringOrNull(sourceTrackId)) &&
    Object.entries(TRACK_SHAPE).every(([key, check]) => check(value[key]))
  );
}

function isAlbum(value: unknown): boolean {
  return (
    isObject(value) &&
    Object.entries(value).every(
      ([key, field]) =>
        Object.hasOwn(ALBUM_SHAPE, key) &&
        ALBUM_SHAPE[key as keyof EditionSwitchAlbum](field),
    )
  );
}

export function serializeEditionSwitchTarget(
  target: EditionSwitchTarget,
): Prisma.InputJsonValue {
  const tracks = target.tracks.map((track) => ({
    ...track,
    recordingMbid: track.recordingMbid ?? null,
    durationMs: track.durationMs ?? null,
    artistCredit: track.artistCredit ?? null,
    artistMbids: track.artistMbids ?? [],
    artists: track.artists ?? [],
    recordingDisambiguation: track.recordingDisambiguation ?? null,
  }));
  return JSON.parse(
    JSON.stringify({ ...target, tracks }),
  ) as Prisma.InputJsonValue;
}

export function parseEditionSwitchTarget(
  value: unknown,
): EditionSwitchTarget | null {
  if (!isObject(value)) return null;
  const { tracks, album, enrichAfter } = value;
  if (!Array.isArray(tracks) || !tracks.every(isTrack)) return null;
  if (!isAlbum(album) || typeof enrichAfter !== 'boolean') return null;
  return value as unknown as EditionSwitchTarget;
}
