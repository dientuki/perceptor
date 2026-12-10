import { Args, ID, Mutation, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicCompilationService } from './music-compilation.service';
import { MusicAlbum } from './entities/music-album.entity';

// Spec 154, REQ-4
@Resolver()
export class MusicCompilationResolver {
  constructor(private readonly compilations: MusicCompilationService) {}

  @Mutation(() => MusicAlbum, {
    name: 'setMusicAlbumCompilation',
    description:
      'Marks or unmarks an owned album as a compilation (REQ-4). Starts a retag when the album holds a filed file (REQ-7). Returns the album.',
  })
  setMusicAlbumCompilation(
    @Args('albumId', { type: () => ID }) albumId: string,
    @Args('compilation') compilation: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbum> {
    return this.compilations.set(
      Number(albumId),
      compilation,
      principal.type === 'user' ? principal.id : '',
    );
  }
}
