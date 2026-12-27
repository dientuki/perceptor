import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { MusicAlbumGainOutcome } from '@prisma/client';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicAlbumGainService } from './music-album-gain.service';
import { MusicAlbumGainDetails } from './entities/music-album-gain.entity';

function assertService(principal: AuthPrincipal): void {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
}

// Spec 178, REQ-10
@Resolver()
export class MusicAlbumGainResolver {
  constructor(private readonly gains: MusicAlbumGainService) {}

  @AllowService()
  @Query(() => MusicAlbumGainDetails, { name: 'musicAlbumGain' })
  musicAlbumGain(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbumGainDetails> {
    assertService(principal);
    return this.gains.claim(id);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicAlbumGainStarted' })
  musicAlbumGainStarted(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    assertService(principal);
    return this.gains.started(id);
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicAlbumGainFinished',
    description:
      '`reasonKey` is set only when FAILED. `written` is the number of files changed.',
  })
  musicAlbumGainFinished(
    @Args('id', { type: () => Int }) id: number,
    @Args('outcome', { type: () => MusicAlbumGainOutcome })
    outcome: MusicAlbumGainOutcome,
    @Args('written', { type: () => Int }) written: number,
    @Args('reasonKey', { type: () => String, nullable: true })
    reasonKey: string | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    assertService(principal);
    return this.gains.finished(id, outcome, written, reasonKey ?? null);
  }
}
