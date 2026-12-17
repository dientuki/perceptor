import { Injectable, OnModuleInit } from '@nestjs/common';
import { posix } from 'node:path';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicLibraryPathsService } from '@/music-acquisition/music-library-paths.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { effectiveAlbumTitle } from './album-title';
import { ownedAlbumWhere } from './ownership';
import { ALBUM_GENRE_INCLUDE, toMusicAlbum } from './rows';
import { TrackArtistLinksService } from './track-artist-links.service';
import { isVariousArtistsArtist } from './various-artists-artist';
import { MusicAlbum } from './entities/music-album.entity';

type Outcome =
  | { kind: 'unchanged' }
  | { kind: 'stored'; itemIds: number[] }
  | { kind: 'moving'; retagId: number };

// Spec 154, REQ-4 REQ-7 REQ-12 NFR-3; Spec 171, REQ-6 REQ-7 REQ-9 REQ-13 REQ-14
@Injectable()
export class MusicCompilationService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly retags: MusicRetagService,
    private readonly trackArtists: TrackArtistLinksService,
    private readonly paths: MusicLibraryPathsService,
    private readonly convertQueue: MusicConvertQueueService,
  ) {}

  // Spec 171, REQ-10
  onModuleInit(): void {
    this.retags.onCompilationMoved((albumId) => this.trackArtists.link(albumId));
  }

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

    // Spec 171, REQ-6
    const before = await this.read(albumId);
    if (before.compilation !== compilation) {
      this.assertAllowed(before.artist, compilation);
    }
    const planned =
      before.compilation === compilation || before.libraryFolder === null
        ? null
        : await this.paths.movedFolder(albumId, compilation);
    if (
      planned !== null &&
      planned.to !== planned.from &&
      (await this.paths.targetTaken(planned.to, planned.from))
    ) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_RENAME_TARGET_EXISTS);
    }

    const outcome = await this.prisma.$transaction(
      async (tx): Promise<Outcome> => {
        await this.acquisition.lockAlbum(tx, albumId);
        const album = await tx.musicAlbum.findUniqueOrThrow({
          where: { id: albumId },
          select: { compilation: true, libraryFolder: true },
        });
        if (album.compilation === compilation) return { kind: 'unchanged' };
        this.assertAllowed(before.artist, compilation);

        const busy = await this.retags.busyReason(tx, albumId);
        if (busy !== null) throw i18nError.conflict(busy);

        // Spec 171, REQ-9
        if (album.libraryFolder === null) {
          await tx.musicAlbum.update({
            where: { id: albumId },
            data: { compilation },
          });
          return { kind: 'stored', itemIds: [] };
        }
        if (
          planned === null ||
          posix.normalize(album.libraryFolder) !== planned.from
        ) {
          throw i18nError.conflict(ERROR_KEYS.MUSIC_RETAG_BUSY);
        }

        const facts = {
          kind: 'COMPILATION' as const,
          toCompilation: compilation,
          fromTitle: effectiveAlbumTitle(before),
          toTitle: effectiveAlbumTitle(before),
          fromFolder: planned.from,
          toFolder: planned.to,
        };
        // Spec 171, REQ-13
        if (planned.to === planned.from) {
          const created = await this.retags.createRetag(tx, albumId, {
            requestedById: userId,
            coverOnly: false,
            coverReworkId: null,
            rename: { ...facts, outcome: 'UNCHANGED' },
          });
          if ('busy' in created) throw i18nError.conflict(created.busy);
          await tx.musicAlbum.update({
            where: { id: albumId },
            data: { compilation },
          });
          return { kind: 'stored', itemIds: created.itemIds };
        }
        const started = await this.retags.startRename(
          tx,
          albumId,
          userId,
          facts,
        );
        if ('busy' in started) throw i18nError.conflict(started.busy);
        return { kind: 'moving', retagId: started.retagId };
      },
    );

    if (outcome.kind === 'moving') {
      await this.convertQueue.enqueueAlbumRename(outcome.retagId);
    } else if (outcome.kind === 'stored') {
      for (const id of outcome.itemIds) await this.retags.enqueue(id);
      // Spec 154, REQ-12
      if (compilation) await this.trackArtists.link(albumId);
    }

    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }

  // Spec 171, REQ-14
  private assertAllowed(
    artist: Parameters<typeof isVariousArtistsArtist>[0],
    compilation: boolean,
  ): void {
    if (compilation === false && isVariousArtistsArtist(artist)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_COMPILATION_LOCKED);
    }
  }

  private read(albumId: number) {
    return this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: albumId },
      select: {
        compilation: true,
        libraryFolder: true,
        title: true,
        titleOverride: true,
        artist: {
          select: {
            name: true,
            mbid: true,
            source: true,
            catalogLinks: { select: { source: true, sourceId: true } },
          },
        },
      },
    });
  }
}
