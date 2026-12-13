import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicRegistrationService } from './music-registration.service';
import { followedOrOwnedAlbumWhere, heldArtistWhere } from './ownership';
import {
  daysBefore,
  isNewRelease,
  NEW_RELEASE_LOOKBACK_DAYS,
  releaseSortKey,
  utcToday,
} from './release-date';
import { ALBUM_GENRE_INCLUDE, toMusicAlbum } from './rows';
import { MusicAlbum } from './entities/music-album.entity';

// Spec 155, REQ-1 REQ-2 REQ-3 NFR-1
@Injectable()
export class MusicNewReleasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registration: MusicRegistrationService,
  ) {}

  async list(userId: string): Promise<MusicAlbum[]> {
    const today = utcToday(new Date());
    const earliestYear = daysBefore(today, NEW_RELEASE_LOOKBACK_DAYS).slice(
      0,
      4,
    );
    const rows = await this.prisma.musicAlbum.findMany({
      where: {
        ...followedOrOwnedAlbumWhere(userId),
        firstReleaseDate: { gte: earliestYear },
      },
      include: ALBUM_GENRE_INCLUDE,
    });
    return rows
      .filter((row) => isNewRelease(row.firstReleaseDate, today))
      .sort(
        (a, b) =>
          releaseSortKey(a.firstReleaseDate!).localeCompare(
            releaseSortKey(b.firstReleaseDate!),
          ) || a.id - b.id,
      )
      .map(toMusicAlbum);
  }

  async setAutoAcquire(
    albumId: number,
    userId: string,
    enabled: boolean,
  ): Promise<MusicAlbum> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      include: ALBUM_GENRE_INCLUDE,
    });
    if (!album) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);

    if (!enabled) {
      await this.prisma.userMusicAlbum.updateMany({
        where: { userId, albumId },
        data: { autoAcquire: false, autoAcquireAt: null },
      });
      return toMusicAlbum(album);
    }

    const holdsArtist = await this.prisma.musicArtist.count({
      where: { id: album.artistId, ...heldArtistWhere(userId) },
    });
    if (holdsArtist === 0)
      throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    if (!(await this.isNewReleaseFor(album, userId))) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_NOT_NEW_RELEASE);
    }

    await this.registration.linkOwners(albumId, [userId]);
    await this.prisma.userMusicAlbum.updateMany({
      where: { userId, albumId, autoAcquire: false },
      data: { autoAcquire: true, autoAcquireAt: new Date() },
    });
    return toMusicAlbum(album);
  }

  async isNewReleaseFor(
    album: { id: number; firstReleaseDate: string | null },
    userId: string,
  ): Promise<boolean> {
    if (!isNewRelease(album.firstReleaseDate, utcToday(new Date())))
      return false;
    const reachable = await this.prisma.musicAlbum.count({
      where: { id: album.id, ...followedOrOwnedAlbumWhere(userId) },
    });
    return reachable > 0;
  }

  async autoAcquireOf(albumId: number, userId: string): Promise<boolean> {
    const ticked = await this.prisma.userMusicAlbum.count({
      where: { albumId, userId, autoAcquire: true },
    });
    return ticked > 0;
  }
}
