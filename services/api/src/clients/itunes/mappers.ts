import { MusicCatalogSource } from '@prisma/client';
import {
  CatalogAlbumSummary,
  CatalogArtist,
  CatalogTrack,
  rankedGenres,
} from '@/music/catalog/types';
import { ItunesRawResult } from './types';

const SITE = 'https://music.apple.com/us';
const RELEASE_SUFFIX = /\s+-\s+(single|ep)\s*$/i;
const ARTWORK_SIZE = /\/100x100bb(\.\w+)$/;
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
  return url === null ? null : url.replace(ARTWORK_SIZE, `/${size}x${size}bb$1`);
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
    sourceUrl: pageUrl(raw.artistLinkUrl ?? raw.artistViewUrl, `${SITE}/artist/${sourceId}`),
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
export function mapItunesAlbum(raw: ItunesRawResult): CatalogAlbumSummary {
  const sourceId = String(raw.collectionId);
  const fullTitle = text(raw.collectionName) ?? sourceId;
  const suffix = RELEASE_SUFFIX.exec(fullTitle)?.[1].toLowerCase();
  const title = fullTitle.replace(RELEASE_SUFFIX, '').trim() || fullTitle;
  const artistName = text(raw.artistName) ?? '';

  const secondaryTypes: string[] = [];
  if (
    (text(raw.collectionArtistName) ?? artistName) === VARIOUS_ARTISTS ||
    raw.collectionType === 'Compilation'
  ) {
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
    primaryType: suffix === 'single' ? 'Single' : suffix === 'ep' ? 'EP' : 'Album',
    secondaryTypes,
    firstReleaseDate: date,
    year: date === null ? null : Number(date.slice(0, 4)),
    barcode: null,
    coverUrl: artwork(raw.artworkUrl100, 250),
    coverOriginalUrl: artwork(raw.artworkUrl100, 3000),
    genres: rankedGenres(raw.primaryGenreName ? [raw.primaryGenreName] : []),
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
      durationMs: raw.trackTimeMillis && raw.trackTimeMillis > 0 ? raw.trackTimeMillis : null,
      isrcs: [],
      artistCredit: text(raw.artistName),
      artistMbids: [],
      recordingDisambiguation: null,
    }))
    .sort((a, b) => a.discNumber - b.discNumber || a.position - b.position);
}
