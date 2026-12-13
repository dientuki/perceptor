import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { ownedAlbumWhere } from './ownership';
import { ALBUM_GENRE_INCLUDE, toMusicAlbum } from './rows';
import { TrackArtistLinksService } from './track-artist-links.service';
import { MusicAlbum } from './entities/music-album.entity';

// Spec 154, REQ-4 REQ-7 REQ-12 NFR-3
@Injectable()
export class MusicCompilationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly retags: MusicRetagService,
    private readonly trackArtists: TrackArtistLinksService,
  ) {}

  async set(
    albumId: number,
    compilation: boolean,
    userId: string,
  ): Promise<MusicAlbum> {
    await this.capabilities.assertMusicEnabled();
    const owned = Number.isInteger(albumId)
      ? await this.prisma.musicAlbum.findFirst({
          where: { id: albumId, ...ownedAlbumWhere(userId) },
          select: { id: true },
        })
      : null;
    if (!owned) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);

    const { changed, itemIds } = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      const album = await tx.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        select: { compilation: true },
      });
      if (album.compilation === compilation)
        return { changed: false, itemIds: [] };

      const busy = await this.retags.busyReason(tx, albumId);
      if (busy !== null) throw i18nError.conflict(busy);
      await tx.musicAlbum.update({
        where: { id: albumId },
        data: { compilation },
      });

      // Spec 154, REQ-7
      const filed = await tx.musicTrack.count({
        where: { albumId, filePath: { not: null }, fileAdopted: false },
      });
      if (filed === 0) return { changed: true, itemIds: [] };
      const created = await this.retags.createRetag(tx, albumId, {
        requestedById: userId,
        coverOnly: false,
        coverReworkId: null,
      });
      if ('busy' in created) throw i18nError.conflict(created.busy);
      return { changed: true, itemIds: created.itemIds };
    });

    for (const id of itemIds) await this.retags.enqueue(id);
    // Spec 154, REQ-12
    if (changed && compilation) await this.trackArtists.link(albumId);

    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }
}
