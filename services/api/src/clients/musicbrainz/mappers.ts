import { MusicCatalogSource } from '@prisma/client';
import {
  CatalogTrackArtist,
  ExternalCatalogSource,
} from '@/music/catalog/types';
import {
  MbArtist,
  MbEdition,
  MbGenre,
  MbRawArtist,
  MbRawArtistCredit,
  MbRawGenre,
  MbRawMedium,
  MbRawRelease,
  MbRawReleaseGroup,
  MbRawSearchRecording,
  MbRawUrlRelations,
  MbRecording,
  MbRecordingRelease,
  MbReleaseDetail,
  MbReleaseGroup,
  MbReleaseSearchHit,
  MbTrack,
} from './types';

const PARTIAL_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function partialDate(value: string | null | undefined): string | null {
  const trimmed = text(value);
  return trimmed !== null && PARTIAL_DATE.test(trimmed) ? trimmed : null;
}

// Spec 128, REQ-12
function genres(raw: MbRawGenre[] | undefined): MbGenre[] {
  const votes = new Map<string, number>();
  for (const genre of raw ?? []) {
    const name = genre.name.trim();
    if (name === '') continue;
    const count =
      typeof genre.count === 'number' && genre.count > 0
        ? Math.round(genre.count)
        : 0;
    votes.set(name, Math.max(votes.get(name) ?? 0, count));
  }
  return [...votes.entries()].map(([name, count]) => ({ name, votes: count }));
}

const NON_LATIN_LETTER = /(?!\p{Script=Latin})\p{L}/u;

function isLatin(value: string): boolean {
  return !NON_LATIN_LETTER.test(value);
}

// https://musicbrainz.org/doc/Style/Artist/Sort_Name
function latinArtistName(raw: MbRawArtist): string {
  if (isLatin(raw.name)) return raw.name;
  const alias = raw.aliases?.find(
    (a) => a.locale === 'en' && a.primary === true && isLatin(a.name),
  );
  if (alias) return alias.name;
  const sortName = text(raw['sort-name']);
  if (sortName === null || !isLatin(sortName)) return raw.name;
  // Spec 179, REQ-2
  if (sortName.endsWith(', The')) {
    return `The ${sortName.slice(0, -', The'.length)}`;
  }
  const parts = sortName.split(', ');
  return raw.type === 'Person' && parts.length === 2
    ? `${parts[1]} ${parts[0]}`
    : sortName;
}

function creditText(credits: MbRawArtistCredit[]): string {
  return credits.map((c) => `${c.name}${c.joinphrase ?? ''}`).join('');
}

// Spec 128, REQ-12
function trackCredit(credits: MbRawArtistCredit[] | undefined): {
  artistCredit: string | null;
  artistMbids: string[];
  artists: CatalogTrackArtist[];
} {
  const list = credits ?? [];
  return {
    // Spec 154, REQ-10
    artists: list.flatMap((c) => {
      const name = text(c.name);
      if (name === null) return [];
      const id = c.artist?.id ?? null;
      // Spec 180, REQ-4 NFR-3; Spec 179, REQ-1
      const mainName = c.artist?.name ? text(latinArtistName(c.artist)) : null;
      return [
        {
          name,
          ...(mainName !== null && { mainName }),
          mbid: id,
          source: MusicCatalogSource.MUSICBRAINZ,
          sourceId: id,
        },
      ];
    }),
    artistCredit: text(creditText(list)),
    artistMbids: [
      ...new Set(
        list.map((c) => c.artist?.id).filter((id): id is string => !!id),
      ),
    ],
  };
}

export function mapArtist(raw: MbRawArtist): MbArtist {
  return {
    mbid: raw.id,
    name: latinArtistName(raw),
    sortName: text(raw['sort-name']) ?? raw.name,
    disambiguation: text(raw.disambiguation),
    artistType: text(raw.type),
    country: text(raw.country),
    genres: genres(raw.genres),
  };
}

export function mapReleaseGroup(raw: MbRawReleaseGroup): MbReleaseGroup {
  const credits = raw['artist-credit'] ?? [];
  const firstReleaseDate = partialDate(raw['first-release-date']);
  return {
    mbid: raw.id,
    title: raw.title,
    primaryType: text(raw['primary-type']),
    secondaryTypes: raw['secondary-types'] ?? [],
    firstReleaseDate,
    year:
      firstReleaseDate === null ? null : Number(firstReleaseDate.slice(0, 4)),
    artistMbid: credits[0]?.artist.id ?? null,
    artistName: creditText(credits),
    firstArtistName: text(credits[0]?.name ?? credits[0]?.artist?.name),
    genres: genres(raw.genres),
  };
}

