import {
  Resolver,
  Query,
  Mutation,
  Args,
  Int,
  ResolveField,
  Parent,
} from '@nestjs/graphql';
import {
  LanguageTrackKind as PrismaLanguageTrackKind,
  ContentKind as PrismaContentKind,
  GrainMode as PrismaGrainMode,
} from '@prisma/client';
import { MoviesService } from './movies.service';
import { ContentKind } from '@/media/entities/content-kind.enum';
import { GrainMode } from '@/media/entities/grain-mode.enum';
import { Movie } from './entities/movies.entity';
import { MoviePage } from './entities/movie-page.entity';
import { LibraryPossession } from '@/media/entities/library-possession.enum';
import { TitleRefresh } from '@/media/entities/title-refresh.entity';
import { TitleRemoval } from '@/media/entities/title-removal.entity';
import { Language } from '@/languages/entities/language.entity';
import { LanguagesService } from '@/languages/languages.service';
import { LanguageTrackKind } from '@/preferences/entities/language-track-kind.enum';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MEDIA_TYPE } from '@/types/media';

@Resolver(() => Movie)
export class MoviesResolver {
  constructor(
    private readonly moviesService: MoviesService,
    private readonly languagesService: LanguagesService,
    private readonly mediaCapabilitiesService: MediaCapabilitiesService,
  ) {}

  // Field resolvers only run when the client selects them — keeps the
  // `movies` listing from turning into N+1 (see 011-av1-transcode/plan.md's
  // risk table). The caller's own per-title list, per kind, never the
  // merged set (039-per-title-language-split).
  @ResolveField(() => [Language])
  async audioLanguages(
    @Parent() movie: Movie,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.languagesService.findMoviePreferredTrackLanguagesFor(
      userId,
      movie.id,
      PrismaLanguageTrackKind.AUDIO,
    );
  }

  @ResolveField(() => [Language])
  async subtitleLanguages(
    @Parent() movie: Movie,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.languagesService.findMoviePreferredTrackLanguagesFor(
      userId,
      movie.id,
      PrismaLanguageTrackKind.SUBTITLE,
    );
  }

  // Spec 039, REQ-9
  @ResolveField(() => Boolean)
  async audioMandatory(
    @Parent() movie: Movie,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.findAudioMandatoryFor(userId, movie.id);
  }

  // Spec 109, REQ-15
  @ResolveField(() => Boolean)
  async autoAcquire(
    @Parent() movie: Movie,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.findAutoAcquireFor(userId, movie.id);
  }

  // Spec 137, REQ-5
  @ResolveField(() => Boolean)
  async allowMissingOriginalAudio(
    @Parent() movie: Movie,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.findAllowMissingOriginalAudioFor(
      userId,
      movie.id,
    );
  }

  // 067-title-removal: other users holding this film, only when selected —
  // a per-row count, so it must never be part of a listing.
  @ResolveField(() => Int)
  async otherOwners(
    @Parent() movie: Movie,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.otherOwnersFor(userId, movie.id);
  }

  // Direct query against the DB (MariaDB / Prisma), scoped to the caller's
  // own library. The global JwtAuthGuard already requires a credential; none
  // of these operations carry @AllowService(), so principal should always be
  // 'user' — narrowed anyway, for structural safety (see auth.types.ts).
  @Query(() => [Movie], { name: 'movies' })
  async getMovies(
    // Spec 048, REQ-8
    @Args('isShort', { type: () => Boolean, nullable: true })
    isShort: boolean | null,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.findAll(userId, isShort ?? undefined);
  }

  // Spec 117, REQ-8
  @Query(() => MoviePage, {
    name: 'moviePage',
    description:
      "One page of the caller's films, newest registration first (117 REQ-8). isShort behaves exactly as on movies(isShort).",
  })
  async getMoviePage(
    @Args('isShort', { type: () => Boolean, nullable: true })
    isShort: boolean | null,
    @Args('possession', {
      type: () => LibraryPossession,
      defaultValue: LibraryPossession.ALL,
    })
    possession: LibraryPossession,
    @Args('page', { type: () => Int, defaultValue: 1 }) page: number,
    @Args('pageSize', { type: () => Int, defaultValue: 24 }) pageSize: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.findPage(
      userId,
      isShort ?? undefined,
      possession,
      page,
      pageSize,
    );
  }

  // Single film by internal DB id, scoped to the caller's own library — see
  // spec.md's 008-movie-detail for why null now means "not available to
  // you" as well as "does not exist".
  @Query(() => Movie, { name: 'movie', nullable: true })
  async getMovieById(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.findOneFromDb(id, userId);
  }

