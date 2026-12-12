import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { YoutubePlaylistReadService } from './youtube-playlist-read.service';
import {
  YoutubePlaylistReadDetails,
  YoutubePlaylistReadInput,
  YoutubeVideoReadInput,
} from './entities/youtube-playlist-read.entity';

function assertService(principal: AuthPrincipal): void {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
}

// Spec 161, REQ-3 REQ-15
@Resolver()
export class YoutubePlaylistServiceResolver {
  constructor(private readonly reads: YoutubePlaylistReadService) {}

  @AllowService()
  @Query(() => YoutubePlaylistReadDetails, {
    name: 'youtubePlaylistReadDetails',
    description: 'Service only.',
  })
  youtubePlaylistReadDetails(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<YoutubePlaylistReadDetails> {
    assertService(principal);
    return this.reads.details(id);
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'youtubePlaylistRead',
    description:
      'Service only. Idempotent; answered error.music.download_gone once the read was cancelled.',
  })
  youtubePlaylistRead(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('playlist', { type: () => YoutubePlaylistReadInput })
    playlist: YoutubePlaylistReadInput,
  ): Promise<boolean> {
    assertService(principal);
    return this.reads.report(id, playlist);
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'youtubePlaylistReadFailed',
    description: 'Service only. Same idempotency and download_gone answer.',
  })
  youtubePlaylistReadFailed(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('errorKey', { type: () => String }) errorKey: string,
    @Args('retryable', { type: () => Boolean }) _retryable: boolean,
  ): Promise<boolean> {
    assertService(principal);
    return this.reads.reportFailed(id, errorKey);
  }

  // Spec 162, REQ-3
  @AllowService()
  @Mutation(() => Boolean, {
    name: 'youtubeVideoRead',
    description:
      'Service only. Idempotent; download_gone once the read was cancelled. Failures use youtubePlaylistReadFailed (161).',
  })
  youtubeVideoRead(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('video', { type: () => YoutubeVideoReadInput })
    video: YoutubeVideoReadInput,
  ): Promise<boolean> {
    assertService(principal);
    return this.reads.reportVideo(id, video);
  }
}
