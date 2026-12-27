import { isVariousArtistsArtist } from './various-artists-artist';
import {
  COMPILATIONS_ALBUM_ARTIST_KEY,
  DEFAULT_COMPILATIONS_ALBUM_ARTIST,
} from '@/settings/compilations-album-artist';
import {
  effectiveArtistName,
  effectiveTrackTitle,
  isJapanese,
} from './readable-names';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MusicCatalogSource, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbReleaseDetail } from '@/clients/musicbrainz/types';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { parseMusicBrainzLink } from './catalog/musicbrainz-link';
import {
  enrichClaimKey,
  MusicEnrichmentService,
} from './music-enrichment.service';
import { RedisService } from '@/redis/redis.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { clampPage, clampPageSize, totalPages } from '@/media/library-page';
import { TitleRemoval } from '@/media/entities/title-removal.entity';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicReplaceService } from '@/music-acquisition/music-replace.service';
import { createCleanRun } from '@/music-acquisition/clean-run';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { VARIOUS_ARTISTS_MBID } from '@/music-acquisition/library-path';
import {
  MUSIC_TRACK_FILE_SELECT,
  MusicTrackFileFacts,
  musicTrackFileFacts,
} from '@/music-acquisition/music-download.projection';
import { MusicRegistrationService } from './music-registration.service';
import {
  CATALOG_SOURCE_NAMES,
  CATALOG_SOURCE_PRIORITY,
  DEFAULT_STOREFRONT,
} from './catalog/types';
import { MusicCatalogLink } from './entities/music-catalog-link.entity';
import {
  startedAlbumWhere,
  appearanceTrackWhere,
  heldArtistWhere,
  listedArtistWhere,
  ownedAlbumWhere,
} from './ownership';
import { TrackArtistLinksService } from './track-artist-links.service';
import { MusicArtistAppearance } from './entities/music-artist-appearance.entity';
import { MusicTrackArtist } from './entities/music-track-artist.entity';
import { markRemovedForCaller } from './playlist-removal-marks';
import {
  catalogSources,
  ALBUM_GENRE_INCLUDE,
  GENRE_INCLUDE,
  toMusicAlbum,
  toMusicArtist,
  toMusicTrack,
  toMusicTrackArtists,
  toCatalogTrackArtists,
  artistsEdited,
  TRACK_ARTISTS_INCLUDE,
  trackData,
} from './rows';
import { hasHandCredits } from './track-credits';
import {
  CreditDirectory,
  EMPTY_CREDIT_DIRECTORY,
  loadCreditDirectory,
} from './credit-names';
import { effectiveAlbumTitle } from './album-title';
import { MusicLibraryView } from './entities/music-library-view.enum';
import { MusicAlbumSort } from './entities/music-album-sort.enum';
import { MusicLibraryPage } from './entities/music-library-page.entity';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';
import { MusicEdition } from './entities/music-edition.entity';
import {
  SPOTIFY_ALBUM_TRACKS,
  SpotifyAlbumTracks,
} from './spotify-album-tracks';
import {
  EditionSwitchTarget,
  parseEditionSwitchTarget,
  PENDING_SWITCH,
  serializeEditionSwitchTarget,
} from './edition-switch-target';
import {
  dropRulesForLostOwnership,
  oweDeviceRebuilds,
} from '@/music-devices/owe-rebuild';

const ALBUM_ORDER: Record<
  MusicAlbumSort,
  Prisma.MusicAlbumOrderByWithRelationInput[]
> = {
  [MusicAlbumSort.ARTIST]: [
    { artist: { name: 'asc' } },
    { firstReleaseDate: 'asc' },
    { title: 'asc' },
    { id: 'asc' },
  ],
  [MusicAlbumSort.TITLE]: [{ title: 'asc' }, { id: 'asc' }],
  [MusicAlbumSort.YEAR]: [
    { firstReleaseDate: 'desc' },
    { title: 'asc' },
    { id: 'asc' },
  ],
};

export interface CalendarAlbum {
  id: number;
  title: string;
  firstReleaseDate: string | null;
  status: string;
  artistId: number;
  artistName: string;
  inLibrary: boolean;
}

export type EditionReference =
  { editionMbid: string } | { editionSourceId: string };

// Spec 155, REQ-8
interface TargetOptions {
  current?: boolean;
}

interface ListedTrack {
  discNumber: number;
  position: number;
  title: string;
  durationMs?: number | null;
}

function tracklistKeys(tracks: ListedTrack[]): string[] {
  const bySlot = new Map<string, string>();
  for (const track of tracks) {
    const slot = `${track.discNumber}.${track.position}`;
    if (bySlot.has(slot)) continue;
    bySlot.set(
      slot,
      JSON.stringify([slot, track.title, track.durationMs ?? null]),
    );
  }
  return [...bySlot.values()].sort();
}

// Spec 155, REQ-8
function sameTracklist(stored: ListedTrack[], fresh: ListedTrack[]): boolean {
  return (
    JSON.stringify(tracklistKeys(stored)) ===
    JSON.stringify(tracklistKeys(fresh))
  );
}

// Spec 142, REQ-13; Spec 148, REQ-1
function assertEditable(album: {
  source: MusicCatalogSource;
  mbid: string | null;
}): void {
  const unsupported =
    album.source === MusicCatalogSource.DISCOGS ||
    (album.source === MusicCatalogSource.SPOTIFY && album.mbid === null);
  if (unsupported)
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED);
}

