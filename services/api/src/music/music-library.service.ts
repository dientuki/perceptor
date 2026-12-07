import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbReleaseDetail } from '@/clients/musicbrainz/types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { clampPage, clampPageSize, totalPages } from '@/media/library-page';
import { TitleRemoval } from '@/media/entities/title-removal.entity';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import {
  MUSIC_TRACK_FILE_SELECT,
  MusicTrackFileFacts,
  musicTrackFileFacts,
} from '@/music-acquisition/music-download.projection';
import { MusicRegistrationService } from './music-registration.service';
import { CATALOG_SOURCE_PRIORITY } from './catalog/types';
import { MusicCatalogLink } from './entities/music-catalog-link.entity';
import {
  startedAlbumWhere,
  heldArtistWhere,
  ownedAlbumWhere,
} from './ownership';
import { markRemovedForCaller } from './playlist-removal-marks';
import {
  GENRE_INCLUDE,
  toMusicAlbum,
  toMusicArtist,
  toMusicTrack,
  trackData,
} from './rows';
import { MusicLibraryView } from './entities/music-library-view.enum';
import { MusicAlbumSort } from './entities/music-album-sort.enum';
import { MusicLibraryPage } from './entities/music-library-page.entity';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';
import { MusicEdition } from './entities/music-edition.entity';

const ALBUM_ORDER: Record<
  MusicAlbumSort,
  Prisma.MusicAlbumOrderByWithRelationInput[]
> = {
  [MusicAlbumSort.ARTIST]: [
    { artist: { sortName: 'asc' } },
    { firstReleaseDate: 'asc' },
    { title: 'asc' },
    { id: 'asc' },
  ],
  [MusicAlbumSort.TITLE]: [{ title: 'asc' }, { id: 'asc' }],
  [MusicAlbumSort.YEAR]: [
    { firstReleaseDate: 'desc' },
    { title: 'asc' },
    { id: 'asc' },
  ],
};

function notAvailable() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
}

interface PageSlice {
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  skip: number;
}

function slice(totalCount: number, page: number, pageSize: number): PageSlice {
  const size = clampPageSize(pageSize);
  const pages = totalPages(totalCount, size);
  const current = clampPage(page, pages);
  return {
    totalCount,
    page: current,
    pageSize: size,
    totalPages: pages,
    skip: (current - 1) * size,
  };
}

