import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbArtist, MbGenre, MbReleaseGroup, MbTrack } from '@/clients/musicbrainz/types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { EditionHint, pickEdition, pickEditionMatching } from './edition';
import { isMusicReleaseGroup } from './release-group-filter';
import { coverUrl } from './cover';
import {
  GENRE_INCLUDE,
  isUniqueViolation,
  jsonStrings,
  toMusicAlbum,
  toMusicArtist,
  trackData,
} from './rows';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { ArtistImagesService } from './artist-images.service';

export const DISCOGRAPHY_CLAIM_TTL_SECONDS = 60 * 10;

interface AlbumContent {
  editionMbid: string;
  barcode: string | null;
  tracks: MbTrack[];
}

const DISCOGRAPHY_CLAIM_PREFIX = 'music:discography:';

export function discographyClaimKey(artistMbid: string): string {
  return `${DISCOGRAPHY_CLAIM_PREFIX}${artistMbid}`;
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

  async addAlbum(mbid: string, userId: string, hint?: EditionHint): Promise<MusicAlbum> {
    const existing = await this.prisma.musicAlbum.findUnique({ where: { mbid }, select: { id: true } });
    if (existing) {
      await this.linkOwners(existing.id, [userId]);
      return this.loadAlbum(existing.id);
    }

    const group = await this.musicBrainz.releaseGroup(mbid);
    if (group.artistMbid === null) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    const registeredArtist = await this.prisma.musicArtist.findUnique({
      where: { mbid: group.artistMbid },
      select: { id: true },
    });
    const artistData = registeredArtist ? null : await this.musicBrainz.artist(group.artistMbid);
    const content = await this.readAlbumContent(group.mbid, hint);

    const artistId = artistData === null ? registeredArtist!.id : await this.ensureArtist(artistData);
    const albumId = await this.createAlbum(artistId, group, content, { ownerIds: [userId] });
    return this.loadAlbum(albumId);
  }

  async addArtist(mbid: string, userId: string): Promise<MusicArtist> {
    const registered = await this.prisma.musicArtist.findUnique({ where: { mbid }, select: { id: true } });
    const artistId = registered?.id ?? (await this.ensureArtist(await this.musicBrainz.artist(mbid)));

    await this.prisma.userMusicArtist.createMany({
      data: [{ userId, artistId }],
      skipDuplicates: true,
    });
    await this.linkExistingAlbums(artistId, userId);

    const artist = await this.prisma.musicArtist.findUniqueOrThrow({
      where: { id: artistId },
      include: GENRE_INCLUDE,
    });
    if (artist.discographySyncedAt === null) void this.syncDiscography(artist.id, artist.mbid);
    return toMusicArtist(artist);
  }

  // Spec 125, NFR-3
  async resumeIfPending(artist: { id: number; mbid: string; discographySyncedAt: Date | null }): Promise<void> {
    if (artist.discographySyncedAt !== null) return;
    const follower = await this.prisma.userMusicArtist.findFirst({
      where: { artistId: artist.id },
      select: { userId: true },
    });
    if (follower) void this.syncDiscography(artist.id, artist.mbid);
  }

  // Spec 125, NFR-3 NFR-4
  async syncDiscography(artistId: number, artistMbid: string): Promise<boolean> {
    const claimKey = discographyClaimKey(artistMbid);
    const claimed = await this.redis.set(claimKey, '1', 'EX', DISCOGRAPHY_CLAIM_TTL_SECONDS, 'NX');
    if (claimed !== 'OK') return false;

    try {
      const groups = (await this.musicBrainz.releaseGroupsOfArtist(artistMbid)).filter((group) =>
        isMusicReleaseGroup(group.secondaryTypes),
      );
      let failures = 0;
      for (const group of groups) {
        try {
          await this.syncGroup(artistId, group);
        } catch (err) {
          failures++;
          this.logger.warn(
            `Skipped release group ${group.mbid} of artist ${artistMbid}: ${(err as Error).message}`,
          );
        }
        await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
      }
      if (failures > 0) return false;
      await this.prisma.musicArtist.update({
        where: { id: artistId },
        data: { discographySyncedAt: new Date() },
      });
      return true;
    } catch (err) {
      this.logger.error(`Discography fetch failed for artist ${artistMbid}`, err as Error);
      return false;
    } finally {
      await this.redis.del(claimKey);
    }
  }

  async readAlbumContent(releaseGroupMbid: string, hint?: EditionHint): Promise<AlbumContent> {
    const editions = await this.musicBrainz.editionsOfReleaseGroup(releaseGroupMbid);
    const edition = hint ? pickEditionMatching(editions, hint) : pickEdition(editions);
    if (!edition) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    const detail = await this.musicBrainz.release(edition.mbid);
    return { editionMbid: detail.mbid, barcode: detail.barcode, tracks: detail.tracks };
  }

  private async syncGroup(artistId: number, group: MbReleaseGroup): Promise<void> {
    const existing = await this.prisma.musicAlbum.findUnique({
      where: { mbid: group.mbid },
      select: { id: true },
    });
    if (existing) {
      await this.linkFollowers(artistId, existing.id);
      return;
    }
    const content = await this.readAlbumContent(group.mbid);
    await this.createAlbum(artistId, group, content, { followersOf: artistId });
  }

  private async ensureArtist(artist: MbArtist): Promise<number> {
    const genreLinks = await this.ensureGenres(artist.genres);
    try {
      const created = await this.prisma.musicArtist.create({
        data: {
          mbid: artist.mbid,
          name: artist.name,
          sortName: artist.sortName,
          disambiguation: artist.disambiguation,
          artistType: artist.artistType,
          country: artist.country,
          genres: { createMany: { data: genreLinks } },
        },
        select: { id: true },
      });
      // Spec 130, REQ-1
      void this.images.lookup(created.id);
      return created.id;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.prisma.musicArtist.findUnique({
        where: { mbid: artist.mbid },
        select: { id: true },
      });
      if (!raced) throw error;
      return raced.id;
    }
  }

  private async createAlbum(
    artistId: number,
    group: MbReleaseGroup,
    content: AlbumContent,
    owners: { ownerIds: string[] } | { followersOf: number },
  ): Promise<number> {
    const genreLinks = await this.ensureGenres(group.genres);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const album = await tx.musicAlbum.create({
          data: {
            mbid: group.mbid,
            artistId,
            title: group.title,
            primaryType: group.primaryType,
            secondaryTypes: group.secondaryTypes,
            firstReleaseDate: group.firstReleaseDate,
            coverUrl: coverUrl(group.mbid),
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
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.prisma.musicAlbum.findUnique({
        where: { mbid: group.mbid },
        select: { id: true },
      });
      if (!raced) throw error;
      if ('ownerIds' in owners) await this.linkOwners(raced.id, owners.ownerIds);
      else await this.linkFollowers(owners.followersOf, raced.id);
      return raced.id;
    }
  }

  // Spec 128, REQ-12 NFR-6
  async ensureGenres(genres: MbGenre[]): Promise<{ genreId: number; votes: number }[]> {
    if (!genres.length) return [];
    const names = genres.map((genre) => genre.name);
    await this.prisma.musicGenre.createMany({
      data: names.map((name) => ({ name })),
      skipDuplicates: true,
    });
    const rows = await this.prisma.musicGenre.findMany({
      where: { name: { in: names } },
      select: { id: true, name: true },
    });
    const votesById = new Map<number, number>();
    for (const row of rows) {
      const votes = genres
        .filter((genre) => genre.name.localeCompare(row.name, 'und', { sensitivity: 'base' }) === 0)
        .reduce((max, genre) => Math.max(max, genre.votes), 0);
      votesById.set(row.id, Math.max(votesById.get(row.id) ?? 0, votes));
    }
    return [...votesById.entries()].map(([genreId, votes]) => ({ genreId, votes }));
  }

  private async linkOwners(albumId: number, userIds: string[]): Promise<void> {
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
