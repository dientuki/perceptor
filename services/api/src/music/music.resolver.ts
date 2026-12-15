import { Resolver, Query, Mutation, Args, Int } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { TitleRemoval } from '@/media/entities/title-removal.entity';
import { MusicSearchService } from './music-search.service';
import { MusicNewReleasesService } from './music-new-releases.service';
import { MusicRegistrationService } from './music-registration.service';
import { EditionReference, MusicLibraryService } from './music-library.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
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

// Spec 142, REQ-13 AC-13
function parseEditionReference(
  editionMbid: string | null | undefined,
  editionSourceId: string | null | undefined,
): EditionReference {
  const mbid = editionMbid ?? null;
  const sourceId = editionSourceId ?? null;
  if (mbid !== null && sourceId === null) return { editionMbid: mbid };
  if (mbid === null && sourceId !== null) return { editionSourceId: sourceId };
  throw i18nError.badRequest(ERROR_KEYS.MUSIC_INVALID_CATALOG_REFERENCE);
}

// Spec 125, REQ-2
@Resolver()
export class MusicResolver {
  constructor(
    private readonly capabilities: MediaCapabilitiesService,
    private readonly search: MusicSearchService,
    private readonly registration: MusicRegistrationService,
    private readonly library: MusicLibraryService,
    private readonly newReleases: MusicNewReleasesService,
  ) {}

  // Spec 155, REQ-1 REQ-2
  @Query(() => [MusicAlbum], {
    name: 'newMusicReleases',
    description:
      "The caller's new releases, ordered for the home carousel (spec 155, REQ-1 REQ-2). The `artist` field is resolved as today.",
  })
  async newMusicReleases(@CurrentUser() principal: AuthPrincipal) {
    await this.capabilities.assertMusicEnabled();
    return this.newReleases.list(callerId(principal));
  }

  // Spec 155, REQ-3
  @Mutation(() => MusicAlbum, {
    name: 'setMusicAlbumAutoAcquire',
    description:
      "Ticks or unticks the caller's automatic download of a new release; ticking owns the album (spec 155, REQ-3).",
  })
  async setMusicAlbumAutoAcquire(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('enabled', { type: () => Boolean }) enabled: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.newReleases.setAutoAcquire(
      albumId,
      callerId(principal),
      enabled,
    );
  }

  @Query(() => MusicSearchResults, { name: 'searchMusic' })
  async searchMusic(
    @Args('query') query: string,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.search.search(query, callerId(principal));
  }

  @Query(() => MusicLibraryPage, { name: 'musicLibraryPage' })
  async musicLibraryPage(
    @Args('view', {
      type: () => MusicLibraryView,
      defaultValue: MusicLibraryView.ALBUMS,
    })
    view: MusicLibraryView,
    @Args('sort', {
      type: () => MusicAlbumSort,
      defaultValue: MusicAlbumSort.ARTIST,
    })
    sort: MusicAlbumSort,
    @Args('genre', { type: () => String, nullable: true })
    genre: string | null | undefined,
    @Args('page', { type: () => Int, defaultValue: 1 }) page: number,
    @Args('pageSize', { type: () => Int, defaultValue: 24 }) pageSize: number,
    @Args('search', { type: () => String, nullable: true })
    search: string | null | undefined,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.library.page(
      callerId(principal),
      view,
      sort,
      genre,
      page,
      pageSize,
      search,
    );
  }

  @Query(() => MusicArtist, { name: 'musicArtist', nullable: true })
  async musicArtist(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.library.findArtist(id, callerId(principal));
  }

  @Query(() => MusicAlbum, { name: 'musicAlbum', nullable: true })
  async musicAlbum(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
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
    @Args('sourceId', { type: () => String, nullable: true })
    sourceId?: string | null,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.registration.addArtistByReference(
      { mbid, source, sourceId },
      callerId(principal),
    );
  }

  @Mutation(() => MusicArtist, {
    name: 'refreshMusicArtist',
    description:
      'Starts a discography re-read of a followed artist and returns at once (spec 145, REQ-9).',
  })
  async refreshMusicArtist(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.registration.refreshArtist(id, callerId(principal));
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
    @Args('sourceId', { type: () => String, nullable: true })
    sourceId?: string | null,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.registration.addAlbumByReference(
      { mbid, source, sourceId },
      callerId(principal),
    );
  }

  @Mutation(() => MusicAlbum, {
    name: 'setMusicAlbumEdition',
    description:
      'Since 151, switching to a different edition replaces the album (REQ-1). With files or work in flight and force not set it is refused with error.music.album_replace_required. With force, it returns the album still on its current edition while the clean runs; lastClean.switchAfter is true.',
  })
  async setMusicAlbumEdition(
    @Args('albumId', { type: () => Int }) albumId: number,
    @CurrentUser() principal: AuthPrincipal,
    @Args('editionMbid', { type: () => String, nullable: true })
    editionMbid?: string | null,
    @Args('editionSourceId', { type: () => String, nullable: true })
    editionSourceId?: string | null,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force?: boolean | null,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.library.setEdition(
      albumId,
      parseEditionReference(editionMbid, editionSourceId),
      callerId(principal),
      force ?? false,
    );
  }

  @Mutation(() => TitleRemoval, { name: 'removeMusicArtist' })
  async removeMusicArtist(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return this.library.removeArtist(id, callerId(principal));
  }

  @Mutation(() => TitleRemoval, { name: 'removeMusicAlbum' })
  async removeMusicAlbum(
    @Args('id', { type: () => Int }) id: number,
    @CurrentUser() principal: AuthPrincipal,
  ) {
    return this.library.removeAlbum(id, callerId(principal));
  }

  @Mutation(() => MusicAlbum, {
    name: 'reenrichMusicAlbum',
    description:
      'Runs MusicBrainz enrichment again for an ITUNES or SPOTIFY album (148 REQ-8). Any owner.\nWith musicBrainzUrl, only that release group is searched (167 REQ-4).',
  })
  async reenrichMusicAlbum(
    @Args('albumId', { type: () => Int }) albumId: number,
    @CurrentUser() principal: AuthPrincipal,
    @Args('musicBrainzUrl', { type: () => String, nullable: true })
    musicBrainzUrl?: string | null,
  ) {
    await this.capabilities.assertMusicEnabled();
    return this.library.reenrichAlbum(
      albumId,
      callerId(principal),
      musicBrainzUrl,
    );
  }
}