// Spec 148, REQ-1
function musicBrainzRow(
  edition: Awaited<
    ReturnType<MusicBrainzClient['editionsOfReleaseGroup']>
  >[number],
  selected: boolean,
): MusicEdition {
  return {
    mbid: edition.mbid,
    source: MusicCatalogSource.MUSICBRAINZ,
    sourceId: edition.mbid,
    storefront: null,
    title: edition.title,
    date: edition.date,
    country: edition.country,
    format: edition.format,
    trackCount: edition.trackCount,
    disambiguation: edition.disambiguation,
    selected,
  };
}

// Spec 142, REQ-13
function appleFailure(error: unknown): unknown {
  if (!(error instanceof CatalogSourceError)) return error;
  return i18nError.serviceUnavailable(
    ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE,
    {
      source: CATALOG_SOURCE_NAMES[error.source],
    },
  );
}

// Spec 142, NFR-4
function priorityOf(source: MusicCatalogSource): number {
  const rank = CATALOG_SOURCE_PRIORITY.indexOf(source);
  return rank === -1 ? CATALOG_SOURCE_PRIORITY.length : rank;
}

// Spec 144, REQ-2
function effectiveGenreWhere(name: string): Prisma.MusicAlbumWhereInput {
  return {
    OR: [
      { genreOverrides: { some: { genre: { name } } } },
      { genreOverrides: { none: {} }, genres: { some: { genre: { name } } } },
    ],
  };
}

// Spec 125, REQ-23
function albumSearchWhere(term: string): Prisma.MusicAlbumWhereInput {
  return {
    OR: [
      { title: { contains: term } },
      // Spec 144, REQ-17
      { titleOverride: { contains: term } },
    ],
  };
}

// Spec 144, REQ-2
function genreAlbumLinks(userId: string) {
  return {
    catalog: {
      album: { ...startedAlbumWhere(userId), genreOverrides: { none: {} } },
    },
    edited: { album: startedAlbumWhere(userId) },
  };
}

// Spec 125, REQ-23
function genreSearchWhere(term: string): Prisma.MusicGenreWhereInput {
  return { name: { contains: term } };
}

function notAvailable() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
}

interface PageSlice {
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  skip: number;
}

function slice(totalCount: number, page: number, pageSize: number): PageSlice {
  const size = clampPageSize(pageSize);
  const pages = totalPages(totalCount, size);
  const current = clampPage(page, pages);
  return {
    totalCount,
    page: current,
    pageSize: size,
    totalPages: pages,
    skip: (current - 1) * size,
  };
}

const LISTED_TRACK_INCLUDE = {
  downloads: { select: MUSIC_TRACK_FILE_SELECT },
  ...TRACK_ARTISTS_INCLUDE,
} as const;

// Spec 154, REQ-10
function toListedTrack(
  row: Prisma.MusicTrackGetPayload<{ include: typeof LISTED_TRACK_INCLUDE }>,
  directory: CreditDirectory,
): MusicTrack {
  const { downloads, ...track } = row;
  return {
    ...toMusicTrack(track, directory),
    ...musicTrackFileFacts(downloads),
    artists: toMusicTrackArtists(track, directory),
    // Spec 173, REQ-2 REQ-5
    artistsEdited: artistsEdited(track),
    catalogArtists: toCatalogTrackArtists(track),
  };
}

// Spec 125, REQ-8 REQ-12 REQ-13 REQ-14 REQ-15 REQ-16
@Injectable()
export class MusicLibraryService {
  private readonly logger = new Logger(MusicLibraryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly catalog: CatalogSourcesService,
    private readonly enrichment: MusicEnrichmentService,
    private readonly moduleRef: ModuleRef,
    private readonly redis: RedisService,
    private readonly replacer: MusicReplaceService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly titleStatus: TitleStatusService,
    private readonly trackArtists: TrackArtistLinksService,
  ) {}