  // Spec 109, REQ-15
  @Mutation(() => Boolean, {
    name: 'setMovieAutoAcquire',
    description:
      'Marca si las búsquedas automáticas pueden adquirir esta película para el usuario',
  })
  async setMovieAutoAcquire(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('autoAcquire', { type: () => Boolean }) autoAcquire: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    const movie = await this.moviesService.findOneFromDb(movieId, userId);
    if (!movie)
      throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id: movieId });
    return this.moviesService.setAutoAcquireFor(userId, movieId, autoAcquire);
  }

  @Mutation(() => Movie, {
    name: 'addTorrentToMovie',
    description:
      'Envía un release elegido a qBittorrent y lo asocia a la película',
  })
  async addTorrentToMovie(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('infoHash', { type: () => String, nullable: true })
    infoHash: string | null,
    @Args('urls', { type: () => [String] }) urls: string[],
    @Args('releaseTitle', { type: () => String, nullable: true })
    releaseTitle: string | null,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // The global JwtAuthGuard already requires a credential and this operation
    // carries no @AllowService(), so principal should always be 'user' — narrowed
    // anyway, for structural safety (see auth.types.ts).
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.addTorrentToMovie(
      movieId,
      { infoHash, urls, releaseTitle, force },
      userId,
    );
  }

  @Mutation(() => Movie, {
    name: 'addMagnetToMovie',
    description:
      'Manda un magnet pegado por el usuario a qBittorrent y lo asocia a la película',
  })
  async addMagnetToMovie(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('magnet') magnet: string,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // The global JwtAuthGuard already requires a credential and this operation
    // carries no @AllowService(), so principal should always be 'user' — narrowed
    // anyway, for structural safety (see auth.types.ts).
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.addMagnetToMovie(
      movieId,
      { magnet, force },
      userId,
    );
  }

  @Mutation(() => [Language], {
    name: 'setMoviePreferredTrackLanguages',
    description:
      'Reemplaza la preferencia de idiomas del usuario para esta película, para un tipo de pista',
  })
  async setMoviePreferredTrackLanguages(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('kind', { type: () => LanguageTrackKind }) kind: LanguageTrackKind,
    @Args('tags', { type: () => [String] }) tags: string[],
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // The global JwtAuthGuard already requires a credential and this operation
    // carries no @AllowService(), so principal should always be 'user' — narrowed
    // anyway, for structural safety (see auth.types.ts).
    const userId = principal.type === 'user' ? principal.id : '';
    // findOneFromDb() returns null both for a missing id and for a film the
    // caller does not own (see movies.service.ts) — same ownership scoping
    // as movie(id), same message reused verbatim from 008-movie-detail.
    const movie = await this.moviesService.findOneFromDb(movieId, userId);
    if (!movie)
      throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id: movieId });
    return this.languagesService.setMoviePreferredTrackLanguagesFor(
      userId,
      movieId,
      kind,
      tags,
    );
  }

  @Mutation(() => Boolean, {
    name: 'setMovieAudioMandatory',
    description:
      'Marca si el audio en el idioma preferido es obligatorio para esta película',
  })
  async setMovieAudioMandatory(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('mandatory', { type: () => Boolean }) mandatory: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    // Spec 039, REQ-10
    const movie = await this.moviesService.findOneFromDb(movieId, userId);
    if (!movie)
      throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id: movieId });
    return this.moviesService.setAudioMandatoryFor(userId, movieId, mandatory);
  }

  // Spec 137, REQ-5
  @Mutation(() => Boolean, { name: 'setMovieAllowMissingOriginalAudio' })
  async setMovieAllowMissingOriginalAudio(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('allow', { type: () => Boolean }) allow: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.MOVIE);
    const userId = principal.type === 'user' ? principal.id : '';
    const movie = await this.moviesService.findOneFromDb(movieId, userId);
    if (!movie)
      throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id: movieId });
    return this.moviesService.setAllowMissingOriginalAudioFor(
      userId,
      movieId,
      allow,
    );
  }

  @Mutation(() => Movie, {
    name: 'setMovieShort',
    description:
      'Marca o desmarca una película como corto (048-shorts-category)',
  })
  async setMovieShort(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('isShort', { type: () => Boolean }) isShort: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // Spec 048, REQ-14
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.MOVIE);
    await this.mediaCapabilitiesService.assertShortsEnabled();
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.setShort(movieId, userId, isShort);
  }

  @Mutation(() => Movie, {
    name: 'setMovieContentKind',
    description:
      'Reclasifica el estilo de animación de una película (057-content-kind-classification)',
  })
  async setMovieContentKind(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('contentKind', { type: () => ContentKind }) contentKind: ContentKind,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // No assertShortsEnabled-style capability check here — content kind has
    // no installation-wide on/off switch (spec.md's frozen contract).
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.MOVIE);
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.setContentKind(movieId, userId, contentKind);
  }

  @Mutation(() => Movie, {
    name: 'setMovieGrainMode',
    description:
      'Sets the grain-optimization control of a film (092-film-grain-optimization)',
  })
  async setMovieGrainMode(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('grainMode', { type: () => GrainMode }) grainMode: GrainMode,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // Spec 092, api/plan.md "Existing code to reuse": assertEnabled before
    // the ownership read, no shorts-style second capability check — grain
    // has no installation on/off switch that gates the control itself.
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.MOVIE);
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.setGrainMode(movieId, userId, grainMode);
  }

  @Mutation(() => Movie, { name: 'setMovieSkipEncode' })
  async setMovieSkipEncode(
    @Args('movieId', { type: () => Int }) movieId: number,
    @Args('skipEncode', { type: () => Boolean }) skipEncode: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // Spec 177, REQ-11
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.MOVIE);
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.setSkipEncode(movieId, userId, skipEncode);
  }

  @Mutation(() => TitleRemoval, {
    name: 'removeMovie',
    description:
      "Removes a film from the caller's library; deletes it from Perceptor when they were the last owner (067)",
  })
  async removeMovie(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // Capability check first, so a disabled type never reveals whether the id exists.
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.MOVIE);
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.remove(id, userId);
  }

  @Mutation(() => TitleRefresh, {
    name: 'refreshMovie',
    description:
      'Re-reads a film from TMDB and re-checks it against the media server (069)',
  })
  async refreshMovie(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.MOVIE);
    const userId = principal.type === 'user' ? principal.id : '';
    return this.moviesService.refresh(id, userId);
  }
}
