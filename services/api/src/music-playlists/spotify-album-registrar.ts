import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { EmbedAlbum } from '@/clients/spotify-embed/parse';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbReleaseGroup } from '@/clients/musicbrainz/types';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import { catalogArtistFromMusicBrainz } from '@/music/catalog/from-musicbrainz';
import { normalizeAlbumTitle, normalizeArtistName } from '@/music/catalog/album-match';
import {
  inPlayingOrder,
  LayoutTrack,
  preferredOfOneGroup,
  sameDurations,
  sameReleaseTitle,
} from '@/music/catalog/musicbrainz-release-match';
import {
  editionsWithTrackCount,
  preferredReleases,
  ReleaseOfGroup,
  searchableTitle,
} from '@/music/musicbrainz-releases';
import {
  CATALOG_SOURCE_PRIORITY,
  CatalogAlbum,
  CatalogAlbumDetail,
  CatalogArtist,
  CatalogTrack,
} from '@/music/catalog/types';
import { splitSpotifyArtistLine } from '@/music/track-artists';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { primaryArtist } from './recording-match';

const MAX_APPLE_CANDIDATES = 5;
// https://open.spotify.com
const SPOTIFY_SITE = 'https://open.spotify.com';
// Spec 154, REQ-2
const VARIOUS_ARTISTS = 'Various Artists';

type MusicBrainzMatch = { release: ReleaseOfGroup; group: MbReleaseGroup };

function sameArtist(name: string, artistLine: string): boolean {
  const theirs = normalizeArtistName(name);
  return [artistLine, primaryArtist(artistLine)].some(
    (mine) => normalizeArtistName(mine) === theirs,
  );
}

function layoutOf(
  apple: CatalogAlbumDetail | null,
  musicBrainz: MusicBrainzMatch | null,
): LayoutTrack[] | null {
  return apple
    ? inPlayingOrder(apple.tracks)
    : musicBrainz
      ? inPlayingOrder(musicBrainz.release.tracks)
      : null;
}

