import { Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbReleaseGroup } from '@/clients/musicbrainz/types';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import {
  normalizeAlbumTitle,
  normalizeArtistName,
} from '@/music/catalog/album-match';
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
  CatalogAlbumDetail,
} from '@/music/catalog/types';
import { primaryArtist } from './recording-match';

const MAX_APPLE_CANDIDATES = 5;

export interface AlbumLinkQuery {
  name: string;
  artistLine: string;
  durations: (number | null)[];
}

export type MusicBrainzMatch = {
  release: ReleaseOfGroup;
  group: MbReleaseGroup;
};

export function sameArtist(name: string, artistLine: string): boolean {
  const theirs = normalizeArtistName(name);
  return [artistLine, primaryArtist(artistLine)].some(
    (mine) => normalizeArtistName(mine) === theirs,
  );
}

export function layoutOf(
  apple: CatalogAlbumDetail | null,
  musicBrainz: MusicBrainzMatch | null,
): LayoutTrack[] | null {
  return apple
    ? inPlayingOrder(apple.tracks)
    : musicBrainz
      ? inPlayingOrder(musicBrainz.release.tracks)
      : null;
}

// Spec 142, REQ-11 AC-8; Spec 161, REQ-6
export async function findRegistered(
  prisma: PrismaService,
  query: AlbumLinkQuery,
): Promise<number | null> {
  const title = normalizeAlbumTitle(query.name);
  const albums = (
    await prisma.musicAlbum.findMany({
      select: { id: true, title: true, source: true, artistId: true },
      orderBy: { id: 'asc' },
    })
  )
    .filter((album) => normalizeAlbumTitle(album.title) === title)
    .sort(
      (a, b) =>
        CATALOG_SOURCE_PRIORITY.indexOf(a.source) -
        CATALOG_SOURCE_PRIORITY.indexOf(b.source),
    );
  for (const album of albums) {
    const artist = await prisma.musicArtist.findUnique({
      where: { id: album.artistId },
      select: { name: true },
    });
    if (!artist || !sameArtist(artist.name, query.artistLine)) continue;
    const tracks = await prisma.musicTrack.findMany({
      where: { albumId: album.id },
      select: { discNumber: true, position: true, durationMs: true },
    });
    if (sameDurations(query.durations, tracks)) return album.id;
  }
  return null;
}

// Spec 142, REQ-11; Spec 161, REQ-6
export async function findOnApple(
  catalog: CatalogSourcesService,
  logger: Logger,
  query: AlbumLinkQuery,
): Promise<CatalogAlbumDetail | null> {
  const source = MusicCatalogSource.ITUNES;
  if (!(await catalog.isEnabled(source))) return null;
  const title = normalizeAlbumTitle(query.name);
  try {
    const found = await catalog.searchAlbums(
      source,
      `${primaryArtist(query.artistLine)} ${searchableTitle(query.name)}`,
    );
    const candidates = found
      .filter(
        (album) =>
          normalizeAlbumTitle(album.title) === title &&
          sameArtist(album.artistName, query.artistLine) &&
          (album.trackCount ?? query.durations.length) ===
            query.durations.length,
      )
      .slice(0, MAX_APPLE_CANDIDATES);
    for (const candidate of candidates) {
      const detail = await catalog.album(source, candidate.sourceId);
      if (sameDurations(query.durations, detail.tracks)) return detail;
    }
  } catch (error) {
    if (!(error instanceof CatalogSourceError)) throw error;
    logger.warn(`Apple Music not consulted for ${query.name}: ${error.reason}`);
  }
  return null;
}

// Spec 142, REQ-11 REQ-17; Spec 161, REQ-6
export async function findOnMusicBrainz(
  musicBrainz: MusicBrainzClient,
  logger: Logger,
  query: AlbumLinkQuery,
): Promise<MusicBrainzMatch | null> {
  const fits = (release: ReleaseOfGroup) =>
    sameReleaseTitle(query.name, release.title) &&
    sameDurations(query.durations, release.tracks);
  try {
    const groups = (
      await musicBrainz.searchAlbumReleaseGroups(
        searchableTitle(query.name),
        primaryArtist(query.artistLine),
      )
    ).filter(
      (group) =>
        sameReleaseTitle(query.name, group.title) &&
        sameArtist(group.artistName, query.artistLine),
    );
    const editions = await editionsWithTrackCount(
      musicBrainz,
      groups.map((group) => group.mbid),
      query.durations.length,
    );
    const artistMbid = groups[0]?.artistMbid;
    const country =
      editions.length > 1 && artistMbid
        ? (await musicBrainz.artist(artistMbid)).country
        : null;
    const originOf = (releaseGroupMbid: string) => ({
      year:
        groups.find((group) => group.mbid === releaseGroupMbid)?.year ?? null,
      country,
    });
    const release = preferredOfOneGroup(
      await preferredReleases(musicBrainz, editions, originOf, fits),
    );
    if (!release) return null;
    return {
      release,
      group: groups.find((g) => g.mbid === release.releaseGroupMbid)!,
    };
  } catch (error) {
    logger.warn(
      `MusicBrainz not consulted for ${query.name}: ${(error as Error).message}`,
    );
    return null;
  }
}
