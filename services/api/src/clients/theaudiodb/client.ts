import { Injectable, Logger } from '@nestjs/common';
import { isAllowedArtistImageUrl } from '@/clients/artist-image-host';
import { ArtistImageOutcome, foundOrNone } from '@/clients/artist-image-outcome';
import { HTTP_METHOD } from '@/types/http';
import { TadbRawArtistLookup } from './types';

// https://www.theaudiodb.com/free_music_api
const BASE_URL = 'https://www.theaudiodb.com/api/v1/json';
// Spec 130, NFR-7
export const THEAUDIODB_FREE_KEY = '123';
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

// Spec 130, REQ-2 NFR-2 NFR-3 NFR-7
@Injectable()
export class TheAudioDbClient {
  private readonly logger = new Logger(TheAudioDbClient.name);
  private turn: Promise<void> = Promise.resolve();
  private nextStartAt = 0;

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async artist(mbid: string): Promise<ArtistImageOutcome> {
    const url = new URL(`${BASE_URL}/${THEAUDIODB_FREE_KEY}/artist-mb.php`);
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
      return this.failed(mbid, `unreachable (${reason(err)})`, false);
    }
    this.logger.debug(`TheAudioDB artist ${mbid}: ${res.status}`);
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      const keyRejected = res.status === 401 || res.status === 403;
      return this.failed(mbid, `HTTP ${res.status}`, keyRejected);
    }

    let body: TadbRawArtistLookup;
    try {
      body = (await res.json()) as TadbRawArtistLookup;
    } catch {
      return this.failed(mbid, 'unreadable body', false);
    }
    if (typeof body !== 'object' || body === null || !('artists' in body)) {
      return this.failed(mbid, 'unexpected body', false);
    }
    const entry = Array.isArray(body.artists) ? body.artists[0] : undefined;
    if (!entry) return { kind: 'none' };
    return foundOrNone(imageUrl(entry.strArtistLogo), imageUrl(entry.strArtistThumb));
  }

  private failed(mbid: string, why: string, keyRejected: boolean): ArtistImageOutcome {
    return { kind: 'failed', reason: `TheAudioDB artist ${mbid}: ${why}`, keyRejected };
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
