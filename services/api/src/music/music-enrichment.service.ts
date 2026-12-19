import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { awaitsEnrichment } from '@/music-acquisition/filing-hold';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { CatalogUrlRef } from '@/clients/musicbrainz/mappers';
import {
  MbReleaseGroup,
  MbReleaseSearchHit,
} from '@/clients/musicbrainz/types';
import { normalizeArtistName, sameAlbum } from './catalog/album-match';
import {
  chooseRelease,
  LayoutTrack,
  matchTracks,
  sameReleaseTitle,
  withoutArtistPrefix,
} from './catalog/musicbrainz-release-match';
import {
  countryOfArtist,
  editionsWithTrackCount,
  preferredReleases,
  ReleaseOfGroup,
  releaseSearchTitle,
  searchableTitle,
} from './musicbrainz-releases';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import {
  CATALOG_SOURCE_NAMES,
  CatalogAlbumSummary,
  DEFAULT_STOREFRONT,
  ExternalCatalogSource,
  isExternalCatalogSource,
  rankedGenres,
} from './catalog/types';
import { coverUrl } from './cover';
import {
  isCatalogNotFound,
  MusicCatalogLinkService,
} from './music-catalog-link.service';
import { MusicBrainzLink } from './catalog/musicbrainz-link';
import { isMusicReleaseGroup } from './release-group-filter';
import { TrackArtistLinksService } from './track-artist-links.service';
import {
  catalogSources,
  creditedArtistData,
  ensureGenres,
  isUniqueViolation,
  yearOf,
} from './rows';
import { applyRockNacionalSafely } from './rock-nacional';

const PROBE_TIMEOUT_MS = 10_000;
const DISCOGRAPHY_TTL_MS = 10 * 60 * 1000;
const MAX_INHERITED_GENRES = 5;
const ENRICH_CLAIM_TTL_SECONDS = 600;

// Spec 148, REQ-8
export function enrichClaimKey(albumId: number): string {
  return `music:enrich:${albumId}`;
}

interface MusicBrainzFind {
  release: ReleaseOfGroup | null;
  appleFailed: boolean;
  artistMbid: string | null;
  matchedArtist: string | null | undefined;
}

interface MatchGuard {
  mbid: string | null;
  editionSource: MusicCatalogSource | null;
  editionSourceId: string | null;
}

function appleUnavailable(): unknown {
  return i18nError.serviceUnavailable(
    ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE,
    {
      source: CATALOG_SOURCE_NAMES[MusicCatalogSource.ITUNES],
    },
  );
}

type Candidate = Pick<
  CatalogAlbumSummary,
  | 'source'
  | 'sourceId'
  | 'coverUrl'
  | 'coverOriginalUrl'
  | 'genres'
  | 'firstReleaseDate'
>;

interface EnrichableAlbum {
  id: number;
  mbid: string | null;
  source: MusicCatalogSource;
  title: string;
  barcode: string | null;
  firstReleaseDate: string | null;
  coverUrl: string | null;
  coverOriginalUrl: string | null;
  enrichedFrom: MusicCatalogSource[];
  enrichmentCheckedAt: Date | null;
  genreCount: number;
  genresFromMusicBrainz?: boolean;
  artistId: number;
  artistName: string;
  artistSource: MusicCatalogSource;
  artistCountry: string | null;
  artistLinks: { source: MusicCatalogSource; sourceId: string }[];
  editionSourceId: string | null;
  editionSource: MusicCatalogSource | null;
  sourceId: string;
  editions: { sourceId: string; storefront: string | null }[];
  tracks: (LayoutTrack & { id: number })[];
}

// Spec 142, REQ-8 REQ-14
function isEnrichedByMusicBrainz(album: EnrichableAlbum): boolean {
  if (album.source === MusicCatalogSource.SPOTIFY) return true;
  return (
    album.source === MusicCatalogSource.ITUNES && album.editionSourceId !== null
  );
}

interface Run {
  complete: boolean;
  urlRefs?: CatalogUrlRef[];
  archiveHasNone?: boolean | null;
}

function refines(date: string | null, current: string | null): date is string {
  if (date === null) return false;
  return (
    current === null ||
    (date.length > current.length && date.startsWith(current))
  );
}

// Spec 157, REQ-3
interface QueuedRun {
  albumId: number;
  kind: 'enrich' | 'adopt';
  run: () => Promise<boolean>;
  resolve: (value: boolean) => void;
  reject: (reason: unknown) => void;
  promise: Promise<boolean>;
}

