import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicCatalogLinkReason, MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbReleaseGroup } from '@/clients/musicbrainz/types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { EditionHint, pickEdition, pickEditionMatching } from './edition';
import { isMusicReleaseGroup } from './release-group-filter';
import {
  CATALOG_SOURCE_NAMES,
  CATALOG_SOURCE_PRIORITY,
  CatalogAlbum,
  CatalogAlbumDetail,
  CatalogAlbumSummary,
  CatalogArtist,
  CatalogGenre,
  ExternalCatalogSource,
} from './catalog/types';
import {
  catalogAlbumFromMusicBrainz,
  catalogArtistFromMusicBrainz,
  catalogSummaryFromMusicBrainz,
  MusicBrainzAlbumContent,
} from './catalog/from-musicbrainz';
import {
  ensureGenres,
  GENRE_INCLUDE,
  isUniqueViolation,
  jsonStrings,
  toMusicAlbum,
  toMusicArtist,
  trackData,
  yearOf,
} from './rows';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { ArtistImagesService } from './artist-images.service';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { isCatalogNotFound, MusicCatalogLinkService } from './music-catalog-link.service';
import { MatchableAlbum, sameAlbum } from './catalog/album-match';

export const DISCOGRAPHY_CLAIM_TTL_SECONDS = 60 * 10;

export interface MusicCatalogReference {
  mbid?: string | null;
  source?: MusicCatalogSource | null;
  sourceId?: string | null;
}

// Spec 140, REQ-7
function parseReference(reference: MusicCatalogReference): {
  source: MusicCatalogSource;
  sourceId: string;
} {
  const mbid = reference.mbid ?? null;
  const source = reference.source ?? null;
  const sourceId = reference.sourceId ?? null;
  if (mbid !== null && source === null && sourceId === null) {
    return { source: MusicCatalogSource.MUSICBRAINZ, sourceId: mbid };
  }
  if (mbid === null && source !== null && sourceId !== null) return { source, sourceId };
  throw i18nError.badRequest(ERROR_KEYS.MUSIC_INVALID_CATALOG_REFERENCE);
}

// Spec 140, REQ-7
async function fromCatalog<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof CatalogSourceError)) throw error;
    if (error.reason === 'not_found') throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    if (error.reason === 'unauthorized') {
      throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_DISCOGS_UNAUTHORIZED);
    }
    throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE, {
      source: CATALOG_SOURCE_NAMES[error.source],
    });
  }
}

type ComparableAlbum = MatchableAlbum & { primaryType: string | null };
type RegisteredAlbum = ComparableAlbum & { id: number };

