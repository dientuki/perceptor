import { Resolver, ResolveField, Parent } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicLibraryService } from './music-library.service';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicCatalogLink } from './entities/music-catalog-link.entity';
import { MusicArtistAppearance } from './entities/music-artist-appearance.entity';

@Resolver(() => MusicArtist)
export class MusicArtistResolver {
  constructor(private readonly library: MusicLibraryService) {}

  @ResolveField(() => Boolean)
  async followed(
    @Parent() artist: MusicArtist,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return this.library.isFollowed(
      artist.id,
      principal.type === 'user' ? principal.id : '',
    );
  }

  @ResolveField(() => Boolean)
  async discographyPending(@Parent() artist: MusicArtist) {
    return this.library.isDiscographyPending(artist);
  }

  // Spec 140, REQ-9
  @ResolveField(() => [MusicCatalogLink])
  async catalogLinks(@Parent() artist: MusicArtist) {
    return this.library.catalogLinksOf(artist.id);
  }

  @ResolveField(() => [MusicAlbum])
  async albums(@Parent() artist: MusicArtist) {
    return this.library.albumsOf(artist.id);
  }

  // Spec 154, REQ-14
  @ResolveField(() => [MusicArtistAppearance], {
    description:
      'Compilations the caller owns with a track linked to this artist (REQ-14).',
  })
  async appearsOn(
    @Parent() artist: MusicArtist,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return this.library.appearancesOf(
      artist.id,
      principal.type === 'user' ? principal.id : '',
    );
  }
}
