import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbReleaseGroup } from '@/clients/musicbrainz/types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  AlbumOrigin,
  EditionHint,
  pickEdition,
  pickEditionMatching,
} from './edition';
import { countryOfArtist } from './musicbrainz-releases';
import { rememberArtistCountry } from './artist-country';
import { isMusicReleaseGroup } from './release-group-filter';
import { preferredReleaseDate } from './release-date';
import {
  CATALOG_SOURCE_NAMES,
  CATALOG_SOURCE_PRIORITY,
  CatalogAlbum,
  CatalogAlbumDetail,
  CatalogAlbumSummary,
  CatalogArtist,
  CatalogGenre,
  DEFAULT_STOREFRONT,
  ExternalCatalogSource,
  isExternalCatalogSource,
} from './catalog/types';
import {
  defaultEdition,
  editionKey,
  editionsInOrder,
  groupEditions,
} from './catalog/editions';
import { RequestPriority } from '@/clients/request-gate';
import {
  catalogAlbumFromMusicBrainz,
  catalogArtistFromMusicBrainz,
  catalogSummaryFromMusicBrainz,
  MusicBrainzAlbumContent,
} from './catalog/from-musicbrainz';
import {
  ensureGenres,
  ALBUM_GENRE_INCLUDE,
  GENRE_INCLUDE,
  isForeignKeyViolation,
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
import { createArtistRow } from './artist-rows';
import { applyRockNacionalSafely } from './rock-nacional';
import {
  DISCOGRAPHY_CLAIM_PREFIX,
  discographyClaimKey,
} from './discography-claim';
import { TrackArtistLinksService } from './track-artist-links.service';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import {
  isCatalogNotFound,
  MusicCatalogLinkService,
} from './music-catalog-link.service';
import {
  MatchableAlbum,
  sameAlbum,
  normalizeArtistName,
  normalizeBarcode,
} from './catalog/album-match';
import { sameRelease, sameTracklist } from './catalog/tracklist-match';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';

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
  if (mbid === null && source !== null && sourceId !== null)
    return { source, sourceId };
  throw i18nError.badRequest(ERROR_KEYS.MUSIC_INVALID_CATALOG_REFERENCE);
}

// Spec 140, REQ-7
async function fromCatalog<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof CatalogSourceError)) throw error;
    if (error.reason === 'not_found')
      throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    if (error.reason === 'unauthorized') {
      throw i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_DISCOGS_UNAUTHORIZED);
    }
    throw i18nError.serviceUnavailable(
      ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE,
      {
        source: CATALOG_SOURCE_NAMES[error.source],
      },
    );
  }
}

type ComparableAlbum = MatchableAlbum & { primaryType: string | null };
type RegisteredAlbum = ComparableAlbum & {
  id: number;
  sourceId: string;
  secondaryTypes: string[];
};

type CatalogId = { source: MusicCatalogSource; sourceId: string };

// Spec 150, REQ-3
function holdsCatalog(
  album: {
    source: MusicCatalogSource;
    mbid: string | null;
    aliases: { source: MusicCatalogSource }[];
  },
  source: MusicCatalogSource,
): boolean {
  return (
    album.source === source ||
    (source === MusicCatalogSource.MUSICBRAINZ && album.mbid !== null) ||
    album.aliases.some((alias) => alias.source === source)
  );
}

// Spec 142, REQ-4 REQ-5
interface AppleDiscography {
  artistSourceId: string;
  readStorefronts: Set<string>;
  failed: boolean;
}

interface AppleEditions {
  editionSourceId: string;
  rows: ReturnType<typeof editionRow>[];
}

export interface AppleCollectionOptions {
  // Spec 142, REQ-12
  selectCollection?: boolean;
  priority?: RequestPriority;
}

// Spec 142, REQ-5 REQ-7
type EditionSource = Pick<
  CatalogAlbumSummary,
  'sourceId' | 'storefront' | 'title' | 'firstReleaseDate' | 'trackCount'
>;

function editionRow(summary: EditionSource, trackCount?: number) {
  return {
    source: MusicCatalogSource.ITUNES,
    sourceId: summary.sourceId,
    storefront: summary.storefront ?? DEFAULT_STOREFRONT,
    title: summary.title,
    releaseDate: summary.firstReleaseDate,
    trackCount: summary.trackCount ?? trackCount ?? 0,
  };
}

function summaryOfDetail(detail: CatalogAlbumDetail): CatalogAlbumSummary {
  const { tracks, editionMbid: _editionMbid, ...album } = detail;
  return {
    ...album,
    artistMbid: null,
    year: yearOf(album.firstReleaseDate),
    trackCount: album.trackCount ?? tracks.length,
  };
}

// https://musicbrainz.org/doc/Release_Country
export function storefrontOf(
  country: string | null | undefined,
): string | null {
  return country && /^[A-WYZ][A-Z]$/.test(country) ? country : null;
}

