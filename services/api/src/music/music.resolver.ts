import { Resolver, Query, Mutation, Args, Int } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { TitleRemoval } from '@/media/entities/title-removal.entity';
import { MusicSearchService } from './music-search.service';
import { MusicRegistrationService } from './music-registration.service';
import { MusicLibraryService } from './music-library.service';
import { MusicSearchResults } from './entities/music-search-results.entity';
import { MusicLibraryPage } from './entities/music-library-page.entity';
import { MusicLibraryView } from './entities/music-library-view.enum';
import { MusicAlbumSort } from './entities/music-album-sort.enum';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicEdition } from './entities/music-edition.entity';
import { MusicCatalogSource } from './entities/music-catalog.enum';

function callerId(principal: AuthPrincipal): string {
  return principal.type === 'user' ? principal.id : '';
}

// Spec 125, REQ-2
@Resolver()
export class MusicResolver {
  constructor(
    private readonly capabilities: MediaCapabilitiesService,
    private readonly search: MusicSearchService,
    private readonly registration: MusicRegistrationService,
    private readonly library: MusicLibraryService,
  ) {}

  @Query(() => MusicSearchResults, { name: 'searchMusic' })
  async searchMusic(@Args('query') query: string, @CurrentUser() principal: AuthPrincipal) {
    await this.capabilities.assertMusicEnabled();
    return this.search.search(query, callerId(principal));
  }

  @Query(() => MusicLibraryPage, { name: 'musicLibraryPage' })
  async musicLibraryPage(
    @Args('view', { type: () => MusicLibraryView, defaultValue: MusicLibraryView.ALBUMS })
    view: MusicLibraryView,
    @Args('sort', { type: () => MusicAlbumSort, defaultValue: MusicAlbumSort.ARTIST })
    sort: MusicAlbumSort,
    @Args('genre', { type: () => String, nullable: true }) genre: string | null | undefined,
    @Args('page', { type: () => Int, defaultValue: 1 }) page: number,
    @Args('pageSize', { type: () => Int, defaultValue: 24 }) pageSize: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.library.page(callerId(principal), view, sort, genre, page, pageSize);
  }

  @Query(() => MusicArtist, { name: 'musicArtist', nullable: true })
  async musicArtist(@Args('id', { type: () => Int }) id: number, @CurrentUser() principal: AuthPrincipal) {
    await this.capabilities.assertMusicEnabled();
    return this.library.findArtist(id, callerId(principal));
  }

  @Query(() => MusicAlbum, { name: 'musicAlbum', nullable: true })
  async musicAlbum(@Args('id', { type: () => Int }) id: number, @CurrentUser() principal: AuthPrincipal) {
    await this.capabilities.assertMusicEnabled();
    return this.library.findAlbum(id, callerId(principal));
  }

  @Query(() => [MusicEdition], { name: 'musicAlbumEditions' })
  async musicAlbumEditions(
    @Args('albumId', { type: () => Int }) albumId: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.library.editions(albumId, callerId(principal));
  }

  @Mutation(() => MusicArtist, {
    name: 'addMusicArtist',
    description:
      'Registers the artist and follows its whole discography. Returns before the discography arrives.',
  })
  async addMusicArtist(
    @CurrentUser() principal: AuthPrincipal,
    @Args('mbid', { type: () => String, nullable: true }) mbid?: string | null,
    @Args('source', { type: () => MusicCatalogSource, nullable: true })
    source?: MusicCatalogSource | null,
    @Args('sourceId', { type: () => String, nullable: true }) sourceId?: string | null,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.registration.addArtistByReference({ mbid, source, sourceId }, callerId(principal));
  }

  @Mutation(() => MusicAlbum, {
    name: 'addMusicAlbum',
    description:
      "Registers one album (release group) and its artist; adds only that album to the caller's library.",
  })
  async addMusicAlbum(
    @CurrentUser() principal: AuthPrincipal,
    @Args('mbid', { type: () => String, nullable: true }) mbid?: string | null,
    @Args('source', { type: () => MusicCatalogSource, nullable: true })
    source?: MusicCatalogSource | null,
    @Args('sourceId', { type: () => String, nullable: true }) sourceId?: string | null,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.registration.addAlbumByReference({ mbid, source, sourceId }, callerId(principal));
  }

  @Mutation(() => MusicAlbum, { name: 'setMusicAlbumEdition' })
  async setMusicAlbumEdition(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('editionMbid') editionMbid: string,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.library.setEdition(albumId, editionMbid, callerId(principal));
  }

  @Mutation(() => TitleRemoval, { name: 'removeMusicArtist' })
  async removeMusicArtist(@Args('id', { type: () => Int }) id: number, @CurrentUser() principal: AuthPrincipal) {
    return this.library.removeArtist(id, callerId(principal));
  }

  @Mutation(() => TitleRemoval, { name: 'removeMusicAlbum' })
  async removeMusicAlbum(@Args('id', { type: () => Int }) id: number, @CurrentUser() principal: AuthPrincipal) {
    return this.library.removeAlbum(id, callerId(principal));
  }
}
