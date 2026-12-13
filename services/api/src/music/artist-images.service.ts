import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ArtistImageOutcome } from '@/clients/artist-image-outcome';
import { FanartClient } from '@/clients/fanart/client';
import { TheAudioDbClient } from '@/clients/theaudiodb/client';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';

export const RECHECK_AFTER_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
export const CATALOG_TTL_FOUND_SECONDS = 90 * 24 * 60 * 60;
export const CATALOG_TTL_NONE_SECONDS = 7 * 24 * 60 * 60;
export const CATALOG_TTL_FAILED_SECONDS = 10 * 60;

export function catalogImagesKey(mbid: string): string {
  return `music:artist-images:${mbid}`;
}

export type LookupResult = 'checked' | 'failed' | 'skipped';

export type LookupRun = { rejectedKeysLogged: Set<string> };

export type RunSummary = {
  candidates: number;
  checked: number;
  failed: number;
};

type Source = { name: string; outcome: ArtistImageOutcome };

function newRun(): LookupRun {
  return { rejectedKeysLogged: new Set() };
}

// Spec 130, REQ-1 REQ-2 REQ-9 REQ-10 REQ-13 NFR-2 NFR-3
@Injectable()
export class ArtistImagesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ArtistImagesService.name);
  private chain: Promise<unknown> = Promise.resolve();
  private readonly queued = new Map<number, Promise<LookupResult>>();
  private readonly queuedCatalog = new Map<string, Promise<void>>();
  private running: Promise<RunSummary> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly fanart: FanartClient,
    private readonly theAudioDb: TheAudioDbClient,
    private readonly redis: RedisService,
  ) {}

  // Spec 130, REQ-9
  onApplicationBootstrap(): void {
    void this.backfill().catch((err) =>
      this.logger.warn(`artist images backfill failed: ${String(err)}`),
    );
  }

  // Spec 130, REQ-1 NFR-2
  lookup(artistId: number, run: LookupRun = newRun()): Promise<LookupResult> {
    const pending = this.queued.get(artistId);
    if (pending) return pending;
    const mine = this.chain
      .then(() => this.lookupNow(artistId, run))
      .catch((err): LookupResult => {
        this.logger.warn(
          `artist ${artistId}: images not looked up: ${String(err)}`,
        );
        return 'failed';
      })
      .finally(() => this.queued.delete(artistId));
    this.queued.set(artistId, mine);
    this.chain = mine;
    return mine;
  }

  // Spec 130, REQ-15 NFR-9
  lookupCatalog(mbid: string): Promise<void> {
    const pending = this.queuedCatalog.get(mbid);
    if (pending) return pending;
    const mine = this.chain
      .then(() => this.lookupCatalogNow(mbid))
      .catch((err) => {
        this.logger.warn(
          `catalog artist ${mbid}: images not looked up: ${String(err)}`,
        );
      })
      .finally(() => this.queuedCatalog.delete(mbid));
    this.queuedCatalog.set(mbid, mine);
    this.chain = mine;
    return mine;
  }

  // Spec 130, REQ-9
  backfill(): Promise<RunSummary> {
    this.running ??= this.backfillRun().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  // Spec 130, REQ-10
  async recheckDue(now: Date = new Date()): Promise<RunSummary> {
    if (!(await this.musicEnabled()))
      return { candidates: 0, checked: 0, failed: 0 };
    const cutoff = new Date(now.getTime() - RECHECK_AFTER_DAYS * DAY_MS);
    const artists = await this.prisma.musicArtist.findMany({
      where: {
        // Spec 140, REQ-1
        mbid: { not: null },
        OR: [
          { imagesCheckedAt: null },
          {
            imagesCheckedAt: { lte: cutoff },
            OR: [{ logoUrl: null }, { thumbUrl: null }],
          },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    return this.lookupAll(
      artists.map((artist) => artist.id),
      'refresh',
    );
  }

  private async backfillRun(): Promise<RunSummary> {
    if (!(await this.musicEnabled()))
      return { candidates: 0, checked: 0, failed: 0 };
    const artists = await this.prisma.musicArtist.findMany({
      where: { mbid: { not: null }, imagesCheckedAt: null },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (artists.length === 0) return { candidates: 0, checked: 0, failed: 0 };
    this.logger.log(
      `Artist images backfill: ${artists.length} artist(s) to look up`,
    );
    return this.lookupAll(
      artists.map((artist) => artist.id),
      'backfill',
    );
  }

  private async lookupAll(ids: number[], label: string): Promise<RunSummary> {
    const run = newRun();
    const summary: RunSummary = {
      candidates: ids.length,
      checked: 0,
      failed: 0,
    };
    for (const id of ids) {
      const result = await this.lookup(id, run);
      if (result === 'checked') summary.checked += 1;
      if (result === 'failed') summary.failed += 1;
    }
    if (ids.length > 0) {
      this.logger.log(
        `Artist images ${label}: ${summary.checked} of ${ids.length} artist(s) looked up, ${summary.failed} left for a retry`,
      );
    }
    return summary;
  }

  private async musicEnabled(): Promise<boolean> {
    return (await this.capabilities.read()).musicEnabled;
  }

  private async lookupNow(
    artistId: number,
    run: LookupRun,
  ): Promise<LookupResult> {
    if (!(await this.musicEnabled())) return 'skipped';
    const artist = await this.prisma.musicArtist.findUnique({
      where: { id: artistId },
      select: { id: true, mbid: true, logoUrl: true, thumbUrl: true },
    });
    // Spec 140, REQ-1
    if (!artist || artist.mbid === null) return 'skipped';

    const { sources, fanartLogo, fanartThumb, fallbackLogo, fallbackThumb } =
      await this.querySources(artist.mbid);

    const data: {
      logoUrl?: string;
      thumbUrl?: string;
      imagesCheckedAt?: Date;
    } = {};
    const logo = fanartLogo ?? (artist.logoUrl === null ? fallbackLogo : null);
    const thumb =
      fanartThumb ?? (artist.thumbUrl === null ? fallbackThumb : null);
    if (logo !== null) data.logoUrl = logo;
    if (thumb !== null) data.thumbUrl = thumb;

    const failures = sources.filter(
      (source) => source.outcome.kind === 'failed',
    );
    if (failures.length === 0) data.imagesCheckedAt = new Date();

    if (Object.keys(data).length > 0) {
      await this.prisma.musicArtist.updateMany({
        where: { id: artistId },
        data,
      });
    }

    this.logFailures(failures, run, `artist ${artistId}`);
    return failures.length === 0 ? 'checked' : 'failed';
  }

  private async lookupCatalogNow(mbid: string): Promise<void> {
    if (!(await this.musicEnabled())) return;
    const { sources, fanartLogo, fanartThumb, fallbackLogo, fallbackThumb } =
      await this.querySources(mbid);
    const failures = sources.filter(
      (source) => source.outcome.kind === 'failed',
    );
    this.logFailures(failures, newRun(), `catalog artist ${mbid}`);

    let value: { logoUrl: string | null; thumbUrl: string | null };
    let ttl: number;
    if (failures.length > 0) {
      value = { logoUrl: null, thumbUrl: null };
      ttl = CATALOG_TTL_FAILED_SECONDS;
    } else {
      value = {
        logoUrl: fanartLogo ?? fallbackLogo,
        thumbUrl: fanartThumb ?? fallbackThumb,
      };
      ttl =
        value.logoUrl !== null || value.thumbUrl !== null
          ? CATALOG_TTL_FOUND_SECONDS
          : CATALOG_TTL_NONE_SECONDS;
    }
    await this.redis.set(
      catalogImagesKey(mbid),
      JSON.stringify(value),
      'EX',
      ttl,
    );
  }

  private async querySources(mbid: string) {
    const sources: Source[] = [];
    const fanart = await this.fanart.artist(mbid);
    sources.push({ name: 'fanart.tv', outcome: fanart });
    const fanartLogo = fanart.kind === 'found' ? fanart.logo : null;
    const fanartThumb = fanart.kind === 'found' ? fanart.thumb : null;

    let fallbackLogo: string | null = null;
    let fallbackThumb: string | null = null;
    if (fanartLogo === null || fanartThumb === null) {
      const theAudioDb = await this.theAudioDb.artist(mbid);
      sources.push({ name: 'TheAudioDB', outcome: theAudioDb });
      if (theAudioDb.kind === 'found') {
        fallbackLogo = theAudioDb.logo;
        fallbackThumb = theAudioDb.thumb;
      }
    }
    return { sources, fanartLogo, fanartThumb, fallbackLogo, fallbackThumb };
  }

  private logFailures(
    failures: Source[],
    run: LookupRun,
    subject: string,
  ): void {
    for (const { name, outcome } of failures) {
      if (outcome.kind !== 'failed') continue;
      if (outcome.keyRejected) {
        if (run.rejectedKeysLogged.has(name)) continue;
        run.rejectedKeysLogged.add(name);
        this.logger.warn(
          `${name} rejected the key; artist images from it are skipped this run: ${outcome.reason}`,
        );
        continue;
      }
      this.logger.warn(`${subject}: images not looked up: ${outcome.reason}`);
    }
  }
}