// Spec 125, REQ-8 REQ-12 REQ-13 REQ-14 REQ-15 REQ-16
@Injectable()
export class MusicLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
    private readonly acquisition: MusicAcquisitionService,
  ) {}

  async page(
    userId: string,
    view: MusicLibraryView,
    sort: MusicAlbumSort,
    genre: string | null | undefined,
    page: number,
    pageSize: number,
  ): Promise<MusicLibraryPage> {
    const empty = { view, artists: [], albums: [], genres: [] };

    if (view === MusicLibraryView.ARTISTS) {
      const where: Prisma.MusicArtistWhereInput = {
        albums: { some: startedAlbumWhere(userId) },
      };
      const s = slice(
        await this.prisma.musicArtist.count({ where }),
        page,
        pageSize,
      );
      const rows = await this.prisma.musicArtist.findMany({
        where,
        include: GENRE_INCLUDE,
        orderBy: [{ sortName: 'asc' }, { id: 'asc' }],
        skip: s.skip,
        take: s.pageSize,
      });
      return { ...empty, ...this.counts(s), artists: rows.map(toMusicArtist) };
    }

    if (view === MusicLibraryView.GENRES) {
      const where: Prisma.MusicGenreWhereInput = {
        albums: { some: { album: startedAlbumWhere(userId) } },
      };
      const s = slice(
        await this.prisma.musicGenre.count({ where }),
        page,
        pageSize,
      );
      const rows = await this.prisma.musicGenre.findMany({
        where,
        select: {
          name: true,
          _count: {
            select: {
              albums: { where: { album: startedAlbumWhere(userId) } },
            },
          },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: s.skip,
        take: s.pageSize,
      });
      return {
        ...empty,
        ...this.counts(s),
        genres: rows.map((row) => ({
          name: row.name,
          albumCount: row._count.albums,
        })),
      };
    }

    const genreName = genre?.trim();
    const where: Prisma.MusicAlbumWhereInput = {
      ...startedAlbumWhere(userId),
      ...(genreName
        ? { genres: { some: { genre: { name: genreName } } } }
        : {}),
    };
    const s = slice(
      await this.prisma.musicAlbum.count({ where }),
      page,
      pageSize,
    );
    const rows = await this.prisma.musicAlbum.findMany({
      where,
      include: GENRE_INCLUDE,
      orderBy: ALBUM_ORDER[sort] ?? ALBUM_ORDER[MusicAlbumSort.ARTIST],
      skip: s.skip,
      take: s.pageSize,
    });
    return { ...empty, ...this.counts(s), albums: rows.map(toMusicAlbum) };
  }

  async findArtist(id: number, userId: string): Promise<MusicArtist | null> {
    const row = await this.prisma.musicArtist.findFirst({
      where: { id, ...heldArtistWhere(userId) },
      include: GENRE_INCLUDE,
    });
    if (!row) return null;
    await this.registration.resumeIfPending(row);
    return toMusicArtist(row);
  }

  // Spec 140, REQ-9
  async catalogLinksOf(artistId: number): Promise<MusicCatalogLink[]> {
    const links = await this.prisma.musicArtistCatalogLink.findMany({
      where: { artistId },
      select: { source: true, sourceId: true, sourceUrl: true, linkedBy: true },
    });
    return links.sort(
      (a, b) => CATALOG_SOURCE_PRIORITY.indexOf(a.source) - CATALOG_SOURCE_PRIORITY.indexOf(b.source),
    );
  }

  async findAlbum(id: number, userId: string): Promise<MusicAlbum | null> {
    const row = await this.prisma.musicAlbum.findFirst({
      where: { id, ...ownedAlbumWhere(userId) },
      include: GENRE_INCLUDE,
    });
    return row ? toMusicAlbum(row) : null;
  }

  async editions(albumId: number, userId: string): Promise<MusicEdition[]> {
    const album = await this.ownedAlbum(albumId, userId);
    // Spec 140, REQ-8
    if (album.mbid === null) throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED);
    const editions = await this.musicBrainz.editionsOfReleaseGroup(album.mbid);
    return editions.map((edition) => ({
      mbid: edition.mbid,
      title: edition.title,
      date: edition.date,
      country: edition.country,
      format: edition.format,
      trackCount: edition.trackCount,
      disambiguation: edition.disambiguation,
      selected: edition.mbid === album.editionMbid,
    }));
  }

  // Spec 125, REQ-8
  async setEdition(
    albumId: number,
    editionMbid: string,
    userId: string,
  ): Promise<MusicAlbum> {
    const album = await this.ownedAlbum(albumId, userId);
    // Spec 140, REQ-8
    if (album.mbid === null) throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED);

    let detail: MbReleaseDetail;
    try {
      detail = await this.musicBrainz.release(editionMbid);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM);
      }
      throw error;
    }
    if (detail.releaseGroupMbid !== album.mbid) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM);
    }
    if (detail.mbid !== album.editionMbid)
      await this.switchEdition(albumId, detail);
    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        include: GENRE_INCLUDE,
      }),
    );
  }

  // Spec 126, REQ-9
  private async switchEdition(
    albumId: number,
    detail: MbReleaseDetail,
  ): Promise<void> {
    await this.acquisition.unwindForAlbums([albumId]);

    await this.prisma.$transaction(async (tx) => {
      // Spec 126, REQ-9
      await this.acquisition.lockEdition(tx, albumId);
      await tx.musicTrack.deleteMany({ where: { albumId } });
      await tx.musicTrack.createMany({
        data: trackData(detail.tracks).map((track) => ({ ...track, albumId })),
        skipDuplicates: true,
      });
      await tx.musicAlbum.update({
        where: { id: albumId },
        // Spec 131, REQ-10
        data: {
          editionMbid: detail.mbid,
          barcode: detail.barcode,
          tracksSyncedAt: new Date(),
          torrentFallbackAt: null,
          // Spec 139, NFR-3
          disambiguationBackfilledAt: new Date(),
        },
      });
    });
  }

  // Spec 125, REQ-16
  async removeAlbum(id: number, userId: string): Promise<TitleRemoval> {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id, ...ownedAlbumWhere(userId) },
      select: { id: true, artistId: true },
    });
    if (!album) throw notAvailable();

    // Spec 126, REQ-10
    const otherOwner = await this.prisma.userMusicAlbum.findFirst({
      where: { albumId: id, userId: { not: userId } },
      select: { userId: true },
    });
    if (!otherOwner) await this.acquisition.unwindForAlbums([id]);

    return this.prisma.$transaction(async (tx) => {
      // Spec 129, REQ-10b
      await markRemovedForCaller(tx, userId, [id]);
      await tx.userMusicAlbum.delete({
        where: { userId_albumId: { userId, albumId: id } },
      });
      const stillHolds = await tx.userMusicAlbum.count({
        where: { userId, album: { artistId: album.artistId } },
      });
      if (stillHolds === 0) {
        await tx.userMusicArtist.deleteMany({
          where: { userId, artistId: album.artistId },
        });
      }

      const remainingOwners = await tx.userMusicAlbum.count({
        where: { albumId: id },
      });
      if (remainingOwners > 0) return { deleted: false, remainingOwners };

      await tx.musicAlbum.delete({ where: { id } });
      const artistHolders = await this.holdersOf(tx, album.artistId);
      if (artistHolders === 0)
        await tx.musicArtist.delete({ where: { id: album.artistId } });
      return { deleted: true, remainingOwners: 0 };
    });
  }

  // Spec 125, REQ-16
  async removeArtist(id: number, userId: string): Promise<TitleRemoval> {
    const artist = await this.prisma.musicArtist.findFirst({
      where: { id, ...heldArtistWhere(userId) },
      select: { id: true },
    });
    if (!artist) throw notAvailable();

    // Spec 126, REQ-10
    const doomed = await this.prisma.musicAlbum.findMany({
      where: { artistId: id, users: { none: { userId: { not: userId } } } },
      select: { id: true },
    });
    await this.acquisition.unwindForAlbums(doomed.map((album) => album.id));

    return this.prisma.$transaction(async (tx) => {
      // Spec 129, REQ-10b
      const held = await tx.musicAlbum.findMany({
        where: { artistId: id, ...ownedAlbumWhere(userId) },
        select: { id: true },
      });
      await markRemovedForCaller(
        tx,
        userId,
        held.map((album) => album.id),
      );
      await tx.userMusicAlbum.deleteMany({
        where: { userId, album: { artistId: id } },
      });
      await tx.userMusicArtist.deleteMany({ where: { userId, artistId: id } });

      const remainingOwners = await this.holdersOf(tx, id);
      if (remainingOwners === 0) {
        await tx.musicArtist.delete({ where: { id } });
        return { deleted: true, remainingOwners: 0 };
      }
      await tx.musicAlbum.deleteMany({
        where: { artistId: id, users: { none: {} } },
      });
      return { deleted: false, remainingOwners };
    });
  }

  async artistOf(artistId: number): Promise<MusicArtist> {
    return toMusicArtist(
      await this.prisma.musicArtist.findUniqueOrThrow({
        where: { id: artistId },
        include: GENRE_INCLUDE,
      }),
    );
  }

  async albumsOf(artistId: number): Promise<MusicAlbum[]> {
    const rows = await this.prisma.musicAlbum.findMany({
      where: { artistId },
      include: GENRE_INCLUDE,
      orderBy: [{ firstReleaseDate: 'desc' }, { title: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toMusicAlbum);
  }

  async tracksOf(albumId: number): Promise<MusicTrack[]> {
    const rows = await this.prisma.musicTrack.findMany({
      where: { albumId },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
      include: { downloads: { select: MUSIC_TRACK_FILE_SELECT } },
    });
    return rows.map(({ downloads, ...row }) => ({
      ...toMusicTrack(row),
      ...musicTrackFileFacts(downloads),
    }));
  }

  // Spec 127, REQ-9
  async isAdmin(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isAdmin: true },
    });
    return user?.isAdmin === true;
  }

  // Spec 126, REQ-5 REQ-6
  async trackFileFacts(trackId: number): Promise<MusicTrackFileFacts> {
    const downloads = await this.prisma.musicTrackDownload.findMany({
      where: { trackId },
      select: MUSIC_TRACK_FILE_SELECT,
    });
    return musicTrackFileFacts(downloads);
  }

  // Spec 128, REQ-13
  async trackFilePath(trackId: number): Promise<string | null> {
    const row = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      select: { filePath: true },
    });
    return row?.filePath ?? null;
  }

  // Spec 126, REQ-1; Spec 128, REQ-13
  async downloadedTrackCount(albumId: number): Promise<number> {
    return this.prisma.musicTrack.count({
      where: { albumId, status: { in: ['DOWNLOADED', 'COMPLETED'] } },
    });
  }

  async isFollowed(artistId: number, userId: string): Promise<boolean> {
    const row = await this.prisma.userMusicArtist.findUnique({
      where: { userId_artistId: { userId, artistId } },
      select: { userId: true },
    });
    return row !== null;
  }

  async isDiscographyPending(artist: {
    id: number;
    discographySyncedAt: Date | null;
  }): Promise<boolean> {
    if (artist.discographySyncedAt !== null) return false;
    const follower = await this.prisma.userMusicArtist.findFirst({
      where: { artistId: artist.id },
      select: { userId: true },
    });
    return follower !== null;
  }

  // Spec 126, REQ-9
  async otherAlbumOwners(albumId: number, userId: string): Promise<number> {
    return this.prisma.userMusicAlbum.count({
      where: { albumId, userId: { not: userId } },
    });
  }

  async isAlbumInLibrary(albumId: number, userId: string): Promise<boolean> {
    const row = await this.prisma.userMusicAlbum.findUnique({
      where: { userId_albumId: { userId, albumId } },
      select: { userId: true },
    });
    return row !== null;
  }

  private counts(s: PageSlice) {
    return {
      totalCount: s.totalCount,
      page: s.page,
      pageSize: s.pageSize,
      totalPages: s.totalPages,
    };
  }

  private async ownedAlbum(albumId: number, userId: string) {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true, mbid: true, editionMbid: true },
    });
    if (!album) throw notAvailable();
    return album;
  }

  private async holdersOf(
    tx: Prisma.TransactionClient,
    artistId: number,
  ): Promise<number> {
    const owners = await tx.userMusicAlbum.findMany({
      where: { album: { artistId } },
      select: { userId: true },
      distinct: ['userId'],
    });
    const followers = await tx.userMusicArtist.findMany({
      where: { artistId },
      select: { userId: true },
    });
    return new Set([...owners, ...followers].map((row) => row.userId)).size;
  }
}
