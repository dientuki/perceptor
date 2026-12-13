import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { normalizeQuery } from '@/indexer/indexer.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicSearchResults } from './entities/music-search-results.entity';
import {
  CatalogSearchResult,
  CatalogSourcesService,
} from './catalog/catalog-sources.service';
import {
  mergeAlbums,
  mergeArtists,
  referenceKey,
  SourceSearchRows,
} from './catalog/merge-search';
import { ArtistImagesService, catalogImagesKey } from './artist-images.service';

const MUSIC_SEARCH_TTL_SECONDS = 60 * 10;
const CATALOG_IMAGE_ROWS = 10;
// Spec 140, NFR-2
export const SOURCE_TIMEOUT_MS = 8_000;

type ImagePair = { logoUrl: string | null; thumbUrl: string | null };

function parseImagePair(raw: string | null): ImagePair | undefined {
  if (raw === null) return undefined;
  try {
    const value = JSON.parse(raw) as Partial<ImagePair> | null;
    const ok = (field: unknown) => field === null || typeof field === 'string';
    if (
      !value ||
      typeof value !== 'object' ||
      !ok(value.logoUrl) ||
      !ok(value.thumbUrl)
    )
      return undefined;
    return { logoUrl: value.logoUrl ?? null, thumbUrl: value.thumbUrl ?? null };
  } catch {
    return undefined;
  }
}

// Spec 140, REQ-4
export function musicSearchCacheKey(
  source: MusicCatalogSource,
  query: string,
): string {
  return `music:search:v2:${source}:${normalizeQuery(query)}`;
}

function bySource(rows: { source: MusicCatalogSource; sourceId: string }[]) {
  const ids = new Map<MusicCatalogSource, string[]>();
  for (const row of rows)
    ids.set(row.source, [...(ids.get(row.source) ?? []), row.sourceId]);
  return [...ids].map(([source, sourceIds]) => ({
    source,
    sourceId: { in: sourceIds },
  }));
}

// Spec 125, REQ-4 NFR-2
@Injectable()
export class MusicSearchService {
  private readonly logger = new Logger(MusicSearchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly catalog: CatalogSourcesService,
    private readonly images: ArtistImagesService,
  ) {}

  async search(query: string, userId: string): Promise<MusicSearchResults> {
    if (!query.trim())
      return { artists: [], albums: [], unavailableSources: [] };

    // Spec 140, REQ-4 REQ-6
    const sources = await this.catalog.enabledSources();
    const answers = await Promise.all(
      sources.map((source) => this.searchSource(source, query)),
    );
    const rows = answers.filter(
      (answer): answer is SourceSearchRows => answer !== null,
    );
    if (rows.length === 0) {
      throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE);
    }

