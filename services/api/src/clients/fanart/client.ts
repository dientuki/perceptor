import { Injectable, Logger } from '@nestjs/common';
import {
  ArtistImageOutcome,
  foundOrNone,
} from '@/clients/artist-image-outcome';
import { SettingsService } from '@/settings/settings.service';
import { HTTP_METHOD } from '@/types/http';
import { selectArtistImages } from './select';
import { FanartRawArtist } from './types';

// https://fanart.tv/api-docs/api-v3/
const BASE_URL = 'https://webservice.fanart.tv/v3/music';
export const FANART_CLIENT_KEY_SETTING = 'fanart_client_key';
export const FETCH_TIMEOUT_MS = 10_000;

function errorText(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

// Spec 130, REQ-2 REQ-3 REQ-11 REQ-12 NFR-3 NFR-4
@Injectable()
export class FanartClient {
  private readonly logger = new Logger(FanartClient.name);

  constructor(private readonly settings: SettingsService) {}

  // Spec 133, REQ-5
  async artist(mbid: string): Promise<ArtistImageOutcome> {
    let apiKey: string;
    try {
      apiKey = (
        (await this.settings.getMap())[FANART_CLIENT_KEY_SETTING] ?? ''
      ).trim();
    } catch (err) {
      return this.failed(
        mbid,
        `settings unreadable (${errorText(err)})`,
        false,
        [],
      );
    }
    if (apiKey === '') return { kind: 'none' };
    const secrets = [apiKey];

    const url = new URL(`${BASE_URL}/${encodeURIComponent(mbid)}`);
    url.searchParams.set('api_key', apiKey);

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: HTTP_METHOD.GET,
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      return this.failed(
        mbid,
        `unreachable (${errorText(err)})`,
        false,
        secrets,
      );
    }
    this.logger.debug(
      `fanart.tv artist ${mbid}: ${res.status} (api_key sent, no client_key)`,
    );
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return { kind: 'none' };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      const keyRejected = res.status === 401 || res.status === 403;
      return this.failed(mbid, `HTTP ${res.status}`, keyRejected, secrets);
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return this.failed(mbid, 'unreadable body', false, secrets);
    }
    if (Array.isArray(body)) return { kind: 'none' };
    if (typeof body !== 'object' || body === null) {
      return this.failed(mbid, 'unexpected body', false, secrets);
    }
    const { logo, thumb } = selectArtistImages(body);
    return foundOrNone(logo, thumb);
  }

  // Spec 130, NFR-4
  private failed(
    mbid: string,
    why: string,
    keyRejected: boolean,
    secrets: string[],
  ): ArtistImageOutcome {
    let reason = `fanart.tv artist ${mbid}: ${why}`;
    for (const secret of secrets)
      reason = reason.split(secret).join('<redacted>');
    return { kind: 'failed', reason, keyRejected };
  }
}
