import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicCatalogSource, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { oweRetag } from '@/music-acquisition/owed-retag';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';
import { DedupRow, planAlbumDedup } from './album-dedup-plan';
import {
  MergeArtist,
  pickSurvivor,
  refusal,
  splitDeviceRules,
  splitFollows,
  splitGenres,
  splitLinks,
} from './artist-merge-plan';
import { normalizeArtistName } from './catalog/album-match';
import { inPlayingOrder } from './catalog/musicbrainz-release-match';
import { discographyClaimKey } from './discography-claim';
import { yearOf } from './rows';
import { isVariousArtistsArtist } from './various-artists-artist';

export type MergeRefusalReason =
  | 'same_row'
  | 'gone'
  | 'mbid_conflict'
  | 'link_conflict'
  | 'discography_running'
  | 'busy';

export type MergeResult =
  | { merged: true; survivorId: number }
  | { merged: false; reason: MergeRefusalReason };

export interface ArtistLinker {
  link(artistId: number): Promise<boolean>;
}

type Tx = Prisma.TransactionClient;
type CatalogId = { source: MusicCatalogSource; sourceId: string };

interface AlbumRow extends DedupRow {
  mbid: string | null;
  owners: { userId: string; createdAt: Date }[];
  editions: CatalogId[];
  aliases: CatalogId[];
}

interface Moved {
  albums: number;
  follows: number;
  links: number;
  folded: number;
  owed: number;
  deviceIds: number[];
}

const FILL_FIELDS = [
  'logoUrl',
  'thumbUrl',
  'country',
  'artistType',
  'sortName',
  'disambiguation',
  // Spec 169, REQ-8
  'nameOverride',
] as const;

const CATALOG_ID = { source: true, sourceId: true } as const;

function ids<T extends { id: number }>(rows: readonly T[]): number[] {
  return rows.map((row) => row.id);
}

function named(rows: readonly { id: number; source: string }[]): string {
  return rows.map((row) => `${row.id} (${row.source})`).join(', ');
}

