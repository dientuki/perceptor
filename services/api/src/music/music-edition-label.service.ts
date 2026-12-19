import { Injectable, Logger } from '@nestjs/common';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { RedisService } from '@/redis/redis.service';
import { editionLabel, EditionLabelSource } from './edition-label';
import { isCatalogNotFound } from './music-catalog-link.service';

const CACHE_SECONDS = 30 * 24 * 60 * 60;
const NOT_FOUND_CACHE_SECONDS = 7 * 24 * 60 * 60;

export function editionCacheKey(mbid: string): string {
  return `music:edition-label:${mbid}`;
}

// Spec 148, REQ-11 NFR-5
@Injectable()
export class MusicEditionLabelService {
  private readonly logger = new Logger(MusicEditionLabelService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly musicBrainz: MusicBrainzClient,
  ) {}

  async labelOf(
    editionMbid: string,
    albumTitle: string,
  ): Promise<string | null> {
    try {
      const edition = await this.edition(editionMbid);
      return edition === null ? null : editionLabel(edition, albumTitle);
    } catch (error) {
      this.logger.warn(
        `Edition ${editionMbid}: label not read: ${(error as Error).message}`,
      );
      return null;
    }
  }

  private async edition(mbid: string): Promise<EditionLabelSource | null> {
    const key = editionCacheKey(mbid);
    const cached = await this.redis.get(key);
    if (cached !== null) return JSON.parse(cached) as EditionLabelSource | null;
    try {
      const { title, disambiguation, format, country } =
        await this.musicBrainz.edition(mbid);
      const edition = { title, disambiguation, format, country };
      await this.redis.set(key, JSON.stringify(edition), 'EX', CACHE_SECONDS);
      return edition;
    } catch (error) {
      if (!isCatalogNotFound(error)) throw error;
      await this.redis.set(key, 'null', 'EX', NOT_FOUND_CACHE_SECONDS);
      return null;
    }
  }
}