function tracksOfPage(page: EmbedAlbum, layout: LayoutTrack[] | null): CatalogTrack[] {
  return page.entries.map((entry, index) => ({
    recordingMbid: null,
    discNumber: layout?.[index].discNumber ?? 1,
    position: layout?.[index].position ?? index + 1,
    title: entry.title,
    durationMs: entry.durationMs,
    isrcs: [],
    artistCredit: entry.artistLine.replace(/\s/gu, ' '),
    artistMbids: [],
    artists: splitSpotifyArtistLine(entry.artistLine),
    recordingDisambiguation: null,
    sourceTrackId: entry.spotifyTrackId,
  }));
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
    const musicBrainz = apple ? null : await this.findOnMusicBrainz(page, durations);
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
      ? await this.registration.findAppleArtistId(apple.artistSourceId, apple.artistName)
      : null;
    const musicBrainz =
      apple && appleArtistId !== null ? null : await this.findOnMusicBrainz(page, durations);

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
      primaryType: apple?.primaryType ?? musicBrainz?.group.primaryType ?? 'Album',
      secondaryTypes: [],
      firstReleaseDate: facts.releaseDate,
      barcode: null,
      coverUrl: page.coverUrl,
      coverOriginalUrl: page.coverUrl,
      genres: [],
      tracks: tracksOfPage(page, layout),
      // Spec 154, REQ-2
      compilation: page.artistLine.replace(/\s/gu, ' ').trim() === VARIOUS_ARTISTS,
    };
    return (await this.registration.addSpotifyAlbum(content, artist, userId)).id;
  }

  private async reuse(albumId: number, userId: string): Promise<number> {
    await this.registration.linkOwners(albumId, [userId]);
    return albumId;
  }

  // Spec 142, REQ-11 AC-8
  private async findRegistered(
    page: EmbedAlbum,
    durations: (number | null)[],
  ): Promise<number | null> {
    const title = normalizeAlbumTitle(page.name);
    const albums = (
      await this.prisma.musicAlbum.findMany({
        select: { id: true, title: true, source: true, artistId: true },
        orderBy: { id: 'asc' },
      })
    )
      .filter((album) => normalizeAlbumTitle(album.title) === title)
      .sort(
        (a, b) =>
          CATALOG_SOURCE_PRIORITY.indexOf(a.source) - CATALOG_SOURCE_PRIORITY.indexOf(b.source),
      );
    for (const album of albums) {
      const artist = await this.prisma.musicArtist.findUnique({
        where: { id: album.artistId },
        select: { name: true },
      });
      if (!artist || !sameArtist(artist.name, page.artistLine)) continue;
      const tracks = await this.prisma.musicTrack.findMany({
        where: { albumId: album.id },
        select: { discNumber: true, position: true, durationMs: true },
      });
      if (sameDurations(durations, tracks)) return album.id;
    }
    return null;
  }

  private async findOnApple(
    page: EmbedAlbum,
    durations: (number | null)[],
  ): Promise<CatalogAlbumDetail | null> {
    const source = MusicCatalogSource.ITUNES;
    if (!(await this.catalog.isEnabled(source))) return null;
    const title = normalizeAlbumTitle(page.name);
    try {
      const found = await this.catalog.searchAlbums(
        source,
        `${primaryArtist(page.artistLine)} ${searchableTitle(page.name)}`,
      );
      const candidates = found
        .filter(
          (album) =>
            normalizeAlbumTitle(album.title) === title &&
            sameArtist(album.artistName, page.artistLine) &&
            (album.trackCount ?? durations.length) === durations.length,
        )
        .slice(0, MAX_APPLE_CANDIDATES);
      for (const candidate of candidates) {
        const detail = await this.catalog.album(source, candidate.sourceId);
        if (sameDurations(durations, detail.tracks)) return detail;
      }
    } catch (error) {
      if (!(error instanceof CatalogSourceError)) throw error;
      this.logger.warn(`Apple Music not consulted for ${page.name}: ${error.reason}`);
    }
    return null;
  }

  private async findOnMusicBrainz(
    page: EmbedAlbum,
    durations: (number | null)[],
  ): Promise<MusicBrainzMatch | null> {
    const fits = (release: ReleaseOfGroup) =>
      sameReleaseTitle(page.name, release.title) && sameDurations(durations, release.tracks);
    try {
      const groups = (
        await this.musicBrainz.searchAlbumReleaseGroups(
          searchableTitle(page.name),
          primaryArtist(page.artistLine),
        )
      ).filter(
        (group) =>
          sameReleaseTitle(page.name, group.title) &&
          sameArtist(group.artistName, page.artistLine),
      );
      const editions = await editionsWithTrackCount(
        this.musicBrainz,
        groups.map((group) => group.mbid),
        durations.length,
      );
      // Spec 142, REQ-17
      const artistMbid = groups[0]?.artistMbid;
      const country =
        editions.length > 1 && artistMbid
          ? (await this.musicBrainz.artist(artistMbid)).country
          : null;
      const originOf = (releaseGroupMbid: string) => ({
        year: groups.find((group) => group.mbid === releaseGroupMbid)?.year ?? null,
        country,
      });
      const release = preferredOfOneGroup(
        await preferredReleases(this.musicBrainz, editions, originOf, fits),
      );
      if (!release) return null;
      return { release, group: groups.find((g) => g.mbid === release.releaseGroupMbid)! };
    } catch (error) {
      this.logger.warn(
        `MusicBrainz not consulted for ${page.name}: ${(error as Error).message}`,
      );
      return null;
    }
  }

  private async musicBrainzArtist(
    match: MusicBrainzMatch | null,
  ): Promise<number | CatalogArtist | null> {
    const mbid = match?.group.artistMbid;
    if (!mbid) return null;
    return (
      (await this.registration.findArtistId(MusicCatalogSource.MUSICBRAINZ, mbid)) ??
      catalogArtistFromMusicBrainz(await this.musicBrainz.artist(mbid))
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
