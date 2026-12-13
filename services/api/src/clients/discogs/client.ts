import { Injectable, Logger } from '@nestjs/common';
import {
  CatalogAlbumDetail,
  CatalogAlbumSummary,
  CatalogArtist,
} from '@/music/catalog/types';
import { SettingsService } from '@/settings/settings.service';
import { HTTP_METHOD } from '@/types/http';
import { perceptorVersion, userAgent } from '../musicbrainz/user-agent';
import { RequestGate, RequestPriority } from '../request-gate';
import { boundedRetryAfterMs } from '../retry-after';
import { discogsError } from './errors';
import {
  mapDiscogsAlbum,
  mapDiscogsArtist,
  mapDiscogsArtistRelease,
  mapDiscogsSearchAlbum,
  mapDiscogsSearchArtist,
  mapDiscogsTrack,
} from './mappers';
import { parseTracklist } from './positions';
import {
  DiscogsRawAlbum,
  DiscogsRawArtist,
  DiscogsRawArtistRelease,
  DiscogsRawArtistReleases,
  DiscogsRawSearch,
} from './types';

// https://www.discogs.com/developers
const BASE_URL = 'https://api.discogs.com';
export const DISCOGS_TOKEN_SETTING = 'discogs_token';
// Spec 140, NFR-1
export const STARTS_PER_MINUTE = 60;
export const MAX_RETRIES = 2;
export const MAX_PAUSE_MS = 60_000;
const FIRST_BACKOFF_MS = 10_000;
const FETCH_TIMEOUT_MS = 10_000;
const ARTIST_SEARCH_LIMIT = 10;
const ALBUM_SEARCH_LIMIT = 25;
const PAGE_LIMIT = 100;
const MAX_PAGES = 10;
const DISCOGS_ID = /^\d{1,19}$/;
const ALBUM_ID = /^(master|release):(\d{1,19})$/;

// Spec 140, REQ-2 NFR-1 NFR-6 NFR-7
@Injectable()
export class DiscogsClient {
  private readonly logger = new Logger(DiscogsClient.name);
  readonly gate = new RequestGate(STARTS_PER_MINUTE, 60_000);

  constructor(private readonly settings: SettingsService) {}

  async searchArtists(
    query: string,
    priority?: RequestPriority,
  ): Promise<CatalogArtist[]> {
    const body = await this.get<DiscogsRawSearch>(
      '/database/search',
      { type: 'artist', q: query, per_page: String(ARTIST_SEARCH_LIMIT) },
      priority,
    );
    return (body.results ?? []).map(mapDiscogsSearchArtist);
  }

  async searchAlbums(
    query: string,
    priority?: RequestPriority,
  ): Promise<CatalogAlbumSummary[]> {
    const body = await this.get<DiscogsRawSearch>(
      '/database/search',
      { type: 'master', q: query, per_page: String(ALBUM_SEARCH_LIMIT) },
      priority,
    );
    return (body.results ?? []).map(mapDiscogsSearchAlbum);
  }

  async artist(
    artistId: string,
    priority?: RequestPriority,
  ): Promise<CatalogArtist> {
    if (!DISCOGS_ID.test(artistId)) throw discogsError('not_found');
    return mapDiscogsArtist(
      await this.get<DiscogsRawArtist>(`/artists/${artistId}`, {}, priority),
    );
  }

  // Spec 140, REQ-12
  async albumsOfArtist(
    artistId: string,
    priority?: RequestPriority,
  ): Promise<CatalogAlbumSummary[]> {
    if (!DISCOGS_ID.test(artistId)) throw discogsError('not_found');
    const rows: DiscogsRawArtistRelease[] = [];
    for (let page = 1; ; page++) {
      const body = await this.get<DiscogsRawArtistReleases>(
        `/artists/${artistId}/releases`,
        { sort: 'year', per_page: String(PAGE_LIMIT), page: String(page) },
        priority,
      );
      rows.push(...(body.releases ?? []));
      const pages = body.pagination?.pages ?? 1;
      if (page >= pages) break;
      if (page >= MAX_PAGES) {
        this.logger.warn(
          `Discogs artist ${artistId}: stopped at ${page} of ${pages} pages`,
        );
        break;
      }
    }
    return rows
      .filter(
        (row) =>
          row.role === 'Main' &&
          (row.type === 'master' || row.type === 'release'),
      )
      .map((row) => mapDiscogsArtistRelease(row, artistId));
  }

