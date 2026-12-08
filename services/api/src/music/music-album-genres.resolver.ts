import { Args, Int, Mutation, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicAlbumGenresService } from './music-album-genres.service';
import { MusicAlbum } from './entities/music-album.entity';

// Spec 144, REQ-1 REQ-4
@Resolver()
export class MusicAlbumGenresResolver {
  constructor(private readonly genres: MusicAlbumGenresService) {}

  @Mutation(() => MusicAlbum, {
    name: 'setMusicAlbumGenres',
    description:
      'Null restores the catalog genres (REQ-4). Returns the album with its effective genres.',
  })
  setMusicAlbumGenres(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('genres', { type: () => [String], nullable: true })
    genres: string[] | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbum> {
    return this.genres.set(
      albumId,
      genres ?? null,
      principal.type === 'user' ? principal.id : '',
    );
  }
}
