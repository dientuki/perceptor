import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbArtist, MbReleaseGroup } from '@/clients/musicbrainz/types';
import { normalizeQuery } from '@/indexer/indexer.service';
import { MusicSearchResults } from './entities/music-search-results.entity';
import { MusicArtistSearchResult } from './entities/music-artist-search-result.entity';
import { MusicAlbumSearchResult } from './entities/music-album-search-result.entity';
import { coverUrl } from './cover';
import { ArtistImagesService, catalogImagesKey } from './artist-images.service';

const MUSIC_SEARCH_TTL_SECONDS = 60 * 10;
const CATALOG_IMAGE_ROWS = 10;

type ImagePair = { logoUrl: string | null; thumbUrl: string | null };

function parseImagePair(raw: string | null): ImagePair | undefined {
  if (raw === null) return undefined;
  try {
    const value = JSON.parse(raw) as Partial<ImagePair> | null;
    const ok = (field: unknown) => field === null || typeof field === 'string';
    if (!value || typeof value !== 'object' || !ok(value.logoUrl) || !ok(value.thumbUrl)) return undefined;
    return { logoUrl: value.logoUrl ?? null, thumbUrl: value.thumbUrl ?? null };
  } catch {
    return undefined;
  }
}

export type CachedArtistRow = Omit<MusicArtistSearchResult, 'artistId' | 'inLibrary' | 'logoUrl' | 'thumbUrl'>;
export type CachedAlbumRow = Omit<MusicAlbumSearchResult, 'albumId' | 'inLibrary'>;

export interface CachedMusicSearch {
  artists: CachedArtistRow[];
  albums: CachedAlbumRow[];
}

export function musicSearchCacheKey(query: string): string {
  return `music:search:${normalizeQuery(query)}`;
}

function toArtistRow(artist: MbArtist): CachedArtistRow {
  return {
    mbid: artist.mbid,
    name: artist.name,
    disambiguation: artist.disambiguation,
    artistType: artist.artistType,
    country: artist.country,
  };
}

function toAlbumRow(group: MbReleaseGroup & { artistMbid: string }): CachedAlbumRow {
  return {
    mbid: group.mbid,
    title: group.title,
    artistName: group.artistName,
    artistMbid: group.artistMbid,
    primaryType: group.primaryType,
    secondaryTypes: group.secondaryTypes,
    year: group.year,
    coverUrl: coverUrl(group.mbid),
  };
}

// Spec 125, REQ-4 NFR-2
@Injectable()
export class MusicSearchService {
  private readonly logger = new Logger(MusicSearchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly images: ArtistImagesService,
  ) {}

  async search(query: string, userId: string): Promise<MusicSearchResults> {
    if (!query.trim()) return { artists: [], albums: [] };

    const key = musicSearchCacheKey(query);
    let rows = await this.readCache(key);
    if (rows === undefined) {
      rows = await this.fetchCatalog(query);
      await this.writeCache(key, rows);
    }

    return this.enrich(rows, userId);
  }

  private async fetchCatalog(query: string): Promise<CachedMusicSearch> {
    const [artists, groups] = await Promise.all([
      this.musicBrainz.searchArtists(query),
      this.musicBrainz.searchReleaseGroups(query),
    ]);
    return {
      artists: artists.map(toArtistRow),
      albums: groups
        .filter((group): group is MbReleaseGroup & { artistMbid: string } => group.artistMbid !== null)
        .map(toAlbumRow),
    };
  }

  private async enrich(rows: CachedMusicSearch, userId: string): Promise<MusicSearchResults> {
    const [artists, albums] = await Promise.all([
      this.registeredArtists(rows.artists.map((row) => row.mbid), userId),
      this.registeredAlbums(rows.albums.map((row) => row.mbid), userId),
    ]);
    const artistByMbid = new Map(artists.map((row) => [row.mbid, row]));
    const cached = await this.catalogImages(
      rows.artists.slice(0, CATALOG_IMAGE_ROWS).filter((row) => !artistByMbid.has(row.mbid)).map((row) => row.mbid),
    );
    const albumByMbid = new Map(albums.map((row) => [row.mbid, row]));

    return {
      artists: rows.artists.map((row) => {
        const registered = artistByMbid.get(row.mbid);
        const images = registered
          ? { logoUrl: registered.logoUrl || null, thumbUrl: registered.thumbUrl || null }
          : (cached.get(row.mbid) ?? { logoUrl: null, thumbUrl: null });
        return {
          ...row,
          ...images,
          artistId: registered?.id ?? null,
          inLibrary: (registered?.albums.length ?? 0) > 0,
        };
      }),
      albums: rows.albums.map((row) => {
        const registered = albumByMbid.get(row.mbid);
        return {
          ...row,
          albumId: registered?.id ?? null,
          inLibrary: (registered?.users.length ?? 0) > 0,
        };
      }),
    };
  }

  private async registeredArtists(mbids: string[], userId: string) {
    if (!mbids.length) return [];
    return this.prisma.musicArtist.findMany({
      where: { mbid: { in: mbids } },
      select: {
        id: true,
        mbid: true,
        logoUrl: true,
        thumbUrl: true,
        albums: { where: { users: { some: { userId } } }, select: { id: true }, take: 1 },
      },
    });
  }

  // Spec 130, REQ-14 REQ-15 NFR-1
  private async catalogImages(mbids: string[]): Promise<Map<string, ImagePair>> {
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

  private async registeredAlbums(mbids: string[], userId: string) {
    if (!mbids.length) return [];
    return this.prisma.musicAlbum.findMany({
      where: { mbid: { in: mbids } },
      select: { id: true, mbid: true, users: { where: { userId }, select: { userId: true } } },
    });
  }

  private async readCache(key: string): Promise<CachedMusicSearch | undefined> {
    try {
      const raw = await this.redis.get(key);
      if (raw === null) return undefined;
      return JSON.parse(raw) as CachedMusicSearch;
    } catch (err) {
      this.logger.error(`Error reading music search cache (${key})`, err as Error);
      return undefined;
    }
  }

  private async writeCache(key: string, rows: CachedMusicSearch): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(rows), 'EX', MUSIC_SEARCH_TTL_SECONDS);
    } catch (err) {
      this.logger.error(`Error writing music search cache (${key})`, err as Error);
    }
  }
}