  // Spec 140, REQ-8
  async album(
    sourceId: string,
    priority?: RequestPriority,
  ): Promise<CatalogAlbumDetail> {
    const match = ALBUM_ID.exec(sourceId);
    if (!match) throw discogsError('not_found');
    const [, kind, id] = match;

    const album = await this.get<DiscogsRawAlbum>(
      `/${kind}s/${id}`,
      {},
      priority,
    );
    const release =
      kind === 'release'
        ? album
        : album.main_release
          ? await this.get<DiscogsRawAlbum>(
              `/releases/${album.main_release}`,
              {},
              priority,
            )
          : null;

    const credits = album.artists ?? release?.artists ?? [];
    const artistId = credits[0]?.id;
    const parsed = parseTracklist(album.tracklist ?? release?.tracklist ?? []);
    if (!artistId || parsed.tracks.length === 0)
      throw discogsError('not_found');
    if (parsed.collision) {
      this.logger.warn(
        `Discogs ${sourceId}: colliding or unreadable track positions, numbered sequentially`,
      );
    }

    const detail = mapDiscogsAlbum(sourceId, album, release, []);
    return {
      ...detail,
      artistSourceId: String(artistId),
      tracks: parsed.tracks.map((track) =>
        mapDiscogsTrack(track, detail.artistName, credits),
      ),
    };
  }

  // Spec 140, REQ-13
  async albumByBarcode(
    barcode: string,
    priority?: RequestPriority,
  ): Promise<CatalogAlbumSummary | null> {
    const digits = barcode.replace(/\D/g, '');
    if (digits === '') return null;
    const body = await this.get<DiscogsRawSearch>(
      '/database/search',
      { type: 'release', barcode: digits, per_page: '1' },
      priority,
    );
    const raw = body.results?.[0];
    return raw ? { ...mapDiscogsSearchAlbum(raw), barcode: digits } : null;
  }

  // Spec 140, NFR-6
  private async get<T>(
    path: string,
    params: Record<string, string>,
    priority?: RequestPriority,
  ): Promise<T> {
    const map = await this.settings.getMap();
    const token = (map[DISCOGS_TOKEN_SETTING] ?? '').trim();
    if (token === '') throw discogsError('unauthorized');

    const url = new URL(`${BASE_URL}${path}`);
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    const headers = {
      Authorization: `Discogs token=${token}`,
      'User-Agent': userAgent(perceptorVersion(), map['musicbrainz_contact']),
      Accept: 'application/json',
    };

    for (let retry = 0; ; retry++) {
      await this.gate.wait(priority);
      let res: Response;
      try {
        res = await fetch(url.toString(), {
          method: HTTP_METHOD.GET,
          headers,
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
      } catch (error) {
        const why = (error as Error).message.split(token).join('<redacted>');
        this.logger.warn(`Discogs ${path} unreachable: ${why}`);
        throw discogsError('unavailable');
      }
      this.logger.debug(`Discogs ${path} ${res.status}`);
      if (res.status === 429) {
        this.gate.pause(
          boundedRetryAfterMs(res, MAX_PAUSE_MS, FIRST_BACKOFF_MS * 2 ** retry),
        );
        if (retry < MAX_RETRIES) continue;
      }
      if (res.status === 404) throw discogsError('not_found');
      if (!res.ok) {
        this.logger.warn(`Discogs ${path} answered ${res.status}`);
        throw discogsError(res.status === 401 ? 'unauthorized' : 'unavailable');
      }
      try {
        return (await res.json()) as T;
      } catch {
        throw discogsError('unavailable');
      }
    }
  }
}
