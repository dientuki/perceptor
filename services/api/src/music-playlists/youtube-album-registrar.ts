import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import { DEFAULT_STOREFRONT } from '@/music/catalog/types';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import {
  AlbumLinkQuery,
  findOnApple,
  findOnMusicBrainz,
  findRegistered,
} from './album-link-match';
import { YoutubePlaylistEntryInput } from './entities/youtube-playlist-read.entity';

export interface YoutubeAlbumReport {
  albumTitle: string;
  albumArtist: string;
  entries: YoutubePlaylistEntryInput[];
}

// Spec 161, REQ-6 REQ-11
@Injectable()
export class YoutubeAlbumRegistrar {
  private readonly logger = new Logger(YoutubeAlbumRegistrar.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogSourcesService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
    private readonly acquisition: MusicAcquisitionService,
  ) {}

  // Registers or reuses the album, owns it for the user and pins each track's video; null when no
  // catalog album qualifies. Acquires nothing.
  async register(
    report: YoutubeAlbumReport,
    userId: string,
  ): Promise<number | null> {
    const entries = [...report.entries].sort((a, b) => a.position - b.position);
    const query: AlbumLinkQuery = {
      name: report.albumTitle,
      artistLine: report.albumArtist,
      durations: entries.map((entry) => entry.durationMs ?? null),
    };
    const albumId = await this.registerOrReuse(query, userId);
    if (albumId === null) return null;
    await this.pin(albumId, entries);
    return albumId;
  }

  private async registerOrReuse(
    query: AlbumLinkQuery,
    userId: string,
  ): Promise<number | null> {
    if (query.name.trim() === '' || query.durations.length === 0) return null;

    const registeredId = await findRegistered(this.prisma, query);
    if (registeredId !== null) {
      await this.registration.linkOwners(registeredId, [userId]);
      return registeredId;
    }
    const apple = await findOnApple(this.catalog, this.logger, query);
    if (apple) {
      const album = await this.registration.registerAppleCollection(
        apple.sourceId,
        DEFAULT_STOREFRONT,
        userId,
      );
      return album.id;
    }
    const musicBrainz = await findOnMusicBrainz(
      this.musicBrainz,
      this.logger,
      query,
    );
    if (musicBrainz) {
      const album = await this.registration.addAlbum(
        musicBrainz.release.releaseGroupMbid,
        userId,
      );
      return album.id;
    }
    return null;
  }

  // An unavailable entry (empty video id) pins nothing but still holds its position.
  private async pin(
    albumId: number,
    entries: YoutubePlaylistEntryInput[],
  ): Promise<void> {
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId },
      select: { id: true },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
    });
    for (
      let index = 0;
      index < Math.min(entries.length, tracks.length);
      index++
    ) {
      const entry = entries[index];
      if (entry.videoId === '') continue;
      await this.acquisition.pinPlaylistVideo(
        tracks[index].id,
        entry.videoId,
        entry.durationMs ?? null,
        'album',
      );
    }
  }
}
