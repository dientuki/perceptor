import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { EmbedAlbum } from '@/clients/spotify-embed/parse';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import { catalogArtistFromMusicBrainz } from '@/music/catalog/from-musicbrainz';
import { LayoutTrack } from '@/music/catalog/musicbrainz-release-match';
import {
  CatalogAlbum,
  CatalogAlbumDetail,
  CatalogArtist,
  CatalogTrack,
} from '@/music/catalog/types';
import { splitSpotifyArtistLine } from '@/music/track-artists';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { primaryArtist } from './recording-match';
import { stripSharedTitleSuffix } from './shared-title-suffix';
import {
  findOnApple,
  findOnMusicBrainz,
  findRegistered,
  layoutOf,
  MusicBrainzMatch,
} from './album-link-match';

// https://open.spotify.com
const SPOTIFY_SITE = 'https://open.spotify.com';
// Spec 154, REQ-2
const VARIOUS_ARTISTS = 'Various Artists';

function tracksOfPage(
  page: EmbedAlbum,
  layout: LayoutTrack[] | null,
): CatalogTrack[] {
  const titles = stripSharedTitleSuffix(
    page.entries.map((entry) => entry.title),
  );
  return page.entries.map((entry, index) => ({
    recordingMbid: null,
    discNumber: layout?.[index].discNumber ?? 1,
    position: layout?.[index].position ?? index + 1,
    title: titles[index],
    durationMs: entry.durationMs,
    artistCredit: entry.artistLine.replace(/\s/gu, ' '),
    artistMbids: [],
    artists: splitSpotifyArtistLine(entry.artistLine),
    recordingDisambiguation: null,
    sourceTrackId: entry.spotifyTrackId,
  }));
}

function queryOf(page: EmbedAlbum, durations: (number | null)[]) {
  return { name: page.name, artistLine: page.artistLine, durations };
}

// Spec 142, REQ-11 NFR-3
@Injectable()
export class SpotifyAlbumRegistrar {
  private readonly logger = new Logger(SpotifyAlbumRegistrar.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embed: SpotifyEmbedClient,
    private readonly catalog: CatalogSourcesService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
  ) {}

  // Spec 148, REQ-4
  async tracksOf(spotifyId: string): Promise<CatalogTrack[]> {
    const page = await this.embed.album(spotifyId);
    const durations = page.entries.map((entry) => entry.durationMs);
    const apple = await this.findOnApple(page, durations);
    const musicBrainz = apple
      ? null
      : await this.findOnMusicBrainz(page, durations);
    return tracksOfPage(page, layoutOf(apple, musicBrainz));
  }

  async register(spotifyId: string, userId: string): Promise<number> {
    // Spec 150, REQ-6
    const existingId = await this.registration.findAlbumId(
      MusicCatalogSource.SPOTIFY,
      spotifyId,
    );
    if (existingId !== null) return this.reuse(existingId, userId);

    const page = await this.embed.album(spotifyId);
    const durations = page.entries.map((entry) => entry.durationMs);
    const registeredId = await this.findRegistered(page, durations);
    if (registeredId !== null) {
      // Spec 150, REQ-4 REQ-6
      await this.registration.joinAlbum(registeredId, [
        { source: MusicCatalogSource.SPOTIFY, sourceId: spotifyId },
      ]);
      return this.reuse(registeredId, userId);
    }

    const facts = await this.embed.albumPage(spotifyId);
    const apple = await this.findOnApple(page, durations);
    const appleArtistId = apple
      ? await this.registration.findAppleArtistId(
          apple.artistSourceId,
          apple.artistName,
        )
      : null;
    const musicBrainz =
      apple && appleArtistId !== null
        ? null
        : await this.findOnMusicBrainz(page, durations);

    const artist =
      appleArtistId ??
      (await this.musicBrainzArtist(musicBrainz)) ??
      (await this.spotifyArtist(page, facts.artistId));
    const layout = layoutOf(apple, musicBrainz);

    const content: CatalogAlbum = {
      source: MusicCatalogSource.SPOTIFY,
      sourceId: spotifyId,
      sourceUrl: `${SPOTIFY_SITE}/album/${spotifyId}`,
      mbid: null,
      editionMbid: null,
      title: page.name,
      primaryType:
        apple?.primaryType ?? musicBrainz?.group.primaryType ?? 'Album',
      secondaryTypes: [],
      firstReleaseDate: facts.releaseDate,
      barcode: null,
      coverUrl: page.coverUrl,
      coverOriginalUrl: page.coverUrl,
      genres: [],
      tracks: tracksOfPage(page, layout),
      // Spec 154, REQ-2
      compilation:
        page.artistLine.replace(/\s/gu, ' ').trim() === VARIOUS_ARTISTS,
    };
    return (await this.registration.addSpotifyAlbum(content, artist, userId))
      .id;
  }

  private async reuse(albumId: number, userId: string): Promise<number> {
    await this.registration.linkOwners(albumId, [userId]);
    return albumId;
  }

  private findRegistered(
    page: EmbedAlbum,
    durations: (number | null)[],
  ): Promise<number | null> {
    return findRegistered(this.prisma, queryOf(page, durations));
  }

  private findOnApple(
    page: EmbedAlbum,
    durations: (number | null)[],
  ): Promise<CatalogAlbumDetail | null> {
    return findOnApple(this.catalog, this.logger, queryOf(page, durations));
  }

  private findOnMusicBrainz(
    page: EmbedAlbum,
    durations: (number | null)[],
  ): Promise<MusicBrainzMatch | null> {
    return findOnMusicBrainz(
      this.musicBrainz,
      this.logger,
      queryOf(page, durations),
    );
  }

  private async musicBrainzArtist(
    match: MusicBrainzMatch | null,
  ): Promise<number | CatalogArtist | null> {
    const mbid = match?.group.artistMbid;
    if (!mbid) return null;
    return (
      (await this.registration.findArtistId(
        MusicCatalogSource.MUSICBRAINZ,
        mbid,
      )) ?? catalogArtistFromMusicBrainz(await this.musicBrainz.artist(mbid))
    );
  }

  private async spotifyArtist(
    page: EmbedAlbum,
    artistId: string | null,
  ): Promise<number | CatalogArtist> {
    if (artistId === null) {
      throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
    }
    const registered = await this.registration.findArtistId(
      MusicCatalogSource.SPOTIFY,
      artistId,
    );
    if (registered !== null) return registered;
    const name = primaryArtist(page.artistLine);
    return {
      source: MusicCatalogSource.SPOTIFY,
      sourceId: artistId,
      sourceUrl: `${SPOTIFY_SITE}/artist/${artistId}`,
      mbid: null,
      name,
      sortName: name,
      disambiguation: null,
      artistType: null,
      country: null,
      genres: [],
    };
  }
}
