import { UseGuards } from '@nestjs/common';
import {
  Args,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { MusicCoverCheckOutcome } from '@prisma/client';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import { AdminGuard } from '@/auth/guards/admin.guard';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicCoverCheckService } from './music-cover-check.service';
import {
  MusicCoverCheck,
  MusicCoverCheckItemDetails,
} from './entities/music-cover-check.entity';
import { MusicAlbumCoverMismatch } from './entities/music-album-cover-mismatch.entity';
import { MusicFileCoverInput } from './dto/music-file-cover.input';

const requireService = (principal: AuthPrincipal) => {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
};

// Spec 182, REQ-4 REQ-7 REQ-8
@Resolver(() => MusicAlbum)
export class MusicCoverCheckResolver {
  constructor(private readonly checks: MusicCoverCheckService) {}

  @ResolveField(() => MusicAlbumCoverMismatch, {
    nullable: true,
    description:
      'Null when the album is not mixed, or while a retag is owed, queued or running (REQ-4).',
  })
  coverMismatch(
    @Parent() album: MusicAlbum,
  ): Promise<MusicAlbumCoverMismatch | null> {
    return this.checks.mismatch(album.id);
  }

  @UseGuards(AdminGuard)
  @Query(() => MusicCoverCheck, {
    name: 'musicCoverCheck',
    nullable: true,
    description:
      'Administrator only. The latest check, null when none ever ran.',
  })
  musicCoverCheck(): Promise<MusicCoverCheck | null> {
    return this.checks.latest();
  }

  @UseGuards(AdminGuard)
  @Mutation(() => MusicCoverCheck, {
    name: 'startMusicCoverCheck',
    description: 'Administrator only.',
  })
  startMusicCoverCheck(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicCoverCheck> {
    return this.checks.start(principal.type === 'user' ? principal.id : '');
  }

  @AllowService()
  @Query(() => MusicCoverCheckItemDetails, {
    name: 'musicCoverCheckItem',
    description:
      'Worker only (service token). Claims the item, like musicRetagItem.',
  })
  musicCoverCheckItem(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicCoverCheckItemDetails> {
    requireService(principal);
    return this.checks.claim(id);
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicCoverCheckItemFinished',
    description:
      'Worker only (service token). `cover` is non-null only when `outcome` is READ.',
  })
  musicCoverCheckItemFinished(
    @Args('id', { type: () => Int }) id: number,
    @Args('outcome', { type: () => MusicCoverCheckOutcome })
    outcome: MusicCoverCheckOutcome,
    @Args('cover', { type: () => MusicFileCoverInput, nullable: true })
    cover: MusicFileCoverInput | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    requireService(principal);
    return this.checks.finished(id, outcome, cover ?? null);
  }
}