    const [artists, albums] = await Promise.all([
      this.artistResults(rows, userId),
      this.albumResults(rows, userId),
    ]);
    return {
      artists,
      albums,
      unavailableSources: sources.filter((_, index) => answers[index] === null),
    };
  }

  private async searchSource(
    source: MusicCatalogSource,
    query: string,
  ): Promise<SourceSearchRows | null> {
    const key = musicSearchCacheKey(source, query);
    const cached = await this.readCache(key);
    if (cached) return { source, ...cached };

    try {
      const found = await this.withTimeout(this.catalog.search(source, query));
      // Spec 140, REQ-7
      const result: CatalogSearchResult =
        source === MusicCatalogSource.MUSICBRAINZ
          ? {
              ...found,
              albums: found.albums.filter((album) => album.artistMbid !== null),
            }
          : found;
      await this.writeCache(key, result);
      return { source, ...result };
    } catch (err) {
      this.logger.warn(
        `Music search: ${source} unavailable: ${(err as Error).message}`,
      );
      return null;
    }
  }

  // Spec 140, NFR-2
  private async withTimeout<T>(fetching: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no answer within ${SOURCE_TIMEOUT_MS} ms`)),
        SOURCE_TIMEOUT_MS,
      );
    });
    try {
      return await Promise.race([fetching, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async artistResults(rows: SourceSearchRows[], userId: string) {
    const links = await this.registeredArtistLinks(
      rows.flatMap((row) => row.artists),
      userId,
    );
    const registeredBy = new Map(
      links.map((link) => [referenceKey(link), link.artist]),
    );
    const merged = mergeArtists(rows, links).map((row) => ({
      ...row,
      registered: row.members
        .map((member) => registeredBy.get(referenceKey(member)))
        .find((artist) => artist !== undefined),
    }));
    const cached = await this.catalogImages(
      merged
        .slice(0, CATALOG_IMAGE_ROWS)
        .flatMap((row) =>
          !row.registered && row.primary.mbid ? [row.primary.mbid] : [],
        ),
    );

    return merged.map(({ primary, alsoIn, registered }) => {
      const images = registered
        ? {
            logoUrl: registered.logoUrl || null,
            thumbUrl: registered.thumbUrl || null,
          }
        : ((primary.mbid ? cached.get(primary.mbid) : undefined) ?? {
            logoUrl: null,
            thumbUrl: null,
          });
      return {
        mbid: primary.mbid,
        source: primary.source,
        sourceId: primary.sourceId,
        sourceUrl: primary.sourceUrl,
        alsoIn,
        name: primary.name,
        disambiguation: primary.disambiguation,
        artistType: primary.artistType,
        country: primary.country,
        ...images,
        artistId: registered?.id ?? null,
        inLibrary: (registered?.albums.length ?? 0) > 0,
      };
    });
  }

  private async albumResults(rows: SourceSearchRows[], userId: string) {
    const registered = await this.registeredAlbums(
      rows.flatMap((row) => row.albums),
      userId,
    );
    // Spec 142, REQ-6
    const registeredBy = new Map(
      registered.flatMap((row) =>
        [row, ...(row.editions ?? [])].map(
          (reference) => [referenceKey(reference), row] as const,
        ),
      ),
    );

    return mergeAlbums(rows).map(({ primary, members, alsoIn }) => {
      const found = members
        .map((member) => registeredBy.get(referenceKey(member)))
        .find((album) => album !== undefined);
      return {
        mbid: primary.mbid,
        source: primary.source,
        sourceId: primary.sourceId,
        sourceUrl: primary.sourceUrl,
        alsoIn,
        title: primary.title,
        artistName: primary.artistName,
        artistMbid: primary.artistMbid,
        artistSourceId: primary.artistSourceId,
        primaryType: primary.primaryType,
        secondaryTypes: primary.secondaryTypes,
        year: primary.year,
        coverUrl: primary.coverUrl,
        albumId: found?.id ?? null,
        inLibrary: (found?.users.length ?? 0) > 0,
      };
    });
  }

  private async registeredArtistLinks(
    rows: { source: MusicCatalogSource; sourceId: string }[],
    userId: string,
  ) {
    if (!rows.length) return [];
    return this.prisma.musicArtistCatalogLink.findMany({
      where: { OR: bySource(rows) },
      select: {
        artistId: true,
        source: true,
        sourceId: true,
        artist: {
          select: {
            id: true,
            logoUrl: true,
            thumbUrl: true,
            albums: {
              where: { users: { some: { userId } } },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });
  }

  // Spec 130, REQ-14 REQ-15 NFR-1
  private async catalogImages(
    mbids: string[],
  ): Promise<Map<string, ImagePair>> {
    const found = new Map<string, ImagePair>();
    if (!mbids.length) return found;
    let raws: (string | null)[];
    try {
      raws = await this.redis.mget(...mbids.map(catalogImagesKey));
    } catch (err) {
      this.logger.error('Error reading artist image cache', err as Error);
      return found;
    }
    mbids.forEach((mbid, i) => {
      const pair = parseImagePair(raws[i] ?? null);
      if (pair) found.set(mbid, pair);
      else void this.images.lookupCatalog(mbid).catch(() => undefined);
    });
    return found;
  }

  private async registeredAlbums(
    rows: { source: MusicCatalogSource; sourceId: string }[],
    userId: string,
  ) {
    if (!rows.length) return [];
    const references = bySource(rows);
    return this.prisma.musicAlbum.findMany({
      where: {
        OR: [
          ...references,
          ...references.map((some) => ({ editions: { some } })),
        ],
      },
      select: {
        id: true,
        source: true,
        sourceId: true,
        editions: { select: { source: true, sourceId: true } },
        users: { where: { userId }, select: { userId: true } },
      },
    });
  }

  private async readCache(
    key: string,
  ): Promise<CatalogSearchResult | undefined> {
    try {
      const raw = await this.redis.get(key);
      if (raw === null) return undefined;
      return JSON.parse(raw) as CatalogSearchResult;
    } catch (err) {
      this.logger.error(
        `Error reading music search cache (${key})`,
        err as Error,
      );
      return undefined;
    }
  }

  private async writeCache(
    key: string,
    rows: CatalogSearchResult,
  ): Promise<void> {
    try {
      await this.redis.set(
        key,
        JSON.stringify(rows),
        'EX',
        MUSIC_SEARCH_TTL_SECONDS,
      );
    } catch (err) {
      this.logger.error(
        `Error writing music search cache (${key})`,
        err as Error,
      );
    }
  }
}
