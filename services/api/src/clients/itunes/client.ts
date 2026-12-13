import { Injectable, Logger } from '@nestjs/common';
import {
  CatalogAlbumDetail,
  CatalogAlbumSummary,
  CatalogArtist,
  CatalogSong,
  DEFAULT_STOREFRONT,
} from '@/music/catalog/types';
import { HTTP_METHOD } from '@/types/http';
import { RequestGate, RequestPriority } from '../request-gate';
import { boundedRetryAfterMs } from '../retry-after';
import { itunesError } from './errors';
import {
  mapItunesAlbum,
  mapItunesArtist,
  mapItunesSong,
  mapItunesTracks,
} from './mappers';
import { ItunesRawResponse, ItunesRawResult } from './types';

// https://performance-partners.apple.com/search-api
const BASE_URL = 'https://itunes.apple.com';
// Spec 140, NFR-1
export const STARTS_PER_MINUTE = 20;
export const MAX_RETRIES = 2;
export const MAX_PAUSE_MS = 60_000;
const FIRST_BACKOFF_MS = 10_000;
const FETCH_TIMEOUT_MS = 10_000;
const ARTIST_SEARCH_LIMIT = 10;
const ALBUM_SEARCH_LIMIT = 25;
const SONG_SEARCH_LIMIT = 50;
const LOOKUP_LIMIT = 200;
const ITUNES_ID = /^\d{1,19}$/;

// Spec 140, REQ-1 NFR-1
@Injectable()
export class ItunesClient {
  private readonly logger = new Logger(ItunesClient.name);
  readonly gate = new RequestGate(STARTS_PER_MINUTE, 60_000);

  async searchArtists(
    query: string,
    priority?: RequestPriority,
    storefront?: string,
  ): Promise<CatalogArtist[]> {
    const results = await this.search(
      query,
      'musicArtist',
      ARTIST_SEARCH_LIMIT,
      priority,
      storefront,
    );
    return results
      .filter((raw) => raw.artistId !== undefined)
      .map(mapItunesArtist);
  }

  async searchAlbums(
    query: string,
    priority?: RequestPriority,
    storefront: string = DEFAULT_STOREFRONT,
  ): Promise<CatalogAlbumSummary[]> {
    const results = await this.search(
      query,
      'album',
      ALBUM_SEARCH_LIMIT,
      priority,
      storefront,
    );
    return results
      .filter((raw) => raw.collectionId !== undefined)
      .map((raw) => ({ ...mapItunesAlbum(raw), storefront }));
  }

  // Spec 142, REQ-12
  async searchSongs(
    term: string,
    storefront?: string,
    priority?: RequestPriority,
  ): Promise<CatalogSong[]> {
    const results = await this.search(
      term,
      'song',
      SONG_SEARCH_LIMIT,
      priority,
      storefront,
    );
    return results
      .filter(
        (raw) =>
          raw.kind === 'song' &&
          raw.trackId !== undefined &&
          raw.collectionId !== undefined,
      )
      .map(mapItunesSong);
  }

  async artist(
    artistId: string,
    priority?: RequestPriority,
    storefront?: string,
  ): Promise<CatalogArtist> {
    const results = await this.lookupById(artistId, {}, priority, storefront);
    const raw = results.find((r) => r.wrapperType === 'artist');
    if (!raw) throw itunesError('not_found');
    return mapItunesArtist(raw);
  }

  async albumsOfArtist(
    artistId: string,
    priority?: RequestPriority,
    storefront: string = DEFAULT_STOREFRONT,
  ): Promise<CatalogAlbumSummary[]> {
    const results = await this.lookupById(
      artistId,
      { entity: 'album', limit: String(LOOKUP_LIMIT) },
      priority,
      storefront,
    );
    return results
      .filter((raw) => raw.wrapperType === 'collection')
      .map((raw) => ({ ...mapItunesAlbum(raw), storefront }));
  }