  async page(
    userId: string,
    view: MusicLibraryView,
    sort: MusicAlbumSort,
    genre: string | null | undefined,
    page: number,
    pageSize: number,
    search?: string | null,
  ): Promise<MusicLibraryPage> {
    const empty = { view, artists: [], albums: [], genres: [] };
    const term = search?.trim();

    if (view === MusicLibraryView.ARTISTS) {
      // Spec 125, REQ-12 AC-21 AC-25
      const where: Prisma.MusicArtistWhereInput = {
        AND: [
          // Spec 154, REQ-13
          listedArtistWhere(userId),
          ...(term
            ? [
                {
                  name: { contains: term },
                },
              ]
            : []),
        ],
      };
      const s = slice(
        await this.prisma.musicArtist.count({ where }),
        page,
        pageSize,
      );
      const rows = await this.prisma.musicArtist.findMany({
        where,
        include: GENRE_INCLUDE,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: s.skip,
        take: s.pageSize,
      });
      return { ...empty, ...this.counts(s), artists: rows.map(toMusicArtist) };
    }

    if (view === MusicLibraryView.GENRES) {
      const { catalog, edited } = genreAlbumLinks(userId);
      const where: Prisma.MusicGenreWhereInput = {
        OR: [
          { albums: { some: catalog } },
          { albumOverrides: { some: edited } },
        ],
        ...(term ? { AND: [genreSearchWhere(term)] } : {}),
      };
      const s = slice(
        await this.prisma.musicGenre.count({ where }),
        page,
        pageSize,
      );
      const rows = await this.prisma.musicGenre.findMany({
        where,
        select: {
          name: true,
          _count: {
            select: {
              albums: { where: catalog },
              albumOverrides: { where: edited },
            },
          },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: s.skip,
        take: s.pageSize,
      });
      return {
        ...empty,
        ...this.counts(s),
        genres: rows.map((row) => ({
          name: row.name,
          albumCount: row._count.albums + row._count.albumOverrides,
        })),
      };
    }

    const genreName = genre?.trim();
    const where: Prisma.MusicAlbumWhereInput = {
      ...startedAlbumWhere(userId),
      ...(genreName ? effectiveGenreWhere(genreName) : {}),
      ...(term ? { AND: [albumSearchWhere(term)] } : {}),
    };
    const s = slice(
      await this.prisma.musicAlbum.count({ where }),
      page,
      pageSize,
    );
    const rows = await this.prisma.musicAlbum.findMany({
      where,
      include: ALBUM_GENRE_INCLUDE,
      orderBy: ALBUM_ORDER[sort] ?? ALBUM_ORDER[MusicAlbumSort.ARTIST],
      skip: s.skip,
      take: s.pageSize,
    });
    return { ...empty, ...this.counts(s), albums: rows.map(toMusicAlbum) };
  }

  async findArtist(id: number, userId: string): Promise<MusicArtist | null> {
    const row = await this.prisma.musicArtist.findFirst({
      where: { id, ...listedArtistWhere(userId) },
      include: GENRE_INCLUDE,
    });
    if (!row) return null;
    await this.registration.resumeIfPending(row);
    return toMusicArtist(row);
  }

  // Spec 140, REQ-9
  async catalogLinksOf(artistId: number): Promise<MusicCatalogLink[]> {
    const links = await this.prisma.musicArtistCatalogLink.findMany({
      where: { artistId },
      select: { source: true, sourceId: true, sourceUrl: true, linkedBy: true },
    });
    return links.sort((a, b) => priorityOf(a.source) - priorityOf(b.source));
  }

  async findAlbum(id: number, userId: string): Promise<MusicAlbum | null> {
    const row = await this.prisma.musicAlbum.findFirst({
      where: { id, ...ownedAlbumWhere(userId) },
      include: ALBUM_GENRE_INCLUDE,
    });
    return row ? toMusicAlbum(row) : null;
  }

  async editions(albumId: number, userId: string): Promise<MusicEdition[]> {
    const album = await this.ownedAlbum(albumId, userId);
    assertEditable(album);
    if (album.source === MusicCatalogSource.MUSICBRAINZ) {
      if (album.mbid === null) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED);
      }
      const editions = await this.musicBrainz.editionsOfReleaseGroup(
        album.mbid,
      );
      return editions.map((edition) =>
        musicBrainzRow(edition, edition.mbid === album.editionMbid),
      );
    }

    // Spec 148, REQ-1 REQ-2
    const viaMusicBrainz =
      album.editionSource === MusicCatalogSource.MUSICBRAINZ;
    const own =
      album.source === MusicCatalogSource.ITUNES
        ? await this.appleEditionList(album)
        : [this.spotifyEditionRow(album)];
    const ownRows = own.map((row) => ({
      ...row,
      selected: !viaMusicBrainz && row.selected,
    }));
    if (album.mbid === null) return ownRows;

