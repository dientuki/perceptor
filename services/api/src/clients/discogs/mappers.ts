import { MusicCatalogSource } from '@prisma/client';
import {
  CatalogAlbumSummary,
  CatalogArtist,
  CatalogTrack,
  CatalogTrackArtist,
  rankedGenres,
} from '@/music/catalog/types';
import { DiscogsTrack } from './positions';
import {
  DiscogsRawAlbum,
  DiscogsRawArtist,
  DiscogsRawArtistCredit,
  DiscogsRawArtistRelease,
  DiscogsRawImage,
  DiscogsRawSearchResult,
} from './types';

const SITE = 'https://www.discogs.com';
const NUMERIC_SUFFIX = /\s+\((\d+)\)$/;
const VARIOUS_ARTISTS_ID = 194;
const VARIOUS_ARTISTS_NAME = 'Various';
// https://www.discogs.com/style/spoken+word
const SECONDARY_TYPES: Record<string, string> = {
  compilation: 'Compilation',
  live: 'Live',
  'spoken word': 'Spokenword',
  interview: 'Interview',
  audiobook: 'Audiobook',
  radioplay: 'Audio drama',
};

export interface DiscogsName {
  name: string;
  disambiguation: string | null;
}

export function discogsName(raw: string): DiscogsName {
  const trimmed = raw.trim().replace(/\*$/, '');
  const suffix = NUMERIC_SUFFIX.exec(trimmed);
  if (!suffix) return { name: trimmed, disambiguation: null };
  return {
    name: trimmed.slice(0, suffix.index),
    disambiguation: `(${suffix[1]})`,
  };
}

export function creditText(credits: DiscogsRawArtistCredit[]): string {
  return credits
    .map((credit, index) => {
      const name = discogsName(credit.anv?.trim() || credit.name).name;
      if (index === credits.length - 1) return name;
      const join = credit.join?.trim() || ',';
      return join === ',' ? `${name}, ` : `${name} ${join} `;
    })
    .join('');
}

function pageUrl(uri: string | undefined, path: string): string {
  if (!uri) return `${SITE}${path}`;
  return uri.startsWith('/') ? `${SITE}${uri}` : uri;
}

function image(value: string | undefined): string | null {
  const url = value?.trim() ?? '';
  return url === '' || url.endsWith('spacer.gif') ? null : url;
}

function albumType(
  descriptions: string[],
  categories: string[],
): { primaryType: string | null; secondaryTypes: string[] } {
  const formats = new Set(descriptions.map((d) => d.trim().toLowerCase()));
  const primaryType =
    formats.has('single') || formats.has('maxi-single')
      ? 'Single'
      : formats.has('ep')
        ? 'EP'
        : formats.has('album') || formats.has('lp') || formats.has('mini-album')
          ? 'Album'
          : null;
  const secondary = [
    ...formats,
    ...categories.map((c) => c.trim().toLowerCase()),
  ]
    .map((value) => SECONDARY_TYPES[value])
    .filter((value): value is string => value !== undefined);
  return { primaryType, secondaryTypes: [...new Set(secondary)] };
}

// https://support.discogs.com/hc/en-us/articles/360005054993
function releaseDate(
  released: string | undefined,
  year: number | undefined,
): string | null {
  const date =
    /^\d{4}(-\d{2}){0,2}/.exec(released ?? '')?.[0].replace(/(-00)+$/, '') ??
    null;
  if (!year) return date;
  return date?.startsWith(String(year)) ? date : String(year);
}

function yearOf(date: string | null): number | null {
  return date === null ? null : Number(date.slice(0, 4));
}

function barcodeOf(values: (string | undefined)[]): string | null {
  for (const value of values) {
    const digits = (value ?? '').replace(/[\s-]/g, '');
    if (/^\d{8,14}$/.test(digits)) return digits;
  }
  return null;
}

export function mapDiscogsArtist(raw: DiscogsRawArtist): CatalogArtist {
  const { name, disambiguation } = discogsName(raw.name);
  return {
    source: MusicCatalogSource.DISCOGS,
    sourceId: String(raw.id),
    sourceUrl: pageUrl(raw.uri, `/artist/${raw.id}`),
    mbid: null,
    name,
    sortName: name,
    disambiguation,
    artistType: null,
    country: null,
    genres: [],
  };
}

export function mapDiscogsSearchArtist(
  raw: DiscogsRawSearchResult,
): CatalogArtist {
  return mapDiscogsArtist({ id: raw.id, name: raw.title, uri: raw.uri });
}

