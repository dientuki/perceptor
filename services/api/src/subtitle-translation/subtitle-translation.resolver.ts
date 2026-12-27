import {
  Args,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { Movie } from '@/movies/entities/movies.entity';
import { Episode } from '@/shows/entities/episode.entity';
import { SubtitleTranslation } from './entities/subtitle-translation.entity';
import { SubtitleTranslationSource } from './entities/subtitle-translation-source.entity';
import { SubtitleTranslationDetails } from './entities/subtitle-translation-details.entity';
import { RequestSubtitleTranslationInput } from './dto/request-subtitle-translation.input';
import { SubtitleTranslationRequestService } from './subtitle-translation-request.service';
import {
  SubtitleTranslationService,
  toTranslation,
} from './subtitle-translation.service';

// Spec 105, REQ-15
@Resolver(() => Movie)
export class MovieSubtitleTranslationFieldsResolver {
  constructor(private readonly translations: SubtitleTranslationService) {}

  @ResolveField(() => SubtitleTranslation, { nullable: true })
  latestSubtitleTranslation(
    @Parent() movie: Movie,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<SubtitleTranslation | null> | null {
    return principal.type === 'user'
      ? this.translations.latestForMovie(movie.id, principal.id)
      : null;
  }
}

// Spec 105, REQ-15
@Resolver(() => Episode)
export class EpisodeSubtitleTranslationFieldsResolver {
  constructor(private readonly translations: SubtitleTranslationService) {}

  @ResolveField(() => SubtitleTranslation, { nullable: true })
  latestSubtitleTranslation(
    @Parent() episode: Episode,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<SubtitleTranslation | null> | null {
    return principal.type === 'user'
      ? this.translations.latestForEpisode(episode.id, principal.id)
      : null;
  }
}

// Spec 105, REQ-7 REQ-11 REQ-16
@Resolver()
export class SubtitleTranslationResolver {
  constructor(
    private readonly translations: SubtitleTranslationService,
    private readonly requests: SubtitleTranslationRequestService,
  ) {}

  @Query(() => SubtitleTranslation, {
    name: 'subtitleTranslation',
    nullable: true,
    description:
      "Owner of the film / the episode's series (REQ-16's poll target). Null when the id is unknown or not the caller's.",
  })
  subtitleTranslation(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<SubtitleTranslation | null> {
    return this.translations.byId(id, assertUser(principal));
  }

  @Query(() => [SubtitleTranslationSource], {
    name: 'movieTranslationSources',
    nullable: true,
    description:
      "Owner of the film / the episode's series. From the latest library read (REQ-17); null while the file was never read.",
  })
  movieTranslationSources(
    @Args('movieId', { type: () => Int }) movieId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<SubtitleTranslationSource[] | null> {
    return this.translations.movieSources(movieId, assertUser(principal));
  }

  @Query(() => [SubtitleTranslationSource], {
    name: 'episodeTranslationSources',
    nullable: true,
  })
  episodeTranslationSources(
    @Args('episodeId', { type: () => Int }) episodeId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<SubtitleTranslationSource[] | null> {
    return this.translations.episodeSources(episodeId, assertUser(principal));
  }

  @AllowService()
  @Query(() => SubtitleTranslationDetails, {
    name: 'subtitleTranslationDetails',
    description:
      'Service-only (worker). Container paths, same standing as SubtitleEmbedDetails.',
  })
  subtitleTranslationDetails(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<SubtitleTranslationDetails> {
    assertService(principal);
    return this.translations.details(id);
  }

  @Mutation(() => SubtitleTranslation, {
    name: 'requestSubtitleTranslation',
    description: 'Owner (REQ-7).',
  })
  async requestSubtitleTranslation(
    @Args('input') input: RequestSubtitleTranslationInput,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<SubtitleTranslation> {
    return toTranslation(
      await this.requests.request(input, assertUser(principal)),
    );
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'subtitleTranslationSourceStaged',
    description:
      "Service-only (worker). Safe to receive more than once (038's posture).",
  })
  subtitleTranslationSourceStaged(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    assertService(principal);
    return this.translations.sourceStaged(id);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'subtitleTranslationWorkerFailed' })
  subtitleTranslationWorkerFailed(
    @Args('id', { type: () => Int }) id: number,
    @Args('errorKey') errorKey: string,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    assertService(principal);
    return this.translations.workerFailed(id, errorKey);
  }
}

function assertService(principal: AuthPrincipal): void {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
}

function assertUser(principal: AuthPrincipal): string {
  if (principal.type !== 'user') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
  return principal.id;
}
