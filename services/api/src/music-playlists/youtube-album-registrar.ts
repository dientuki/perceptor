import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import { CatalogAlbumDetail, DEFAULT_STOREFRONT } from '@/music/catalog/types';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { preferredOfOneGroup } from '@/music/catalog/musicbrainz-release-match';
import {
  editionsWithTrackCount,
  preferredReleases,
} from '@/music/musicbrainz-releases';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import {
  AlbumLinkQuery,
  findOnApple,
  findOnMusicBrainz,
  findRegistered,
} from './album-link-match';
import {
  betterFit,
  countCouldFit,
  fitOfList,
  ListFit,
  pairListWithTracks,
  searchTermsOfList,
} from './youtube-list-as-album';
import { YoutubePlaylistEntryInput } from './entities/youtube-playlist-read.entity';

const MAX_LIST_CANDIDATES = 6;
const MAX_LIST_RELEASE_GROUPS = 5;

export interface YoutubeAlbumReport {
  albumTitle: string;
  albumArtist: string;
  entries: YoutubePlaylistEntryInput[];
}

// Spec 161, REQ-6 REQ-11 REQ-20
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

  // Spec 161, REQ-20
  async registerList(
    report: YoutubeAlbumReport,
    userId: string,
  ): Promise<number | null> {
    const albumId =
      (await this.listOnApple(report, userId)) ??
      (await this.listOnMusicBrainz(report, userId));
    if (albumId === null) return null;
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId },
      select: { id: true, title: true, artistCredit: true, durationMs: true },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
    });
    const pairs = pairListWithTracks(report.entries, tracks);
    for (const [index, entry] of pairs.entries()) {
      if (!entry) continue;
      await this.acquisition.pinPlaylistVideo(
        tracks[index].id,
        entry.videoId,
        entry.durationMs ?? null,
        'album',
      );
    }
    return albumId;
  }

  private async listOnApple(
    report: YoutubeAlbumReport,
    userId: string,
  ): Promise<number | null> {
    const source = MusicCatalogSource.ITUNES;
    if (!(await this.catalog.isEnabled(source))) return null;
    const count = report.entries.filter((entry) => entry.videoId !== '').length;
    let best: { fit: ListFit; detail: CatalogAlbumDetail } | null = null;
    try {
      for (const term of searchTermsOfList(report)) {
        const candidates = (await this.catalog.searchAlbums(source, term))
          .filter((album) => countCouldFit(count, album.trackCount ?? count))
          .sort(
            (a, b) =>
              Math.abs((a.trackCount ?? count) - count) -
              Math.abs((b.trackCount ?? count) - count),
          )
          .slice(0, MAX_LIST_CANDIDATES);
        for (const candidate of candidates) {
          const detail = await this.catalog.album(source, candidate.sourceId);
          const fit = fitOfList(
            report.albumTitle,
            report.entries,
            detail.tracks,
          );
          if (fit && (!best || betterFit(fit, best.fit) < 0))
            best = { fit, detail };
        }
        if (best) break;
      }
    } catch (error) {
      if (!(error instanceof CatalogSourceError)) throw error;
      this.logger.warn(
        `Apple Music not consulted for ${report.albumTitle}: ${error.reason}`,
      );
    }
    if (!best) return null;
    const album = await this.registration.registerAppleCollection(
      best.detail.sourceId,
      DEFAULT_STOREFRONT,
      userId,
    );
    return album.id;
  }

  private async listOnMusicBrainz(
    report: YoutubeAlbumReport,
    userId: string,
  ): Promise<number | null> {
    const [title] = searchTermsOfList(report).slice(-1);
    if (!title) return null;
    let releaseGroupMbid: string | null;
    try {
      const groups = (
        await this.musicBrainz.searchAlbumReleaseGroups(
          title,
          report.albumArtist,
        )
      ).slice(0, MAX_LIST_RELEASE_GROUPS);
      const editions = await editionsWithTrackCount(
        this.musicBrainz,
        groups.map((group) => group.mbid),
        report.entries.length,
      );
      const release = preferredOfOneGroup(
        await preferredReleases(
          this.musicBrainz,
          editions,
          (mbid) => ({
            year: groups.find((group) => group.mbid === mbid)?.year ?? null,
            country: null,
          }),
          (candidate) =>
            fitOfList(report.albumTitle, report.entries, candidate.tracks) !==
            null,
        ),
      );
      releaseGroupMbid = release?.releaseGroupMbid ?? null;
    } catch (error) {
      this.logger.warn(
        `MusicBrainz not consulted for ${report.albumTitle}: ${(error as Error).message}`,
      );
      return null;
    }
    if (releaseGroupMbid === null) return null;
    return (await this.registration.addAlbum(releaseGroupMbid, userId)).id;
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
