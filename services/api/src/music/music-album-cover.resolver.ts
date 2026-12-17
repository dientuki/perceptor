import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicAlbumCoverService } from './music-album-cover.service';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicAlbumCoverInput } from './dto/music-album-cover.input';

// Spec 174, REQ-8 REQ-10 REQ-12
@Resolver()
export class MusicAlbumCoverResolver {
  constructor(private readonly covers: MusicAlbumCoverService) {}

  @Mutation(() => MusicAlbum, {
    name: 'setMusicAlbumCover',
    description:
      "REQ-8/REQ-10/REQ-11: sets the album's uploaded cover, or resets it to the automatic cover with `cover: null`. Marks the album owed a retag when it holds a filed, non-adopted track.",
  })
  setMusicAlbumCover(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('cover', { type: () => MusicAlbumCoverInput, nullable: true })
    cover: MusicAlbumCoverInput | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbum> {
    return this.covers.set(
      albumId,
      cover ?? null,
      principal.type === 'user' ? principal.id : '',
    );
  }

  @Query(() => String, {
    name: 'musicAlbumUploadedCover',
    nullable: true,
    description:
      "REQ-12: the album's uploaded cover as a base64 JPEG whose side is at most `size` (100–3000, clamped), or null when the album has none. Same ownership rule as `musicAlbum`.",
  })
  musicAlbumUploadedCover(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('size', { type: () => Int }) size: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<string | null> {
    return this.covers.uploaded(
      albumId,
      size,
      principal.type === 'user' ? principal.id : '',
    );
  }
}
