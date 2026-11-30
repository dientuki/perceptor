import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { HTTP_METHOD } from '@/types/http';
import {
  EmbedNotFoundError,
  EmbedPlaylist,
  EmbedShapeError,
  parseEmbedPage,
} from './parse';
import { isSpotifyId } from './playlist-reference';

type FetchFn = typeof fetch;

export const SPOTIFY_EMBED_FETCH = Symbol('SPOTIFY_EMBED_FETCH');
const EMBED_BASE_URL = 'https://open.spotify.com/embed/playlist/';
export const SPOTIFY_EMBED_TIMEOUT_MS = 15_000;
export const SPOTIFY_EMBED_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0';

// Spec 129, NFR-1 NFR-2 AC-17
@Injectable()
export class SpotifyEmbedClient {
  private readonly logger = new Logger(SpotifyEmbedClient.name);
  private readonly fetchFn: FetchFn;

  constructor(@Optional() @Inject(SPOTIFY_EMBED_FETCH) fetchFn?: FetchFn) {
    this.fetchFn = fetchFn ?? fetch;
  }

  async playlist(spotifyId: string): Promise<EmbedPlaylist> {
    if (!isSpotifyId(spotifyId))
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);

    let res: Response;
    try {
      res = await this.fetchFn(`${EMBED_BASE_URL}${spotifyId}`, {
        method: HTTP_METHOD.GET,
        headers: {
          'User-Agent': SPOTIFY_EMBED_USER_AGENT,
          Accept: 'text/html',
        },
        credentials: 'omit',
        redirect: 'follow',
        signal: AbortSignal.timeout(SPOTIFY_EMBED_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(`Spotify embed unreachable: ${(error as Error).name}`);
      throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
    }
    if (res.status === 404)
      throw i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_NOT_FOUND);
    if (!res.ok) {
      this.logger.warn(`Spotify embed answered ${res.status}`);
      throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
    }

    let html: string;
    try {
      html = await res.text();
    } catch (error) {
      this.logger.warn(
        `Spotify embed body unreadable: ${(error as Error).name}`,
      );
      throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
    }

    try {
      return parseEmbedPage(html);
    } catch (error) {
      if (error instanceof EmbedNotFoundError) {
        throw i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_NOT_FOUND);
      }
      if (error instanceof EmbedShapeError) {
        this.logger.warn(`Spotify embed shape: missing ${error.field}`);
      } else {
        this.logger.warn(
          `Spotify embed shape: unexpected ${(error as Error).name}`,
        );
      }
      throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
    }
  }
}
