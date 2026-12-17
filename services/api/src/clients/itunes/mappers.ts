import { MusicCatalogSource } from '@prisma/client';
import {
  CatalogAlbumSummary,
  CatalogArtist,
  CatalogSong,
  CatalogTrack,
  rankedGenres,
} from '@/music/catalog/types';
import { wholeCredit } from '@/music/track-artists';
import { ItunesRawResult } from './types';

const SITE = 'https://music.apple.com/us';
const RELEASE_SUFFIX = /\s+-\s+(single|ep)\s*$/i;
const ARTWORK_SIZE = /\/100x100bb(\.\w+)$/;
const ANY_ARTWORK_SIZE = /\/\d+x\d+bb(\.\w+)$/;
const VARIOUS_ARTISTS = 'Various Artists';
const NON_MUSIC_GENRES: Record<string, string> = {
  'spoken word': 'Spokenword',
  audiobooks: 'Audiobook',
};

function text(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

// Spec 140, REQ-15
function pageUrl(value: string | undefined, fallback: string): string {
  if (!value || !URL.canParse(value)) return fallback;
  const url = new URL(value);
  url.searchParams.delete('uo');
  return url.toString();
}

function artwork(value: string | undefined, size: number): string | null {
  const url = text(value);
  return url === null
    ? null
    : url.replace(ARTWORK_SIZE, `/${size}x${size}bb$1`);
}

// Spec 174, REQ-1
export function artworkAtSide(url: string, side: number): string {
  return url.replace(ANY_ARTWORK_SIZE, `/${side}x${side}bb$1`);
}

function releaseDate(value: string | undefined): string | null {
  return /^\d{4}-\d{2}-\d{2}/.exec(value ?? '')?.[0] ?? null;
}

export function mapItunesArtist(raw: ItunesRawResult): CatalogArtist {
  const sourceId = String(raw.artistId);
  const name = text(raw.artistName) ?? sourceId;
  return {
    source: MusicCatalogSource.ITUNES,
    sourceId,
    sourceUrl: pageUrl(
      raw.artistLinkUrl ?? raw.artistViewUrl,
      `${SITE}/artist/${sourceId}`,
    ),
    mbid: null,
    name,
    sortName: name,
    disambiguation: null,
    artistType: null,
    country: null,
    genres: rankedGenres(raw.primaryGenreName ? [raw.primaryGenreName] : []),
  };
}

// Spec 140, REQ-8 REQ-12
export function mapItunesAlbum(
  raw: ItunesRawResult,
): CatalogAlbumSummary & { compilation: boolean } {
  const sourceId = String(raw.collectionId);
  const fullTitle = text(raw.collectionName) ?? sourceId;
  const suffix = RELEASE_SUFFIX.exec(fullTitle)?.[1].toLowerCase();
  const title = fullTitle.replace(RELEASE_SUFFIX, '').trim() || fullTitle;
  const artistName = text(raw.artistName) ?? '';

  const variousArtists =
    (text(raw.collectionArtistName) ?? artistName) === VARIOUS_ARTISTS;
  const secondaryTypes: string[] = [];
  if (variousArtists || raw.collectionType === 'Compilation') {
    secondaryTypes.push('Compilation');
  }
  const nonMusic = NON_MUSIC_GENRES[raw.primaryGenreName?.toLowerCase() ?? ''];
  if (nonMusic) secondaryTypes.push(nonMusic);

  const date = releaseDate(raw.releaseDate);
  return {
    source: MusicCatalogSource.ITUNES,
    sourceId,
    sourceUrl: pageUrl(raw.collectionViewUrl, `${SITE}/album/${sourceId}`),
    mbid: null,
    title,
    artistName,
    artistSourceId: raw.artistId === undefined ? null : String(raw.artistId),
    artistMbid: null,
    primaryType:
      suffix === 'single' ? 'Single' : suffix === 'ep' ? 'EP' : 'Album',
    secondaryTypes,
    firstReleaseDate: date,
    year: date === null ? null : Number(date.slice(0, 4)),
    barcode: null,
    coverUrl: artwork(raw.artworkUrl100, 250),
    coverOriginalUrl: artwork(raw.artworkUrl100, 3000),
    genres: rankedGenres(raw.primaryGenreName ? [raw.primaryGenreName] : []),
    trackCount: raw.trackCount,
    // Spec 154, REQ-2
    compilation: variousArtists,
  };
}

// Spec 142, REQ-12
export function mapItunesSong(raw: ItunesRawResult): CatalogSong {
  return {
    collectionId: String(raw.collectionId),
    sourceTrackId: String(raw.trackId),
    title: text(raw.trackName) ?? '',
    collectionTitle: text(raw.collectionName) ?? '',
    artistName: text(raw.artistName) ?? '',
    artistSourceId: raw.artistId === undefined ? null : String(raw.artistId),
    discNumber: raw.discNumber ?? 1,
    position: raw.trackNumber ?? 1,
    durationMs:
      raw.trackTimeMillis && raw.trackTimeMillis > 0
        ? raw.trackTimeMillis
        : null,
    ...(text(raw.collectionArtistName) === VARIOUS_ARTISTS && {
      compilation: true,
    }),
  };
}

// Spec 140, REQ-8
export function mapItunesTracks(results: ItunesRawResult[]): CatalogTrack[] {
  return results
    .filter((raw) => raw.wrapperType === 'track' && raw.kind === 'song')
    .map((raw) => ({
      recordingMbid: null,
      discNumber: raw.discNumber ?? 1,
      position: raw.trackNumber ?? 1,
      title: text(raw.trackName) ?? '',
      durationMs:
        raw.trackTimeMillis && raw.trackTimeMillis > 0
          ? raw.trackTimeMillis
          : null,
      artistCredit: text(raw.artistName),
      artistMbids: [],
      // Spec 154, REQ-10
      artists: wholeCredit(
        raw.artistName,
        MusicCatalogSource.ITUNES,
        raw.artistId === undefined ? null : String(raw.artistId),
      ),
      recordingDisambiguation: null,
      // Spec 142, REQ-7
      sourceTrackId: raw.trackId === undefined ? null : String(raw.trackId),
    }))
    .sort((a, b) => a.discNumber - b.discNumber || a.position - b.position);
}
