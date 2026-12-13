import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import {
  deriveTitleStatus,
  deriveEpisodeStatus,
  deriveShowStatus,
} from '@/pipeline-status/pipeline-status';
import {
  deriveMusicAlbumStatus,
  deriveMusicTrackStatus,
} from '@/pipeline-status/music-status';

// Spec 089, REQ-1 REQ-2 REQ-3 REQ-4 REQ-11 REQ-13
@Injectable()
export class TitleStatusService {
  constructor(private readonly prisma: PrismaService) {}

  async recomputeMovie(movieId: number): Promise<void> {
    const movie = await this.prisma.movie.findUnique({
      where: { id: movieId },
      include: { mediaSources: true, processJobs: true },
    });
    if (!movie) return;

    const derived = deriveTitleStatus({
      filePath: movie.filePath,
      mediaServerPresentAt: movie.mediaServerPresentAt,
      sources: movie.mediaSources,
      jobs: movie.processJobs,
    });

    await this.prisma.movie.updateMany({
      where: { id: movieId, status: movie.status },
      data: { status: derived },
    });
  }

  async recomputeEpisode(episodeId: number): Promise<void> {
    const showId = await this.writeEpisodeStatus(episodeId);
    if (showId !== null) {
      await this.recomputeShow(showId);
    }
  }

  async recomputeSeason(seasonId: number): Promise<void> {
    const season = await this.prisma.season.findUnique({
      where: { id: seasonId },
      select: { showId: true, episodes: { select: { id: true } } },
    });
    if (!season) return;

    for (const episode of season.episodes) {
      await this.writeEpisodeStatus(episode.id);
    }

    await this.recomputeShow(season.showId);
  }

  async recomputeShow(showId: number): Promise<void> {
    const show = await this.prisma.show.findUnique({
      where: { id: showId },
      select: {
        status: true,
        seasons: {
          where: { seasonNumber: { not: 0 } },
          select: { episodes: { select: { status: true, releaseDate: true } } },
        },
      },
    });
    if (!show) return;

    const episodes = show.seasons.flatMap((season) => season.episodes);
    const derived = deriveShowStatus(episodes, new Date());

    await this.prisma.show.updateMany({
      where: { id: showId, status: show.status },
      data: { status: derived },
    });
  }

  // Spec 126, REQ-1
  async recomputeMusicTrack(trackId: number): Promise<void> {
    const albumId = await this.writeMusicTrackStatus(trackId);
    if (albumId !== null) {
      await this.writeMusicAlbumStatus(albumId);
    }
  }

  // Spec 126, REQ-1
  async recomputeMusicAlbum(albumId: number): Promise<void> {
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId },
      select: { id: true },
    });
    for (const track of tracks) {
      await this.writeMusicTrackStatus(track.id);
    }
    await this.writeMusicAlbumStatus(albumId);
  }

  private async writeMusicTrackStatus(trackId: number): Promise<number | null> {
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      select: {
        albumId: true,
        status: true,
        filePath: true,
        downloads: {
          select: {
            id: true,
            status: true,
            discardedAt: true,
            relativePath: true,
            convertedAt: true,
            filedAt: true,
          },
        },
      },
    });
    if (!track) return null;

    await this.prisma.musicTrack.updateMany({
      where: { id: trackId, status: track.status },
      data: { status: deriveMusicTrackStatus(track) },
    });

    return track.albumId;
  }

  private async writeMusicAlbumStatus(albumId: number): Promise<void> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: { status: true, tracks: { select: { status: true } } },
    });
    if (!album) return;

    await this.prisma.musicAlbum.updateMany({
      where: { id: albumId, status: album.status },
      data: {
        status: deriveMusicAlbumStatus(
          album.tracks.map((track) => track.status),
        ),
      },
    });
  }

  // Writes the episode's own status (including the 059 season-pack lift, read from its season's
  // sources) and returns the id of the series it belongs to, or null if the episode no longer
  // exists — the caller decides whether to cascade.
  private async writeEpisodeStatus(episodeId: number): Promise<number | null> {
    const episode = await this.prisma.episode.findUnique({
      where: { id: episodeId },
      include: {
        mediaSources: true,
        processJobs: true,
        season: { select: { showId: true, mediaSources: true } },
      },
    });
    if (!episode) return null;

    const derived = deriveEpisodeStatus(
      episode.season.mediaSources,
      {
        filePath: episode.filePath,
        mediaServerPresentAt: episode.mediaServerPresentAt,
        releaseDate: episode.releaseDate,
        mediaSources: episode.mediaSources,
        processJobs: episode.processJobs,
      },
      new Date(),
    );

    await this.prisma.episode.updateMany({
      where: { id: episodeId, status: episode.status },
      data: { status: derived },
    });

    return episode.season.showId;
  }
}
