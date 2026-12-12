import { Args, Int, Mutation, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicAlbumTitleService } from './music-album-title.service';

// Spec 144, REQ-16 REQ-20
@Resolver()
export class MusicAlbumTitleResolver {
  constructor(private readonly titles: MusicAlbumTitleService) {}

  @Mutation(() => MusicAlbum, {
    name: 'setMusicAlbumTitle',
    description:
      'Null restores the catalog title (REQ-20). Returns the album; when it has a library folder\nthe title changes only once the rename succeeds, so read `lastRetag`.',
  })
  setMusicAlbumTitle(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('title', { type: () => String, nullable: true })
    title: string | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbum> {
    return this.titles.set(
      albumId,
      title ?? null,
      principal.type === 'user' ? principal.id : '',
    );
  }
}
