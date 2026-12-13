import { Injectable, Logger } from '@nestjs/common';
import { isAllowedArtistImageUrl } from '@/clients/artist-image-host';
import {
  ArtistImageOutcome,
  foundOrNone,
} from '@/clients/artist-image-outcome';
import { SettingsService } from '@/settings/settings.service';
import { HTTP_METHOD } from '@/types/http';
import { TadbRawArtistLookup } from './types';

// https://www.theaudiodb.com/free_music_api
const BASE_URL = 'https://www.theaudiodb.com/api/v1/json';
export const THEAUDIODB_KEY_SETTING = 'theaudiodb_api_key';
// Spec 130, NFR-2
export const MIN_START_INTERVAL_MS = 2_100;
export const FETCH_TIMEOUT_MS = 10_000;

function imageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '' || !isAllowedArtistImageUrl(trimmed)) return null;
  return trimmed;
}

function reason(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

// Spec 130, REQ-2 NFR-2 NFR-3
@Injectable()
export class TheAudioDbClient {
  private readonly logger = new Logger(TheAudioDbClient.name);
  private turn: Promise<void> = Promise.resolve();
  private nextStartAt = 0;

  constructor(private readonly settings: SettingsService) {}

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Spec 133, REQ-9
  async artist(mbid: string): Promise<ArtistImageOutcome> {
    let apiKey: string;
    try {
      apiKey = (
        (await this.settings.getMap())[THEAUDIODB_KEY_SETTING] ?? ''
      ).trim();
    } catch (err) {
      return this.failed(
        mbid,
        `settings unreadable (${reason(err)})`,
        false,
        [],
      );
    }
    if (apiKey === '') return { kind: 'none' };
    const secrets = [apiKey];

    const url = new URL(
      `${BASE_URL}/${encodeURIComponent(apiKey)}/artist-mb.php`,
    );
    url.searchParams.set('i', mbid);

    await this.slot();
    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: HTTP_METHOD.GET,
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      return this.failed(mbid, `unreachable (${reason(err)})`, false, secrets);
    }
    this.logger.debug(`TheAudioDB artist ${mbid}: ${res.status}`);
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      const keyRejected = res.status === 401 || res.status === 403;
      return this.failed(mbid, `HTTP ${res.status}`, keyRejected, secrets);
    }

    let body: TadbRawArtistLookup;
    try {
      body = (await res.json()) as TadbRawArtistLookup;
    } catch {
      return this.failed(mbid, 'unreadable body', false, secrets);
    }
    if (typeof body !== 'object' || body === null || !('artists' in body)) {
      return this.failed(mbid, 'unexpected body', false, secrets);
    }
    const entry = Array.isArray(body.artists) ? body.artists[0] : undefined;
    if (!entry) return { kind: 'none' };
    return foundOrNone(
      imageUrl(entry.strArtistLogo),
      imageUrl(entry.strArtistThumb),
    );
  }

  // Spec 133, NFR-1
  private failed(
    mbid: string,
    why: string,
    keyRejected: boolean,
    secrets: string[],
  ): ArtistImageOutcome {
    let text = `TheAudioDB artist ${mbid}: ${why}`;
    for (const secret of secrets) text = text.split(secret).join('<redacted>');
    return { kind: 'failed', reason: text, keyRejected };
  }

  // Spec 130, NFR-2
  private slot(): Promise<void> {
    const mine = this.turn.then(async () => {
      while (this.nextStartAt > Date.now()) {
        await this.sleep(this.nextStartAt - Date.now());
      }
      this.nextStartAt = Date.now() + MIN_START_INTERVAL_MS;
    });
    this.turn = mine;
    return mine;
  }
}
