import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { ItunesClient } from '@/clients/itunes/client';
import { PrismaService } from '@/prisma/prisma.service';
import { storefrontOf } from '../music-registration.service';
import { normalizeBarcode } from './album-match';
import { matchAppleCover } from './apple-cover-match';
import { CatalogSourcesService } from './catalog-sources.service';
import { DEFAULT_STOREFRONT } from './types';

// Spec 174, REQ-4
export const NONE_FOUND_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;

// Spec 174, REQ-2 REQ-4
@Injectable()
export class AppleCoverService {
  private readonly logger = new Logger(AppleCoverService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly itunes: ItunesClient,
    private readonly sources: CatalogSourcesService,
  ) {}

  // Spec 174, REQ-2 REQ-3 REQ-4
  async resolve(
    albumId: number,
    now: Date = new Date(),
  ): Promise<string | null> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: {
        id: true,
        source: true,
        title: true,
        barcode: true,
        coverOriginalUrl: true,
        appleCoverUrl: true,
        appleCoverCheckedAt: true,
        artist: { select: { name: true, country: true } },
        editions: {
          where: { source: MusicCatalogSource.ITUNES },
          select: { sourceId: true, storefront: true },
        },
        aliases: {
          where: { source: MusicCatalogSource.ITUNES },
          select: { sourceId: true },
        },
        _count: { select: { tracks: true } },
      },
    });
    if (!album) return null;
    if (album.appleCoverUrl) return album.appleCoverUrl;
    if (!(await this.sources.isEnabled(MusicCatalogSource.ITUNES))) return null;
    if (
      album.appleCoverCheckedAt &&
      now.getTime() - album.appleCoverCheckedAt.getTime() <
        NONE_FOUND_RECHECK_MS
    ) {
      return null;
    }

    let found: string | null = null;
    try {
      found = await this.lookup(album);
    } catch (error) {
      if (!(
        error instanceof CatalogSourceError && error.reason === 'not_found'
      )) {
        this.logger.warn(
          `Apple cover lookup for album ${album.id} failed, nothing stored: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return null;
      }
    }
    await this.prisma.musicAlbum.update({
      where: { id: album.id },
      data: { appleCoverUrl: found, appleCoverCheckedAt: now },
    });
    return found;
  }

  private async lookup(album: {
    id: number;
    source: MusicCatalogSource;
    title: string;
    barcode: string | null;
    coverOriginalUrl: string | null;
    artist: { name: string; country: string | null };
    editions: { sourceId: string; storefront: string | null }[];
    aliases: { sourceId: string }[];
    _count: { tracks: number };
  }): Promise<string | null> {
    if (album.source === MusicCatalogSource.ITUNES && album.coverOriginalUrl) {
      return album.coverOriginalUrl;
    }

    const storefronts = [DEFAULT_STOREFRONT];
    const own = storefrontOf(album.artist.country);
    if (own && !storefronts.includes(own)) storefronts.push(own);

    const held = [
      ...album.editions.map((e) => ({
        id: e.sourceId,
        storefront: e.storefront ?? DEFAULT_STOREFRONT,
      })),
      ...album.aliases.map((a) => ({
        id: a.sourceId,
        storefront: DEFAULT_STOREFRONT,
      })),
    ];
    for (const { id, storefront } of held) {
      try {
        const detail = await this.itunes.album(id, 'background', storefront);
        if (detail.coverOriginalUrl) return detail.coverOriginalUrl;
      } catch (error) {
        if (!(
          error instanceof CatalogSourceError && error.reason === 'not_found'
        ))
          throw error;
      }
    }

    const barcode = normalizeBarcode(album.barcode);
    if (barcode !== null) {
      for (const storefront of storefronts) {
        const hits = await this.itunes.albumsByUpc(
          barcode,
          'background',
          storefront,
        );
        const withCover = hits.filter((hit) => hit.coverOriginalUrl);
        if (withCover.length === 1) return withCover[0].coverOriginalUrl;
      }
    }

    const query = `${album.artist.name} ${album.title}`;
    this.logger.log(`Apple cover search for album ${album.id}`);
    for (const storefront of storefronts) {
      const results = await this.itunes.searchAlbums(
        query,
        'background',
        storefront,
      );
      const match = matchAppleCover(
        {
          catalogTitle: album.title,
          artistName: album.artist.name,
          trackCount: album._count.tracks,
        },
        results.map((r) => ({
          title: r.title,
          artistName: r.artistName,
          trackCount: r.trackCount,
          coverOriginalUrl: r.coverOriginalUrl,
        })),
      );
      if (match) return match.coverOriginalUrl;
    }
    return null;
  }
}