function formatOf(media: MbRawMedium[]): string | null {
  const counts = new Map<string, number>();
  for (const medium of media) {
    const format = text(medium.format) ?? '(unknown)';
    counts.set(format, (counts.get(format) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  return [...counts.entries()]
    .map(([format, count]) => (count > 1 ? `${count}×${format}` : format))
    .join(' + ');
}

const VIDEO_FORMATS = new Set(
  [
    'DVD',
    'DVD-Video',
    'Blu-ray',
    'HD-DVD',
    'VHS',
    'VCD',
    'SVCD',
    'LaserDisc',
    'UMD',
    'CED',
    'Betamax',
    'VHD',
  ].map((format) => format.toLowerCase()),
);

// Spec 125, REQ-8
export function isVideoMedium(medium: MbRawMedium): boolean {
  const format = text(medium.format)?.toLowerCase();
  if (format === undefined) return false;
  return VIDEO_FORMATS.has(format) || format.includes('video');
}

export function mapEdition(raw: MbRawRelease): MbEdition {
  const media = raw.media ?? [];
  return {
    mbid: raw.id,
    title: raw.title,
    status: text(raw.status),
    date: partialDate(raw.date),
    country: text(raw.country),
    format: formatOf(media),
    trackCount: media
      .filter((medium) => !isVideoMedium(medium))
      .reduce((sum, medium) => sum + (medium['track-count'] ?? 0), 0),
    disambiguation: text(raw.disambiguation),
    ...(text(raw.barcode) !== null && { barcode: text(raw.barcode) }),
  };
}

// Spec 142, REQ-26
export function mapReleaseSearchHit(
  raw: MbRawRelease,
): MbReleaseSearchHit | null {
  const releaseGroupMbid = raw['release-group']?.id;
  if (!releaseGroupMbid) return null;
  const credits = raw['artist-credit'] ?? [];
  return {
    ...mapEdition(raw),
    releaseGroupMbid,
    artistMbid: credits[0]?.artist.id ?? null,
    artistName: creditText(credits),
  };
}

export function mapReleaseDetail(raw: MbRawRelease): MbReleaseDetail {
  const tracks: MbTrack[] = [];
  (raw.media ?? []).forEach((medium, index) => {
    if (isVideoMedium(medium)) return;
    const discNumber = medium.position ?? index + 1;
    for (const track of medium.tracks ?? []) {
      const length = track.length ?? track.recording.length ?? null;
      tracks.push({
        recordingMbid: track.recording.id,
        discNumber,
        position: track.position,
        title: track.title,
        durationMs:
          typeof length === 'number' && length > 0 ? Math.round(length) : null,
        recordingDisambiguation: text(track.recording.disambiguation),
        ...trackCredit(
          track['artist-credit'] ?? track.recording['artist-credit'],
        ),
      });
    }
  });
  return {
    mbid: raw.id,
    title: raw.title,
    releaseGroupMbid: raw['release-group']?.id ?? null,
    barcode: text(raw.barcode),
    tracks,
  };
}

// Spec 129, REQ-4
export function mapRecording(raw: MbRawSearchRecording): MbRecording {
  const credits = raw['artist-credit'] ?? [];
  const releases: MbRecordingRelease[] = [];
  for (const release of raw.releases ?? []) {
    const group = release['release-group'];
    if (!group?.id) continue;
    releases.push({
      mbid: release.id,
      status: text(release.status),
      date: partialDate(release.date),
      releaseGroupMbid: group.id,
      primaryType: text(group['primary-type']),
      secondaryTypes: group['secondary-types'] ?? [],
      firstReleaseDate: partialDate(group['first-release-date']),
    });
  }
  return {
    mbid: raw.id,
    title: raw.title,
    disambiguation: text(raw.disambiguation),
    durationMs:
      typeof raw.length === 'number' && raw.length > 0
        ? Math.round(raw.length)
        : null,
    artistCredit: creditText(credits),
    firstArtistName: text(credits[0]?.name ?? credits[0]?.artist?.name),
    releases,
  };
}

export interface CatalogUrlRef {
  source: ExternalCatalogSource;
  kind: 'artist' | 'album';
  id: string;
}

const DISCOGS_PATH =
  /^(?:\/[a-z]{2})?\/(artist|master|release)(?:\/view)?\/(\d+)(?:-[^/]*)?\/?$/;
const APPLE_MUSIC_PATH =
  /^\/(?:[a-z]{2}\/)?(artist|album)\/(?:[^/]+\/)?(?:id)?(\d+)\/?$/;

// Spec 140, REQ-11 REQ-13
export function parseCatalogUrl(value: string): CatalogUrlRef | null {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  const host = url.hostname.replace(/^www\./, '');

  if (host === 'discogs.com') {
    const match = DISCOGS_PATH.exec(url.pathname);
    if (!match) return null;
    const [, type, id] = match;
    return type === 'artist'
      ? { source: MusicCatalogSource.DISCOGS, kind: 'artist', id }
      : {
          source: MusicCatalogSource.DISCOGS,
          kind: 'album',
          id: `${type}:${id}`,
        };
  }

  if (host === 'music.apple.com' || host === 'itunes.apple.com') {
    const match = APPLE_MUSIC_PATH.exec(url.pathname);
    if (!match) return null;
    const [, type, id] = match;
    return {
      source: MusicCatalogSource.ITUNES,
      kind: type as CatalogUrlRef['kind'],
      id,
    };
  }

  return null;
}

export function mapUrlRelations(
  raw: MbRawUrlRelations,
  kind: CatalogUrlRef['kind'],
): CatalogUrlRef[] {
  const refs = new Map<string, CatalogUrlRef>();
  for (const relation of raw.relations ?? []) {
    const ref = parseCatalogUrl(relation.url?.resource ?? '');
    if (ref?.kind === kind) refs.set(`${ref.source}:${ref.id}`, ref);
  }
  return [...refs.values()];
}