// Spec 168, REQ-1 REQ-2 REQ-3 REQ-4 REQ-6 REQ-7 REQ-9 REQ-10 NFR-1 NFR-5
@Injectable()
export class MusicArtistMergeService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicArtistMergeService.name);
  private linker: ArtistLinker | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly retags: MusicRetagService,
  ) {}

  // The linker depends on this service, so it registers itself here instead of
  // being injected, which would close a provider cycle.
  useLinker(linker: ArtistLinker): void {
    this.linker = linker;
  }

  // Spec 168, REQ-8
  onApplicationBootstrap(): void {
    void this.repair().catch((error) =>
      this.logger.warn(`Artist merge repair aborted: ${String(error)}`),
    );
  }

  // Spec 168, REQ-8 REQ-9
  async repair(): Promise<void> {
    const everyone = await this.prisma.musicArtist.findMany({
      select: { id: true, name: true },
    });
    const groups = new Map<string, number[]>();
    for (const row of everyone) {
      const key = normalizeArtistName(row.name);
      groups.set(key, [...(groups.get(key) ?? []), row.id]);
    }
    for (const [name, groupIds] of groups) {
      if (groupIds.length < 2) continue;
      try {
        await this.repairGroup(groupIds);
      } catch (error) {
        this.logger.warn(
          `Artist group "${name}" (${groupIds.join(', ')}) left for the next boot: ${String(error)}`,
        );
      }
    }
  }

  private async repairGroup(groupIds: number[]): Promise<void> {
    for (;;) {
      const rows = await this.prisma.musicArtist.findMany({
        where: { id: { in: groupIds } },
      });
      if (rows.length < 2) return;
      const albums = await this.prisma.musicAlbum.findMany({
        where: { artistId: { in: ids(rows) } },
        select: { artistId: true },
      });
      const links = await this.prisma.musicArtistCatalogLink.findMany({
        where: { artistId: { in: ids(rows) } },
      });
      const described = rows.map((row) => ({
        row,
        links: links.filter((link) => link.artistId === row.id),
        merge: {
          id: row.id,
          mbid: row.mbid,
          source: row.source,
          albumCount: albums.filter((album) => album.artistId === row.id)
            .length,
          links: links.filter((link) => link.artistId === row.id),
        } as MergeArtist,
      }));
      const survivor = described
        .map((entry) => entry.merge)
        .reduce((best, next) => pickSurvivor(best, next));
      const rest = described.filter((entry) => entry.merge.id !== survivor.id);

      // Spec 168, REQ-9
      if (
        described.some((entry) =>
          isVariousArtistsArtist({
            ...entry.row,
            catalogLinks: entry.links,
          }),
        )
      ) {
        const result = await this.merge(
          survivor.id,
          rest[0].merge.id,
          'boot repair: Various Artists',
        );
        if (!result.merged) return;
        continue;
      }

      // Spec 168, REQ-8
      if (this.linker === null) return;
      const before = rows.length;
      for (const entry of rest) {
        try {
          await this.linker.link(entry.merge.id);
        } catch (error) {
          this.logger.warn(
            `Artist ${entry.merge.id} (${entry.row.name}) not linked by the boot repair: ${String(error)}`,
          );
        }
      }
      const left = await this.prisma.musicArtist.count({
        where: { id: { in: groupIds } },
      });
      if (left >= before) return;
    }
  }

  // Spec 168, REQ-1 REQ-3
  async merge(aId: number, bId: number, reason: string): Promise<MergeResult> {
    const refused = (why: MergeRefusalReason): MergeResult => {
      this.logger.log(
        `Artist merge of ${aId} and ${bId} (${reason}) refused: ${why}`,
      );
      return { merged: false, reason: why };
    };
    if (aId === bId) return refused('same_row');

    // Spec 168, REQ-3
    const claimed = await this.redis.exists(
      discographyClaimKey(aId),
      discographyClaimKey(bId),
    );
    if (claimed > 0) return refused('discography_running');

    type Outcome =
      | { refused: MergeRefusalReason }
      | { survivorId: number; mergedId: number; moved: Moved };
    const outcome: Outcome = await this.prisma.$transaction(async (tx) => {
      const pair = [aId, bId].sort((x, y) => x - y);
      await tx.$queryRaw`SELECT id FROM music_artists WHERE id IN (${Prisma.join(pair)}) ORDER BY id FOR UPDATE`;

      const rows = await tx.musicArtist.findMany({
        where: { id: { in: pair } },
      });
      if (rows.length !== 2) return { refused: 'gone' as const };
      const albums = await tx.musicAlbum.findMany({
        where: { artistId: { in: pair } },
        select: { id: true, artistId: true },
      });
      const links = await tx.musicArtistCatalogLink.findMany({
        where: { artistId: { in: pair } },
      });
      const describe = (row: (typeof rows)[number]): MergeArtist => ({
        id: row.id,
        mbid: row.mbid,
        source: row.source,
        albumCount: albums.filter((album) => album.artistId === row.id).length,
        links: links.filter((link) => link.artistId === row.id),
      });
      const [first, second] = rows.map(describe);
      const refusedBy = refusal(first, second);
      if (refusedBy) return { refused: refusedBy };

      // Spec 168, REQ-3
      for (const album of albums) {
        if ((await this.retags.busyReason(tx, album.id)) !== null) {
          return { refused: 'busy' as const };
        }
      }

      const survivor = pickSurvivor(first, second);
      const mergedId = survivor.id === first.id ? second.id : first.id;
      const survivorRow = rows.find((row) => row.id === survivor.id)!;
      const mergedRow = rows.find((row) => row.id === mergedId)!;

      const moved = await this.move(tx, survivorRow, mergedRow, links);
      return { survivorId: survivor.id, mergedId, moved };
    });

    if ('refused' in outcome) return refused(outcome.refused);

    const { survivorId, mergedId, moved } = outcome;
    this.logger.log(
      `Artist ${mergedId} merged into ${survivorId} (${reason}): ${moved.albums} album(s), ${moved.follows} follow(s) and ${moved.links} link(s) moved, ${moved.folded} album(s) folded, ${moved.owed} retag(s) owed`,
    );
    // Spec 168, REQ-4
    if (moved.deviceIds.length > 0) {
      try {
        await oweDeviceRebuilds(this.prisma, { deviceIds: moved.deviceIds });
      } catch (error) {
        this.logger.warn(
          `Device rebuilds not owed after merging artist ${mergedId}: ${String(error)}`,
        );
      }
    }
    return { merged: true, survivorId };
  }

  // Spec 168, REQ-4 REQ-6 REQ-7 REQ-10 NFR-1
  private async move(
    tx: Tx,
    survivor: { id: number } & Record<string, any>,
    merged: { id: number } & Record<string, any>,
    links: { id: number; artistId: number; source: string }[],
  ): Promise<Moved> {
    const albumIds = ids(
      await tx.musicAlbum.findMany({
        where: { artistId: merged.id },
        select: { id: true },
      }),
    );
    await tx.musicAlbum.updateMany({
      where: { artistId: merged.id },
      data: { artistId: survivor.id },
    });

    const linkSplit = splitLinks(
      links.filter((link) => link.artistId === survivor.id),
      links.filter((link) => link.artistId === merged.id),
    );
    await this.dropAndMove(
      tx.musicArtistCatalogLink,
      linkSplit,
      (item) => ({ id: item.id }),
      survivor.id,
    );

    const follows = await tx.userMusicArtist.findMany({
      where: { artistId: { in: [survivor.id, merged.id] } },
    });
    const followSplit = splitFollows(
      follows.filter((row) => row.artistId === survivor.id),
      follows.filter((row) => row.artistId === merged.id),
    );
    await this.dropAndMove(
      tx.userMusicArtist,
      followSplit,
      (item) => ({ userId: item.userId, artistId: merged.id }),
      survivor.id,
    );

    const genres = await tx.musicArtistGenre.findMany({
      where: { artistId: { in: [survivor.id, merged.id] } },
    });
    const genreSplit = splitGenres(
      genres.filter((row) => row.artistId === survivor.id),
      genres.filter((row) => row.artistId === merged.id),
    );
    await this.dropAndMove(
      tx.musicArtistGenre,
      genreSplit,
      (item) => ({ artistId: merged.id, genreId: item.genreId }),
      survivor.id,
    );

    await tx.musicTrackArtist.updateMany({
      where: { artistId: merged.id },
      data: { artistId: survivor.id },
    });

    await this.moveTrackArtistOverrides(tx, survivor.id, merged.id);

    const rules = await tx.musicDeviceRule.findMany({
      where: { kind: 'ARTIST', artistId: { in: [survivor.id, merged.id] } },
    });
    const ruleSplit = splitDeviceRules(
      rules.filter((row) => row.artistId === survivor.id),
      rules.filter((row) => row.artistId === merged.id),
    );
    await this.dropAndMove(
      tx.musicDeviceRule,
      ruleSplit,
      (item) => ({ id: item.id }),
      survivor.id,
    );

    // Spec 168, REQ-4
    const fill: Record<string, unknown> = {};
    for (const field of FILL_FIELDS) {
      if (!survivor[field] && merged[field]) fill[field] = merged[field];
    }
    if (Object.keys(fill).length > 0) {
      await tx.musicArtist.updateMany({
        where: { id: survivor.id },
        data: fill,
      });
    }

    const folded = await this.foldAlbums(tx, survivor.id, albumIds);
    const owed = await oweRetag(tx, albumIds);

    // Spec 168, NFR-1
    const stranded = await tx.musicAlbum.count({
      where: { artistId: merged.id },
    });
    if (stranded > 0) {
      throw new Error(
        `${stranded} album(s) still point at artist ${merged.id}`,
      );
    }
    await tx.musicArtist.delete({ where: { id: merged.id } });

    return {
      albums: albumIds.length,
      follows: followSplit.move.length,
      links: linkSplit.move.length,
      folded,
      owed,
      deviceIds: [...new Set(rules.map((rule) => rule.deviceId))],
    };
  }

  // Spec 173, REQ-8
  private async moveTrackArtistOverrides(
    tx: Tx,
    survivorId: number,
    mergedId: number,
  ): Promise<void> {
    const touched = await tx.musicTrackArtistOverride.findMany({
      where: { artistId: mergedId },
      select: { trackId: true },
    });
    for (const trackId of new Set(touched.map((row) => row.trackId))) {
      const rows = (
        await tx.musicTrackArtistOverride.findMany({ where: { trackId } })
      ).sort((a, b) => a.position - b.position);
      const seen = new Set<number>();
      const keep: typeof rows = [];
      for (const row of rows) {
        const artistId = row.artistId === mergedId ? survivorId : row.artistId;
        if (artistId !== null && seen.has(artistId)) {
          await tx.musicTrackArtistOverride.deleteMany({
            where: { id: row.id },
          });
          continue;
        }
        if (artistId !== null) seen.add(artistId);
        keep.push({ ...row, artistId });
      }
      for (const [position, row] of keep.entries()) {
        await tx.musicTrackArtistOverride.updateMany({
          where: { id: row.id },
          data: { artistId: row.artistId, position },
        });
      }
    }
  }

  private async dropAndMove<T>(
    delegate: {
      deleteMany(args: { where: any }): Promise<unknown>;
      updateMany(args: { where: any; data: any }): Promise<unknown>;
    },
    split: { move: T[]; drop: T[] },
    where: (item: T) => Record<string, unknown>,
    survivorId: number,
  ): Promise<void> {
    for (const item of split.drop)
      await delegate.deleteMany({ where: where(item) });
    for (const item of split.move) {
      await delegate.updateMany({
        where: where(item),
        data: { artistId: survivorId },
      });
    }
  }

  // Spec 168, REQ-10
  private async foldAlbums(
    tx: Tx,
    survivorId: number,
    movedIds: number[],
  ): Promise<number> {
    if (movedIds.length === 0) return 0;
    const rows = await this.loadRows(tx, survivorId);
    const plan = planAlbumDedup(rows);
    const fromBoth = (group: readonly AlbumRow[]) =>
      group.some((row) => movedIds.includes(row.id)) &&
      group.some((row) => !movedIds.includes(row.id));
    for (const skip of plan.skips) {
      if (!fromBoth(skip.rows)) continue;
      this.logger.log(
        `Artist ${survivorId}: left album(s) ${named(skip.rows)} unfolded: ${skip.reason}`,
      );
    }
    let count = 0;
    for (const fold of plan.folds) {
      if (!fromBoth([fold.survivor, ...fold.folded])) continue;
      await this.fold(tx, fold.survivor, fold.folded);
      count += fold.folded.length;
      this.logger.log(
        `Artist ${survivorId}: folded album(s) ${named(fold.folded)} into ${named([fold.survivor])}`,
      );
    }
    return count;
  }

  private async fold(
    tx: Tx,
    survivor: AlbumRow,
    folded: AlbumRow[],
  ): Promise<void> {
    const held = new Set(
      (
        await tx.userMusicAlbum.findMany({ where: { albumId: survivor.id } })
      ).map((row) => row.userId),
    );
    const owners: AlbumRow['owners'] = [];
    for (const owner of folded.flatMap((row) => row.owners)) {
      if (held.has(owner.userId)) continue;
      held.add(owner.userId);
      owners.push(owner);
    }
    await tx.userMusicAlbum.createMany({
      data: owners.map((owner) => ({ ...owner, albumId: survivor.id })),
      skipDuplicates: true,
    });

    const places = inPlayingOrder(survivor.tracks);
    for (const row of folded) {
      for (const [index, track] of inPlayingOrder(row.tracks).entries()) {
        if (!row.matchedTrackIds.includes(track.id)) continue;
        await tx.spotifyTrackMatch.updateMany({
          where: { trackId: track.id },
          data: { trackId: places[index].id },
        });
      }
    }

    // Spec 174, REQ-9
    if (
      !(await tx.musicAlbumCoverUpload.findUnique({
        where: { albumId: survivor.id },
      }))
    ) {
      const [upload] = await tx.musicAlbumCoverUpload.findMany({
        where: { albumId: { in: ids(folded) } },
        orderBy: { uploadedAt: 'desc' },
        take: 1,
      });
      if (upload) {
        await tx.musicAlbumCoverUpload.update({
          where: { id: upload.id },
          data: { albumId: survivor.id },
        });
      }
    }

    await tx.musicAlbum.deleteMany({
      where: { id: { in: ids(folded) } },
    });

    const wanted: CatalogId[] = folded.flatMap((row) => [
      { source: row.source, sourceId: row.sourceId },
      ...row.editions,
      ...row.aliases,
    ]);
    if (survivor.mbid === null) {
      for (const row of folded) {
        if (row.mbid === null) continue;
        wanted.push({
          source: MusicCatalogSource.MUSICBRAINZ,
          sourceId: row.mbid,
        });
      }
    }
    const taken = [
      ...(await tx.musicAlbum.findMany({
        where: { OR: wanted },
        select: CATALOG_ID,
      })),
      ...(await tx.musicAlbumEdition.findMany({
        where: { OR: wanted },
        select: CATALOG_ID,
      })),
    ];
    const key = (id: CatalogId) => `${id.source}:${id.sourceId}`;
    const takenKeys = new Set(taken.map(key));
    const free = wanted.filter((id) => !takenKeys.has(key(id)));
    await tx.musicAlbumAlias.createMany({
      data: free.map(({ source, sourceId }) => ({
        source,
        sourceId,
        albumId: survivor.id,
      })),
      skipDuplicates: true,
    });
  }

  private async loadRows(tx: Tx, artistId: number): Promise<AlbumRow[]> {
    const albums = await tx.musicAlbum.findMany({
      where: { artistId },
      orderBy: { id: 'asc' },
    });
    const albumIds = ids(albums);
    const tracks = await tx.musicTrack.findMany({
      where: { albumId: { in: albumIds } },
    });
    const trackIds = ids(tracks);
    const matches = await tx.spotifyTrackMatch.findMany({
      where: { trackId: { in: trackIds } },
    });
    const owners = await tx.userMusicAlbum.findMany({
      where: { albumId: { in: albumIds } },
    });
    const sources = await tx.mediaSource.findMany({
      where: { musicAlbumId: { in: albumIds } },
    });
    const overrides = await tx.musicAlbumGenreOverride.findMany({
      where: { albumId: { in: albumIds } },
    });
    const retags = await tx.musicAlbumRetag.findMany({
      where: { albumId: { in: albumIds } },
    });
    const cleans = await tx.musicAlbumClean.findMany({
      where: { albumId: { in: albumIds } },
    });
    const editions = await tx.musicAlbumEdition.findMany({
      where: { albumId: { in: albumIds } },
    });
    const aliases = await tx.musicAlbumAlias.findMany({
      where: { albumId: { in: albumIds } },
      orderBy: { id: 'asc' },
    });

    return albums.map((album) => {
      const own = tracks.filter((track) => track.albumId === album.id);
      return {
        id: album.id,
        mbid: album.mbid,
        source: album.source,
        sourceId: album.sourceId,
        title: album.title,
        primaryType: album.primaryType,
        year: yearOf(album.firstReleaseDate),
        barcode: album.barcode,
        createdAt: album.createdAt,
        tracks: own,
        owners: owners.filter((owner) => owner.albumId === album.id),
        editions: editions.filter((edition) => edition.albumId === album.id),
        aliases: aliases.filter((alias) => alias.albumId === album.id),
        started: own.some(
          (track) => track.status !== 'MISSING' || track.filePath !== null,
        ),
        hasSource: sources.some((source) => source.musicAlbumId === album.id),
        hasOverride:
          overrides.some((override) => override.albumId === album.id) ||
          own.some((track) => track.youtubeChosenByUser),
        hasRetag: retags.some((run) => run.albumId === album.id),
        hasClean: cleans.some((run) => run.albumId === album.id),
        matchedTrackIds: own
          .filter((track) =>
            matches.some((match) => match.trackId === track.id),
          )
          .map((track) => track.id),
        busy: false,
      };
    });
  }
}
