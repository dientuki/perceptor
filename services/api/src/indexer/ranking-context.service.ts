import { Injectable } from '@nestjs/common';
import { LanguageTrackKind } from '@prisma/client';

import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { LanguagesService } from '@/languages/languages.service';
import { MoviesService } from '@/movies/movies.service';
import { EpisodesService } from '@/episodes/episodes.service';
import { PreferencesService } from '@/preferences/preferences.service';
import { PrismaService } from '@/prisma/prisma.service';
import { SeasonsService } from '@/seasons/seasons.service';
import { ShowsService } from '@/shows/shows.service';

import type {
  LanguageRequirement,
  RankingContext,
  RankingLanguage,
} from './ranking';

export type SearchTarget =
  { movieId: number } | { seasonId: number } | { episodeId: number } | null;

export type MovieOwnerMarks = {
  userId: string;
  acquireTheatrical: boolean;
  acquireDigital: boolean;
  acquirePhysical: boolean;
  allowCinemaReleases: boolean;
};

export type MovieOwnersContext = {
  context: RankingContext;
  owners: MovieOwnerMarks[];
};

type EffectiveAudio = { mandatory: boolean; languages: RankingLanguage[] };

@Injectable()
export class RankingContextService {
  constructor(
    private readonly moviesService: MoviesService,
    private readonly showsService: ShowsService,
    private readonly seasonsService: SeasonsService,
    private readonly episodesService: EpisodesService,
    private readonly preferencesService: PreferencesService,
    private readonly languagesService: LanguagesService,
    private readonly prisma: PrismaService,
  ) {}

  async forCaller(
    userId: string,
    target: SearchTarget,
  ): Promise<RankingContext> {
    if (target === null) {
      return {
        languageRequirement: null,
        preferredGroups: [],
        allowCinemaReleases: true,
      };
    }

    const preferences = await this.preferencesService.findForUser(userId);

    if ('movieId' in target) {
      const movie = await this.moviesService.findOneFromDb(
        target.movieId,
        userId,
      );
      if (movie === null) {
        throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, {
          id: target.movieId,
        });
      }
      const [mandatory, languages] = await Promise.all([
        this.moviesService.findAudioMandatoryFor(userId, movie.id),
        this.languagesService.findMoviePreferredTrackLanguagesFor(
          userId,
          movie.id,
          LanguageTrackKind.AUDIO,
        ),
      ]);
      return {
        languageRequirement: this.withFallback(
          { mandatory, languages },
          preferences,
        ),
        preferredGroups: preferences.movieTorrentGroups.map((g) => g.name),
        allowCinemaReleases: preferences.allowCinemaReleases,
        mediaTitle: movie.title,
      };
    }

    let showId: number;
    let showTitle: string;
    if ('seasonId' in target) {
      const season = await this.seasonsService.findOneFromDb(
        target.seasonId,
        userId,
      );
      if (season === null) {
        throw i18nError.notFound(ERROR_KEYS.SEASON_NOT_FOUND, {
          id: target.seasonId,
        });
      }
      showId = season.show.id;
      showTitle = season.show.title;
    } else {
      const episode = await this.episodesService.findOneFromDb(
        target.episodeId,
        userId,
      );
      if (episode === null) {
        throw i18nError.notFound(ERROR_KEYS.EPISODE_NOT_FOUND, {
          id: target.episodeId,
        });
      }
      showId = episode.season.show.id;
      showTitle = episode.season.show.title;
    }

