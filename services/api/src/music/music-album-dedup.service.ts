import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicCatalogSource, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { ACTIVE_ROW_WHERE } from '@/music-acquisition/music-source-activity';
import {
  DedupFold,
  DedupRow,
  DedupSkip,
  planAlbumDedup,
} from './album-dedup-plan';
import { inPlayingOrder } from './catalog/musicbrainz-release-match';
import { MusicEnrichmentService } from './music-enrichment.service';
import {
  DISCOGRAPHY_CLAIM_TTL_SECONDS,
  discographyClaimKey,
  MusicRegistrationService,
} from './music-registration.service';
import { yearOf } from './rows';

export const ALBUM_DEDUP_DONE_KEY = 'music_album_dedup_done_at';

type CatalogId = { source: MusicCatalogSource; sourceId: string };

interface AlbumRow extends DedupRow {
  mbid: string | null;
  owners: { userId: string; createdAt: Date }[];
  editions: CatalogId[];
  aliases: CatalogId[];
}

interface Folded {
  owners: number;
  matches: number;
  musicBrainzRecorded: boolean;
}

const WORKING = ['QUEUED', 'RUNNING'];
const CATALOG_ID = { source: true, sourceId: true } as const;

async function lockAlbums(
  tx: Prisma.TransactionClient,
  ids: number[],
): Promise<void> {
  for (const id of [...ids].sort((a, b) => a - b)) {
    await tx.$queryRaw`SELECT id FROM music_albums WHERE id = ${id} FOR UPDATE`;
  }
}

async function loadRows(
  db: Prisma.TransactionClient,
  where: Prisma.MusicAlbumWhereInput,
): Promise<AlbumRow[]> {
  const albums = await db.musicAlbum.findMany({
    where,
    orderBy: { id: 'asc' },
    select: {
      id: true,
      mbid: true,
      source: true,
      sourceId: true,
      title: true,
      primaryType: true,
      firstReleaseDate: true,
      barcode: true,
      createdAt: true,
      tracks: {
        select: {
          id: true,
          title: true,
          durationMs: true,
          discNumber: true,
          position: true,
          status: true,
          filePath: true,
          youtubeChosenByUser: true,
          spotifyMatches: { select: { id: true } },
          downloads: {
            where: ACTIVE_ROW_WHERE,
            select: { id: true },
            take: 1,
          },
        },
      },
      users: { select: { userId: true, createdAt: true } },
      mediaSources: { select: { id: true }, take: 1 },
      genreOverrides: { select: { genreId: true }, take: 1 },
      retags: { select: { status: true } },
      cleans: { select: { status: true } },
      editions: { select: CATALOG_ID },
      aliases: { select: CATALOG_ID, orderBy: { id: 'asc' } },
    },
  });
  return albums.map((album) => ({
    id: album.id,
    mbid: album.mbid,
    source: album.source,
    sourceId: album.sourceId,
    title: album.title,
    primaryType: album.primaryType,
    year: yearOf(album.firstReleaseDate),
    barcode: album.barcode,
    createdAt: album.createdAt,
    tracks: album.tracks,
    ownerIds: album.users.map((user) => user.userId),
    owners: album.users,
    editions: album.editions,
    aliases: album.aliases,
    // Spec 150, REQ-11 REQ-12
    started: album.tracks.some(
      (track) => track.status !== 'MISSING' || track.filePath !== null,
    ),
    hasSource: album.mediaSources.length > 0,
    hasOverride:
      album.genreOverrides.length > 0 ||
      album.tracks.some((track) => track.youtubeChosenByUser),
    hasRetag: album.retags.length > 0,
    hasClean: album.cleans.length > 0,
    matchedTrackIds: album.tracks
      .filter((track) => track.spotifyMatches.length > 0)
      .map((track) => track.id),
    busy:
      album.tracks.some((track) => track.downloads.length > 0) ||
      [...album.retags, ...album.cleans].some((run) =>
        WORKING.includes(run.status),
      ),
  }));
}

function sameFold(a: DedupFold<AlbumRow>, b: DedupFold<AlbumRow>): boolean {
  const ids = (fold: DedupFold<AlbumRow>) =>
    [
      fold.survivor.id,
      ...fold.folded.map((row) => row.id).sort((x, y) => x - y),
    ].join();
  return ids(a) === ids(b);
}