// Spec 140, REQ-12 REQ-13
@Injectable()
export class MusicEnrichmentService {
  private readonly logger = new Logger(MusicEnrichmentService.name);
  private readonly front: QueuedRun[] = [];
  private readonly normal: QueuedRun[] = [];
  private running: number | null = null;
  private draining = false;
  private readonly discographies = new Map<
    string,
    { at: number; albums: CatalogAlbumSummary[] }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogSourcesService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly catalogLinks: MusicCatalogLinkService,
    private readonly redis: RedisService,
    private readonly trackArtists: TrackArtistLinksService,
  ) {}

  // Spec 140, NFR-1; Spec 157, REQ-3
  enrich(albumId: number, known: CatalogAlbumSummary[] = []): Promise<boolean> {
    const queued = [...this.front, ...this.normal].find(
      (entry) => entry.kind === 'enrich' && entry.albumId === albumId,
    );
    if (queued) return queued.promise;
    return this.submit(this.normal, albumId, 'enrich', () =>
      this.run(albumId, known),
    );
  }

  // Spec 150, REQ-14; Spec 157, REQ-3
  adoptMusicBrainz(albumId: number): Promise<boolean> {
    return this.submit(this.normal, albumId, 'adopt', () =>
      this.adopt(albumId),
    );
  }

  // Spec 157, REQ-3
  async prioritize(albumId: number): Promise<void> {
    try {
      if (this.running === albumId) return;
      const waiting = this.normal.findIndex(
        (entry) => entry.albumId === albumId,
      );
      if (waiting !== -1) {
        this.front.push(...this.normal.splice(waiting, 1));
        return;
      }
      if (this.front.some((entry) => entry.albumId === albumId)) return;
      const album = await this.load(albumId);
      if (!album || !awaitsEnrichment(album)) return;
      if (
        this.running === albumId ||
        this.front.some((entry) => entry.albumId === albumId)
      )
        return;
      const promoted = this.normal.findIndex(
        (entry) => entry.albumId === albumId,
      );
      if (promoted !== -1) {
        this.front.push(...this.normal.splice(promoted, 1));
        return;
      }
      void this.submit(this.front, albumId, 'enrich', () =>
        this.run(albumId, []),
      ).catch(() => undefined);
    } catch (error) {
      this.logger.warn(
        `Prioritizing album ${albumId} failed: ${(error as Error).message}`,
      );
    }
  }

  private submit(
    lane: QueuedRun[],
    albumId: number,
    kind: QueuedRun['kind'],
    run: () => Promise<boolean>,
  ): Promise<boolean> {
    let resolve!: (value: boolean) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<boolean>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    lane.push({ albumId, kind, run, resolve, reject, promise });
    void this.drain();
    return promise;
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      for (let next = this.front.shift() ?? this.normal.shift(); next;) {
        this.running = next.albumId;
        try {
          next.resolve(await next.run());
        } catch (error) {
          next.reject(error);
        }
        this.running = null;
        next = this.front.shift() ?? this.normal.shift();
      }
    } finally {
      this.running = null;
      this.draining = false;
    }
  }

  private async adopt(albumId: number): Promise<boolean> {
    const album = await this.load(albumId);
    if (!album || album.mbid !== null) return false;
    if (
      album.source !== MusicCatalogSource.ITUNES &&
      album.source !== MusicCatalogSource.SPOTIFY
    ) {
      return false;
    }
    if (album.editionSource === MusicCatalogSource.MUSICBRAINZ) return false;
    const knownGroupMbid = await this.knownGroupOf(albumId);
    if (knownGroupMbid === null) return false;
    const enabled = await this.catalog.enabledSources();
    await this.matchMusicBrainz(
      album,
      enabled,
      { complete: true },
      knownGroupMbid,
    );
    // Spec 154, REQ-12
    if (album.mbid !== null) await this.trackArtists.link(albumId);
    return album.mbid !== null;
  }

  // Spec 150, REQ-6 REQ-14
  private async knownGroupOf(albumId: number): Promise<string | null> {
    const aliases = await this.prisma.musicAlbumAlias.findMany({
      where: { albumId, source: MusicCatalogSource.MUSICBRAINZ },
      select: { sourceId: true },
      orderBy: { id: 'asc' },
    });
    if (aliases.length > 1) {
      this.logger.log(
        `Album ${albumId}: ${aliases.length} MusicBrainz release groups recorded, using ${aliases[0].sourceId}`,
      );
    }
    return aliases[0]?.sourceId ?? null;
  }

  // Spec 148, REQ-8
  async reenrich(
    albumId: number,
    link: MusicBrainzLink | null = null,
  ): Promise<void> {
    const key = enrichClaimKey(albumId);
    const claimed = await this.redis.set(
      key,
      '1',
      'EX',
      ENRICH_CLAIM_TTL_SECONDS,
      'NX',
    );
    if (claimed !== 'OK')
      throw i18nError.conflict(ERROR_KEYS.MUSIC_ENRICHMENT_IN_PROGRESS);
    try {
      await this.reenrichClaimed(albumId, link);
    } finally {
      await this.redis.del(key);
    }
  }

  private async reenrichClaimed(
    albumId: number,
    link: MusicBrainzLink | null,
  ): Promise<void> {
    const loaded = await this.load(albumId);
    if (!loaded) return;
    if (
      loaded.source !== MusicCatalogSource.ITUNES &&
      loaded.source !== MusicCatalogSource.SPOTIFY
    ) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_ENRICHMENT_UNSUPPORTED);
    }
    if (loaded.editionSource === MusicCatalogSource.MUSICBRAINZ) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_ENRICHMENT_NOT_APPLICABLE);
    }
    const guard: MatchGuard = {
      mbid: loaded.mbid,
      editionSource: loaded.editionSource,
      editionSourceId: loaded.editionSourceId,
    };
    const album: EnrichableAlbum = { ...loaded, mbid: null };
    const enabled = await this.catalog.enabledSources();
    // Spec 167, REQ-3 REQ-6
    const linkedGroup = link
      ? await this.resolveLinkedGroup(albumId, link)
      : null;
    // Spec 150, REQ-14; Spec 167, REQ-4
    const found = await this.findMusicBrainz(
      album,
      enabled,
      linkedGroup ? linkedGroup.mbid : await this.knownGroupOf(albumId),
      linkedGroup,
    );
    if (!found.release && found.appleFailed) throw appleUnavailable();
    // Spec 167, REQ-5
    if (linkedGroup && !found.release) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_NO_MATCH);
    }

    let appleGenre: string | null = null;
    if (album.source === MusicCatalogSource.ITUNES) {
      const collectionId = album.editionSourceId ?? album.sourceId;
      const storefront =
        album.editions.find((edition) => edition.sourceId === collectionId)
          ?.storefront ?? DEFAULT_STOREFRONT;
      try {
        const detail = await this.catalog.album(
          MusicCatalogSource.ITUNES,
          collectionId,
          'background',
          storefront,
        );
        appleGenre = detail.genres[0]?.name ?? null;
      } catch (error) {
        if (!isCatalogNotFound(error)) {
          if (error instanceof CatalogSourceError) throw appleUnavailable();
          throw error;
        }
      }
    }

    let release = found.release;
    try {
      await this.replaceMatch(album, guard, release, appleGenre);
    } catch (error) {
      // Spec 167, REQ-6
      if (linkedGroup && isUniqueViolation(error)) {
        throw i18nError.conflict(ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_TAKEN);
      }
      if (!release || !isUniqueViolation(error)) throw error;
      this.logger.log(
        `Album ${album.id}: release group ${release.releaseGroupMbid} belongs to another album`,
      );
      release = null;
      await this.replaceMatch(album, guard, null, appleGenre);
    }
    // Spec 154, REQ-12
    await this.trackArtists.link(albumId);
    if (!release) {
      this.logger.log(
        `Album ${album.id} (${album.title}): no single MusicBrainz release matches`,
      );
      return;
    }
    await this.record(album, MusicCatalogSource.MUSICBRAINZ);
    // Spec 142, REQ-20; Spec 167, REQ-8
    if (!linkedGroup && found.artistMbid === null && found.matchedArtist) {
      await this.catalogLinks.linkMatchedRelease(
        album.artistId,
        found.matchedArtist,
      );
    }
  }

  // Spec 167, REQ-3 REQ-6
  private async resolveLinkedGroup(
    albumId: number,
    link: MusicBrainzLink,
  ): Promise<MbReleaseGroup> {
    const notFound = () =>
      i18nError.badRequest(ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_NOT_FOUND);
    let groupMbid = link.mbid;
    if (link.kind === 'release') {
      const release = await this.orNull(this.musicBrainz.release(link.mbid));
      if (!release?.releaseGroupMbid) throw notFound();
      groupMbid = release.releaseGroupMbid;
    }
    const group = await this.orNull(this.musicBrainz.releaseGroup(groupMbid));
    if (!group) throw notFound();
    const holder = await this.prisma.musicAlbum.findFirst({
      where: { mbid: group.mbid, id: { not: albumId } },
      select: { id: true },
    });
    const aliased = holder
      ? null
      : await this.prisma.musicAlbumAlias.findFirst({
          where: {
            source: MusicCatalogSource.MUSICBRAINZ,
            sourceId: group.mbid,
            albumId: { not: albumId },
          },
          select: { id: true },
        });
    if (holder || aliased) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_TAKEN);
    }
    return group;
  }

  // Spec 148, REQ-8
  private async replaceMatch(
    album: EnrichableAlbum,
    guard: MatchGuard,
    release: ReleaseOfGroup | null,
    appleGenre: string | null,
  ): Promise<void> {
    const group = release
      ? await this.musicBrainz.releaseGroup(release.releaseGroupMbid)
      : null;
    const ofGroup = group ? await ensureGenres(this.prisma, group.genres) : [];
    const replacement = ofGroup.length
      ? ofGroup
      : await this.inheritedGenres(album);
    const [apple] = appleGenre
      ? await ensureGenres(this.prisma, rankedGenres([appleGenre]))
      : [];
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicAlbum.updateMany({
        where: { id: album.id, ...guard },
        data: {
          mbid: release?.releaseGroupMbid ?? null,
          editionMbid: release?.mbid ?? null,
          ...(album.barcode === null && release?.barcode
            ? { barcode: release.barcode }
            : {}),
          enrichmentCheckedAt: new Date(),
        },
      });
      if (count === 0)
        throw i18nError.conflict(ERROR_KEYS.MUSIC_ENRICHMENT_IN_PROGRESS);
      await tx.musicTrack.updateMany({
        where: { albumId: album.id },
        data: {
          recordingMbid: null,
          artistMbids: [],
          recordingDisambiguation: null,
        },
      });
      if (release) await this.writeTracks(tx, album, release);
      if (replacement.length) {
        await tx.musicAlbumGenre.deleteMany({
          where: { albumId: album.id, fromApple: false },
        });
        await tx.musicAlbumGenre.createMany({
          data: replacement.map((link) => ({ ...link, albumId: album.id })),
          skipDuplicates: true,
        });
      }
      if (apple) {
        await tx.musicAlbumGenre.deleteMany({
          where: {
            albumId: album.id,
            fromApple: true,
            genreId: { not: apple.genreId },
          },
        });
        await tx.musicAlbumGenre.upsert({
          where: {
            albumId_genreId: { albumId: album.id, genreId: apple.genreId },
          },
          update: { fromApple: true },
          create: {
            albumId: album.id,
            genreId: apple.genreId,
            votes: apple.votes,
            fromApple: true,
          },
        });
      }
    });
    // Spec 175, REQ-6
    await applyRockNacionalSafely(this.prisma, this.logger, album.artistId, [
      album.id,
    ]);
  }

  private async run(
    albumId: number,
    known: CatalogAlbumSummary[],
  ): Promise<boolean> {
    const album = await this.load(albumId);
    if (!album) return true;
    // Spec 148, REQ-3
    if (album.editionSource === MusicCatalogSource.MUSICBRAINZ) return true;
    const checked = album.enrichmentCheckedAt !== null;
    if (checked && known.length === 0) return true;

    const state: Run = { complete: true };
    const enabled = await this.catalog.enabledSources();
    if (!checked && isEnrichedByMusicBrainz(album)) {
      try {
        await this.fromMusicBrainz(album, enabled, state);
      } catch (error) {
        state.complete = false;
        this.logger.warn(
          `Enrichment of album ${album.id} from MUSICBRAINZ failed: ${(error as Error).message}`,
        );
      }
    }
    for (const source of enabled) {
      if (!isExternalCatalogSource(source) || source === album.source) continue;
      // Spec 142, REQ-9
      if (
        album.source === MusicCatalogSource.SPOTIFY &&
        source === MusicCatalogSource.ITUNES
      ) {
        continue;
      }
      try {
        const match =
          known.find((summary) => summary.source === source) ??
          (checked ? null : await this.find(album, source, state));
        if (match && (await this.apply(album, source, match, state))) {
          await this.record(album, source);
        }
      } catch (error) {
        state.complete = false;
        this.logger.warn(
          `Enrichment of album ${album.id} from ${source} failed: ${(error as Error).message}`,
        );
      }
    }

    if (!checked && state.complete) {
      await this.prisma.musicAlbum.updateMany({
        where: { id: album.id },
        data: { enrichmentCheckedAt: new Date() },
      });
    }
    // Spec 154, REQ-10 REQ-12
    if (!checked) await this.trackArtists.link(album.id);
    return state.complete;
  }

  private async load(id: number): Promise<EnrichableAlbum | null> {
    const row = await this.prisma.musicAlbum.findUnique({
      where: { id },
      select: {
        id: true,
        mbid: true,
        source: true,
        title: true,
        barcode: true,
        firstReleaseDate: true,
        coverUrl: true,
        coverOriginalUrl: true,
        enrichedFrom: true,
        enrichmentCheckedAt: true,
        _count: { select: { genres: true } },
        artistId: true,
        sourceId: true,
        editionSourceId: true,
        editionSource: true,
        editions: { select: { sourceId: true, storefront: true } },
        tracks: {
          select: {
            id: true,
            discNumber: true,
            position: true,
            durationMs: true,
          },
        },
        artist: {
          select: {
            name: true,
            source: true,
            country: true,
            catalogLinks: { select: { source: true, sourceId: true } },
          },
        },
      },
    });
    if (!row) return null;
    const { _count, artist, enrichedFrom, ...album } = row;
    return {
      ...album,
      enrichedFrom: catalogSources(enrichedFrom),
      genreCount: _count.genres,
      artistName: artist.name,
      artistSource: artist.source,
      artistCountry: artist.country,
      artistLinks: artist.catalogLinks,
    };
  }

  // Spec 142, REQ-8 REQ-10 NFR-4
  private async fromMusicBrainz(
    album: EnrichableAlbum,
    enabled: MusicCatalogSource[],
    state: Run,
  ): Promise<void> {
    if (album.mbid === null) {
      await this.matchMusicBrainz(album, enabled, state);
      // Spec 142, REQ-22
      if (!album.genresFromMusicBrainz) await this.inheritArtistGenres(album);
    }
    if (
      album.mbid === null ||
      album.coverUrl !== null ||
      album.coverOriginalUrl !== null
    )
      return;
    if (await this.lacksCover(album, state)) return;
    if (state.archiveHasNone !== false) return;
    const url = coverUrl(album.mbid);
    const { count } = await this.prisma.musicAlbum.updateMany({
      where: { id: album.id, coverUrl: null, coverOriginalUrl: null },
      data: { coverUrl: url },
    });
    if (count > 0) album.coverUrl = url;
  }

  private async matchMusicBrainz(
    album: EnrichableAlbum,
    enabled: MusicCatalogSource[],
    state: Run,
    knownGroupMbid: string | null = null,
  ): Promise<void> {
    const { release, appleFailed, artistMbid, matchedArtist } =
      await this.findMusicBrainz(album, enabled, knownGroupMbid);
    if (!release) {
      if (appleFailed) state.complete = false;
      this.logger.log(
        `Album ${album.id} (${album.title}): no single MusicBrainz release matches`,
      );
      return;
    }
    await this.writeMusicBrainz(album, release);
    // Spec 142, REQ-20
    if (artistMbid === null && album.mbid !== null && matchedArtist) {
      await this.catalogLinks.linkMatchedRelease(album.artistId, matchedArtist);
    }
  }

  // Spec 148, REQ-8; Spec 150, REQ-14
  private async findMusicBrainz(
    album: EnrichableAlbum,
    enabled: MusicCatalogSource[],
    knownGroupMbid: string | null = null,
    resolvedGroup: MbReleaseGroup | null = null,
  ): Promise<MusicBrainzFind> {
    const artistMbid = await this.musicBrainzArtistOf(album);
    const titleKnown = knownGroupMbid !== null;
    const titled = resolvedGroup
      ? [resolvedGroup]
      : titleKnown
        ? await this.knownGroup(knownGroupMbid)
        : await this.titledGroups(album, artistMbid);
    // Spec 167, REQ-4
    const allowExtraTracks = resolvedGroup !== null;
    const passes = (release: ReleaseOfGroup) =>
      chooseRelease(album, [release], undefined, undefined, {
        titleKnown,
        allowExtraTracks,
      }) !== null;
    const editions = await editionsWithTrackCount(
      this.musicBrainz,
      titled.map((group) => group.mbid),
      album.tracks.length,
      allowExtraTracks,
    );
    // Spec 142, REQ-17
    const country =
      editions.length > 1
        ? await countryOfArtist(
            this.musicBrainz,
            { source: album.artistSource, country: album.artistCountry },
            artistMbid,
          )
        : null;
    const originOf = (releaseGroupMbid: string) => ({
      year:
        titled.find((group) => group.mbid === releaseGroupMbid)?.year ?? null,
      country,
    });

    const hits = new Set<string>();
    let appleFailed = false;
    if (
      album.source === MusicCatalogSource.ITUNES &&
      enabled.includes(album.source)
    ) {
      const collectionId = album.editionSourceId ?? album.sourceId;
      const storefront =
        album.editions.find((edition) => edition.sourceId === collectionId)
          ?.storefront ?? DEFAULT_STOREFRONT;
      try {
        for (const barcode of new Set(
          editions.flatMap((edition) => edition.barcode ?? []),
        )) {
          const found = await this.orNull(
            this.catalog.appleAlbumsByBarcode(
              barcode,
              'background',
              storefront,
            ),
          );
          if (
            !found?.some((collection) => collection.sourceId === collectionId)
          )
            continue;
          for (const edition of editions)
            if (edition.barcode === barcode) hits.add(edition.mbid);
        }
      } catch (error) {
        appleFailed = true;
        this.logger.warn(
          `Barcode lookup for album ${album.id} failed: ${(error as Error).message}`,
        );
      }
    }

    let releases: ReleaseOfGroup[] = [];
    let searched: MbReleaseSearchHit[] = [];
    if (hits.size > 0) {
      releases = await preferredReleases(
        this.musicBrainz,
        editions.filter((edition) => hits.has(edition.mbid)),
        originOf,
      );
    } else {
      // Spec 142, REQ-19
      releases = await preferredReleases(
        this.musicBrainz,
        editions,
        originOf,
        passes,
      );
      // Spec 142, REQ-26 NFR-7; Spec 150, REQ-14
      if (releases.length === 0 && !titleKnown) {
        ({ releases, searched } = await this.findByReleaseTitle(
          album,
          artistMbid,
        ));
      }
    }
    const release =
      releases.length > 0
        ? chooseRelease(
            album,
            releases,
            hits,
            originOf(releases[0].releaseGroupMbid),
            {
              titleKnown,
              allowExtraTracks,
            },
          )
        : null;
    // Spec 142, REQ-20
    const matchedArtist = release
      ? (
          searched.find((hit) => hit.mbid === release.mbid) ??
          titled.find((group) => group.mbid === release.releaseGroupMbid)
        )?.artistMbid
      : undefined;
    return { release, appleFailed, artistMbid, matchedArtist };
  }

  // Spec 150, REQ-14
  private async knownGroup(mbid: string): Promise<MbReleaseGroup[]> {
    const group = await this.orNull(this.musicBrainz.releaseGroup(mbid));
    return group ? [group] : [];
  }

  private async titledGroups(
    album: EnrichableAlbum,
    artistMbid: string | null,
  ): Promise<MbReleaseGroup[]> {
    const groups =
      artistMbid === null
        ? await this.searchByTitle(album)
        : ((await this.orNull(
            this.musicBrainz.releaseGroupsOfArtist(artistMbid),
          )) ?? []);
    return groups.filter((group) =>
      sameReleaseTitle(album.title, group.title, album.artistName),
    );
  }

  // Spec 142, REQ-26 NFR-7
  private async findByReleaseTitle(
    album: EnrichableAlbum,
    artistMbid: string | null,
  ): Promise<{ releases: ReleaseOfGroup[]; searched: MbReleaseSearchHit[] }> {
    const found = await this.musicBrainz.searchAlbumReleases(
      releaseSearchTitle(album.title, album.artistName),
      album.artistName,
    );
    const searched = found.filter(
      (hit) =>
        sameReleaseTitle(album.title, hit.title, album.artistName) &&
        hit.trackCount === album.tracks.length &&
        (artistMbid === null
          ? normalizeArtistName(hit.artistName) ===
            normalizeArtistName(album.artistName)
          : hit.artistMbid === artistMbid),
    );
    const country =
      searched.length > 1
        ? await countryOfArtist(
            this.musicBrainz,
            { source: album.artistSource, country: album.artistCountry },
            artistMbid,
          )
        : null;
    const releases = await preferredReleases(
      this.musicBrainz,
      searched,
      () => ({ year: null, country }),
      (release) => chooseRelease(album, [release]) !== null,
    );
    return { releases, searched };
  }

  // Spec 142, REQ-19 REQ-23
  private async searchByTitle(album: EnrichableAlbum) {
    const titles = [
      ...new Set([
        album.title,
        withoutArtistPrefix(album.title, album.artistName),
      ]),
    ].map(searchableTitle);
    const found = new Map<string, MbReleaseGroup>();
    for (const title of new Set(titles)) {
      for (const group of await this.musicBrainz.searchAlbumReleaseGroups(
        title,
        album.artistName,
      )) {
        if (
          normalizeArtistName(group.artistName) !==
          normalizeArtistName(album.artistName)
        ) {
          continue;
        }
        if (!found.has(group.mbid)) found.set(group.mbid, group);
      }
    }
    return [...found.values()];
  }

  // Spec 142, REQ-22
  private async inheritArtistGenres(album: EnrichableAlbum): Promise<void> {
    const links = await this.inheritedGenres(album);
    if (!links.length) return;
    await this.prisma.$transaction(async (tx) => {
      // Spec 148, REQ-5
      await tx.musicAlbumGenre.deleteMany({
        where: { albumId: album.id, fromApple: false },
      });
      await tx.musicAlbumGenre.createMany({
        data: links.map((link) => ({ ...link, albumId: album.id })),
        skipDuplicates: true,
      });
    });
    album.genreCount = links.length;
    // Spec 175, REQ-6
    await applyRockNacionalSafely(this.prisma, this.logger, album.artistId, [
      album.id,
    ]);
  }

  private async inheritedGenres(
    album: EnrichableAlbum,
  ): Promise<{ genreId: number; votes: number }[]> {
    const siblings = await this.prisma.musicAlbumGenre.findMany({
      where: {
        album: {
          artistId: album.artistId,
          mbid: { not: null },
          id: { not: album.id },
        },
      },
      select: { genreId: true, votes: true },
    });
    const totals = new Map<number, { albums: number; votes: number }>();
    for (const { genreId, votes } of siblings) {
      const total = totals.get(genreId) ?? { albums: 0, votes: 0 };
      totals.set(genreId, {
        albums: total.albums + 1,
        votes: total.votes + votes,
      });
    }
    let genres = [...totals]
      .sort(([, a], [, b]) => b.albums - a.albums || b.votes - a.votes)
      .map(([genreId, total]) => ({ genreId, votes: total.albums }));
    if (!genres.length) {
      genres = await this.prisma.musicArtistGenre.findMany({
        where: { artistId: album.artistId },
        select: { genreId: true, votes: true },
        orderBy: { votes: 'desc' },
      });
    }
    return genres.slice(0, MAX_INHERITED_GENRES);
  }

  // Spec 142, REQ-8
  private async musicBrainzArtistOf(
    album: EnrichableAlbum,
  ): Promise<string | null> {
    const linked = album.artistLinks.find(
      (link) => link.source === MusicCatalogSource.MUSICBRAINZ,
    );
    if (linked) return linked.sourceId;
    if (
      album.artistSource !== MusicCatalogSource.ITUNES &&
      album.artistSource !== MusicCatalogSource.SPOTIFY
    ) {
      return null;
    }
    await this.catalogLinks.link(album.artistId);
    const written = await this.prisma.musicArtistCatalogLink.findMany({
      where: { artistId: album.artistId },
      select: { source: true, sourceId: true },
    });
    album.artistLinks = written;
    return (
      written.find((link) => link.source === MusicCatalogSource.MUSICBRAINZ)
        ?.sourceId ?? null
    );
  }

  // Spec 142, REQ-7 REQ-8 NFR-4
  private async writeMusicBrainz(
    album: EnrichableAlbum,
    release: ReleaseOfGroup,
  ): Promise<void> {
    const group = await this.musicBrainz.releaseGroup(release.releaseGroupMbid);
    const genres = await ensureGenres(this.prisma, group.genres);
    const barcode = album.barcode ?? release.barcode;
    try {
      const written = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.musicAlbum.updateMany({
          where: {
            id: album.id,
            mbid: null,
            editionSourceId: album.editionSourceId,
          },
          data: {
            mbid: release.releaseGroupMbid,
            editionMbid: release.mbid,
            barcode,
          },
        });
        if (count === 0) return false;
        await this.writeTracks(tx, album, release);
        if (genres.length) {
          // Spec 148, REQ-5
          await tx.musicAlbumGenre.deleteMany({
            where: { albumId: album.id, fromApple: false },
          });
          await tx.musicAlbumGenre.createMany({
            data: genres.map((link) => ({ ...link, albumId: album.id })),
            skipDuplicates: true,
          });
        }
        return true;
      });
      if (!written) return;
      // Spec 175, REQ-6
      await applyRockNacionalSafely(this.prisma, this.logger, album.artistId, [
        album.id,
      ]);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      this.logger.log(
        `Album ${album.id}: release group ${release.releaseGroupMbid} belongs to another album`,
      );
      return;
    }
    album.mbid = release.releaseGroupMbid;
    album.barcode = barcode;
    if (genres.length) {
      album.genreCount = genres.length;
      album.genresFromMusicBrainz = true;
    }
    await this.record(album, MusicCatalogSource.MUSICBRAINZ);
  }

  private async writeTracks(
    tx: Prisma.TransactionClient,
    album: EnrichableAlbum,
    release: ReleaseOfGroup,
  ): Promise<void> {
    for (const [mine, theirs] of matchTracks(album.tracks, release.tracks)) {
      await tx.musicTrack.updateMany({
        where: { id: mine.id },
        data: {
          recordingMbid: theirs.recordingMbid,
          ...(theirs.artistCredit !== null && {
            artistCredit: theirs.artistCredit,
          }),
          artistMbids: theirs.artistMbids,
          // Spec 154, REQ-10
          ...(theirs.artists?.length
            ? { creditedArtists: creditedArtistData(theirs.artists) }
            : {}),
          recordingDisambiguation:
            theirs.recordingDisambiguation?.slice(0, 512) ?? null,
        },
      });
    }
  }

  // Spec 140, REQ-13
  private async find(
    album: EnrichableAlbum,
    source: ExternalCatalogSource,
    state: Run,
  ): Promise<Candidate | null> {
    if (album.barcode) {
      const byBarcode = await this.orNull(
        this.catalog.albumByBarcode(source, album.barcode, 'background'),
      );
      if (byBarcode) return byBarcode;
    }

    if (album.mbid !== null) {
      state.urlRefs ??=
        (await this.orNull(
          this.musicBrainz.releaseGroupUrlRelations(album.mbid),
        )) ?? [];
      const ref = state.urlRefs.find(
        (candidate) => candidate.source === source,
      );
      if (ref) {
        const byUrl = await this.orNull(
          this.catalog.album(source, ref.id, 'background'),
        );
        if (byUrl) return byUrl;
      }
    }

    const link = album.artistLinks.find(
      (candidate) => candidate.source === source,
    );
    if (!link) return null;
    const mine = {
      source: album.source,
      title: album.title,
      artistName: album.artistName,
      year: yearOf(album.firstReleaseDate),
      barcode: album.barcode,
    };
    const matches = (await this.discography(source, link.sourceId)).filter(
      (theirs) => sameAlbum(mine, theirs, { withinArtist: true }),
    );
    return (
      matches.find((theirs) => theirs.year === mine.year) ?? matches[0] ?? null
    );
  }

  private async discography(
    source: ExternalCatalogSource,
    sourceId: string,
  ): Promise<CatalogAlbumSummary[]> {
    const key = `${source}:${sourceId}`;
    const cached = this.discographies.get(key);
    if (cached && Date.now() - cached.at < DISCOGRAPHY_TTL_MS)
      return cached.albums;
    const albums = (
      (await this.orNull(
        this.catalog.albumsOfArtist(source, sourceId, 'background'),
      )) ?? []
    ).filter((album) => isMusicReleaseGroup(album.secondaryTypes));
    this.discographies.set(key, { at: Date.now(), albums });
    return albums;
  }

  private async orNull<T>(call: Promise<T>): Promise<T | null> {
    try {
      return await call;
    } catch (error) {
      if (isCatalogNotFound(error)) return null;
      throw error;
    }
  }

  private async apply(
    album: EnrichableAlbum,
    source: ExternalCatalogSource,
    match: Candidate,
    state: Run,
  ): Promise<boolean> {
    const needsGenres = album.genreCount === 0;
    const needsCover =
      album.coverOriginalUrl === null &&
      (album.coverUrl === null ||
        (album.mbid !== null && album.coverUrl === coverUrl(album.mbid)));
    let found = match;
    // Spec 140, REQ-8
    if (
      source === MusicCatalogSource.DISCOGS &&
      ((needsGenres && !found.genres.length) ||
        (needsCover && !found.coverOriginalUrl))
    ) {
      found =
        (await this.orNull(
          this.catalog.album(source, found.sourceId, 'background'),
        )) ?? found;
    }

    let filled = false;
    const cover = found.coverUrl ?? found.coverOriginalUrl;
    if (needsCover && cover && (await this.lacksCover(album, state))) {
      const original = found.coverOriginalUrl ?? cover;
      const { count } = await this.prisma.musicAlbum.updateMany({
        where: {
          id: album.id,
          coverUrl: album.coverUrl,
          coverOriginalUrl: null,
        },
        data: { coverUrl: cover, coverOriginalUrl: original },
      });
      if (count > 0) {
        album.coverUrl = cover;
        album.coverOriginalUrl = original;
        filled = true;
      }
    }

    if (needsGenres && found.genres.length) {
      const links = await ensureGenres(
        this.prisma,
        rankedGenres(found.genres.map((genre) => genre.name)),
      );
      const written = await this.prisma.$transaction(async (tx) => {
        if (
          (await tx.musicAlbumGenre.count({ where: { albumId: album.id } })) > 0
        )
          return false;
        await tx.musicAlbumGenre.createMany({
          data: links.map((link) => ({ ...link, albumId: album.id })),
          skipDuplicates: true,
        });
        return true;
      });
      album.genreCount = links.length;
      filled ||= written;
      if (written) {
        // Spec 175, REQ-6
        await applyRockNacionalSafely(
          this.prisma,
          this.logger,
          album.artistId,
          [album.id],
        );
      }
    }

    // Spec 142, REQ-9
    const mayDate =
      !isEnrichedByMusicBrainz(album) || album.firstReleaseDate === null;
    if (mayDate && refines(found.firstReleaseDate, album.firstReleaseDate)) {
      const { count } = await this.prisma.musicAlbum.updateMany({
        where: { id: album.id, firstReleaseDate: album.firstReleaseDate },
        data: { firstReleaseDate: found.firstReleaseDate },
      });
      if (count > 0) {
        album.firstReleaseDate = found.firstReleaseDate;
        filled = true;
      }
    }
    return filled;
  }

  private async lacksCover(
    album: EnrichableAlbum,
    state: Run,
  ): Promise<boolean> {
    if (album.coverUrl === null && album.mbid === null) return true;
    if (state.archiveHasNone === undefined) {
      state.archiveHasNone = await this.probeArchive(album.mbid!);
      if (state.archiveHasNone === null) state.complete = false;
    }
    return state.archiveHasNone === true;
  }

  // https://musicbrainz.org/doc/Cover_Art_Archive/API
  private async probeArchive(mbid: string): Promise<boolean | null> {
    try {
      const res = await fetch(coverUrl(mbid), {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (res.status === 404) return true;
      if (res.status < 400) return false;
      this.logger.warn(
        `Cover Art Archive probe of ${mbid} answered ${res.status}`,
      );
    } catch (error) {
      this.logger.warn(
        `Cover Art Archive probe of ${mbid} failed: ${(error as Error).message}`,
      );
    }
    return null;
  }

  private async record(
    album: EnrichableAlbum,
    source: MusicCatalogSource,
  ): Promise<void> {
    if (album.enrichedFrom.includes(source)) return;
    album.enrichedFrom = [...album.enrichedFrom, source];
    await this.prisma.musicAlbum.updateMany({
      where: { id: album.id },
      data: { enrichedFrom: album.enrichedFrom },
    });
  }
}
