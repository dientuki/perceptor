import { Resolver, ResolveField, Parent, Int } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicLibraryService } from './music-library.service';
import { MusicNewReleasesService } from './music-new-releases.service';
import { MusicEditionLabelService } from './music-edition-label.service';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';

@Resolver(() => MusicAlbum)
export class MusicAlbumResolver {
  constructor(
    private readonly library: MusicLibraryService,
    private readonly newReleases: MusicNewReleasesService,
    private readonly editionLabels: MusicEditionLabelService,
  ) {}

  // Spec 155, REQ-3
  @ResolveField(() => Boolean)
  async autoAcquire(
    @Parent() album: MusicAlbum,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return this.newReleases.autoAcquireOf(
      album.id,
      principal.type === 'user' ? principal.id : '',
    );
  }

  // Spec 155, REQ-1
  @ResolveField(() => Boolean)
  async isNewRelease(
    @Parent() album: MusicAlbum,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return this.newReleases.isNewReleaseFor(
      album,
      principal.type === 'user' ? principal.id : '',
    );
  }

  // Spec 148, REQ-11
  @ResolveField(() => String, { nullable: true })
  async editionLabel(@Parent() album: MusicAlbum) {
    return album.editionMbid
      ? this.editionLabels.labelOf(album.editionMbid, album.title)
      : null;
  }

  // Spec 169, REQ-2
  @ResolveField(() => Boolean)
  async hasJapaneseNames(@Parent() album: MusicAlbum) {
    return this.library.hasJapaneseNames(album.id);
  }

  // Spec 171, REQ-14
  @ResolveField(() => Boolean)
  async compilationLocked(@Parent() album: MusicAlbum) {
    return this.library.isCompilationLocked(album.id);
  }

  // Spec 154, Amendments 0.2.0
  @ResolveField(() => String, { nullable: true })
  async compilationArtistName(@Parent() album: MusicAlbum) {
    return album.compilation ? this.library.compilationArtistName() : null;
  }

  // Spec 154, Amendments 0.2.0
  @ResolveField(() => Int, { nullable: true })
  async compilationArtistId(
    @Parent() album: MusicAlbum,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return album.compilation
      ? this.library.compilationArtistId(
          principal.type === 'user' ? principal.id : '',
        )
      : null;
  }

  @ResolveField(() => MusicArtist)
  async artist(@Parent() album: MusicAlbum) {
    return this.library.artistOf(album.artistId);
  }

  @ResolveField(() => Boolean)
  async inLibrary(
    @Parent() album: MusicAlbum,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return this.library.isAlbumInLibrary(
      album.id,
      principal.type === 'user' ? principal.id : '',
    );
  }

  // Spec 126, REQ-9
  @ResolveField(() => Int)
  async otherOwners(
    @Parent() album: MusicAlbum,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return this.library.otherAlbumOwners(
      album.id,
      principal.type === 'user' ? principal.id : '',
    );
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
