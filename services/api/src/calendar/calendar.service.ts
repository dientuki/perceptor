import { Injectable } from '@nestjs/common';
import { MoviesService } from '@/movies/movies.service';
import { ShowsService } from '@/shows/shows.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicLibraryService } from '@/music/music-library.service';
import { isFullDay } from '@/music/release-date';
import { parseCalendarRange } from './calendar-range';
import { movieReleaseDays } from './movie-release-days';
import { groupEpisodes } from './group-episodes';
import { CalendarEntry } from './entities/calendar-entry.entity';
import { CalendarEntryKind } from './entities/calendar-entry-kind.enum';

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

@Injectable()
export class CalendarService {
  constructor(
    private readonly moviesService: MoviesService,
    private readonly showsService: ShowsService,
    private readonly mediaCapabilitiesService: MediaCapabilitiesService,
    private readonly musicLibraryService: MusicLibraryService,
  ) {}

  async list(
    userId: string,
    from: string,
    to: string,
  ): Promise<CalendarEntry[]> {
    const range = parseCalendarRange(from, to);
    const capabilities = await this.mediaCapabilitiesService.read();
    const entries: CalendarEntry[] = [];

    if (capabilities.moviesEnabled) {
      const movies = await this.moviesService.findReleasedBetween(
        userId,
        range.from,
        range.toExclusive,
      );
      for (const movie of movies) {
        if (movie.isShort && !capabilities.shortsEnabled) continue;
        // Spec 093, REQ-6
        for (const item of movieReleaseDays(movie, range)) {
          entries.push({
            kind: movie.isShort
              ? CalendarEntryKind.SHORT
              : CalendarEntryKind.MOVIE,
            mediaId: movie.id,
            title: movie.title,
            date: item.date,
            status: movie.status,
            releaseTypes: item.releaseTypes,
          });
        }
      }
    }

    if (capabilities.showsEnabled) {
      const rows = await this.showsService.findEpisodesReleasedBetween(
        userId,
        range.from,
        range.toExclusive,
      );
      for (const group of groupEpisodes(rows)) {
        entries.push({
          kind: CalendarEntryKind.EPISODES,
          mediaId: group.showId,
          title: group.showTitle,
          date: group.date,
          status: group.status,
          seasonNumber: group.seasonNumber,
          firstEpisodeNumber: group.firstEpisodeNumber,
          lastEpisodeNumber: group.lastEpisodeNumber,
          episodeTitle: group.episodeTitle,
          episodeCount: group.episodeCount,
          completedCount: group.completedCount,
        });
      }
    }

    // Spec 145, REQ-11 REQ-12
    if (capabilities.musicEnabled) {
      const albums = await this.musicLibraryService.findAlbumsReleasedBetween(
        userId,
        range.from.toISOString().slice(0, 10),
        range.toExclusive.toISOString().slice(0, 10),
      );
      for (const album of albums) {
        if (!isFullDay(album.firstReleaseDate)) continue;
        entries.push({
          kind: CalendarEntryKind.ALBUM,
          mediaId: album.id,
          title: album.title,
          date: album.firstReleaseDate,
          status: album.status,
          artistName: album.artistName,
          artistId: album.artistId,
          inLibrary: album.inLibrary,
        });
      }
    }

    return entries.sort(
      (a, b) =>
        compareText(a.date, b.date) ||
        compareText(a.title, b.title) ||
        compareText(a.artistName ?? '', b.artistName ?? '') ||
        (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0) ||
        (a.firstEpisodeNumber ?? 0) - (b.firstEpisodeNumber ?? 0),
    );
  }
}
