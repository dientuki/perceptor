import { Resolver, ResolveField, Parent, Int } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicLibraryService } from './music-library.service';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';

@Resolver(() => MusicAlbum)
export class MusicAlbumResolver {
  constructor(private readonly library: MusicLibraryService) {}

  @ResolveField(() => MusicArtist)
  async artist(@Parent() album: MusicAlbum) {
    return this.library.artistOf(album.artistId);
  }

  @ResolveField(() => Boolean)
  async inLibrary(@Parent() album: MusicAlbum, @CurrentUser() principal: AuthPrincipal) {
    return this.library.isAlbumInLibrary(album.id, principal.type === 'user' ? principal.id : '');
  }

  // Spec 126, REQ-9
  @ResolveField(() => Int)
  async otherOwners(@Parent() album: MusicAlbum, @CurrentUser() principal: AuthPrincipal) {
    return this.library.otherAlbumOwners(album.id, principal.type === 'user' ? principal.id : '');
  }

  @ResolveField(() => [MusicTrack])
  async tracks(@Parent() album: MusicAlbum) {
    return this.library.tracksOf(album.id);
  }

  @ResolveField(() => Int)
  async downloadedTrackCount(@Parent() album: MusicAlbum) {
    return this.library.downloadedTrackCount(album.id);
  }
}