// Spec 140, REQ-5 REQ-12
function findMatch(registered: RegisteredAlbum[], album: ComparableAlbum): RegisteredAlbum | null {
  const sameType = (row: RegisteredAlbum) => row.primaryType === album.primaryType;
  const rank = (row: RegisteredAlbum) => (sameType(row) ? 2 : 0) + (row.year === album.year ? 1 : 0);
  const matches = registered.filter((row) => {
    if (!sameAlbum(row, album, { withinArtist: true })) return false;
    if (row.source === album.source) {
      return album.source === MusicCatalogSource.ITUNES && sameType(row);
    }
    return album.source !== MusicCatalogSource.MUSICBRAINZ || sameType(row);
  });
  return matches.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

const DISCOGRAPHY_CLAIM_PREFIX = 'music:discography:';

export function discographyClaimKey(artistId: number): string {
  return `${DISCOGRAPHY_CLAIM_PREFIX}${artistId}`;
}

// Spec 125, REQ-6 REQ-7 REQ-11 NFR-3 NFR-4 NFR-5
@Injectable()
export class MusicRegistrationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicRegistrationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly images: ArtistImagesService,
    private readonly catalog: CatalogSourcesService,
    private readonly enrichment: MusicEnrichmentService,
    private readonly catalogLinks: MusicCatalogLinkService,
  ) {}

  // Spec 125, NFR-3 AC-14
  async onApplicationBootstrap(): Promise<void> {
    try {
      const released = await this.releaseDiscographyClaims();
      if (released > 0) {
        this.logger.log(`Released ${released} discography claim(s) left by a previous process`);
      }
    } catch (error) {
      this.logger.warn(`Could not release stale discography claims: ${String(error)}`);
    }
  }

  // Spec 125, NFR-3 AC-14
  async releaseDiscographyClaims(): Promise<number> {
    let released = 0;
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(
        cursor,
        'MATCH',
        `${DISCOGRAPHY_CLAIM_PREFIX}*`,
        'COUNT',
        100,
      );
      if (keys.length) released += await this.redis.del(...keys);
      cursor = next;
    } while (cursor !== '0');
    return released;
  }

  // Spec 140, REQ-7
  async addAlbumByReference(reference: MusicCatalogReference, userId: string): Promise<MusicAlbum> {
    const { source, sourceId } = parseReference(reference);
    if (source === MusicCatalogSource.MUSICBRAINZ) return this.addAlbum(sourceId, userId);
    await this.assertSourceEnabled(source);
    return this.addExternalAlbum(source, sourceId, userId);
  }

  // Spec 140, REQ-7
  async addArtistByReference(reference: MusicCatalogReference, userId: string): Promise<MusicArtist> {
    const { source, sourceId } = parseReference(reference);
    if (source === MusicCatalogSource.MUSICBRAINZ) return this.addArtist(sourceId, userId);
    await this.assertSourceEnabled(source);
    const artistId =
      (await this.findArtistId(source, sourceId)) ??
      (await this.ensureArtist(await fromCatalog(this.catalog.artist(source, sourceId))));
    return this.follow(artistId, userId);
  }

  async addAlbum(mbid: string, userId: string, hint?: EditionHint): Promise<MusicAlbum> {
    const existingId = await this.findAlbumId(MusicCatalogSource.MUSICBRAINZ, mbid);
    if (existingId !== null) {
      await this.linkOwners(existingId, [userId]);
      return this.loadAlbum(existingId);
    }

    const group = await this.musicBrainz.releaseGroup(mbid);
    if (group.artistMbid === null) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    const registeredArtistId = await this.findArtistId(MusicCatalogSource.MUSICBRAINZ, group.artistMbid);
    const artistData = registeredArtistId === null ? await this.musicBrainz.artist(group.artistMbid) : null;
    const content = await this.readAlbumContent(group.mbid, hint);

    const artistId =
      registeredArtistId ?? (await this.ensureArtist(catalogArtistFromMusicBrainz(artistData!)));
    const albumId = await this.createAlbum(artistId, catalogAlbumFromMusicBrainz(group, content), {
      ownerIds: [userId],
    });
    return this.loadAlbum(albumId);
  }

  async addArtist(mbid: string, userId: string): Promise<MusicArtist> {
    const artistId =
      (await this.findArtistId(MusicCatalogSource.MUSICBRAINZ, mbid)) ??
      (await this.ensureArtist(catalogArtistFromMusicBrainz(await this.musicBrainz.artist(mbid))));
    return this.follow(artistId, userId);
  }

  private async assertSourceEnabled(source: MusicCatalogSource): Promise<void> {
    if (!(await this.catalog.isEnabled(source))) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_CATALOG_SOURCE_DISABLED);
    }
  }

  // Spec 140, REQ-8 REQ-10
  private async addExternalAlbum(
    source: ExternalCatalogSource,
    sourceId: string,
    userId: string,
  ): Promise<MusicAlbum> {
    const existingId = await this.findAlbumId(source, sourceId);
    if (existingId !== null) {
      await this.linkOwners(existingId, [userId]);
      return this.loadAlbum(existingId);
    }
    const album = await fromCatalog(this.catalog.album(source, sourceId));
    const artistId =
      (await this.findArtistId(source, album.artistSourceId)) ??
      (await this.ensureArtist(
        await fromCatalog(this.catalog.artist(source, album.artistSourceId)),
      ));
    const albumId = await this.createAlbum(artistId, album, { ownerIds: [userId] });
    return this.loadAlbum(albumId);
  }

  private async follow(artistId: number, userId: string): Promise<MusicArtist> {
    await this.prisma.userMusicArtist.createMany({
      data: [{ userId, artistId }],
      skipDuplicates: true,
    });
    await this.linkExistingAlbums(artistId, userId);

    const artist = await this.prisma.musicArtist.findUniqueOrThrow({
      where: { id: artistId },
      include: GENRE_INCLUDE,
    });
    if (artist.discographySyncedAt === null) void this.syncDiscography(artist.id);
    return toMusicArtist(artist);
  }

  // Spec 125, NFR-3
  async resumeIfPending(artist: { id: number; discographySyncedAt: Date | null }): Promise<void> {
    if (artist.discographySyncedAt !== null) return;
    const follower = await this.prisma.userMusicArtist.findFirst({
      where: { artistId: artist.id },
      select: { userId: true },
    });
    if (follower) void this.syncDiscography(artist.id);
  }

  // Spec 125, NFR-3 NFR-4; Spec 140, REQ-11 REQ-12 AC-9
  async syncDiscography(artistId: number): Promise<boolean> {
    const claimKey = discographyClaimKey(artistId);
    const claimed = await this.redis.set(claimKey, '1', 'EX', DISCOGRAPHY_CLAIM_TTL_SECONDS, 'NX');
    if (claimed !== 'OK') return false;

    try {
      // Spec 140, REQ-12
      await this.prisma.musicArtist.updateMany({
        where: { id: artistId },
        data: { discographySyncedAt: null },
      });
      let complete = await this.catalogLinks.link(artistId);
      await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);

      const artist = await this.prisma.musicArtist.findUniqueOrThrow({
        where: { id: artistId },
        select: { name: true, catalogLinks: { select: { source: true, sourceId: true } } },
      });
      const enabled = await this.catalog.enabledSources();
      const registered = await this.registeredAlbums(artistId, artist.name);
      for (const source of CATALOG_SOURCE_PRIORITY) {
        const link = artist.catalogLinks.find((candidate) => candidate.source === source);
        if (!link || !enabled.includes(source)) continue;
        const synced = await this.syncSource(artistId, source, link.sourceId, registered, claimKey);
        complete = complete && synced;
      }

      if (!complete) return false;
      await this.prisma.musicArtist.update({
        where: { id: artistId },
        data: { discographySyncedAt: new Date() },
      });
      return true;
    } catch (err) {
      this.logger.error(`Discography fetch failed for artist ${artistId}`, err as Error);
      return false;
    } finally {
      await this.redis.del(claimKey);
    }
  }

  // Spec 140, REQ-12
  private async syncSource(
    artistId: number,
    source: MusicCatalogSource,
    sourceId: string,
    registered: RegisteredAlbum[],
    claimKey: string,
  ): Promise<boolean> {
    let albums: { id: string; sync: () => Promise<void> }[];
    try {
      if (source === MusicCatalogSource.MUSICBRAINZ) {
        albums = (await this.musicBrainz.releaseGroupsOfArtist(sourceId))
          .filter((group) => isMusicReleaseGroup(group.secondaryTypes))
          .map((group) => ({
            id: group.mbid,
            sync: () => this.syncGroup(artistId, group, registered),
          }));
      } else {
        albums = (await this.catalog.albumsOfArtist(source, sourceId, 'background'))
          .filter((summary) => isMusicReleaseGroup(summary.secondaryTypes))
          .map((summary) => ({
            id: summary.sourceId,
            sync: () => this.syncSummary(artistId, source, summary, registered),
          }));
      }
    } catch (err) {
      this.logger.warn(
        `Discography of artist ${artistId} unreadable from ${source}: ${(err as Error).message}`,
      );
      return false;
    }

    let failures = 0;
    for (const album of albums) {
      try {
        await album.sync();
      } catch (err) {
        failures++;
        this.logger.warn(
          `Skipped ${source} album ${album.id} of artist ${artistId}: ${(err as Error).message}`,
        );
      }
      await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
    }
    return failures === 0;
  }

  private async registeredAlbums(artistId: number, artistName: string): Promise<RegisteredAlbum[]> {
    const rows = await this.prisma.musicAlbum.findMany({
      where: { artistId },
      select: {
        id: true,
        source: true,
        title: true,
        primaryType: true,
        firstReleaseDate: true,
        barcode: true,
      },
    });
    return rows.map(({ firstReleaseDate, ...row }) => ({
      ...row,
      artistName,
      year: yearOf(firstReleaseDate),
    }));
  }

  async readAlbumContent(releaseGroupMbid: string, hint?: EditionHint): Promise<MusicBrainzAlbumContent> {
    const editions = await this.musicBrainz.editionsOfReleaseGroup(releaseGroupMbid);
    const edition = hint ? pickEditionMatching(editions, hint) : pickEdition(editions);
    if (!edition) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    const detail = await this.musicBrainz.release(edition.mbid);
    return { editionMbid: detail.mbid, barcode: detail.barcode, tracks: detail.tracks };
  }

  private async syncGroup(
    artistId: number,
    group: MbReleaseGroup,
    registered: RegisteredAlbum[],
  ): Promise<void> {
    const existingId =
      (await this.findAlbumId(MusicCatalogSource.MUSICBRAINZ, group.mbid)) ??
      findMatch(registered, catalogSummaryFromMusicBrainz(group))?.id ??
      null;
    if (existingId !== null) {
      await this.linkFollowers(artistId, existingId);
      return;
    }
    const content = await this.readAlbumContent(group.mbid);
    await this.createFollowed(artistId, catalogAlbumFromMusicBrainz(group, content), registered);
  }

  // Spec 140, REQ-12 REQ-13
  private async syncSummary(
    artistId: number,
    source: ExternalCatalogSource,
    summary: CatalogAlbumSummary,
    registered: RegisteredAlbum[],
  ): Promise<void> {
    const existingId = await this.findAlbumId(source, summary.sourceId);
    if (existingId !== null) {
      await this.linkFollowers(artistId, existingId);
      return;
    }
    const match = findMatch(registered, summary);
    if (match) return this.mergeInto(artistId, match, summary);

    let album: CatalogAlbumDetail;
    try {
      album = await this.catalog.album(source, summary.sourceId, 'background');
    } catch (error) {
      if (!isCatalogNotFound(error)) throw error;
      this.logger.log(`${source} album ${summary.sourceId} has no content to register`);
      return;
    }
    // Spec 140, REQ-12
    if (!isMusicReleaseGroup(album.secondaryTypes)) return;
    const detailed = {
      ...summary,
      title: album.title,
      primaryType: album.primaryType,
      barcode: album.barcode,
      firstReleaseDate: album.firstReleaseDate,
      year: yearOf(album.firstReleaseDate),
      coverUrl: album.coverUrl,
      coverOriginalUrl: album.coverOriginalUrl,
      genres: album.genres,
    };
    const detailedMatch = findMatch(registered, detailed);
    if (detailedMatch) return this.mergeInto(artistId, detailedMatch, detailed);
    await this.createFollowed(artistId, album, registered);
  }

  private async mergeInto(
    artistId: number,
    match: RegisteredAlbum,
    summary: CatalogAlbumSummary,
  ): Promise<void> {
    await this.linkFollowers(artistId, match.id);
    if (match.source !== summary.source) this.enrichDetached(match.id, [summary]);
  }

  private async createFollowed(
    artistId: number,
    content: CatalogAlbum,
    registered: RegisteredAlbum[],
  ): Promise<void> {
    const id = await this.createAlbum(artistId, content, { followersOf: artistId });
    registered.push({
      id,
      source: content.source,
      title: content.title,
      primaryType: content.primaryType,
      artistName: '',
      year: yearOf(content.firstReleaseDate),
      barcode: content.barcode,
    });
  }

  private enrichDetached(albumId: number, matched?: CatalogAlbumSummary[]): void {
    void this.enrichment
      .enrich(albumId, matched)
      .catch((error) => this.logger.warn(`Enrichment of album ${albumId} failed: ${String(error)}`));
  }

  private async findAlbumId(source: MusicCatalogSource, sourceId: string): Promise<number | null> {
    const row = await this.prisma.musicAlbum.findUnique({
      where: { source_sourceId: { source, sourceId } },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  private async findArtistId(source: MusicCatalogSource, sourceId: string): Promise<number | null> {
    const link = await this.prisma.musicArtistCatalogLink.findUnique({
      where: { source_sourceId: { source, sourceId } },
      select: { artistId: true },
    });
    return link?.artistId ?? null;
  }

  private async ensureArtist(artist: CatalogArtist): Promise<number> {
    const genreLinks = await this.ensureGenres(artist.genres);
    try {
      const created = await this.prisma.musicArtist.create({
        data: {
          mbid: artist.mbid,
          source: artist.source,
          name: artist.name,
          sortName: artist.sortName,
          disambiguation: artist.disambiguation,
          artistType: artist.artistType,
          country: artist.country,
          genres: { createMany: { data: genreLinks } },
          // Spec 140, REQ-9
          catalogLinks: {
            create: {
              source: artist.source,
              sourceId: artist.sourceId,
              sourceUrl: artist.sourceUrl,
              linkedBy: MusicCatalogLinkReason.REGISTRATION,
            },
          },
        },
        select: { id: true },
      });
      // Spec 130, REQ-1
      void this.images.lookup(created.id);
      return created.id;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const racedId = await this.findArtistId(artist.source, artist.sourceId);
      if (racedId === null) throw error;
      return racedId;
    }
  }

  private async createAlbum(
    artistId: number,
    content: CatalogAlbum,
    owners: { ownerIds: string[] } | { followersOf: number },
  ): Promise<number> {
    const genreLinks = await this.ensureGenres(content.genres);
    try {
      const albumId = await this.prisma.$transaction(async (tx) => {
        const album = await tx.musicAlbum.create({
          data: {
            mbid: content.mbid,
            source: content.source,
            sourceId: content.sourceId,
            sourceUrl: content.sourceUrl,
            enrichedFrom: [],
            artistId,
            title: content.title,
            primaryType: content.primaryType,
            secondaryTypes: content.secondaryTypes,
            firstReleaseDate: content.firstReleaseDate,
            coverUrl: content.coverUrl,
            coverOriginalUrl: content.coverOriginalUrl,
            editionMbid: content.editionMbid,
            barcode: content.barcode,
            tracksSyncedAt: new Date(),
            // Spec 128, NFR-6
            metadataBackfilledAt: new Date(),
            // Spec 139, NFR-3
            disambiguationBackfilledAt: new Date(),
            tracks: { createMany: { data: trackData(content.tracks), skipDuplicates: true } },
            genres: { createMany: { data: genreLinks } },
          },
          select: { id: true },
        });
        const userIds =
          'ownerIds' in owners
            ? owners.ownerIds
            : (
                await tx.userMusicArtist.findMany({
                  where: { artistId: owners.followersOf },
                  select: { userId: true },
                })
              ).map((row) => row.userId);
        if (userIds.length) {
          await tx.userMusicAlbum.createMany({
            data: userIds.map((userId) => ({ userId, albumId: album.id })),
            skipDuplicates: true,
          });
        }
        return album.id;
      });
      // Spec 140, REQ-13
      if (content.source === MusicCatalogSource.MUSICBRAINZ) this.enrichDetached(albumId);
      return albumId;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const racedId = await this.findAlbumId(content.source, content.sourceId);
      if (racedId === null) throw error;
      if ('ownerIds' in owners) await this.linkOwners(racedId, owners.ownerIds);
      else await this.linkFollowers(owners.followersOf, racedId);
      return racedId;
    }
  }

  async ensureGenres(genres: CatalogGenre[]): Promise<{ genreId: number; votes: number }[]> {
    return ensureGenres(this.prisma, genres);
  }

  async linkOwners(albumId: number, userIds: string[]): Promise<void> {
    await this.prisma.userMusicAlbum.createMany({
      data: userIds.map((userId) => ({ userId, albumId })),
      skipDuplicates: true,
    });
  }

  private async linkFollowers(artistId: number, albumId: number): Promise<void> {
    const followers = await this.prisma.userMusicArtist.findMany({
      where: { artistId },
      select: { userId: true },
    });
    if (followers.length) await this.linkOwners(albumId, followers.map((row) => row.userId));
  }

  // Spec 125, REQ-6
  private async linkExistingAlbums(artistId: number, userId: string): Promise<void> {
    const albums = await this.prisma.musicAlbum.findMany({
      where: { artistId },
      select: { id: true, secondaryTypes: true },
    });
    const music = albums.filter((album) => isMusicReleaseGroup(jsonStrings(album.secondaryTypes)));
    if (!music.length) return;
    await this.prisma.userMusicAlbum.createMany({
      data: music.map((album) => ({ userId, albumId: album.id })),
      skipDuplicates: true,
    });
  }

  private async loadAlbum(id: number): Promise<MusicAlbum> {
    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({ where: { id }, include: GENRE_INCLUDE }),
    );
  }
}