    const [mandatory, languages] = await Promise.all([
      this.showsService.findAudioMandatoryFor(userId, showId),
      this.languagesService.findShowPreferredTrackLanguagesFor(
        userId,
        showId,
        LanguageTrackKind.AUDIO,
      ),
    ]);
    return {
      languageRequirement: this.withFallback(
        { mandatory, languages },
        preferences,
      ),
      preferredGroups: preferences.showTorrentGroups.map((g) => g.name),
      allowCinemaReleases: true,
      mediaTitle: showTitle,
    };
  }

  async forShowOwners(showId: number): Promise<RankingContext> {
    const [owners, show] = await Promise.all([
      this.prisma.userShow.findMany({
        // Spec 109, REQ-15
        where: { showId, autoAcquire: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.show.findUnique({
        where: { id: showId },
        select: { title: true },
      }),
    ]);

    let mandatory = false;
    const languages = new Map<string, RankingLanguage>();
    const groups = new Set<string>();

    for (const owner of owners) {
      const [preferences, ownLanguages] = await Promise.all([
        this.preferencesService.findForUser(owner.userId),
        this.languagesService.findShowPreferredTrackLanguagesFor(
          owner.userId,
          showId,
          LanguageTrackKind.AUDIO,
        ),
      ]);
      const effective = this.effectiveAudio(
        { mandatory: owner.audioMandatory, languages: ownLanguages },
        preferences,
      );
      mandatory = mandatory || effective.mandatory;
      for (const language of effective.languages) {
        languages.set(language.iso3.toLowerCase(), {
          iso2: language.iso2,
          iso3: language.iso3,
        });
      }
      for (const group of preferences.showTorrentGroups) {
        groups.add(group.name);
      }
    }

    return {
      languageRequirement: {
        mandatory,
        languages: Array.from(languages.values()),
      },
      preferredGroups: Array.from(groups),
      allowCinemaReleases: true,
      mediaTitle: show?.title ?? null,
    };
  }

  async forMovieOwners(movieId: number): Promise<MovieOwnersContext> {
    const [rows, movie] = await Promise.all([
      this.prisma.userMovie.findMany({
        // Spec 109, REQ-15
        where: { movieId, autoAcquire: true },
        orderBy: { createdAt: 'asc' },
        include: {
          user: {
            select: {
              acquireTheatrical: true,
              acquireDigital: true,
              acquirePhysical: true,
            },
          },
        },
      }),
      this.prisma.movie.findUnique({
        where: { id: movieId },
        select: { title: true },
      }),
    ]);

    let mandatory = false;
    const languages = new Map<string, RankingLanguage>();
    const groups = new Set<string>();
    const owners: MovieOwnerMarks[] = [];

    for (const owner of rows) {
      const [preferences, ownLanguages] = await Promise.all([
        this.preferencesService.findForUser(owner.userId),
        this.languagesService.findMoviePreferredTrackLanguagesFor(
          owner.userId,
          movieId,
          LanguageTrackKind.AUDIO,
        ),
      ]);
      const effective = this.effectiveAudio(
        { mandatory: owner.audioMandatory, languages: ownLanguages },
        preferences,
      );
      mandatory = mandatory || effective.mandatory;
      for (const language of effective.languages) {
        languages.set(language.iso3.toLowerCase(), {
          iso2: language.iso2,
          iso3: language.iso3,
        });
      }
      for (const group of preferences.movieTorrentGroups) {
        groups.add(group.name);
      }
      owners.push({
        userId: owner.userId,
        acquireTheatrical: owner.user.acquireTheatrical,
        acquireDigital: owner.user.acquireDigital,
        acquirePhysical: owner.user.acquirePhysical,
        allowCinemaReleases: preferences.allowCinemaReleases,
      });
    }

    return {
      context: {
        languageRequirement: {
          mandatory,
          languages: Array.from(languages.values()),
        },
        preferredGroups: Array.from(groups),
        allowCinemaReleases: owners.every((o) => o.allowCinemaReleases),
        mediaTitle: movie?.title ?? null,
      },
      owners,
    };
  }

  private effectiveAudio(
    title: EffectiveAudio,
    preferences: { audioMandatory: boolean; audioLanguages: RankingLanguage[] },
  ): EffectiveAudio {
    return title.languages.length === 0
      ? {
          mandatory: preferences.audioMandatory,
          languages: preferences.audioLanguages,
        }
      : title;
  }

  private withFallback(
    title: EffectiveAudio,
    preferences: { audioMandatory: boolean; audioLanguages: RankingLanguage[] },
  ): LanguageRequirement {
    return this.effectiveAudio(title, preferences);
  }
}
