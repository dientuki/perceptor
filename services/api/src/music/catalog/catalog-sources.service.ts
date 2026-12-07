import { Injectable } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { DISCOGS_TOKEN_SETTING, DiscogsClient } from '@/clients/discogs/client';
import { ItunesClient } from '@/clients/itunes/client';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { RequestPriority } from '@/clients/request-gate';
import { SettingsService } from '@/settings/settings.service';
import { catalogArtistFromMusicBrainz, catalogSummaryFromMusicBrainz } from './from-musicbrainz';
import {
  CatalogAlbumDetail,
  CatalogAlbumSummary,
  CatalogArtist,
  ExternalCatalogSource,
} from './types';

export interface CatalogSearchResult {
  artists: CatalogArtist[];
  albums: CatalogAlbumSummary[];
}

// Spec 140, REQ-1 REQ-2 REQ-3
@Injectable()
export class CatalogSourcesService {
  constructor(
    private readonly settings: SettingsService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly discogs: DiscogsClient,
    private readonly itunes: ItunesClient,
  ) {}

  // Spec 140, REQ-5
  async enabledSources(): Promise<MusicCatalogSource[]> {
    const map = await this.settings.getMap();
    const sources: MusicCatalogSource[] = [MusicCatalogSource.MUSICBRAINZ];
    if (
      map['music_catalog_discogs_enabled'] !== 'false' &&
      (map[DISCOGS_TOKEN_SETTING] ?? '').trim() !== ''
    ) {
      sources.push(MusicCatalogSource.DISCOGS);
    }
    if (map['music_catalog_itunes_enabled'] !== 'false') sources.push(MusicCatalogSource.ITUNES);
    return sources;
  }

  async isEnabled(source: MusicCatalogSource): Promise<boolean> {
    return (await this.enabledSources()).includes(source);
  }

  // Spec 140, REQ-4
  async search(source: MusicCatalogSource, query: string): Promise<CatalogSearchResult> {
    if (source === MusicCatalogSource.MUSICBRAINZ) {
      const [artists, groups] = await Promise.all([
        this.musicBrainz.searchArtists(query),
        this.musicBrainz.searchReleaseGroups(query),
      ]);
      return {
        artists: artists.map(catalogArtistFromMusicBrainz),
        albums: groups.map(catalogSummaryFromMusicBrainz),
      };
    }
    const client = this.external(source);
    const [artists, albums] = await Promise.all([
      client.searchArtists(query),
      client.searchAlbums(query),
    ]);
    return { artists, albums };
  }

  async artist(
    source: MusicCatalogSource,
    sourceId: string,
    priority?: RequestPriority,
  ): Promise<CatalogArtist> {
    if (source === MusicCatalogSource.MUSICBRAINZ) {
      return catalogArtistFromMusicBrainz(await this.musicBrainz.artist(sourceId));
    }
    return this.external(source).artist(sourceId, priority);
  }

  // Spec 140, REQ-11
  async searchArtists(
    source: MusicCatalogSource,
    name: string,
    priority?: RequestPriority,
  ): Promise<CatalogArtist[]> {
    if (source === MusicCatalogSource.MUSICBRAINZ) {
      return (await this.musicBrainz.searchArtists(name)).map(catalogArtistFromMusicBrainz);
    }
    return this.external(source).searchArtists(name, priority);
  }

  // Spec 140, REQ-12
  async albumsOfArtist(
    source: MusicCatalogSource,
    sourceId: string,
    priority?: RequestPriority,
  ): Promise<CatalogAlbumSummary[]> {
    if (source === MusicCatalogSource.MUSICBRAINZ) {
      const groups = await this.musicBrainz.releaseGroupsOfArtist(sourceId);
      return groups.map(catalogSummaryFromMusicBrainz);
    }
    return this.external(source).albumsOfArtist(sourceId, priority);
  }

  // Spec 140, REQ-8
  async album(
    source: ExternalCatalogSource,
    sourceId: string,
    priority?: RequestPriority,
  ): Promise<CatalogAlbumDetail> {
    return this.external(source).album(sourceId, priority);
  }

  // Spec 140, REQ-13
  async albumByBarcode(
    source: ExternalCatalogSource,
    barcode: string,
    priority?: RequestPriority,
  ): Promise<CatalogAlbumSummary | null> {
    return source === MusicCatalogSource.DISCOGS
      ? this.discogs.albumByBarcode(barcode, priority)
      : this.itunes.albumByUpc(barcode, priority);
  }

  private external(source: ExternalCatalogSource): DiscogsClient | ItunesClient {
    return source === MusicCatalogSource.DISCOGS ? this.discogs : this.itunes;
  }
}