// Spec 140, REQ-5 REQ-12
function findMatch(
  registered: RegisteredAlbum[],
  album: ComparableAlbum,
): RegisteredAlbum | null {
  const sameType = (row: RegisteredAlbum) =>
    row.primaryType === album.primaryType;
  const rank = (row: RegisteredAlbum) =>
    (sameType(row) ? 2 : 0) + (row.year === album.year ? 1 : 0);
  const matches = registered.filter((row) => {
    if (!sameAlbum(row, album, { withinArtist: true })) return false;
    if (row.source === album.source) return false;
    return album.source !== MusicCatalogSource.MUSICBRAINZ || sameType(row);
  });
  return matches.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

export { discographyClaimKey };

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
    private readonly trackArtists: TrackArtistLinksService,
  ) {}

  // Spec 125, NFR-3 AC-14
  async onApplicationBootstrap(): Promise<void> {
    try {
      const released = await this.releaseDiscographyClaims();
      if (released > 0) {
        this.logger.log(
          `Released ${released} discography claim(s) left by a previous process`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Could not release stale discography claims: ${String(error)}`,
      );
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

  // Spec 145, REQ-9 REQ-10
  async refreshArtist(artistId: number, userId: string): Promise<MusicArtist> {
    const follower = await this.prisma.userMusicArtist.findFirst({
      where: { artistId, userId },
      select: { userId: true },
    });
    if (!follower) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    if (!(await this.claimDiscography(artistId))) {
      throw i18nError.conflict(
        ERROR_KEYS.MUSIC_DISCOGRAPHY_REFRESH_IN_PROGRESS,
      );
    }

    let artist: MusicArtist;
    try {
      await this.prisma.musicArtist.updateMany({
        where: { id: artistId },
        data: { discographySyncedAt: null },
      });
      artist = toMusicArtist(
        await this.prisma.musicArtist.findUniqueOrThrow({
          where: { id: artistId },
          include: GENRE_INCLUDE,
        }),
      );
    } catch (error) {
      await this.redis.del(discographyClaimKey(artistId));
      throw error;
    }
    void this.syncDiscographyClaimed(artistId).catch((error) =>
      this.logger.warn(
        `Discography refresh of artist ${artistId} failed: ${String(error)}`,
      ),
    );
    return artist;
  }

  // Spec 140, REQ-7
  async addAlbumByReference(
    reference: MusicCatalogReference,
    userId: string,
  ): Promise<MusicAlbum> {
    const { source, sourceId } = parseReference(reference);
    if (source === MusicCatalogSource.MUSICBRAINZ)
      return this.addAlbum(sourceId, userId);
    // Spec 150, REQ-7 AC-9
    const registeredId =
      source === MusicCatalogSource.ITUNES
        ? await this.findCollectionAlbumId([sourceId])
        : await this.findAlbumId(source, sourceId);
    if (registeredId !== null) {
      await this.linkOwners(registeredId, [userId]);
      return this.loadAlbum(registeredId);
    }
    await this.assertSourceEnabled(source);
    if (source === MusicCatalogSource.ITUNES) {
      return fromCatalog(
        this.registerAppleCollection(sourceId, DEFAULT_STOREFRONT, userId),
      );
    }
    if (!isExternalCatalogSource(source)) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_CATALOG_SOURCE_DISABLED);
    }
    return this.addExternalAlbum(source, sourceId, userId);
  }

  // Spec 140, REQ-7
  async addArtistByReference(
    reference: MusicCatalogReference,
    userId: string,
  ): Promise<MusicArtist> {
    const { source, sourceId } = parseReference(reference);
    if (source === MusicCatalogSource.MUSICBRAINZ)
      return this.addArtist(sourceId, userId);
    const registeredId = await this.findArtistId(source, sourceId);
    if (registeredId !== null) return this.follow(registeredId, userId);
    await this.assertSourceEnabled(source);
    const artistId = await this.ensureArtist(
      await fromCatalog(this.catalog.artist(source, sourceId)),
    );
    return this.follow(artistId, userId);
  }

  async addAlbum(
    mbid: string,
    userId: string,
    hint?: EditionHint,
  ): Promise<MusicAlbum> {
    const existingId = await this.findAlbumId(
      MusicCatalogSource.MUSICBRAINZ,
      mbid,
    );
    if (existingId !== null) {
      await this.linkOwners(existingId, [userId]);
      return this.loadAlbum(existingId);
    }

    const group = await this.musicBrainz.releaseGroup(mbid);
    if (group.artistMbid === null)
      throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    const registeredArtistId = await this.findArtistId(
      MusicCatalogSource.MUSICBRAINZ,
      group.artistMbid,
    );
    const artistData =
      registeredArtistId === null
        ? await this.musicBrainz.artist(group.artistMbid)
        : null;
    // Spec 142, REQ-16
    const country = artistData
      ? artistData.country
      : await this.artistCountry(registeredArtistId!);
    const content = await this.readAlbumContent(
      group.mbid,
      { year: group.year, country },
      hint,
    );

    const artistId =
      registeredArtistId ??
      (await this.ensureArtist(catalogArtistFromMusicBrainz(artistData!)));
    const { id } = await this.createAlbum(
      artistId,
      catalogAlbumFromMusicBrainz(group, content),
      {
        ownerIds: [userId],
      },
      undefined,
      {
        source: MusicCatalogSource.MUSICBRAINZ,
        sourceId: group.artistMbid,
      },
    );
    return this.loadAlbum(id);
  }

  async addArtist(mbid: string, userId: string): Promise<MusicArtist> {
    const artistId =
      (await this.findArtistId(MusicCatalogSource.MUSICBRAINZ, mbid)) ??
      (await this.ensureArtist(
        catalogArtistFromMusicBrainz(await this.musicBrainz.artist(mbid)),
      ));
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
    const { id } = await this.createAlbum(
      artistId,
      album,
      { ownerIds: [userId] },
      undefined,
      { source, sourceId: album.artistSourceId },
    );
    return this.loadAlbum(id);
  }

  // Spec 142, REQ-11 NFR-4
  async addSpotifyAlbum(
    content: CatalogAlbum,
    artist: number | CatalogArtist,
    userId: string,
  ): Promise<MusicAlbum> {
    const artistId =
      typeof artist === 'number' ? artist : await this.ensureArtist(artist);
    const { id } = await this.createAlbum(artistId, content, {
      ownerIds: [userId],
    });
    return this.loadAlbum(id);
  }

  // Spec 142, REQ-4 REQ-6 REQ-12 NFR-4
  async registerAppleCollection(
    collectionId: string,
    storefront: string,
    userId: string,
    options: AppleCollectionOptions = {},
  ): Promise<MusicAlbum> {
    const source = MusicCatalogSource.ITUNES;
    const { priority } = options;
    const existingId = await this.findCollectionAlbumId([collectionId]);
    if (existingId !== null) {
      await this.linkOwners(existingId, [userId]);
      return this.loadAlbum(existingId);
    }

    const detail = await this.catalog.album(
      source,
      collectionId,
      priority,
      storefront,
    );
    const group = await this.editionGroupOf(detail, storefront, priority);
    // Spec 150, REQ-6
    const foldedId = await this.findAliasedAlbumId(
      source,
      group.map((summary) => summary.sourceId),
    );
    if (foldedId !== null) {
      await this.linkOwners(foldedId, [userId]);
      return this.loadAlbum(foldedId);
    }

    const registeredArtistId = await this.findAppleArtistId(
      detail.artistSourceId,
      detail.artistName,
    );
    const registered =
      registeredArtistId === null
        ? []
        : await this.registeredAlbums(registeredArtistId, '');
    const joinedId = (
      await this.joinAppleAlbum(detail.artistSourceId, group, registered)
    )[0];
    if (joinedId !== undefined) {
      await this.linkOwners(joinedId, [userId]);
      return this.loadAlbum(joinedId);
    }

    // Spec 142, REQ-16
    const country =
      registeredArtistId === null
        ? null
        : await this.artistCountry(registeredArtistId);
    const identity = defaultEdition(group, country);
    const selectedId = options.selectCollection
      ? collectionId
      : identity.sourceId;
    const content =
      selectedId === collectionId
        ? detail
        : await this.catalog.album(source, selectedId, priority, storefront);
    const artistId =
      registeredArtistId ??
      (await this.ensureArtist(
        await this.appleArtistOf(detail, priority, storefront),
      ));
    const { id } = await this.createAlbum(
      artistId,
      { ...content, sourceId: identity.sourceId },
      { ownerIds: [userId] },
      {
        editionSourceId: selectedId,
        rows: group.map((summary) =>
          editionRow(
            summary,
            summary.sourceId === selectedId ? content.tracks.length : undefined,
          ),
        ),
      },
      { source, sourceId: detail.artistSourceId },
    );
    return this.loadAlbum(id);
  }

  // Spec 142, REQ-8
  private async appleArtistOf(
    detail: CatalogAlbumDetail,
    priority?: RequestPriority,
    storefront?: string,
  ): Promise<CatalogArtist> {
    try {
      return await this.catalog.artist(
        MusicCatalogSource.ITUNES,
        detail.artistSourceId,
        priority,
        storefront,
      );
    } catch (error) {
      if (!isCatalogNotFound(error) || detail.artistName.trim() === '')
        throw error;
      return {
        source: MusicCatalogSource.ITUNES,
        sourceId: detail.artistSourceId,
        sourceUrl: null,
        mbid: null,
        name: detail.artistName,
        sortName: detail.artistName,
        disambiguation: null,
        artistType: null,
        country: null,
        genres: [],
      };
    }
  }

  private async editionGroupOf(
    detail: CatalogAlbumDetail,
    storefront: string,
    priority?: RequestPriority,
  ): Promise<CatalogAlbumSummary[]> {
    let listing: CatalogAlbumSummary[] = [];
    try {
      listing = await this.catalog.albumsOfArtist(
        MusicCatalogSource.ITUNES,
        detail.artistSourceId,
        priority,
        storefront,
      );
    } catch (error) {
      if (!isCatalogNotFound(error)) throw error;
    }
    if (!listing.some((summary) => summary.sourceId === detail.sourceId)) {
      listing = [...listing, { ...summaryOfDetail(detail), storefront }];
    }
    return groupEditions(listing).find((candidates) =>
      candidates.some((summary) => summary.sourceId === detail.sourceId),
    )!;
  }

  // Spec 142, REQ-13 REQ-14 NFR-4
  async readAppleEditions(
    albumId: number,
    collectionId: string,
  ): Promise<void> {
    const source = MusicCatalogSource.ITUNES;
    const detail = await this.catalog.album(source, collectionId);
    const group = await this.editionGroupOf(detail, DEFAULT_STOREFRONT);
    const others = await this.prisma.musicAlbum.findMany({
      where: {
        source,
        sourceId: { in: group.map((summary) => summary.sourceId) },
        id: { not: albumId },
      },
      select: { sourceId: true },
    });
    const taken = new Set(others.map((album) => album.sourceId));
    await this.prisma.musicAlbumEdition.createMany({
      data: group
        .filter((summary) => !taken.has(summary.sourceId))
        .map((summary) => ({
          ...editionRow(
            summary,
            summary.sourceId === collectionId
              ? detail.tracks.length
              : undefined,
          ),
          albumId,
        })),
      skipDuplicates: true,
    });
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
    if (artist.discographySyncedAt === null)
      void this.syncDiscography(artist.id);
    return toMusicArtist(artist);
  }

  // Spec 125, NFR-3
  async resumeIfPending(artist: {
    id: number;
    discographySyncedAt: Date | null;
  }): Promise<void> {
    if (artist.discographySyncedAt !== null) return;
    const follower = await this.prisma.userMusicArtist.findFirst({
      where: { artistId: artist.id },
      select: { userId: true },
    });
    if (follower) void this.syncDiscography(artist.id);
  }

  // Spec 125, NFR-3 NFR-4; Spec 140, REQ-11 REQ-12 AC-9
  async syncDiscography(artistId: number): Promise<boolean> {
    if (!(await this.claimDiscography(artistId))) return false;
    return this.syncDiscographyClaimed(artistId);
  }

  // Spec 145, REQ-5 REQ-10
  async claimDiscography(artistId: number): Promise<boolean> {
    const claimed = await this.redis.set(
      discographyClaimKey(artistId),
      '1',
      'EX',
      DISCOGRAPHY_CLAIM_TTL_SECONDS,
      'NX',
    );
    return claimed === 'OK';
  }

  // Spec 145, REQ-5
  async syncDiscographyClaimed(artistId: number): Promise<boolean> {
    const claimKey = discographyClaimKey(artistId);
    try {
      // Spec 140, REQ-12; Spec 145, REQ-4
      await this.prisma.musicArtist.updateMany({
        where: { id: artistId },
        data: { discographySyncedAt: null, discographyAttemptedAt: new Date() },
      });
      let complete = await this.catalogLinks.link(artistId);
      await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);

      const artist = await this.prisma.musicArtist.findUniqueOrThrow({
        where: { id: artistId },
        select: {
          name: true,
          source: true,
          country: true,
          mbid: true,
          imagesCheckedAt: true,
          catalogLinks: { select: { source: true, sourceId: true } },
        },
      });
      // Spec 142, REQ-3
      if (
        artist.source === MusicCatalogSource.ITUNES &&
        artist.mbid &&
        artist.imagesCheckedAt === null
      ) {
        void this.images.lookup(artistId);
      }
      // Spec 142, REQ-5 REQ-16
      let country: string | null = null;
      let countryUnread = false;
      try {
        country = await this.countryOf({ id: artistId, ...artist });
      } catch (err) {
        countryUnread = true;
        this.logger.warn(
          `Country of artist ${artistId} unreadable from MusicBrainz: ${(err as Error).message}`,
        );
      }
      const enabled = await this.catalog.enabledSources();
      const registered = await this.registeredAlbums(artistId, artist.name);
      let apple: AppleDiscography | null = null;
      for (const source of CATALOG_SOURCE_PRIORITY) {
        // Spec 150, REQ-5
        if (source === MusicCatalogSource.DISCOGS) continue;
        const link = artist.catalogLinks.find(
          (candidate) => candidate.source === source,
        );
        if (!link || !enabled.includes(source)) continue;
        let synced: boolean;
        if (source === MusicCatalogSource.ITUNES) {
          apple = {
            artistSourceId: link.sourceId,
            readStorefronts: new Set(),
            failed: false,
          };
          synced = await this.syncApple(
            artistId,
            apple,
            country,
            registered,
            claimKey,
          );
          synced = synced && !countryUnread;
        } else {
          synced = await this.syncSource(
            artistId,
            link.sourceId,
            registered,
            claimKey,
            apple,
            country,
          );
        }
        complete = complete && synced;
      }
      complete = complete && !apple?.failed;

      if (!complete) return false;
      await this.prisma.musicArtist.update({
        where: { id: artistId },
        data: { discographySyncedAt: new Date() },
      });
      return true;
    } catch (err) {
      this.logger.error(
        `Discography fetch failed for artist ${artistId}`,
        err as Error,
      );
      return false;
    } finally {
      await this.redis.del(claimKey);
    }
  }

  // Spec 142, REQ-4 REQ-5 NFR-3
  private async syncApple(
    artistId: number,
    apple: AppleDiscography,
    country: string | null,
    registered: RegisteredAlbum[],
    claimKey: string,
  ): Promise<boolean> {
    let complete = true;
    const storefronts = [DEFAULT_STOREFRONT];
    const storefront = storefrontOf(country);
    if (storefront !== null && storefront !== DEFAULT_STOREFRONT)
      storefronts.push(storefront);

    const collections = new Map<string, CatalogAlbumSummary>();
    for (const storefront of storefronts) {
      try {
        for (const summary of await this.appleListing(
          apple.artistSourceId,
          storefront,
        )) {
          if (!collections.has(summary.sourceId))
            collections.set(summary.sourceId, summary);
        }
        apple.readStorefronts.add(storefront);
      } catch (err) {
        complete = false;
        this.logger.warn(
          `Discography of artist ${artistId} unreadable from ITUNES ${storefront}: ${(err as Error).message}`,
        );
      }
      await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
    }

    for (const group of groupEditions([...collections.values()])) {
      try {
        await this.syncAppleGroup(
          artistId,
          apple.artistSourceId,
          group,
          country,
          registered,
        );
      } catch (err) {
        complete = false;
        this.logger.warn(
          `Skipped ITUNES album ${group[0].sourceId} of artist ${artistId}: ${(err as Error).message}`,
        );
      }
      await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
    }
    return complete;
  }

  private async appleListing(
    artistSourceId: string,
    storefront: string,
  ): Promise<CatalogAlbumSummary[]> {
    try {
      const albums = await this.catalog.albumsOfArtist(
        MusicCatalogSource.ITUNES,
        artistSourceId,
        'background',
        storefront,
      );
      return albums.filter((album) =>
        isMusicReleaseGroup(album.secondaryTypes),
      );
    } catch (error) {
      if (isCatalogNotFound(error)) return [];
      throw error;
    }
  }

  // Spec 142, REQ-6 REQ-14
  private async syncAppleGroup(
    artistId: number,
    appleArtistId: string,
    group: CatalogAlbumSummary[],
    country: string | null,
    registered: RegisteredAlbum[],
  ): Promise<boolean> {
    const ids = group.map((summary) => summary.sourceId);
    // Spec 150, REQ-6
    if (
      (await this.findAliasedAlbumId(MusicCatalogSource.ITUNES, ids)) !== null
    )
      return true;

    const joined = await this.joinAppleAlbum(appleArtistId, group, registered);
    if (joined.length > 0) {
      for (const albumId of joined) {
        await this.refreshReleaseDate(
          albumId,
          MusicCatalogSource.ITUNES,
          (sourceId) =>
            group.find((summary) => summary.sourceId === sourceId)
              ?.firstReleaseDate,
        );
      }
      return true;
    }

    const ordered = editionsInOrder(group, country);
    const others = registered.filter(
      (row) => row.source !== MusicCatalogSource.ITUNES,
    );
    const match = findMatch(others, ordered[0]);
    if (match) {
      await this.joinAlbum(
        match.id,
        ids.map((sourceId) => ({
          source: MusicCatalogSource.ITUNES,
          sourceId,
        })),
      );
      // Spec 145, REQ-6
      this.enrichDetached(match.id, [ordered[0]]);
      return true;
    }

    for (const edition of ordered) {
      let album: CatalogAlbumDetail;
      try {
        album = await this.catalog.album(
          MusicCatalogSource.ITUNES,
          edition.sourceId,
          'background',
          edition.storefront,
        );
      } catch (error) {
        if (!isCatalogNotFound(error)) throw error;
        this.logger.log(
          `ITUNES album ${edition.sourceId} has no content to register`,
        );
        continue;
      }
      // Spec 140, REQ-12
      if (!isMusicReleaseGroup(album.secondaryTypes)) return false;
      await this.createFollowed(artistId, album, registered, {
        editionSourceId: edition.sourceId,
        rows: group.map((summary) =>
          editionRow(
            summary,
            summary === edition ? album.tracks.length : undefined,
          ),
        ),
      });
      return true;
    }
    return false;
  }

  // Spec 142, REQ-6 NFR-4
  private async joinAppleAlbum(
    appleArtistId: string,
    group: CatalogAlbumSummary[],
    registered: RegisteredAlbum[],
  ): Promise<number[]> {
    const source = MusicCatalogSource.ITUNES;
    const ids = group.map((summary) => summary.sourceId);
    const select = {
      id: true,
      sourceId: true,
      title: true,
      firstReleaseDate: true,
      editions: { select: { sourceId: true } },
      _count: { select: { tracks: true } },
    } as const;
    let holders = await this.prisma.musicAlbum.findMany({
      where: {
        OR: [
          { source, sourceId: { in: ids } },
          { editions: { some: { source, sourceId: { in: ids } } } },
        ],
      },
      select,
      orderBy: { id: 'asc' },
    });
    if (holders.length === 0 && group[0].artistSourceId === appleArtistId) {
      const key = editionKey(group[0]);
      const sibling = registered.find(
        (row) => row.source === source && editionKey(row) === key,
      );
      if (sibling) {
        holders = await this.prisma.musicAlbum.findMany({
          where: { id: sibling.id },
          select,
        });
      }
    }
    if (holders.length === 0) return [];

    const target =
      holders.find((album) => album.editions.length > 0) ?? holders[0];
    const taken = new Set(
      holders.flatMap((album) => [
        album.sourceId,
        ...album.editions.map((row) => row.sourceId),
      ]),
    );
    await this.appendAppleEditions(
      {
        id: target.id,
        sourceId: target.sourceId,
        title: target.title,
        firstReleaseDate: target.firstReleaseDate,
        editions: target.editions,
        trackCount: target._count.tracks,
      },
      group,
      taken,
    );
    return [
      target.id,
      ...holders
        .filter((album) => album.id !== target.id)
        .map((album) => album.id),
    ];
  }

  // Spec 150, REQ-15
  private async appendAppleEditions(
    target: {
      id: number;
      sourceId: string;
      title: string;
      firstReleaseDate: string | null;
      editions: { sourceId: string }[];
      trackCount: number;
    },
    group: EditionSource[],
    taken: Set<string>,
  ): Promise<void> {
    const source = MusicCatalogSource.ITUNES;
    const rows = group
      .filter((summary) => !taken.has(summary.sourceId))
      .map((s) => editionRow(s));
    if (!target.editions.some((row) => row.sourceId === target.sourceId)) {
      const own = group.find((summary) => summary.sourceId === target.sourceId);
      if (own) rows.push(editionRow(own, target.trackCount));
      else if (rows.length > 0) {
        rows.push({
          source,
          sourceId: target.sourceId,
          storefront: DEFAULT_STOREFRONT,
          title: target.title,
          releaseDate: target.firstReleaseDate,
          trackCount: target.trackCount,
        });
      }
    }
    if (rows.length > 0) {
      await this.prisma.musicAlbumEdition.createMany({
        data: rows.map((row) => ({ ...row, albumId: target.id })),
        skipDuplicates: true,
      });
    }
  }

  // Spec 142, NFR-4
  private async findCollectionAlbumId(
    collectionIds: string[],
  ): Promise<number | null> {
    for (const sourceId of collectionIds) {
      const albumId = await this.findAlbumId(
        MusicCatalogSource.ITUNES,
        sourceId,
      );
      if (albumId !== null) return albumId;
      const edition = await this.prisma.musicAlbumEdition.findUnique({
        where: {
          source_sourceId: { source: MusicCatalogSource.ITUNES, sourceId },
        },
        select: { albumId: true },
      });
      if (edition) return edition.albumId;
    }
    return null;
  }

  // Spec 140, REQ-12
  private async syncSource(
    artistId: number,
    mbid: string,
    registered: RegisteredAlbum[],
    claimKey: string,
    apple: AppleDiscography | null,
    country: string | null,
  ): Promise<boolean> {
    let groups: MbReleaseGroup[];
    try {
      groups = (await this.musicBrainz.releaseGroupsOfArtist(mbid)).filter(
        (group) => isMusicReleaseGroup(group.secondaryTypes),
      );
    } catch (err) {
      this.logger.warn(
        `Discography of artist ${artistId} unreadable from MUSICBRAINZ: ${(err as Error).message}`,
      );
      return false;
    }

    let failures = 0;
    for (const group of groups) {
      try {
        await this.syncGroup(artistId, group, registered, apple, country);
      } catch (err) {
        failures++;
        this.logger.warn(
          `Skipped MUSICBRAINZ album ${group.mbid} of artist ${artistId}: ${(err as Error).message}`,
        );
      }
      await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
    }
    return failures === 0;
  }

  private async registeredAlbums(
    artistId: number,
    artistName: string,
  ): Promise<RegisteredAlbum[]> {
    const rows = await this.prisma.musicAlbum.findMany({
      where: { artistId },
      select: {
        id: true,
        source: true,
        sourceId: true,
        title: true,
        primaryType: true,
        secondaryTypes: true,
        firstReleaseDate: true,
        barcode: true,
      },
    });
    return rows.map(({ firstReleaseDate, secondaryTypes, ...row }) => ({
      ...row,
      secondaryTypes: jsonStrings(secondaryTypes),
      artistName,
      year: yearOf(firstReleaseDate),
    }));
  }

  // Spec 142, REQ-5 REQ-16
  private async countryOf(artist: {
    id: number;
    source: MusicCatalogSource;
    country: string | null;
    catalogLinks: { source: MusicCatalogSource; sourceId: string }[];
  }): Promise<string | null> {
    const mbid = artist.catalogLinks.find(
      (link) => link.source === MusicCatalogSource.MUSICBRAINZ,
    )?.sourceId;
    const country = await countryOfArtist(this.musicBrainz, artist, mbid);
    if (!artist.country) {
      await rememberArtistCountry(this.prisma, artist.id, country);
    }
    return country;
  }

  // Spec 142, REQ-16
  private async artistCountry(artistId: number): Promise<string | null> {
    const artist = await this.prisma.musicArtist.findUniqueOrThrow({
      where: { id: artistId },
      select: {
        source: true,
        country: true,
        catalogLinks: { select: { source: true, sourceId: true } },
      },
    });
    try {
      return await this.countryOf({ id: artistId, ...artist });
    } catch (err) {
      this.logger.warn(
        `Country of artist ${artistId} unreadable from MusicBrainz: ${(err as Error).message}`,
      );
      return null;
    }
  }

  async readAlbumContent(
    releaseGroupMbid: string,
    origin: AlbumOrigin,
    hint?: EditionHint,
  ): Promise<MusicBrainzAlbumContent> {
    const editions =
      await this.musicBrainz.editionsOfReleaseGroup(releaseGroupMbid);
    const edition = hint
      ? pickEditionMatching(editions, hint)
      : pickEdition(editions, origin);
    if (!edition) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    const detail = await this.musicBrainz.release(edition.mbid);
    return {
      editionMbid: detail.mbid,
      barcode: detail.barcode,
      tracks: detail.tracks,
      country: edition.country,
    };
  }

  private async syncGroup(
    artistId: number,
    group: MbReleaseGroup,
    registered: RegisteredAlbum[],
    apple: AppleDiscography | null,
    country: string | null,
  ): Promise<void> {
    const knownId = await this.findAlbumId(
      MusicCatalogSource.MUSICBRAINZ,
      group.mbid,
    );
    const existingId =
      knownId ??
      findMatch(registered, catalogSummaryFromMusicBrainz(group))?.id ??
      null;
    if (existingId !== null) {
      // Spec 150, REQ-4 REQ-6
      if (knownId === null) {
        await this.joinAlbum(existingId, [
          { source: MusicCatalogSource.MUSICBRAINZ, sourceId: group.mbid },
        ]);
      }
      await this.refreshReleaseDate(
        existingId,
        MusicCatalogSource.MUSICBRAINZ,
        () => group.firstReleaseDate,
      );
      return;
    }
    const content = await this.readAlbumContent(group.mbid, {
      year: group.year,
      country,
    });
    if (
      apple &&
      (await this.syncFromReleaseCountry(
        artistId,
        group,
        content,
        apple,
        country,
        registered,
      ))
    ) {
      return;
    }
    await this.createFollowed(
      artistId,
      catalogAlbumFromMusicBrainz(group, content),
      registered,
    );
  }

  // Spec 142, REQ-5 AC-6
  private async syncFromReleaseCountry(
    artistId: number,
    group: MbReleaseGroup,
    content: MusicBrainzAlbumContent,
    apple: AppleDiscography,
    country: string | null,
    registered: RegisteredAlbum[],
  ): Promise<boolean> {
    const storefront = storefrontOf(content.country);
    if (storefront === null || apple.readStorefronts.has(storefront))
      return false;
    try {
      const wanted = catalogSummaryFromMusicBrainz(group);
      const found = groupEditions(
        await this.appleListing(apple.artistSourceId, storefront),
      ).find((candidates) => {
        const album = defaultEdition(candidates, country);
        return (
          album.primaryType === wanted.primaryType &&
          sameAlbum(wanted, album, { withinArtist: true })
        );
      });
      if (!found) return false;
      return await this.syncAppleGroup(
        artistId,
        apple.artistSourceId,
        found,
        country,
        registered,
      );
    } catch (err) {
      apple.failed = true;
      this.logger.warn(
        `ITUNES ${storefront} unreadable for release group ${group.mbid}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  // Spec 145, REQ-7 NFR-1
  private async refreshReleaseDate(
    albumId: number,
    listingSource: MusicCatalogSource,
    listedDate: (albumSourceId: string) => string | null | undefined,
  ): Promise<void> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: { source: true, sourceId: true, firstReleaseDate: true },
    });
    if (!album || album.source !== listingSource) return;
    const date = preferredReleaseDate(
      album.firstReleaseDate,
      listedDate(album.sourceId),
    );
    if (date === null) return;
    await this.prisma.musicAlbum.updateMany({
      where: { id: albumId, firstReleaseDate: album.firstReleaseDate },
      data: { firstReleaseDate: date },
    });
  }

  private async createFollowed(
    artistId: number,
    content: CatalogAlbum,
    registered: RegisteredAlbum[],
    apple?: AppleEditions,
  ): Promise<void> {
    const { id, created } = await this.createAlbum(
      artistId,
      content,
      { followersOf: artistId },
      apple,
    );
    if (!created) return;
    registered.push({
      id,
      source: content.source,
      sourceId: content.sourceId,
      secondaryTypes: content.secondaryTypes,
      title: content.title,
      primaryType: content.primaryType,
      artistName: '',
      year: yearOf(content.firstReleaseDate),
      barcode: content.barcode,
    });
  }

  private enrichDetached(
    albumId: number,
    matched?: CatalogAlbumSummary[],
  ): void {
    void this.enrichment
      .enrich(albumId, matched)
      .catch((error) =>
        this.logger.warn(
          `Enrichment of album ${albumId} failed: ${String(error)}`,
        ),
      );
  }

  async findAlbumId(
    source: MusicCatalogSource,
    sourceId: string,
  ): Promise<number | null> {
    const row = await this.prisma.musicAlbum.findUnique({
      where: { source_sourceId: { source, sourceId } },
      select: { id: true },
    });
    if (row) return row.id;
    if (source === MusicCatalogSource.MUSICBRAINZ) {
      // Spec 142, NFR-4
      const matched = await this.prisma.musicAlbum.findUnique({
        where: { mbid: sourceId },
        select: { id: true },
      });
      if (matched) return matched.id;
    }
    // Spec 150, REQ-6
    const alias = await this.prisma.musicAlbumAlias.findUnique({
      where: { source_sourceId: { source, sourceId } },
      select: { albumId: true },
    });
    return alias?.albumId ?? null;
  }

  // Spec 150, REQ-6
  private async findAliasedAlbumId(
    source: MusicCatalogSource,
    sourceIds: string[],
  ): Promise<number | null> {
    const alias = await this.prisma.musicAlbumAlias.findFirst({
      where: { source, sourceId: { in: sourceIds } },
      select: { albumId: true },
      orderBy: { id: 'asc' },
    });
    return alias?.albumId ?? null;
  }

  // Spec 150, REQ-4 REQ-6 REQ-14
  async joinAlbum(albumId: number, ids: CatalogId[]): Promise<void> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: {
        source: true,
        mbid: true,
        aliases: { select: { source: true } },
      },
    });
    if (!album) return;
    const fresh = ids.filter((id) => !holdsCatalog(album, id.source));
    await this.recordAliases(albumId, fresh);
    if (fresh.some((id) => id.source === MusicCatalogSource.MUSICBRAINZ)) {
      void this.enrichment
        .adoptMusicBrainz(albumId)
        .catch((error) =>
          this.logger.warn(
            `MusicBrainz match of album ${albumId} failed: ${String(error)}`,
          ),
        );
    }
  }

  // Spec 150, REQ-3 REQ-4 REQ-15
  private async findSameAlbumId(
    artistId: number,
    content: CatalogAlbum,
  ): Promise<{ id: number; kind: 'EDITION' | 'ALIAS' } | null> {
    const rows = await this.prisma.musicAlbum.findMany({
      where: { artistId },
      select: {
        id: true,
        mbid: true,
        source: true,
        sourceId: true,
        title: true,
        primaryType: true,
        secondaryTypes: true,
        firstReleaseDate: true,
        barcode: true,
        aliases: { select: { source: true } },
        editions: { select: { sourceId: true } },
        tracks: {
          select: {
            title: true,
            durationMs: true,
            discNumber: true,
            position: true,
          },
        },
      },
      orderBy: { id: 'asc' },
    });
    // Spec 150, REQ-15
    if (content.source === MusicCatalogSource.ITUNES) {
      const sibling = rows.find(
        (row) =>
          row.source === MusicCatalogSource.ITUNES &&
          row.sourceId !== content.sourceId &&
          row.tracks.length === content.tracks.length &&
          sameTracklist(content.tracks, row.tracks),
      );
      if (sibling) return { id: sibling.id, kind: 'EDITION' };
    }
    const candidates = rows.filter((row) => !holdsCatalog(row, content.source));
    const byTracklist = candidates
      .filter((row) => sameRelease(content, row))
      .sort(
        (a, b) =>
          Number(b.primaryType === content.primaryType) -
          Number(a.primaryType === content.primaryType),
      )[0];
    if (byTracklist) return { id: byTracklist.id, kind: 'ALIAS' };
    // Spec 150, REQ-3 REQ-4
    const barcode = normalizeBarcode(content.barcode);
    const sameShape = candidates.filter(
      (row) =>
        row.tracks.length === content.tracks.length ||
        (barcode !== null && barcode === normalizeBarcode(row.barcode)),
    );
    const byTitle = findMatch(
      sameShape.map((row) => ({
        ...row,
        secondaryTypes: jsonStrings(row.secondaryTypes),
        artistName: '',
        year: yearOf(row.firstReleaseDate),
      })),
      { ...content, artistName: '', year: yearOf(content.firstReleaseDate) },
    );
    return byTitle ? { id: byTitle.id, kind: 'ALIAS' } : null;
  }

  // Spec 150, REQ-6
  private async recordAliases(
    albumId: number,
    ids: CatalogId[],
  ): Promise<void> {
    if (!ids.length) return;
    const where = {
      OR: ids.map(({ source, sourceId }) => ({ source, sourceId })),
    };
    const select = { source: true, sourceId: true } as const;
    const held = [
      ...(await this.prisma.musicAlbum.findMany({ where, select })),
      ...(await this.prisma.musicAlbumEdition.findMany({ where, select })),
    ];
    const taken = new Set(held.map((row) => `${row.source}:${row.sourceId}`));
    const data = ids
      .filter((id) => !taken.has(`${id.source}:${id.sourceId}`))
      .map(({ source, sourceId }) => ({ source, sourceId, albumId }));
    if (!data.length) return;
    await this.prisma.musicAlbumAlias.createMany({
      data,
      skipDuplicates: true,
    });
  }

  async findArtistId(
    source: MusicCatalogSource,
    sourceId: string,
  ): Promise<number | null> {
    const link = await this.prisma.musicArtistCatalogLink.findUnique({
      where: { source_sourceId: { source, sourceId } },
      select: { artistId: true },
    });
    return link?.artistId ?? null;
  }

  // Spec 142, REQ-21
  async findAppleArtistId(
    appleArtistId: string,
    name: string,
  ): Promise<number | null> {
    const source = MusicCatalogSource.ITUNES;
    const registered = await this.findArtistId(source, appleArtistId);
    if (registered !== null) return registered;
    const wanted = normalizeArtistName(name);
    const namesakes = (
      await this.prisma.musicArtist.findMany({
        select: {
          id: true,
          name: true,
          catalogLinks: { select: { source: true } },
        },
        orderBy: { id: 'asc' },
      })
    ).filter(
      (artist) =>
        normalizeArtistName(artist.name) === wanted &&
        !artist.catalogLinks.some((link) => link.source === source),
    );
    for (const namesake of namesakes) {
      await this.catalogLinks.link(namesake.id);
      const linked = await this.findArtistId(source, appleArtistId);
      if (linked !== null) return linked;
    }
    return null;
  }

  private async ensureArtist(artist: CatalogArtist): Promise<number> {
    const genreLinks = await this.ensureGenres(artist.genres);
    try {
      const id = await createArtistRow(this.prisma, artist, genreLinks, {
        source: artist.source,
        sourceId: artist.sourceId,
        sourceUrl: artist.sourceUrl,
      });
      // Spec 130, REQ-1
      void this.images.lookup(id);
      // Spec 175, REQ-6
      await applyRockNacionalSafely(this.prisma, this.logger, id, 'all');
      return id;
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
    apple?: AppleEditions,
    artistRef?: { source: MusicCatalogSource; sourceId: string },
  ): Promise<{ id: number; created: boolean }> {
    // Spec 150, REQ-4
    const same = await this.findSameAlbumId(artistId, content);
    if (same !== null) {
      if (same.kind === 'EDITION') {
        // Spec 150, REQ-15
        const target = await this.prisma.musicAlbum.findUniqueOrThrow({
          where: { id: same.id },
          select: {
            sourceId: true,
            title: true,
            firstReleaseDate: true,
            editions: { select: { sourceId: true } },
            _count: { select: { tracks: true } },
          },
        });
        const group: EditionSource[] = apple
          ? apple.rows.map((row) => ({
              sourceId: row.sourceId,
              storefront: row.storefront,
              title: row.title,
              firstReleaseDate: row.releaseDate,
              trackCount: row.trackCount || undefined,
            }))
          : [content];
        await this.appendAppleEditions(
          {
            id: same.id,
            sourceId: target.sourceId,
            title: target.title,
            firstReleaseDate: target.firstReleaseDate,
            editions: target.editions,
            trackCount: target._count.tracks,
          },
          group,
          new Set([
            target.sourceId,
            ...target.editions.map((row) => row.sourceId),
          ]),
        );
        if ('ownerIds' in owners) {
          await this.linkOwners(same.id, owners.ownerIds);
        }
        this.logger.log(
          `Album ITUNES:${content.sourceId} joined album ${same.id} as an edition by tracklist`,
        );
        return { id: same.id, created: false };
      }
      const sameId = same.id;
      await this.joinAlbum(sameId, apple?.rows ?? [content]);
      // Spec 145, REQ-6
      if ('ownerIds' in owners) await this.linkOwners(sameId, owners.ownerIds);
      this.logger.log(
        `Album ${content.source}:${content.sourceId} joined album ${sameId}`,
      );
      return { id: sameId, created: false };
    }
    const genreLinks = await this.ensureGenres(content.genres);
    try {
      const write = (ownerArtistId: number) =>
        this.prisma.$transaction(async (tx) => {
          const album = await tx.musicAlbum.create({
            data: {
              mbid: content.mbid,
              source: content.source,
              sourceId: content.sourceId,
              sourceUrl: content.sourceUrl,
              enrichedFrom: [],
              artistId: ownerArtistId,
              title: content.title,
              primaryType: content.primaryType,
              secondaryTypes: content.secondaryTypes,
              firstReleaseDate: content.firstReleaseDate,
              coverUrl: content.coverUrl,
              coverOriginalUrl: content.coverOriginalUrl,
              editionMbid: content.editionMbid,
              barcode: content.barcode,
              tracksSyncedAt: new Date(),
              // Spec 154, REQ-1 REQ-2
              compilation: content.compilation,
              // Spec 154, REQ-12
              creditedArtistsBackfilledAt: new Date(),
              // Spec 128, NFR-6
              metadataBackfilledAt: new Date(),
              // Spec 139, NFR-3
              disambiguationBackfilledAt: new Date(),
              tracks: {
                createMany: {
                  data: trackData(content.tracks),
                  skipDuplicates: true,
                },
              },
              // Spec 148, REQ-5
              genres: {
                createMany: {
                  data: genreLinks.map((link) => ({
                    ...link,
                    ...(content.source === MusicCatalogSource.ITUNES && {
                      fromApple: true,
                    }),
                  })),
                },
              },
              // Spec 142, REQ-6 NFR-4
              ...(apple && {
                editionSourceId: apple.editionSourceId,
                editions: { createMany: { data: apple.rows } },
              }),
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
      let albumId: number;
      let ownerId = artistId;
      try {
        albumId = await write(artistId);
      } catch (error) {
        // Spec 168, NFR-4
        if (!isForeignKeyViolation(error) || !artistRef) throw error;
        const survivorId = await this.findArtistId(
          artistRef.source,
          artistRef.sourceId,
        );
        if (survivorId === null) throw error;
        albumId = await write(survivorId);
        ownerId = survivorId;
      }
      // Spec 175, REQ-6
      await applyRockNacionalSafely(this.prisma, this.logger, ownerId, [
        albumId,
      ]);
      // Spec 154, REQ-11 REQ-12
      if (content.compilation) await this.trackArtists.link(albumId);
      // Spec 140, REQ-13; Spec 142, REQ-8
      if (content.source !== MusicCatalogSource.DISCOGS)
        this.enrichDetached(albumId);
      return { id: albumId, created: true };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const racedId = apple
        ? await this.findCollectionAlbumId(
            apple.rows.map((row) => row.sourceId),
          )
        : await this.findAlbumId(content.source, content.sourceId);
      if (racedId === null) throw error;
      if ('ownerIds' in owners) await this.linkOwners(racedId, owners.ownerIds);
      else await this.linkFollowers(owners.followersOf, racedId);
      return { id: racedId, created: false };
    }
  }

  async ensureGenres(
    genres: CatalogGenre[],
  ): Promise<{ genreId: number; votes: number }[]> {
    return ensureGenres(this.prisma, genres);
  }

  async linkOwners(albumId: number, userIds: string[]): Promise<void> {
    await this.prisma.userMusicAlbum.createMany({
      data: userIds.map((userId) => ({ userId, albumId })),
      skipDuplicates: true,
    });
    // Spec 156, REQ-7
    await oweDeviceRebuilds(this.prisma, { userIds });
  }

  private async linkFollowers(
    artistId: number,
    albumId: number,
  ): Promise<void> {
    const followers = await this.prisma.userMusicArtist.findMany({
      where: { artistId },
      select: { userId: true },
    });
    if (followers.length)
      await this.linkOwners(
        albumId,
        followers.map((row) => row.userId),
      );
  }

  // Spec 125, REQ-6
  private async linkExistingAlbums(
    artistId: number,
    userId: string,
  ): Promise<void> {
    const albums = await this.prisma.musicAlbum.findMany({
      where: { artistId },
      select: { id: true, secondaryTypes: true },
    });
    const music = albums.filter((album) =>
      isMusicReleaseGroup(jsonStrings(album.secondaryTypes)),
    );
    if (!music.length) return;
    await this.prisma.userMusicAlbum.createMany({
      data: music.map((album) => ({ userId, albumId: album.id })),
      skipDuplicates: true,
    });
    // Spec 156, REQ-7
    await oweDeviceRebuilds(this.prisma, { userIds: [userId] });
  }

  private async loadAlbum(id: number): Promise<MusicAlbum> {
    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }
}
