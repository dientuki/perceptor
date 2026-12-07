import { Injectable, Logger } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { CatalogUrlRef } from '@/clients/musicbrainz/mappers';
import { sameAlbum } from './catalog/album-match';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { CatalogAlbumSummary, ExternalCatalogSource, rankedGenres } from './catalog/types';
import { coverUrl } from './cover';
import { isCatalogNotFound } from './music-catalog-link.service';
import { isMusicReleaseGroup } from './release-group-filter';
import { catalogSources, ensureGenres, yearOf } from './rows';

const PROBE_TIMEOUT_MS = 10_000;
const DISCOGRAPHY_TTL_MS = 10 * 60 * 1000;

type Candidate = Pick<
  CatalogAlbumSummary,
  'source' | 'sourceId' | 'coverUrl' | 'coverOriginalUrl' | 'genres' | 'firstReleaseDate'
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
  artistName: string;
  artistLinks: { source: MusicCatalogSource; sourceId: string }[];
}

interface Run {
  complete: boolean;
  urlRefs?: CatalogUrlRef[];
  archiveHasNone?: boolean | null;
}

function refines(date: string | null, current: string | null): date is string {
  if (date === null) return false;
  return current === null || (date.length > current.length && date.startsWith(current));
}

// Spec 140, REQ-12 REQ-13
@Injectable()
export class MusicEnrichmentService {
  private readonly logger = new Logger(MusicEnrichmentService.name);
  private queue: Promise<unknown> = Promise.resolve();
  private readonly discographies = new Map<string, { at: number; albums: CatalogAlbumSummary[] }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogSourcesService,
    private readonly musicBrainz: MusicBrainzClient,
  ) {}

  // Spec 140, NFR-1
  enrich(albumId: number, known: CatalogAlbumSummary[] = []): Promise<boolean> {
    const result = this.queue.then(() => this.run(albumId, known));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async run(albumId: number, known: CatalogAlbumSummary[]): Promise<boolean> {
    const album = await this.load(albumId);
    if (!album) return true;
    const checked = album.enrichmentCheckedAt !== null;
    if (checked && known.length === 0) return true;

    const state: Run = { complete: true };
    const enabled = await this.catalog.enabledSources();
    for (const source of enabled) {
      if (source === MusicCatalogSource.MUSICBRAINZ || source === album.source) continue;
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
        artist: {
          select: { name: true, catalogLinks: { select: { source: true, sourceId: true } } },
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
      artistLinks: artist.catalogLinks,
    };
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
      state.urlRefs ??= (await this.orNull(this.musicBrainz.releaseGroupUrlRelations(album.mbid))) ?? [];
      const ref = state.urlRefs.find((candidate) => candidate.source === source);
      if (ref) {
        const byUrl = await this.orNull(this.catalog.album(source, ref.id, 'background'));
        if (byUrl) return byUrl;
      }
    }

    const link = album.artistLinks.find((candidate) => candidate.source === source);
    if (!link) return null;
    const mine = {
      source: album.source,
      title: album.title,
      artistName: album.artistName,
      year: yearOf(album.firstReleaseDate),
      barcode: album.barcode,
    };
    const matches = (await this.discography(source, link.sourceId)).filter((theirs) =>
      sameAlbum(mine, theirs, { withinArtist: true }),
    );
    return matches.find((theirs) => theirs.year === mine.year) ?? matches[0] ?? null;
  }

  private async discography(
    source: ExternalCatalogSource,
    sourceId: string,
  ): Promise<CatalogAlbumSummary[]> {
    const key = `${source}:${sourceId}`;
    const cached = this.discographies.get(key);
    if (cached && Date.now() - cached.at < DISCOGRAPHY_TTL_MS) return cached.albums;
    const albums = (
      (await this.orNull(this.catalog.albumsOfArtist(source, sourceId, 'background'))) ?? []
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
      (album.coverUrl === null || (album.mbid !== null && album.coverUrl === coverUrl(album.mbid)));
    let found = match;
    // Spec 140, REQ-8
    if (
      source === MusicCatalogSource.DISCOGS &&
      ((needsGenres && !found.genres.length) || (needsCover && !found.coverOriginalUrl))
    ) {
      found = (await this.orNull(this.catalog.album(source, found.sourceId, 'background'))) ?? found;
    }

    let filled = false;
    const cover = found.coverUrl ?? found.coverOriginalUrl;
    if (needsCover && cover && (await this.lacksCover(album, state))) {
      const original = found.coverOriginalUrl ?? cover;
      const { count } = await this.prisma.musicAlbum.updateMany({
        where: { id: album.id, coverUrl: album.coverUrl, coverOriginalUrl: null },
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
        if ((await tx.musicAlbumGenre.count({ where: { albumId: album.id } })) > 0) return false;
        await tx.musicAlbumGenre.createMany({
          data: links.map((link) => ({ ...link, albumId: album.id })),
          skipDuplicates: true,
        });
        return true;
      });
      album.genreCount = links.length;
      filled ||= written;
    }

    if (refines(found.firstReleaseDate, album.firstReleaseDate)) {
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

  private async lacksCover(album: EnrichableAlbum, state: Run): Promise<boolean> {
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
      this.logger.warn(`Cover Art Archive probe of ${mbid} answered ${res.status}`);
    } catch (error) {
      this.logger.warn(`Cover Art Archive probe of ${mbid} failed: ${(error as Error).message}`);
    }
    return null;
  }

  private async record(album: EnrichableAlbum, source: MusicCatalogSource): Promise<void> {
    if (album.enrichedFrom.includes(source)) return;
    album.enrichedFrom = [...album.enrichedFrom, source];
    await this.prisma.musicAlbum.updateMany({
      where: { id: album.id },
      data: { enrichedFrom: album.enrichedFrom },
    });
  }
}
