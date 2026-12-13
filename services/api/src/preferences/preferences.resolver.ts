import { UseGuards } from '@nestjs/common';
import { Resolver, Query, Mutation, Args, Int } from '@nestjs/graphql';
import { LanguageTrackKind as PrismaLanguageTrackKind } from '@prisma/client';

import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import { AdminGuard } from '@/auth/guards/admin.guard';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { Language } from '@/languages/entities/language.entity';
import { LanguagesService } from '@/languages/languages.service';

import { PreferencesService } from './preferences.service';
import { UserPreferences } from './entities/user-preferences.entity';
import { TorrentGroup } from './entities/torrent-group.entity';
import { TorrentGroupScope } from './entities/torrent-group-scope.enum';
import { LanguageTrackKind } from './entities/language-track-kind.enum';

// Spec 021, REQ-9
@Resolver()
export class PreferencesResolver {
  constructor(
    private readonly preferencesService: PreferencesService,
    private readonly languagesService: LanguagesService,
  ) {}

  @UseGuards(JwtAuthGuard)
  @Query(() => UserPreferences)
  async preferences(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<UserPreferences> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.preferencesService.findForUser(principal.id);
  }

  // The catalog carries no scope, so any signed-in user reads it whole —
  // this stays JwtAuthGuard-only, never AdminGuard, since `/preferences`
  // (not an admin screen) is the caller. Only createTorrentGroup and
  // deleteTorrentGroup are administrator-only.
  @UseGuards(JwtAuthGuard)
  @Query(() => [TorrentGroup])
  async torrentGroups(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<TorrentGroup[]> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.preferencesService.findCatalog();
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => UserPreferences)
  async setAllowCinemaReleases(
    @CurrentUser() principal: AuthPrincipal,
    @Args('allowed') allowed: boolean,
  ): Promise<UserPreferences> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.preferencesService.setAllowCinemaReleases(
      principal.id,
      allowed,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => UserPreferences, {
    description:
      "Replaces the caller's three acquisition windows in one write. All three are always given — there is no partial update, because the form saves them together.",
  })
  async setAcquisitionWindows(
    @CurrentUser() principal: AuthPrincipal,
    @Args('theatrical') theatrical: boolean,
    @Args('digital') digital: boolean,
    @Args('physical') physical: boolean,
  ): Promise<UserPreferences> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.preferencesService.setAcquisitionWindows(principal.id, {
      theatrical,
      digital,
      physical,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => UserPreferences)
  async setAudioMandatory(
    @CurrentUser() principal: AuthPrincipal,
    @Args('mandatory') mandatory: boolean,
  ): Promise<UserPreferences> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.preferencesService.setAudioMandatory(principal.id, mandatory);
  }

  // Spec 103, REQ-2
  @UseGuards(JwtAuthGuard)
  @Mutation(() => UserPreferences)
  async setSubtitleSearch(
    @CurrentUser() principal: AuthPrincipal,
    @Args('enabled') enabled: boolean,
  ): Promise<UserPreferences> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.preferencesService.setSubtitleSearch(principal.id, enabled);
  }

  // Spec 110, REQ-1
  @UseGuards(JwtAuthGuard)
  @Mutation(() => UserPreferences)
  async setAudioVariantDetection(
    @CurrentUser() principal: AuthPrincipal,
    @Args('enabled') enabled: boolean,
  ): Promise<UserPreferences> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.preferencesService.setAudioVariantDetection(
      principal.id,
      enabled,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => [Language])
  async setPreferredTrackLanguages(
    @CurrentUser() principal: AuthPrincipal,
    @Args('kind', { type: () => LanguageTrackKind }) kind: LanguageTrackKind,
    @Args('tags', { type: () => [String] }) tags: string[],
  ): Promise<Language[]> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.languagesService.setPreferredTrackLanguagesFor(
      principal.id,
      kind,
      tags,
    );
  }

  @UseGuards(AdminGuard)
  @Mutation(() => TorrentGroup)
  async createTorrentGroup(@Args('name') name: string): Promise<TorrentGroup> {
    return this.preferencesService.createTorrentGroup(name);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => Boolean)
  async deleteTorrentGroup(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    return this.preferencesService.deleteTorrentGroup(id);
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => [TorrentGroup])
  async setPreferredTorrentGroups(
    @CurrentUser() principal: AuthPrincipal,
    @Args('scope', { type: () => TorrentGroupScope }) scope: TorrentGroupScope,
    @Args('ids', { type: () => [Int] }) ids: number[],
  ): Promise<TorrentGroup[]> {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return this.preferencesService.setPreferredTorrentGroupsFor(
      principal.id,
      scope,
      ids,
    );
  }
}
