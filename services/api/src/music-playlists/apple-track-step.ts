import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import { DEFAULT_STOREFRONT } from '@/music/catalog/types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  baseTitle,
  PlaylistEntryQuery,
  primaryArtist,
} from './recording-match';
import { chooseAppleSong, matchAppleTrack } from './apple-track-match';

// Spec 142, REQ-12 NFR-3 AC-9 AC-11
@Injectable()
export class AppleTrackStep {
  private readonly logger = new Logger(AppleTrackStep.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogSourcesService,
    private readonly registration: MusicRegistrationService,
  ) {}

  async find(
    query: PlaylistEntryQuery,
    userId: string,
  ): Promise<{ trackId: number; albumId: number } | null> {
    if (!(await this.catalog.isEnabled(MusicCatalogSource.ITUNES))) return null;
    try {
      const song = chooseAppleSong(
        query,
        await this.catalog.searchSongs(
          `${primaryArtist(query.artistLine)} ${baseTitle(query.title)}`,
        ),
      );
      if (song === null) return null;
      const album = await this.registration.registerAppleCollection(
        song.collectionId,
        DEFAULT_STOREFRONT,
        userId,
        { selectCollection: true },
      );
      const tracks = await this.prisma.musicTrack.findMany({
        where: { albumId: album.id },
      });
      const track = matchAppleTrack(query, song, tracks);
      if (track === null)
        throw i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_TRACK_NOT_IN_ALBUM);
      return { trackId: track.id, albumId: album.id };
    } catch (error) {
      if (!(error instanceof CatalogSourceError)) throw error;
      this.logger.warn(
        `Apple Music not used for ${query.title}: ${error.reason}`,
      );
      return null;
    }
  }
}
