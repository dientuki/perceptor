import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { effectiveAlbumTitle, validHandTitle } from '@/music/album-title';
import { ownedAlbumWhere } from '@/music/ownership';
import { ALBUM_GENRE_INCLUDE, toMusicAlbum } from '@/music/rows';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicLibraryPathsService } from './music-library-paths.service';
import { MusicRetagService } from './music-retag.service';

type TitledAlbum = {
  id: number;
  title: string;
  titleOverride: string | null;
  libraryFolder: string | null;
};

// Spec 144, REQ-16 REQ-17 REQ-19 REQ-20 REQ-21
@Injectable()
export class MusicAlbumTitleService {
  private readonly logger = new Logger(MusicAlbumTitleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly paths: MusicLibraryPathsService,
    private readonly retags: MusicRetagService,
    private readonly convertQueue: MusicConvertQueueService,
  ) {}

  async set(
    albumId: number,
    title: string | null,
    userId: string,
  ): Promise<MusicAlbum> {
    await this.capabilities.assertMusicEnabled();
    let album = await this.owned(albumId, userId);
    const hand = title === null ? null : validHandTitle(title);

    const resolved = hand === null || hand === album.title ? null : hand;
    const target = resolved ?? album.title;
    const current = effectiveAlbumTitle(album);
    if (target === current) return this.view(albumId);

    if (album.libraryFolder === null) {
      const { count } = await this.prisma.musicAlbum.updateMany({
        where: { id: albumId, libraryFolder: null },
        data: { titleOverride: resolved },
      });
      if (count > 0) return this.view(albumId);
      album = await this.owned(albumId, userId);
    }
    const libraryFolder = album.libraryFolder!;

    const rename = await this.paths.renamedFolder(albumId, target);
    if (rename === null) {
      await this.retitleInPlace(
        album,
        libraryFolder,
        current,
        resolved,
        userId,
      );
      return this.view(albumId);
    }

    if (await this.paths.targetTaken(rename.to, rename.from)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_RENAME_TARGET_EXISTS);
    }
    const started = await this.prisma.$transaction((tx) =>
      this.retags.startRename(tx, albumId, userId, {
        kind: 'TITLE',
        fromTitle: current,
        toTitle: resolved,
        fromFolder: rename.from,
        toFolder: rename.to,
      }),
    );
    if ('busy' in started) throw i18nError.conflict(started.busy);

    if (!(await this.convertQueue.enqueueAlbumRename(started.retagId))) {
      this.logger.warn(
        `music album rename ${started.retagId}: not enqueued, the next worker boot retries it`,
      );
    }
    return this.view(albumId);
  }

  // Spec 144, REQ-19 REQ-21
  private async retitleInPlace(
    album: TitledAlbum,
    folder: string,
    current: string,
    resolved: string | null,
    userId: string,
  ): Promise<void> {
    const created = await this.prisma.$transaction(async (tx) => {
      const run = await this.retags.createRetag(tx, album.id, {
        requestedById: userId,
        coverOnly: false,
        coverReworkId: null,
        rename: {
          kind: 'TITLE',
          fromTitle: current,
          toTitle: resolved,
          fromFolder: folder,
          toFolder: folder,
          outcome: 'UNCHANGED',
        },
      });
      if ('busy' in run) return run;
      await tx.musicAlbum.update({
        where: { id: album.id },
        data: { titleOverride: resolved },
      });
      return run;
    });
    if ('busy' in created) throw i18nError.conflict(created.busy);
    for (const id of created.itemIds) await this.retags.enqueue(id);
  }

  private async owned(albumId: number, userId: string): Promise<TitledAlbum> {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: {
        id: true,
        title: true,
        titleOverride: true,
        libraryFolder: true,
      },
    });
    if (!album) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    return album;
  }

  private async view(albumId: number): Promise<MusicAlbum> {
    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }
}
