import { UseGuards } from '@nestjs/common';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { YoutubeLinkService } from './youtube-link.service';
import { YoutubeAlbumImport } from './entities/youtube-link-import.entity';

// Spec 161, REQ-7
@Resolver(() => YoutubeAlbumImport)
export class YoutubeAlbumImportResolver {
  constructor(private readonly links: YoutubeLinkService) {}

  @UseGuards(JwtAuthGuard)
  @Query(() => [YoutubeAlbumImport], {
    description:
      "The caller's album imports still READING or FAILED, newest first (REQ-7).",
  })
  youtubeAlbumImports(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<YoutubeAlbumImport[]> {
    return this.links.list(this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Query(() => YoutubeAlbumImport, {
    nullable: true,
    description:
      "One of the caller's album imports; null for another user's or an unknown id.",
  })
  youtubeAlbumImport(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<YoutubeAlbumImport | null> {
    return this.links.get(id, this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => Boolean, {
    description:
      'Removes a READING or FAILED album import; a READING one is cancelled (REQ-7, REQ-15).',
  })
  dismissYoutubeAlbumImport(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    return this.links.dismiss(id, this.userId(principal));
  }

  private userId(principal: AuthPrincipal): string {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return principal.id;
  }
}