    let tail: MusicEdition[] = [];
    try {
      const releases = await this.musicBrainz.editionsOfReleaseGroup(
        album.mbid,
      );
      tail = releases.map((release) =>
        musicBrainzRow(
          release,
          viaMusicBrainz && release.mbid === album.editionMbid,
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Album ${albumId}: MusicBrainz editions not listed: ${(error as Error).message}`,
      );
    }
    return [...ownRows, ...tail];
  }

  // Spec 148, REQ-1
  private spotifyEditionRow(album: {
    sourceId: string;
    title: string;
    firstReleaseDate: string | null;
    editionSource: MusicCatalogSource | null;
    _count: { tracks: number };
  }): MusicEdition {
    return {
      mbid: null,
      source: MusicCatalogSource.SPOTIFY,
      sourceId: album.sourceId,
      storefront: null,
      title: album.title,
      date: album.firstReleaseDate,
      country: null,
      format: null,
      trackCount: album._count.tracks,
      disambiguation: null,
      selected: album.editionSource === null,
    };
  }

  // Spec 125, REQ-8
  async setEdition(
    albumId: number,
    reference: EditionReference,
    userId: string,
    force = false,
  ): Promise<MusicAlbum> {
    const album = await this.ownedAlbum(albumId, userId);
    // Spec 148, REQ-8
    if ((await this.redis.exists(enrichClaimKey(albumId))) > 0) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_ENRICHMENT_IN_PROGRESS);
    }
    assertEditable(album);
    // Spec 151, REQ-4
    const target = await this.resolveTarget(album, reference);
    // Spec 148, REQ-5
    if (target === null) return this.loadAlbum(albumId);

    // Spec 151, REQ-2 REQ-6; Spec 144, REQ-12
    await this.replacer.assertAccepted(albumId, force);
    await this.acquisition.unwindForAlbums([albumId]);
    await this.cleanThenSwitch(albumId, userId, target, force);
    return this.loadAlbum(albumId);
  }

  // Spec 151, REQ-1 REQ-3 NFR-1
  private async cleanThenSwitch(
    albumId: number,
    userId: string,
    target: EditionSwitchTarget,
    force: boolean,
  ): Promise<void> {
    const created = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      await this.acquisition.assertNotRetagging(tx, albumId);
      await this.acquisition.assertNotCleaning(tx, albumId);
      const run = await createCleanRun(tx, {
        albumId,
        userId,
        trackIds: null,
        removeAfter: false,
        replaceSourceId: null,
        includeAdopted: true,
        switchAfter: true,
        switchTarget: serializeEditionSwitchTarget(target),
      });
      if (!run) {
        // Spec 126, REQ-9
        await this.acquisition.lockEdition(tx, albumId);
        await this.writeEdition(tx, albumId, target);
        return null;
      }
      // Spec 151, REQ-2
      if (!force) {
        throw i18nError.conflict(ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED, {
          files: run.itemIds.length,
          inFlight: 0,
        });
      }
      return run;
    });

    if (!created) {
      await this.afterSwitch(albumId, target);
      return;
    }
    for (const id of created.itemIds) {
      if (!(await this.convertQueue.enqueueClean(id))) {
        this.logger.warn(
          `music clean item ${id}: not enqueued, the next worker boot retries it`,
        );
      }
    }
    await this.titleStatus.recomputeMusicAlbum(albumId);
  }

  // Spec 151, REQ-3 NFR-2 NFR-3
  async applyPendingSwitch(cleanId: number): Promise<void> {
    let albumId: number | null = null;
    try {
      const run = await this.prisma.musicAlbumClean.findUnique({
        where: { id: cleanId },
        select: { albumId: true },
      });
      if (!run) return;
      albumId = run.albumId;
      const applied = await this.claimAndSwitch(cleanId, run.albumId);
      if (applied) await this.afterSwitch(run.albumId, applied);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `album ${albumId}: edition switch of clean ${cleanId} not completed: ${reason}`,
      );
    }
  }

  private async claimAndSwitch(
    cleanId: number,
    albumId: number,
  ): Promise<EditionSwitchTarget | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.acquisition.lockAlbum(tx, albumId);
        const pending = await tx.musicAlbumClean.findFirst({
          where: { id: cleanId, ...PENDING_SWITCH },
          select: { switchTarget: true },
        });
        if (!pending) return null;
        const target = parseEditionSwitchTarget(pending.switchTarget);
        if (!target) {
          throw new ConflictException(
            'the stored target edition is unreadable',
          );
        }
        await this.acquisition.lockEdition(tx, albumId);
        const { count } = await tx.musicAlbumClean.updateMany({
          where: { id: cleanId, ...PENDING_SWITCH },
          data: { switched: true, switchTarget: Prisma.DbNull },
        });
        if (count === 0) return null;
        await this.writeEdition(tx, albumId, target);
        return target;
      });
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      await this.prisma.musicAlbumClean.updateMany({
        where: { id: cleanId, switched: false },
        data: { switchTarget: Prisma.DbNull },
      });
      this.logger.warn(
        `album ${albumId}: edition switch abandoned (${error.message})`,
      );
      return null;
    }
  }

  private async afterSwitch(
    albumId: number,
    target: EditionSwitchTarget,
  ): Promise<void> {
    // Spec 154, REQ-12
    await this.trackArtists.link(albumId);
    if (target.enrichAfter) this.startEnrichment(albumId);
    await this.titleStatus.recomputeMusicAlbum(albumId);
  }

  // Spec 155, REQ-8
  async rereadTracklist(albumId: number): Promise<{ trackCount: number }> {
    const album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: albumId },
      select: {
        id: true,
        source: true,
        sourceId: true,
        mbid: true,
        editionMbid: true,
        editionSourceId: true,
        editionSource: true,
        enrichedFrom: true,
      },
    });
    const stored = await this.storedTracks(this.prisma, albumId);
    const kept = { trackCount: stored.length };
    if (await this.holdsContent(this.prisma, albumId, stored)) return kept;

    const target = await this.currentTarget(album);
    if (!target) return kept;
    const fresh = trackData(target.tracks);
    // Spec 155, REQ-8
    if (fresh.length === 0) return { trackCount: 0 };

    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      await this.acquisition.assertNotRetagging(tx, albumId);
      await this.acquisition.assertNotCleaning(tx, albumId);
      const current = await this.storedTracks(tx, albumId);
      const unchanged = { trackCount: current.length, written: false };
      if (await this.holdsContent(tx, albumId, current)) return unchanged;
      if (sameTracklist(current, fresh)) return unchanged;
      await this.acquisition.lockEdition(tx, albumId);
      await this.writeEdition(tx, albumId, target);
      return { trackCount: tracklistKeys(fresh).length, written: true };
    });
    if (outcome.written) await this.afterSwitch(albumId, target);
    return { trackCount: outcome.trackCount };
  }

  // Spec 155, REQ-8
  private async currentTarget(album: {
    id: number;
    source: MusicCatalogSource;
    sourceId: string;
    mbid: string | null;
    editionMbid: string | null;
    editionSourceId: string | null;
    editionSource: MusicCatalogSource | null;
    enrichedFrom: Prisma.JsonValue;
  }): Promise<EditionSwitchTarget | null> {
    // Spec 150, REQ-3
    if (album.source === MusicCatalogSource.DISCOGS) return null;
    const current = { current: true };
    if (
      album.source === MusicCatalogSource.MUSICBRAINZ ||
      album.editionSource === MusicCatalogSource.MUSICBRAINZ
    ) {
      if (album.editionMbid === null) return null;
      return this.resolveReleaseTarget(album, album.editionMbid, current);
    }
    return album.source === MusicCatalogSource.ITUNES
      ? this.resolveAppleTarget(
          album,
          album.editionSourceId ?? album.sourceId,
          current,
        )
      : this.resolveSpotifyTarget(album, album.sourceId, current);
  }

  private storedTracks(client: Prisma.TransactionClient, albumId: number) {
    return client.musicTrack.findMany({
      where: { albumId },
      select: {
        id: true,
        discNumber: true,
        position: true,
        title: true,
        durationMs: true,
        filePath: true,
      },
    });
  }

  // Spec 155, REQ-8
  private async holdsContent(
    client: Prisma.TransactionClient,
    albumId: number,
    tracks: { id: number; filePath: string | null }[],
  ): Promise<boolean> {
    if (tracks.some((track) => track.filePath !== null)) return true;
    const downloads = await client.musicTrackDownload.count({
      where: { trackId: { in: tracks.map((track) => track.id) } },
    });
    if (downloads > 0) return true;
    const sources = await client.mediaSource.count({
      where: { musicAlbumId: albumId },
    });
    return sources > 0;
  }

  // Spec 151, REQ-4; Spec 148, REQ-3 REQ-5
  private async resolveTarget(
    album: {
      id: number;
      source: MusicCatalogSource;
      sourceId: string;
      mbid: string | null;
      editionMbid: string | null;
      editionSourceId: string | null;
      editionSource: MusicCatalogSource | null;
      enrichedFrom: Prisma.JsonValue;
    },
    reference: EditionReference,
  ): Promise<EditionSwitchTarget | null> {
    const isMusicBrainz = album.source === MusicCatalogSource.MUSICBRAINZ;
    if (!('editionMbid' in reference)) {
      if (isMusicBrainz) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_INVALID_CATALOG_REFERENCE);
      }
      return album.source === MusicCatalogSource.ITUNES
        ? this.resolveAppleTarget(album, reference.editionSourceId)
        : this.resolveSpotifyTarget(album, reference.editionSourceId);
    }
    return this.resolveReleaseTarget(album, reference.editionMbid);
  }

  private async resolveReleaseTarget(
    album: {
      source: MusicCatalogSource;
      mbid: string | null;
      editionMbid: string | null;
      editionSource: MusicCatalogSource | null;
    },
    editionMbid: string,
    options: TargetOptions = {},
  ): Promise<EditionSwitchTarget | null> {
    const isMusicBrainz = album.source === MusicCatalogSource.MUSICBRAINZ;
    if (album.mbid === null) {
      throw i18nError.badRequest(
        isMusicBrainz
          ? ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED
          : ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM,
      );
    }

    let detail: MbReleaseDetail;
    try {
      detail = await this.musicBrainz.release(editionMbid);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM);
      }
      throw error;
    }
    if (detail.releaseGroupMbid !== album.mbid) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM);
    }
    // Spec 148, REQ-5
    const unchanged =
      detail.mbid === album.editionMbid &&
      (isMusicBrainz || album.editionSource === MusicCatalogSource.MUSICBRAINZ);
    if (unchanged && !options.current) return null;
    return {
      tracks: detail.tracks,
      album: {
        editionMbid: detail.mbid,
        barcode: detail.barcode,
        // Spec 148, REQ-3
        ...(isMusicBrainz
          ? {}
          : { editionSource: MusicCatalogSource.MUSICBRAINZ }),
      },
      enrichAfter: false,
    };
  }

  // Spec 148, REQ-8
  async reenrichAlbum(
    albumId: number,
    userId: string,
    musicBrainzUrl?: string | null,
  ): Promise<MusicAlbum> {
    // Spec 167, REQ-2 REQ-9
    const link = parseMusicBrainzLink(musicBrainzUrl);
    await this.ownedAlbum(albumId, userId);
    await this.enrichment.reenrich(albumId, link);
    return this.loadAlbum(albumId);
  }

  private async loadAlbum(id: number): Promise<MusicAlbum> {
    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }

  // Spec 142, REQ-13 REQ-14
  private async appleEditionRows(album: { id: number; sourceId: string }) {
    const read = () =>
      this.prisma.musicAlbumEdition.findMany({
        where: { albumId: album.id },
        orderBy: [{ releaseDate: 'asc' }, { sourceId: 'asc' }],
      });
    const rows = await read();
    if (rows.length > 0) return rows;
    try {
      await this.registration.readAppleEditions(album.id, album.sourceId);
    } catch (error) {
      if (!(
        error instanceof CatalogSourceError && error.reason === 'not_found'
      )) {
        throw appleFailure(error);
      }
      this.logger.log(
        `Album ${album.id}: Apple Music no longer lists ${album.sourceId}`,
      );
    }
    return read();
  }

  // Spec 142, REQ-13
  private async appleEditionList(album: {
    id: number;
    sourceId: string;
    editionSourceId: string | null;
  }): Promise<MusicEdition[]> {
    const rows = await this.appleEditionRows(album);
    const selected = album.editionSourceId ?? album.sourceId;
    return rows.map((row) => ({
      mbid: null,
      source: row.source,
      sourceId: row.sourceId,
      storefront: row.storefront,
      title: row.title,
      date: row.releaseDate,
      country: null,
      format: null,
      trackCount: row.trackCount,
      disambiguation: null,
      selected: row.sourceId === selected,
    }));
  }

  // Spec 142, REQ-8 REQ-13
  private async resolveAppleTarget(
    album: {
      id: number;
      sourceId: string;
      editionSourceId: string | null;
      editionSource: MusicCatalogSource | null;
      enrichedFrom: Prisma.JsonValue;
    },
    editionSourceId: string,
    options: TargetOptions = {},
  ): Promise<EditionSwitchTarget | null> {
    const rows = await this.appleEditionRows(album);
    const row = rows.find(
      (candidate) => candidate.sourceId === editionSourceId,
    );
    if (!row) throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM);
    // Spec 148, REQ-5
    if (
      !options.current &&
      row.sourceId === (album.editionSourceId ?? album.sourceId) &&
      album.editionSource === null
    ) {
      return null;
    }

    let detail;
    try {
      detail = await this.catalog.album(
        MusicCatalogSource.ITUNES,
        row.sourceId,
        undefined,
        row.storefront ?? DEFAULT_STOREFRONT,
      );
    } catch (error) {
      throw appleFailure(error);
    }
    return {
      tracks: detail.tracks,
      album: {
        editionSourceId: row.sourceId,
        // Spec 148, REQ-4
        editionSource: null,
        mbid: null,
        editionMbid: null,
        barcode: detail.barcode,
        enrichmentCheckedAt: null,
        enrichedFrom: catalogSources(album.enrichedFrom).filter(
          (source) => source !== MusicCatalogSource.MUSICBRAINZ,
        ),
      },
      enrichAfter: true,
    };
  }

  // Spec 148, REQ-4 REQ-5
  private async resolveSpotifyTarget(
    album: { sourceId: string; editionSource: MusicCatalogSource | null },
    editionSourceId: string,
    options: TargetOptions = {},
  ): Promise<EditionSwitchTarget | null> {
    if (editionSourceId !== album.sourceId) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM);
    }
    if (album.editionSource === null && !options.current) return null;
    const tracks = await this.moduleRef
      .get<SpotifyAlbumTracks>(SPOTIFY_ALBUM_TRACKS, { strict: false })
      .tracksOf(album.sourceId);
    return {
      tracks,
      album: {
        editionSource: null,
        mbid: null,
        editionMbid: null,
        enrichmentCheckedAt: null,
      },
      enrichAfter: true,
    };
  }

  private startEnrichment(albumId: number): void {
    void this.enrichment
      .enrich(albumId)
      .catch((error: unknown) =>
        this.logger.warn(
          `Enrichment of album ${albumId} failed: ${String(error)}`,
        ),
      );
  }

  private async writeEdition(
    tx: Prisma.TransactionClient,
    albumId: number,
    target: EditionSwitchTarget,
  ): Promise<void> {
    await tx.musicTrack.deleteMany({ where: { albumId } });
    await tx.musicTrack.createMany({
      data: trackData(target.tracks).map((track) => ({ ...track, albumId })),
      skipDuplicates: true,
    });
    await tx.musicAlbum.update({
      where: { id: albumId },
      // Spec 131, REQ-10
      data: {
        ...target.album,
        tracksSyncedAt: new Date(),
        torrentFallbackAt: null,
        // Spec 154, REQ-12
        creditedArtistsBackfilledAt: new Date(),
        // Spec 139, NFR-3
        disambiguationBackfilledAt: new Date(),
        // Spec 157, T008
        ...(target.album.enrichmentCheckedAt === null
          ? { filingHoldSince: null }
          : {}),
      },
    });
  }

  // Spec 125, REQ-16
  async removeAlbum(id: number, userId: string): Promise<TitleRemoval> {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id, ...ownedAlbumWhere(userId) },
      select: { id: true, artistId: true },
    });
    if (!album) throw notAvailable();

    // Spec 126, REQ-10
    const otherOwner = await this.prisma.userMusicAlbum.findFirst({
      where: { albumId: id, userId: { not: userId } },
      select: { userId: true },
    });
    if (!otherOwner) await this.acquisition.unwindForAlbums([id]);

    return this.prisma.$transaction(async (tx) => {
      // Spec 129, REQ-10b
      await markRemovedForCaller(tx, userId, [id]);
      // Spec 156, REQ-9
      await oweDeviceRebuilds(tx, { albumIds: [id], userIds: [userId] });
      await tx.userMusicAlbum.delete({
        where: { userId_albumId: { userId, albumId: id } },
      });
      const stillHolds = await tx.userMusicAlbum.count({
        where: { userId, album: { artistId: album.artistId } },
      });
      if (stillHolds === 0) {
        await tx.userMusicArtist.deleteMany({
          where: { userId, artistId: album.artistId },
        });
      }
      // Spec 156, REQ-13
      await dropRulesForLostOwnership(tx, userId, {
        albumIds: [id],
        artistIds: [album.artistId],
      });

      const remainingOwners = await tx.userMusicAlbum.count({
        where: { albumId: id },
      });
      if (remainingOwners > 0) return { deleted: false, remainingOwners };
      if (await this.isFollowedByAnyone(tx, album.artistId)) {
        return { deleted: false, remainingOwners: 0 };
      }

      await tx.musicAlbum.delete({ where: { id } });
      const artistHolders = await this.holdersOf(tx, album.artistId);
      if (artistHolders === 0) await this.dropUnheldArtist(tx, album.artistId);
      return { deleted: true, remainingOwners: 0 };
    });
  }

  // Spec 125, REQ-16
  async removeArtist(id: number, userId: string): Promise<TitleRemoval> {
    const artist = await this.prisma.musicArtist.findFirst({
      where: { id, ...heldArtistWhere(userId) },
      select: { id: true },
    });
    if (!artist) throw notAvailable();

    // Spec 126, REQ-10
    const doomed = await this.prisma.musicAlbum.findMany({
      where: { artistId: id, users: { none: { userId: { not: userId } } } },
      select: { id: true },
    });
    await this.acquisition.unwindForAlbums(doomed.map((album) => album.id));

    return this.prisma.$transaction(async (tx) => {
      // Spec 129, REQ-10b
      const held = await tx.musicAlbum.findMany({
        where: { artistId: id, ...ownedAlbumWhere(userId) },
        select: { id: true },
      });
      await markRemovedForCaller(
        tx,
        userId,
        held.map((album) => album.id),
      );
      // Spec 156, REQ-9
      await oweDeviceRebuilds(tx, {
        albumIds: held.map((album) => album.id),
        userIds: [userId],
      });
      await tx.userMusicAlbum.deleteMany({
        where: { userId, album: { artistId: id } },
      });
      await tx.userMusicArtist.deleteMany({ where: { userId, artistId: id } });
      // Spec 156, REQ-13
      await dropRulesForLostOwnership(tx, userId, {
        albumIds: held.map((album) => album.id),
        artistIds: [id],
      });

      const remainingOwners = await this.holdersOf(tx, id);
      if (remainingOwners === 0) {
        await this.dropUnheldArtist(tx, id);
        return { deleted: true, remainingOwners: 0 };
      }
      if (!(await this.isFollowedByAnyone(tx, id))) {
        await tx.musicAlbum.deleteMany({
          where: { artistId: id, users: { none: {} } },
        });
      }
      return { deleted: false, remainingOwners };
    });
  }

  async artistOf(artistId: number): Promise<MusicArtist> {
    return toMusicArtist(
      await this.prisma.musicArtist.findUniqueOrThrow({
        where: { id: artistId },
        include: GENRE_INCLUDE,
      }),
    );
  }

  async albumsOf(artistId: number): Promise<MusicAlbum[]> {
    const rows = await this.prisma.musicAlbum.findMany({
      where: { artistId },
      include: ALBUM_GENRE_INCLUDE,
      orderBy: [{ firstReleaseDate: 'desc' }, { title: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toMusicAlbum);
  }

  // Spec 169, REQ-2
  async hasJapaneseNames(albumId: number): Promise<boolean> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: {
        artist: { select: { name: true, nameOverride: true } },
        tracks: {
          select: {
            title: true,
            titleOverride: true,
            trackArtists: {
              select: {
                artist: { select: { name: true, nameOverride: true } },
              },
            },
            // Spec 173, REQ-10
            artistOverrides: {
              select: {
                artist: { select: { name: true, nameOverride: true } },
              },
            },
          },
        },
      },
    });
    if (!album) return false;
    return (
      isJapanese(effectiveArtistName(album.artist)) ||
      album.tracks.some(
        (track) =>
          isJapanese(effectiveTrackTitle(track)) ||
          [...track.trackArtists, ...track.artistOverrides].some(
            (link) =>
              link.artist && isJapanese(effectiveArtistName(link.artist)),
          ),
      )
    );
  }

  async tracksOf(albumId: number): Promise<MusicTrack[]> {
    const rows = await this.prisma.musicTrack.findMany({
      where: { albumId },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
      include: LISTED_TRACK_INCLUDE,
    });
    const directory = await loadCreditDirectory(this.prisma);
    return rows.map((row) => toListedTrack(row, directory));
  }

  // Spec 154, Amendments 0.2.0
  async compilationArtistName(): Promise<string> {
    const row = await this.prisma.setting.findUnique({
      where: { key: COMPILATIONS_ALBUM_ARTIST_KEY },
      select: { value: true },
    });
    return row?.value.trim() || DEFAULT_COMPILATIONS_ALBUM_ARTIST;
  }

  // Spec 171, REQ-14
  async isCompilationLocked(albumId: number): Promise<boolean> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: {
        artist: {
          select: {
            name: true,
            mbid: true,
            source: true,
            catalogLinks: { select: { source: true, sourceId: true } },
          },
        },
      },
    });
    return album !== null && isVariousArtistsArtist(album.artist);
  }

  // Spec 154, Amendments 0.2.0
  async compilationArtistId(userId: string): Promise<number | null> {
    const row = await this.prisma.musicArtist.findFirst({
      where: {
        AND: [
          {
            OR: [
              { mbid: VARIOUS_ARTISTS_MBID },
              { name: 'Various Artists' },
              {
                catalogLinks: {
                  some: {
                    source: MusicCatalogSource.MUSICBRAINZ,
                    sourceId: VARIOUS_ARTISTS_MBID,
                  },
                },
              },
            ],
          },
          listedArtistWhere(userId),
        ],
      },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  // Spec 154, REQ-14
  async appearancesOf(
    artistId: number,
    userId: string,
  ): Promise<MusicArtistAppearance[]> {
    // Spec 173, REQ-10
    const linked = appearanceTrackWhere(artistId);
    const rows = await this.prisma.musicAlbum.findMany({
      where: {
        ...ownedAlbumWhere(userId),
        artistId: { not: artistId },
        tracks: { some: linked },
      },
      include: {
        ...ALBUM_GENRE_INCLUDE,
        tracks: {
          where: linked,
          orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
          include: LISTED_TRACK_INCLUDE,
        },
      },
      orderBy: [{ firstReleaseDate: 'desc' }, { title: 'asc' }, { id: 'asc' }],
    });
    const directory = await loadCreditDirectory(this.prisma);
    return rows.map(({ tracks, ...album }) => ({
      album: toMusicAlbum(album),
      tracks: tracks.map((track) => toListedTrack(track, directory)),
    }));
  }

  // Spec 154, REQ-10
  async trackArtistsOf(trackId: number): Promise<MusicTrackArtist[]> {
    const row = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      include: TRACK_ARTISTS_INCLUDE,
    });
    if (!row) return [];
    // Spec 180, REQ-5
    const named = row.album?.compilation && !hasHandCredits(row);
    return toMusicTrackArtists(
      row,
      named ? await loadCreditDirectory(this.prisma) : EMPTY_CREDIT_DIRECTORY,
    );
  }

  // Spec 173, REQ-5
  async listedTrack(trackId: number): Promise<MusicTrack> {
    return toListedTrack(
      await this.prisma.musicTrack.findUniqueOrThrow({
        where: { id: trackId },
        include: LISTED_TRACK_INCLUDE,
      }),
      await loadCreditDirectory(this.prisma),
    );
  }

  // Spec 173, REQ-5
  async trackArtistsEdited(trackId: number): Promise<boolean> {
    return (
      (await this.prisma.musicTrackArtistOverride.count({
        where: { trackId },
      })) > 0
    );
  }

  // Spec 173, REQ-2
  async catalogArtistsOf(trackId: number): Promise<MusicTrackArtist[]> {
    const row = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      include: TRACK_ARTISTS_INCLUDE,
    });
    return row ? toCatalogTrackArtists(row) : [];
  }

  // Spec 154, REQ-11 NFR-5
  private async dropUnheldArtist(
    tx: Prisma.TransactionClient,
    artistId: number,
  ): Promise<void> {
    const links =
      (await tx.musicTrackArtist.count({ where: { artistId } })) +
      // Spec 173, REQ-8
      (await tx.musicTrackArtistOverride.count({ where: { artistId } }));
    if (links === 0) {
      await tx.musicArtist.delete({ where: { id: artistId } });
      return;
    }
    await tx.musicAlbum.deleteMany({ where: { artistId } });
    await tx.musicArtist.update({
      where: { id: artistId },
      data: { discographySyncedAt: null },
    });
  }

  // Spec 127, REQ-9
  async isAdmin(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isAdmin: true },
    });
    return user?.isAdmin === true;
  }

  // Spec 126, REQ-5 REQ-6
  async trackFileFacts(trackId: number): Promise<MusicTrackFileFacts> {
    const downloads = await this.prisma.musicTrackDownload.findMany({
      where: { trackId },
      select: MUSIC_TRACK_FILE_SELECT,
    });
    return musicTrackFileFacts(downloads);
  }

  // Spec 128, REQ-13
  async trackFilePath(trackId: number): Promise<string | null> {
    const row = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      select: { filePath: true },
    });
    return row?.filePath ?? null;
  }

  // Spec 126, REQ-1; Spec 128, REQ-13
  async downloadedTrackCount(albumId: number): Promise<number> {
    return this.prisma.musicTrack.count({
      where: { albumId, status: { in: ['DOWNLOADED', 'COMPLETED'] } },
    });
  }

  async isFollowed(artistId: number, userId: string): Promise<boolean> {
    const row = await this.prisma.userMusicArtist.findUnique({
      where: { userId_artistId: { userId, artistId } },
      select: { userId: true },
    });
    return row !== null;
  }

  async isDiscographyPending(artist: {
    id: number;
    discographySyncedAt: Date | null;
  }): Promise<boolean> {
    if (artist.discographySyncedAt !== null) return false;
    const follower = await this.prisma.userMusicArtist.findFirst({
      where: { artistId: artist.id },
      select: { userId: true },
    });
    return follower !== null;
  }

  // Spec 126, REQ-9
  async otherAlbumOwners(albumId: number, userId: string): Promise<number> {
    return this.prisma.userMusicAlbum.count({
      where: { albumId, userId: { not: userId } },
    });
  }

  async isAlbumInLibrary(albumId: number, userId: string): Promise<boolean> {
    const row = await this.prisma.userMusicAlbum.findUnique({
      where: { userId_albumId: { userId, albumId } },
      select: { userId: true },
    });
    return row !== null;
  }

  private counts(s: PageSlice) {
    return {
      totalCount: s.totalCount,
      page: s.page,
      pageSize: s.pageSize,
      totalPages: s.totalPages,
    };
  }

  private async ownedAlbum(albumId: number, userId: string) {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: {
        id: true,
        source: true,
        mbid: true,
        editionMbid: true,
        sourceId: true,
        editionSourceId: true,
        editionSource: true,
        enrichedFrom: true,
        title: true,
        firstReleaseDate: true,
        _count: { select: { tracks: true } },
      },
    });
    if (!album) throw notAvailable();
    return album;
  }

  private async isFollowedByAnyone(
    tx: Prisma.TransactionClient,
    artistId: number,
  ): Promise<boolean> {
    return (await tx.userMusicArtist.count({ where: { artistId } })) > 0;
  }

  private async holdersOf(
    tx: Prisma.TransactionClient,
    artistId: number,
  ): Promise<number> {
    const owners = await tx.userMusicAlbum.findMany({
      where: { album: { artistId } },
      select: { userId: true },
      distinct: ['userId'],
    });
    const followers = await tx.userMusicArtist.findMany({
      where: { artistId },
      select: { userId: true },
    });
    return new Set([...owners, ...followers].map((row) => row.userId)).size;
  }

  // Spec 145, REQ-11 REQ-12
  async findAlbumsReleasedBetween(
    userId: string,
    fromDay: string,
    toExclusiveDay: string,
  ): Promise<CalendarAlbum[]> {
    const albums = await this.prisma.musicAlbum.findMany({
      where: {
        firstReleaseDate: { gte: fromDay, lt: toExclusiveDay },
        OR: [
          ownedAlbumWhere(userId),
          { artist: { users: { some: { userId } } } },
        ],
      },
      select: {
        id: true,
        title: true,
        titleOverride: true,
        firstReleaseDate: true,
        status: true,
        artist: { select: { id: true, name: true, nameOverride: true } },
        users: { where: { userId }, select: { userId: true } },
      },
    });
    // Spec 144, REQ-17
    return albums.map(({ artist, users, titleOverride, ...album }) => ({
      ...album,
      title: effectiveAlbumTitle({ title: album.title, titleOverride }),
      artistId: artist.id,
      // Spec 169, REQ-6
      artistName: effectiveArtistName(artist),
      inLibrary: users.length > 0,
    }));
  }
}