function named(rows: readonly AlbumRow[]): string {
  return rows.map((row) => `${row.id} (${row.source})`).join(', ');
}

// Spec 150, REQ-8 REQ-9 REQ-10 REQ-12 REQ-13 NFR-2 NFR-3 NFR-4
@Injectable()
export class MusicAlbumDedupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicAlbumDedupService.name);
  private running: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly registration: MusicRegistrationService,
    private readonly enrichment: MusicEnrichmentService,
  ) {}

  onApplicationBootstrap(): void {
    void this.normalize().catch((err) =>
      this.logger.warn(`Album normalization failed: ${String(err)}`),
    );
  }

  normalize(): Promise<void> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<void> {
    const done = await this.prisma.setting.findUnique({
      where: { key: ALBUM_DEDUP_DONE_KEY },
    });
    if (done) {
      this.logger.log(`Album normalization already ran at ${done.value}`);
      return;
    }

    const artists = await this.prisma.musicArtist.findMany({
      where: { albums: { some: {} } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    let unfinished = 0;
    for (const { id } of artists) {
      let finished = false;
      try {
        finished = await this.normalizeArtist(id);
      } catch (err) {
        this.logger.warn(
          `Album normalization of artist ${id} failed: ${String(err)}`,
        );
      }
      if (!finished) unfinished += 1;
    }

    if (unfinished > 0) {
      this.logger.warn(
        `Album normalization left ${unfinished} of ${artists.length} artist(s) unfinished, it runs again at the next boot`,
      );
      return;
    }
    const value = new Date().toISOString();
    await this.prisma.setting.upsert({
      where: { key: ALBUM_DEDUP_DONE_KEY },
      update: { value },
      create: { key: ALBUM_DEDUP_DONE_KEY, value },
    });
    this.logger.log(
      `Album normalization finished for ${artists.length} artist(s)`,
    );
  }

  private async normalizeArtist(artistId: number): Promise<boolean> {
    // Spec 150, NFR-2
    if (!(await this.registration.claimDiscography(artistId))) {
      this.logger.log(
        `Album normalization skipped artist ${artistId}: its discography is being read`,
      );
      return false;
    }
    const claimKey = discographyClaimKey(artistId);
    try {
      const followers = (
        await this.prisma.userMusicArtist.findMany({
          where: { artistId },
          select: { userId: true },
        })
      ).map((row) => row.userId);
      const plan = planAlbumDedup(
        await loadRows(this.prisma, { artistId }),
        followers,
      );

      let finished = true;
      let folded = 0;
      let dropped = 0;
      let left = plan.skips.length;
      const unmatched: number[] = [];
      for (const skip of plan.skips) {
        this.logSkip(artistId, skip);
        // Spec 150, REQ-12 AC-7
        if (skip.reason === 'in_flight') finished = false;
      }
      for (const fold of plan.folds) {
        try {
          const result = await this.fold(fold, followers);
          if (!result) {
            finished = false;
            left += 1;
          } else {
            folded += 1;
            if (result.musicBrainzRecorded) unmatched.push(fold.survivor.id);
            this.logger.log(
              `Artist ${artistId}: folded album(s) ${named(fold.folded)} into ${named([fold.survivor])}, ${result.owners} owner(s) and ${result.matches} playlist match(es) moved`,
            );
          }
        } catch (err) {
          finished = false;
          left += 1;
          this.logger.warn(
            `Artist ${artistId}: could not fold album(s) ${named(fold.folded)} into ${named([fold.survivor])}: ${String(err)}`,
          );
        }
        await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
      }
      for (const row of plan.drops) {
        try {
          if (await this.drop(row.id, followers)) {
            dropped += 1;
            this.logger.log(
              `Artist ${artistId}: dropped Discogs album ${row.id} (${row.title})`,
            );
          } else {
            finished = false;
          }
        } catch (err) {
          finished = false;
          this.logger.warn(
            `Artist ${artistId}: could not drop Discogs album ${row.id}: ${String(err)}`,
          );
        }
        await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
      }
      // Spec 150, REQ-14 AC-8
      for (const albumId of unmatched) {
        try {
          await this.enrichment.adoptMusicBrainz(albumId);
        } catch (err) {
          this.logger.warn(
            `MusicBrainz match of album ${albumId} failed: ${String(err)}`,
          );
        }
        await this.redis.expire(claimKey, DISCOGRAPHY_CLAIM_TTL_SECONDS);
      }
      this.logger.log(
        `Artist ${artistId}: ${folded} group(s) folded, ${dropped} Discogs album(s) dropped, ${left} group(s) left unfolded`,
      );
      return finished;
    } finally {
      await this.redis.del(claimKey);
    }
  }

  private logSkip(artistId: number, skip: DedupSkip<AlbumRow>): void {
    this.logger.log(
      `Artist ${artistId}: left album(s) ${named(skip.rows)} unfolded: ${skip.reason}`,
    );
  }

  // Spec 150, REQ-6 REQ-9 NFR-3
  private fold(
    planned: DedupFold<AlbumRow>,
    followers: string[],
  ): Promise<Folded | null> {
    const ids = [planned.survivor, ...planned.folded].map((row) => row.id);
    return this.prisma.$transaction(async (tx) => {
      // Spec 150, REQ-12
      await lockAlbums(tx, ids);
      const fresh = planAlbumDedup(
        await loadRows(tx, { id: { in: ids } }),
        followers,
      ).folds[0];
      if (!fresh || !sameFold(fresh, planned)) {
        this.logger.log(
          `Albums ${ids.join(', ')} changed while being normalized, left unfolded`,
        );
        return null;
      }
      const { survivor, folded } = fresh;

      const { count: owners } = await tx.userMusicAlbum.createMany({
        data: folded.flatMap((row) =>
          row.owners.map((owner) => ({ ...owner, albumId: survivor.id })),
        ),
        skipDuplicates: true,
      });

      const places = inPlayingOrder(survivor.tracks);
      let matches = 0;
      for (const row of folded) {
        for (const [index, track] of inPlayingOrder(row.tracks).entries()) {
          if (!row.matchedTrackIds.includes(track.id)) continue;
          const { count } = await tx.spotifyTrackMatch.updateMany({
            where: { trackId: track.id },
            data: { trackId: places[index].id },
          });
          matches += count;
        }
      }

      await tx.musicAlbum.deleteMany({
        where: { id: { in: folded.map((row) => row.id) } },
      });

      const ofRows: CatalogId[] = folded.flatMap((row) => [
        { source: row.source, sourceId: row.sourceId },
        ...row.editions,
        ...row.aliases,
      ]);
      const ofMatches: CatalogId[] =
        survivor.mbid === null
          ? folded.flatMap((row) =>
              row.mbid === null
                ? []
                : [
                    {
                      source: MusicCatalogSource.MUSICBRAINZ,
                      sourceId: row.mbid,
                    },
                  ],
            )
          : [];
      const recorded = await this.recordAliases(tx, survivor.id, [
        ...ofRows,
        ...ofMatches,
      ]);

      return {
        owners,
        matches,
        musicBrainzRecorded: recorded.some(
          (id) => id.source === MusicCatalogSource.MUSICBRAINZ,
        ),
      };
    });
  }

  // Spec 150, REQ-6
  private async recordAliases(
    tx: Prisma.TransactionClient,
    albumId: number,
    ids: CatalogId[],
  ): Promise<CatalogId[]> {
    const where = { OR: ids };
    const held = [
      ...(await tx.musicAlbum.findMany({ where, select: CATALOG_ID })),
      ...(await tx.musicAlbumEdition.findMany({ where, select: CATALOG_ID })),
    ];
    const key = (id: CatalogId) => `${id.source}:${id.sourceId}`;
    const taken = new Set(held.map(key));
    const free = ids.filter((id) => !taken.has(key(id)));
    await tx.musicAlbumAlias.createMany({
      data: free.map(({ source, sourceId }) => ({ source, sourceId, albumId })),
      skipDuplicates: true,
    });
    return free;
  }

  // Spec 150, REQ-10 REQ-12
  private drop(albumId: number, followers: string[]): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockAlbums(tx, [albumId]);
      const { drops } = planAlbumDedup(
        await loadRows(tx, { id: albumId }),
        followers,
      );
      if (drops.length === 0) return false;
      await tx.musicAlbum.deleteMany({ where: { id: albumId } });
      return true;
    });
  }
}
