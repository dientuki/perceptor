import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '@/settings/settings.service';
import { HTTP_METHOD } from '@/types/http';
import { boundedRetryAfterMs } from '../retry-after';
import { musicBrainzError } from './errors';
import {
  CatalogUrlRef,
  mapArtist,
  mapEdition,
  mapRecording,
  mapReleaseDetail,
  mapReleaseGroup,
  mapReleaseSearchHit,
  mapUrlRelations,
} from './mappers';
import {
  MbArtist,
  MbEdition,
  MbRawArtist,
  MbRawArtistSearch,
  MbRawRelease,
  MbRawReleaseBrowse,
  MbRawReleaseGroup,
  MbRawReleaseGroupBrowse,
  MbRawReleaseGroupSearch,
  MbRawReleaseSearch,
  MbRawRecordingSearch,
  MbRawUrlRelations,
  MbRecording,
  MbReleaseDetail,
  MbReleaseGroup,
  MbReleaseSearchHit,
} from './types';
import { perceptorVersion, userAgent } from './user-agent';

// https://musicbrainz.org/doc/MusicBrainz_API
const BASE_URL = 'https://musicbrainz.org/ws/2';
// https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting
export const MIN_START_INTERVAL_MS = 1_100;
export const MAX_RETRIES = 5;
const FIRST_BACKOFF_MS = 1_000;
export const MAX_BACKOFF_MS = 16_000;
const SEARCH_LIMIT = 10;
const RECORDING_SEARCH_LIMIT = 100;
const ALBUM_SEARCH_LIMIT = 25;
const PAGE_LIMIT = 100;
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// https://lucene.apache.org/core/4_3_0/queryparser/org/apache/lucene/queryparser/classic/package-summary.html#Escaping_Special_Characters
const LUCENE_SPECIAL = /[+\-&|!(){}[\]^"~*?:\\/]/g;

export function isMbid(value: string): boolean {
  return MBID.test(value);
}

function escapeLucene(query: string): string {
  return query.replace(LUCENE_SPECIAL, (c) => `\\${c}`);
}

// Spec 125, NFR-1 NFR-5 REQ-3
@Injectable()
export class MusicBrainzClient {
  private readonly logger = new Logger(MusicBrainzClient.name);
  private turn: Promise<void> = Promise.resolve();
  private nextStartAt = 0;
  private lastStartAt = 0;
  private lastUserAgent: string | null = null;

  constructor(private readonly settings: SettingsService) {}

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async searchArtists(query: string): Promise<MbArtist[]> {
    const body = await this.get<MbRawArtistSearch>('/artist', {
      query: escapeLucene(query),
      limit: String(SEARCH_LIMIT),
    });
    return (body.artists ?? []).map(mapArtist);
  }

  async searchReleaseGroups(query: string): Promise<MbReleaseGroup[]> {
    const body = await this.get<MbRawReleaseGroupSearch>('/release-group', {
      query: escapeLucene(query),
      limit: String(SEARCH_LIMIT),
    });
    return (body['release-groups'] ?? []).map(mapReleaseGroup);
  }

  // Spec 129, REQ-4
  async searchRecordings(
    title: string,
    artist: string,
  ): Promise<MbRecording[]> {
    const query = `recording:"${escapeLucene(title)}" AND artist:"${escapeLucene(artist)}"`;
    const body = await this.request<MbRawRecordingSearch>(
      '/recording',
      { query, limit: String(RECORDING_SEARCH_LIMIT) },
      'empty',
    );
    return (body?.recordings ?? []).map(mapRecording);
  }

  // Spec 129, REQ-15
  async searchAlbumReleaseGroups(
    title: string,
    artist: string,
  ): Promise<MbReleaseGroup[]> {
    const query = `releasegroup:"${escapeLucene(title)}" AND artist:"${escapeLucene(artist)}"`;
    const body = await this.request<MbRawReleaseGroupSearch>(
      '/release-group',
      { query, limit: String(ALBUM_SEARCH_LIMIT) },
      'empty',
    );
    return (body?.['release-groups'] ?? []).map(mapReleaseGroup);
  }

  // Spec 142, REQ-26
  async searchAlbumReleases(
    title: string,
    artist: string,
  ): Promise<MbReleaseSearchHit[]> {
    const query = `release:"${escapeLucene(title)}" AND artist:"${escapeLucene(artist)}"`;
    const body = await this.request<MbRawReleaseSearch>(
      '/release',
      { query, limit: String(ALBUM_SEARCH_LIMIT) },
      'empty',
    );
    return (body?.releases ?? []).flatMap(
      (raw) => mapReleaseSearchHit(raw) ?? [],
    );
  }

  async artist(mbid: string): Promise<MbArtist> {
    this.assertMbid(mbid);
    return mapArtist(
      await this.lookup<MbRawArtist>(`/artist/${mbid}`, {
        inc: 'genres aliases',
      }),
    );
  }

  async releaseGroup(mbid: string): Promise<MbReleaseGroup> {
    this.assertMbid(mbid);
    return mapReleaseGroup(
      await this.lookup<MbRawReleaseGroup>(`/release-group/${mbid}`, {
        inc: 'genres artist-credits',
      }),
    );
  }

  async releaseGroupsOfArtist(artistMbid: string): Promise<MbReleaseGroup[]> {
    this.assertMbid(artistMbid);
    const raw = await this.browseAll<
      MbRawReleaseGroupBrowse,
      MbRawReleaseGroup
    >(
      '/release-group',
      { artist: artistMbid, inc: 'genres artist-credits' },
      (body) => [
        body['release-groups'] ?? [],
        body['release-group-count'] ?? 0,
      ],
    );
    return raw.map(mapReleaseGroup);
  }

  async editionsOfReleaseGroup(releaseGroupMbid: string): Promise<MbEdition[]> {
    this.assertMbid(releaseGroupMbid);
    const raw = await this.browseAll<MbRawReleaseBrowse, MbRawRelease>(
      '/release',
      { 'release-group': releaseGroupMbid, inc: 'media' },
      (body) => [body.releases ?? [], body['release-count'] ?? 0],
    );
    return raw.map(mapEdition);
  }

  // Spec 148, REQ-11
  async edition(mbid: string): Promise<MbEdition> {
    this.assertMbid(mbid);
    return mapEdition(
      await this.lookup<MbRawRelease>(`/release/${mbid}`, { inc: 'media' }),
    );
  }

  async release(mbid: string): Promise<MbReleaseDetail> {
    this.assertMbid(mbid);
    return mapReleaseDetail(
      await this.lookup<MbRawRelease>(`/release/${mbid}`, {
        inc: 'recordings release-groups artist-credits',
      }),
    );
  }

  // Spec 140, REQ-11
  async artistUrlRelations(mbid: string): Promise<CatalogUrlRef[]> {
    this.assertMbid(mbid);
    const body = await this.lookup<MbRawUrlRelations>(`/artist/${mbid}`, {
      inc: 'url-rels',
    });
    return mapUrlRelations(body, 'artist');
  }

  // Spec 140, REQ-13
  async releaseGroupUrlRelations(mbid: string): Promise<CatalogUrlRef[]> {
    this.assertMbid(mbid);
    const body = await this.lookup<MbRawUrlRelations>(
      `/release-group/${mbid}`,
      {
        inc: 'url-rels',
      },
    );
    return mapUrlRelations(body, 'album');
  }

  private assertMbid(mbid: string): void {
    if (!isMbid(mbid)) throw musicBrainzError(404);
  }

  private async browseAll<TBody, TItem>(
    path: string,
    params: Record<string, string>,
    pick: (body: TBody) => [TItem[], number],
  ): Promise<TItem[]> {
    const items: TItem[] = [];
    for (;;) {
      const body = await this.get<TBody>(path, {
        ...params,
        limit: String(PAGE_LIMIT),
        offset: String(items.length),
      });
      const [page, count] = pick(body);
      items.push(...page);
      if (page.length === 0 || items.length >= count) return items;
    }
  }

  // Spec 125, NFR-1 AC-13
  private slot(): Promise<string> {
    const mine = this.turn.then(async () => {
      while (this.nextStartAt > Date.now()) {
        await this.sleep(this.nextStartAt - Date.now());
      }
      const now = Date.now();
      const gap =
        this.lastStartAt === 0
          ? 'first request'
          : `+${now - this.lastStartAt}ms since previous start`;
      this.lastStartAt = now;
      this.nextStartAt = now + MIN_START_INTERVAL_MS;
      return gap;
    });
    this.turn = mine.then(() => undefined);
    return mine;
  }

  // Spec 125, NFR-1 AC-13
  private pauseGate(res: Response, retry: number): void {
    const backoff = boundedRetryAfterMs(
      res,
      MAX_BACKOFF_MS,
      FIRST_BACKOFF_MS * 2 ** retry,
    );
    this.nextStartAt = Math.max(this.nextStartAt, Date.now() + backoff);
  }

  private async currentUserAgent(): Promise<string> {
    const map = await this.settings.getMap();
    const value = userAgent(perceptorVersion(), map['musicbrainz_contact']);
    if (value !== this.lastUserAgent) {
      this.lastUserAgent = value;
      this.logger.debug(`MusicBrainz User-Agent: ${value}`);
    }
    return value;
  }

  private async lookup<T>(
    path: string,
    params: Record<string, string>,
  ): Promise<T> {
    return (await this.request<T>(path, params, 'not_found')) as T;
  }

  private async get<T>(
    path: string,
    params: Record<string, string>,
  ): Promise<T> {
    return (await this.request<T>(path, params, 'unavailable')) as T;
  }

  private async request<T>(
    path: string,
    params: Record<string, string>,
    onBadRequest: 'not_found' | 'empty' | 'unavailable',
  ): Promise<T | null> {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    url.searchParams.set('fmt', 'json');
    const headers = {
      'User-Agent': await this.currentUserAgent(),
      Accept: 'application/json',
    };

    for (let retry = 0; ; retry++) {
      const gap = await this.slot();
      let res: Response;
      try {
        res = await fetch(url.toString(), { method: HTTP_METHOD.GET, headers });
      } catch (error) {
        this.logger.debug(`MusicBrainz ${path} failed, ${gap}`);
        this.logger.warn(
          `MusicBrainz ${path} unreachable: ${(error as Error).message}`,
        );
        throw musicBrainzError(0);
      }
      this.logger.debug(`MusicBrainz ${path} ${res.status}, ${gap}`);
      if (res.status === 503 && retry < MAX_RETRIES) {
        this.pauseGate(res, retry);
        continue;
      }
      // Spec 129, REQ-4
      if (res.status === 400 && onBadRequest === 'empty') return null;
      if (!res.ok) {
        // Spec 125, AC-10
        const status =
          onBadRequest === 'not_found' && res.status === 400 ? 404 : res.status;
        if (status !== 404)
          this.logger.warn(`MusicBrainz ${path} answered ${res.status}`);
        throw musicBrainzError(status);
      }
      try {
        return (await res.json()) as T;
      } catch {
        throw musicBrainzError(0);
      }
    }
  }
}