  // Spec 140, REQ-8
  async album(
    collectionId: string,
    priority?: RequestPriority,
    storefront: string = DEFAULT_STOREFRONT,
  ): Promise<CatalogAlbumDetail> {
    const results = await this.lookupById(
      collectionId,
      { entity: 'song', limit: String(LOOKUP_LIMIT) },
      priority,
      storefront,
    );
    const raw = results.find((r) => r.wrapperType === 'collection');
    const tracks = mapItunesTracks(results);
    if (!raw || tracks.length === 0) throw itunesError('not_found');
    const {
      year: _year,
      artistMbid: _artistMbid,
      artistSourceId,
      ...album
    } = mapItunesAlbum(raw);
    if (artistSourceId === null) throw itunesError('not_found');
    return { ...album, artistSourceId, editionMbid: null, tracks, storefront };
  }

  // Spec 140, REQ-13
  async albumByUpc(
    upc: string,
    priority?: RequestPriority,
    storefront: string = DEFAULT_STOREFRONT,
  ): Promise<CatalogAlbumSummary | null> {
    return (await this.albumsByUpc(upc, priority, storefront))[0] ?? null;
  }

  // Spec 142, REQ-8
  async albumsByUpc(
    upc: string,
    priority?: RequestPriority,
    storefront: string = DEFAULT_STOREFRONT,
  ): Promise<CatalogAlbumSummary[]> {
    const digits = upc.replace(/\D/g, '');
    if (digits === '') return [];
    const results = await this.get(
      '/lookup',
      { upc: digits },
      priority,
      storefront,
    );
    return results
      .filter((r) => r.wrapperType === 'collection')
      .map((raw) => ({ ...mapItunesAlbum(raw), barcode: digits, storefront }));
  }

  private search(
    term: string,
    entity: string,
    limit: number,
    priority?: RequestPriority,
    storefront?: string,
  ): Promise<ItunesRawResult[]> {
    return this.get(
      '/search',
      { term, media: 'music', entity, limit: String(limit) },
      priority,
      storefront,
    );
  }

  private async lookupById(
    id: string,
    params: Record<string, string>,
    priority?: RequestPriority,
    storefront?: string,
  ): Promise<ItunesRawResult[]> {
    if (!ITUNES_ID.test(id)) throw itunesError('not_found');
    const results = await this.get(
      '/lookup',
      { id, ...params },
      priority,
      storefront,
    );
    if (results.length === 0) throw itunesError('not_found');
    return results;
  }

  private async get(
    path: string,
    params: Record<string, string>,
    priority?: RequestPriority,
    storefront: string = DEFAULT_STOREFRONT,
  ): Promise<ItunesRawResult[]> {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    url.searchParams.set('country', storefront);

    for (let retry = 0; ; retry++) {
      await this.gate.wait(priority);
      let res: Response;
      try {
        res = await fetch(url.toString(), {
          method: HTTP_METHOD.GET,
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
      } catch (error) {
        this.logger.warn(
          `iTunes ${path} unreachable: ${(error as Error).message}`,
        );
        throw itunesError('unavailable');
      }
      this.logger.debug(`iTunes ${path} ${res.status}`);
      if (res.status === 429) {
        this.gate.pause(
          boundedRetryAfterMs(res, MAX_PAUSE_MS, FIRST_BACKOFF_MS * 2 ** retry),
        );
        if (retry < MAX_RETRIES) continue;
      }
      // Spec 142, REQ-5
      if (res.status === 400 && storefront !== DEFAULT_STOREFRONT)
        throw itunesError('not_found');
      if (!res.ok) {
        this.logger.warn(`iTunes ${path} answered ${res.status}`);
        throw itunesError('unavailable');
      }
      let body: Partial<ItunesRawResponse>;
      try {
        body = (await res.json()) as Partial<ItunesRawResponse>;
      } catch {
        throw itunesError('unavailable');
      }
      if (!Array.isArray(body?.results)) throw itunesError('unavailable');
      return body.results;
    }
  }
}
