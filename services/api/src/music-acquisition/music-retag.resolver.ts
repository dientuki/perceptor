import {
  Args,
  Int,
  Mutation,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { MusicAlbumRenameOutcome, MusicRetagOutcome } from '@prisma/client';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicRetagService } from './music-retag.service';
import {
  MusicAlbumRenameDetails,
  MusicAlbumRetag,
  MusicRetagItemDetails,
} from './entities/music-album-retag.entity';
import { MusicFileCoverInput } from './dto/music-file-cover.input';

const requireService = (principal: AuthPrincipal) => {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
};

// Spec 144, REQ-5 REQ-9
@Resolver(() => MusicAlbum)
export class MusicRetagResolver {
  constructor(private readonly retags: MusicRetagService) {}

  @ResolveField(() => MusicAlbumRetag, {
    nullable: true,
    description:
      'The latest retag of the album, null when it was never retagged.',
  })
  lastRetag(@Parent() album: MusicAlbum): Promise<MusicAlbumRetag | null> {
    return this.retags.latest(album.id);
  }

  @Mutation(() => MusicAlbumRetag, { name: 'retagMusicAlbum' })
  retagMusicAlbum(
    @Args('albumId', { type: () => Int }) albumId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbumRetag> {
    return this.retags.start(
      albumId,
      principal.type === 'user' ? principal.id : '',
    );
  }

  @AllowService()
  @Query(() => MusicRetagItemDetails, { name: 'musicRetagItem' })
  musicRetagItem(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicRetagItemDetails> {
    requireService(principal);
    return this.retags.claim(id);
  }

  // Spec 153, REQ-7
  @AllowService()
  @Mutation(() => String, {
    name: 'stageMusicRetagCover',
    nullable: true,
    description:
      "Worker only (service token). Stages the album's catalog cover for a claimed cover-only\nitem and returns its path, or null when the album has no catalog cover or it cannot be\nfetched.",
  })
  stageMusicRetagCover(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<string | null> {
    requireService(principal);
    return this.retags.stageCover(id);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicRetagItemStarted' })
  musicRetagItemStarted(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    requireService(principal);
    return this.retags.started(id);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicRetagItemFinished' })
  musicRetagItemFinished(
    @Args('id', { type: () => Int }) id: number,
    @Args('outcome', { type: () => MusicRetagOutcome })
    outcome: MusicRetagOutcome,
    @Args('reasonKey', { type: () => String, nullable: true })
    reasonKey: string | null | undefined,
    @Args('renamedTo', {
      type: () => String,
      nullable: true,
      description:
        '`renamedTo` is the relative path the file holds when the item finished: the new one after a\nrename, null when the name was kept (173 REQ-11).',
    })
    renamedTo: string | null | undefined,
    // Spec 182, REQ-3 NFR-3
    @Args('cover', { type: () => MusicFileCoverInput, nullable: true })
    cover: MusicFileCoverInput | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    requireService(principal);
    return this.retags.finished(
      id,
      outcome,
      reasonKey ?? null,
      renamedTo ?? null,
      cover ?? null,
    );
  }

  // Spec 144, REQ-19 NFR-8
  @AllowService()
  @Query(() => MusicAlbumRenameDetails, { name: 'musicAlbumRename' })
  musicAlbumRename(
    @Args('retagId', { type: () => Int }) retagId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbumRenameDetails> {
    requireService(principal);
    return this.retags.claimRename(retagId);
  }

  // Spec 144, REQ-19 REQ-21
  @AllowService()
  @Mutation(() => Boolean, { name: 'musicAlbumRenamed' })
  musicAlbumRenamed(
    @Args('retagId', { type: () => Int }) retagId: number,
    @Args('outcome', { type: () => MusicAlbumRenameOutcome })
    outcome: MusicAlbumRenameOutcome,
    @Args('reasonKey', { type: () => String, nullable: true })
    reasonKey: string | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    requireService(principal);
    return this.retags.renamed(retagId, outcome, reasonKey ?? null);
  }
}