// Spec 140, REQ-4
export function mapDiscogsSearchAlbum(
  raw: DiscogsRawSearchResult,
): CatalogAlbumSummary {
  const kind = raw.type === 'master' || raw.master_id ? 'master' : 'release';
  const id = raw.type !== 'master' && raw.master_id ? raw.master_id : raw.id;
  const separator = raw.title.indexOf(' - ');
  const artistName =
    separator < 0 ? '' : discogsName(raw.title.slice(0, separator)).name;
  const title = separator < 0 ? raw.title : raw.title.slice(separator + 3);
  const date =
    /^\d{4}$/.test(raw.year ?? '') && raw.year !== '0000' ? raw.year! : null;
  return {
    source: MusicCatalogSource.DISCOGS,
    sourceId: `${kind}:${id}`,
    sourceUrl:
      id === raw.id
        ? pageUrl(raw.uri, `/${kind}/${id}`)
        : `${SITE}/${kind}/${id}`,
    mbid: null,
    title: title.trim(),
    artistName,
    artistSourceId: null,
    artistMbid: null,
    ...albumType(raw.format ?? [], [
      ...(raw.genre ?? []),
      ...(raw.style ?? []),
    ]),
    firstReleaseDate: date,
    year: yearOf(date),
    barcode: barcodeOf(raw.barcode ?? []),
    coverUrl: image(raw.thumb),
    coverOriginalUrl: image(raw.cover_image),
    genres: rankedGenres([...(raw.genre ?? []), ...(raw.style ?? [])]),
  };
}

// Spec 140, REQ-12
export function mapDiscogsArtistRelease(
  raw: DiscogsRawArtistRelease,
  artistId: string,
): CatalogAlbumSummary {
  const kind = raw.type === 'master' ? 'master' : 'release';
  const date = raw.year ? String(raw.year) : null;
  return {
    source: MusicCatalogSource.DISCOGS,
    sourceId: `${kind}:${raw.id}`,
    sourceUrl: `${SITE}/${kind}/${raw.id}`,
    mbid: null,
    title: raw.title.trim(),
    artistName: discogsName(raw.artist ?? '').name,
    artistSourceId: artistId,
    artistMbid: null,
    ...albumType((raw.format ?? '').split(','), []),
    firstReleaseDate: date,
    year: yearOf(date),
    barcode: null,
    coverUrl: image(raw.thumb),
    coverOriginalUrl: null,
    genres: [],
  };
}

function primaryImage(images: DiscogsRawImage[]): DiscogsRawImage | undefined {
  return images.find((i) => image(i.uri) !== null);
}

// Spec 140, REQ-8
export function mapDiscogsAlbum(
  sourceId: string,
  album: DiscogsRawAlbum,
  release: DiscogsRawAlbum | null,
  tracks: CatalogTrack[],
) {
  const [kind] = sourceId.split(':');
  const credits = album.artists ?? release?.artists ?? [];
  const categories = [...(album.genres ?? []), ...(album.styles ?? [])];
  const type = albumType(
    (release?.formats ?? album.formats ?? []).flatMap(
      (f) => f.descriptions ?? [],
    ),
    categories,
  );
  if (
    credits[0]?.id === VARIOUS_ARTISTS_ID &&
    !type.secondaryTypes.includes('Compilation')
  ) {
    type.secondaryTypes.push('Compilation');
  }
  const cover =
    primaryImage(album.images ?? []) ?? primaryImage(release?.images ?? []);
  const identifiers = release?.identifiers ?? album.identifiers ?? [];
  return {
    source: MusicCatalogSource.DISCOGS,
    sourceId,
    sourceUrl: pageUrl(album.uri, `/${kind}/${album.id}`),
    mbid: null,
    editionMbid: null,
    title: album.title.trim(),
    artistName:
      credits[0]?.id === VARIOUS_ARTISTS_ID
        ? VARIOUS_ARTISTS_NAME
        : creditText(credits),
    ...type,
    firstReleaseDate: releaseDate(
      release?.released ?? album.released,
      album.year,
    ),
    barcode: barcodeOf(
      identifiers.filter((i) => i.type === 'Barcode').map((i) => i.value),
    ),
    coverUrl: image(cover?.uri150),
    coverOriginalUrl: image(cover?.uri),
    genres: rankedGenres(categories),
    tracks,
    // Spec 154, REQ-2
    compilation: credits[0]?.id === VARIOUS_ARTISTS_ID,
  };
}

// Spec 154, REQ-10
function trackArtists(credits: DiscogsRawArtistCredit[]): CatalogTrackArtist[] {
  return credits.flatMap((credit) => {
    const name =
      credit.id === VARIOUS_ARTISTS_ID
        ? 'Various Artists'
        : discogsName(credit.anv?.trim() || credit.name).name;
    if (name === '') return [];
    const sourceId = credit.id ? String(credit.id) : null;
    return [{ name, mbid: null, source: MusicCatalogSource.DISCOGS, sourceId }];
  });
}

export function mapDiscogsTrack(
  track: DiscogsTrack,
  albumCredit: string,
  albumArtists: DiscogsRawArtistCredit[] = [],
): CatalogTrack {
  return {
    recordingMbid: null,
    discNumber: track.discNumber,
    position: track.position,
    title: track.title,
    durationMs: track.durationMs,
    artistCredit:
      (track.artists.length ? creditText(track.artists) : albumCredit) || null,
    artistMbids: [],
    artists: trackArtists(track.artists.length ? track.artists : albumArtists),
    recordingDisambiguation: null,
  };
}
