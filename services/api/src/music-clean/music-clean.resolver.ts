import {
  Args,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { MusicCleanOutcome } from '@prisma/client';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicCleanService } from './music-clean.service';
import {
  MusicAlbumClean,
  MusicCleanItemDetails,
} from './entities/music-album-clean.entity';

const requireService = (principal: AuthPrincipal) => {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
};

// Spec 146, REQ-1 REQ-2 REQ-9
@Resolver(() => MusicAlbum)
export class MusicCleanResolver {
  constructor(private readonly cleans: MusicCleanService) {}

  @ResolveField(() => MusicAlbumClean, {
    nullable: true,
    description:
      'The latest clean of the album, null when it was never cleaned.',
  })
  lastClean(@Parent() album: MusicAlbum): Promise<MusicAlbumClean | null> {
    return this.cleans.latest(album.id);
  }

  @ResolveField(() => Int, {
    description:
      'Tracks holding a file Perceptor filed, the ones a whole-album clean would delete.',
  })
  cleanableTrackCount(@Parent() album: MusicAlbum): Promise<number> {
    return this.cleans.cleanableCount(album.id);
  }

  @Mutation(() => MusicAlbumClean, {
    name: 'cleanMusicAlbum',
    description:
      'Null trackIds cleans the whole album (REQ-1), else those tracks (REQ-2).',
  })
  cleanMusicAlbum(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('trackIds', { type: () => [Int], nullable: true })
    trackIds: number[] | null | undefined,
    @Args('removeAfter', {
      type: () => Boolean,
      nullable: true,
      defaultValue: false,
    })
    removeAfter: boolean | null,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbumClean> {
    return this.cleans.start(
      albumId,
      trackIds ?? null,
      removeAfter ?? false,
      principal.type === 'user' ? principal.id : '',
    );
  }

  @AllowService()
  @Query(() => MusicCleanItemDetails, { name: 'musicCleanItem' })
  musicCleanItem(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicCleanItemDetails> {
    requireService(principal);
    return this.cleans.claim(id);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicCleanItemStarted' })
  musicCleanItemStarted(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    requireService(principal);
    return this.cleans.started(id);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicCleanItemFinished' })
  musicCleanItemFinished(
    @Args('id', { type: () => Int }) id: number,
    @Args('outcome', { type: () => MusicCleanOutcome })
    outcome: MusicCleanOutcome,
    @Args('reasonKey', { type: () => String, nullable: true })
    reasonKey: string | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    requireService(principal);
    return this.cleans.finished(id, outcome, reasonKey ?? null);
  }
}
