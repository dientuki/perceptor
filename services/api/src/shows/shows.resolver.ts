import {
  Resolver,
  Query,
  Mutation,
  ResolveField,
  Parent,
  Args,
  Int,
} from '@nestjs/graphql';
import { LanguageTrackKind as PrismaLanguageTrackKind } from '@prisma/client';
import { ShowsService } from './shows.service';
import { Show } from './entities/show.entity';
import { ShowPage } from './entities/show-page.entity';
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
import { ContentKind } from '@/media/entities/content-kind.enum';
import { GrainMode } from '@/media/entities/grain-mode.enum';

@Resolver(() => Show)
export class ShowsResolver {
  constructor(
    private readonly showsService: ShowsService,
    private readonly languagesService: LanguagesService,
    private readonly mediaCapabilitiesService: MediaCapabilitiesService,
  ) {}

  // 067-title-removal: other users holding this series, only when selected —
  // a per-row count, so it must never be part of a listing.
  @ResolveField(() => Int)
  async otherOwners(
    @Parent() show: Show,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.showsService.otherOwnersFor(userId, show.id);
  }

  // Direct query against the DB (MariaDB / Prisma), scoped to the caller's
  // own library. The global JwtAuthGuard already requires a credential; none
  // of these operations carry @AllowService(), so principal should always be
  // 'user' — narrowed anyway, for structural safety (see auth.types.ts). The
  // empty-string fallback is what makes a service principal resolve to an
  // empty library instead of everyone's series.
  @Query(() => [Show], { name: 'shows' })
  async getShows(@CurrentUser() principal: AuthPrincipal) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.showsService.findAll(userId);
  }

  // Spec 117, REQ-8
  @Query(() => ShowPage, {
    name: 'showPage',
    description:
      "One page of the caller's series, newest registration first (117 REQ-8).",
  })
  async getShowPage(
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
    return this.showsService.findPage(userId, possession, page, pageSize);
  }

  // Single series by internal DB id, scoped to the caller's own library —
  // same shape as MoviesResolver.getMovieById (008-movie-detail): null now
  // means "not available to you", identically for a missing id and an
  // unowned series (see spec.md's 009-show-detail § Errors).
  @Query(() => Show, { name: 'show', nullable: true })
  async getShowById(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.showsService.findOneFromDb(id, userId);
  }

  // The calling user's own per-title preference, per kind
  // (039-per-title-language-split). Only runs when the client selects the
  // field — see the same note on Show.audioLanguages/subtitleLanguages in
  // show.entity.ts, and 011's plan.md risk on N+1 listings.
  @ResolveField(() => [Language])
  async audioLanguages(
    @Parent() show: Show,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.languagesService.findShowPreferredTrackLanguagesFor(
      userId,
      show.id,
      PrismaLanguageTrackKind.AUDIO,
    );
  }

  @ResolveField(() => [Language])
  async subtitleLanguages(
    @Parent() show: Show,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.languagesService.findShowPreferredTrackLanguagesFor(
      userId,
      show.id,
      PrismaLanguageTrackKind.SUBTITLE,
    );
  }

  // Spec 039, REQ-9
  @ResolveField(() => Boolean)
  async audioMandatory(
    @Parent() show: Show,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.showsService.findAudioMandatoryFor(userId, show.id);
  }

  // Spec 137, REQ-5
  @ResolveField(() => Boolean)
  async allowMissingOriginalAudio(
    @Parent() show: Show,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.showsService.findAllowMissingOriginalAudioFor(userId, show.id);
  }

  // Spec 109, REQ-15
  @ResolveField(() => Boolean)
  async autoAcquire(
    @Parent() show: Show,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.showsService.findAutoAcquireFor(userId, show.id);
  }

  // Replaces the authenticated user's per-title preference for one series,
  // for one kind — refused, unchanged, on a series the caller does not own
  // (see ShowsService.findOneFromDb and 009-show-detail's frozen error
  // message).
  @Mutation(() => [Language], {
    name: 'setShowPreferredTrackLanguages',
    description:
      'Reemplaza la preferencia de idiomas del usuario para una serie puntual, para un tipo de pista',
  })
  async setShowPreferredTrackLanguages(
    @Args('showId', { type: () => Int }) showId: number,
    @Args('kind', { type: () => LanguageTrackKind }) kind: LanguageTrackKind,
    @Args('tags', { type: () => [String] }) tags: string[],
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    // findOneFromDb returns null rather than throwing (it also backs the
    // nullable `show(id)` query above) — the mutation is where that null
    // becomes the refusal 009-show-detail already froze for this resource.
    const show = await this.showsService.findOneFromDb(showId, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.languagesService.setShowPreferredTrackLanguagesFor(
      userId,
      showId,
      kind,
      tags,
    );
  }

  @Mutation(() => Boolean, {
    name: 'setShowAudioMandatory',
    description:
      'Marca si el audio en el idioma preferido es obligatorio para esta serie',
  })
  async setShowAudioMandatory(
    @Args('showId', { type: () => Int }) showId: number,
    @Args('mandatory', { type: () => Boolean }) mandatory: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    // Spec 039, REQ-10
    const show = await this.showsService.findOneFromDb(showId, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.showsService.setAudioMandatoryFor(userId, showId, mandatory);
  }

  // Spec 109, REQ-15
  @Mutation(() => Boolean, {
    name: 'setShowAutoAcquire',
    description:
      'Marca si las búsquedas automáticas pueden adquirir esta serie para el usuario',
  })
  async setShowAutoAcquire(
    @Args('showId', { type: () => Int }) showId: number,
    @Args('autoAcquire', { type: () => Boolean }) autoAcquire: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    const userId = principal.type === 'user' ? principal.id : '';
    const show = await this.showsService.findOneFromDb(showId, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.showsService.setAutoAcquireFor(userId, showId, autoAcquire);
  }

  // Spec 137, REQ-5
  @Mutation(() => Boolean, { name: 'setShowAllowMissingOriginalAudio' })
  async setShowAllowMissingOriginalAudio(
    @Args('showId', { type: () => Int }) showId: number,
    @Args('allow', { type: () => Boolean }) allow: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.SHOW);
    const userId = principal.type === 'user' ? principal.id : '';
    const show = await this.showsService.findOneFromDb(showId, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.showsService.setAllowMissingOriginalAudioFor(
      userId,
      showId,
      allow,
    );
  }

  @Mutation(() => Show, {
    name: 'setShowContentKind',
    description:
      'Reclasifica el estilo de animación de una serie (057-content-kind-classification)',
  })
  async setShowContentKind(
    @Args('showId', { type: () => Int }) showId: number,
    @Args('contentKind', { type: () => ContentKind }) contentKind: ContentKind,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // 057-content-kind-classification: assertEnabled first, before the
    // ownership read below — a caller with series off must see
    // error.media.type_disabled rather than learning whether showId exists.
    // No assertShortsEnabled-style capability check — content kind has no
    // installation-wide on/off switch.
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.SHOW);
    const userId = principal.type === 'user' ? principal.id : '';
    // Ownership gate lives in the resolver, ShowsResolver's own template
    // (setShowAudioMandatory above), unlike MoviesResolver.setMovieContentKind
    // where it lives inside the service (that asymmetry is deliberate, see
    // api/plan.md's "Existing code to reuse").
    const show = await this.showsService.findOneFromDb(showId, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.showsService.setContentKind(showId, contentKind);
  }

  @Mutation(() => Show, {
    name: 'setShowGrainMode',
    description:
      'Sets the grain-optimization control of a series (092-film-grain-optimization)',
  })
  async setShowGrainMode(
    @Args('showId', { type: () => Int }) showId: number,
    @Args('grainMode', { type: () => GrainMode }) grainMode: GrainMode,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // Spec 092: assertEnabled first, before the ownership read, as
    // setShowContentKind does. No shorts-style second capability check —
    // grain has no installation on/off switch that gates the control.
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.SHOW);
    const userId = principal.type === 'user' ? principal.id : '';
    // Ownership gate lives in the resolver, as setShowContentKind's does —
    // the deliberate asymmetry with the film side, see api/plan.md.
    const show = await this.showsService.findOneFromDb(showId, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.showsService.setGrainMode(showId, grainMode);
  }

  @Mutation(() => Show, { name: 'setShowSkipEncode' })
  async setShowSkipEncode(
    @Args('showId', { type: () => Int }) showId: number,
    @Args('skipEncode', { type: () => Boolean }) skipEncode: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // Spec 177, REQ-11
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.SHOW);
    const userId = principal.type === 'user' ? principal.id : '';
    const show = await this.showsService.findOneFromDb(showId, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.showsService.setSkipEncode(showId, skipEncode);
  }

  @Mutation(() => TitleRemoval, {
    name: 'removeShow',
    description:
      "Removes a series from the caller's library; deletes it from Perceptor when they were the last owner (067)",
  })
  async removeShow(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    // assertEnabled first, so a disabled type never reveals whether the id exists.
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.SHOW);
    const userId = principal.type === 'user' ? principal.id : '';
    // Ownership gate in the resolver, as setShowContentKind does.
    const show = await this.showsService.findOneFromDb(id, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.showsService.remove(id, userId);
  }

  @Mutation(() => TitleRefresh, {
    name: 'refreshShow',
    description:
      'Re-reads a series from TMDB and the media server and re-syncs its status (069)',
  })
  async refreshShow(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.mediaCapabilitiesService.assertEnabled(MEDIA_TYPE.SHOW);
    const userId = principal.type === 'user' ? principal.id : '';
    const show = await this.showsService.findOneFromDb(id, userId);
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);
    return this.showsService.refresh(id);
  }
}
