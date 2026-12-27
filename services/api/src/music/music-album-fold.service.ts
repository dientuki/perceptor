import { Injectable } from '@nestjs/common';
import { MusicCatalogSource, Prisma } from '@prisma/client';
import { ACTIVE_ROW_WHERE } from '@/music-acquisition/music-source-activity';
import { DedupRow } from './album-dedup-plan';
import { inPlayingOrder } from './catalog/musicbrainz-release-match';
import { sameTracklist } from './catalog/tracklist-match';
import { yearOf } from './rows';

type Tx = Prisma.TransactionClient;
type CatalogId = { source: MusicCatalogSource; sourceId: string };

export type FoldMode = 'aliases' | 'editions';

export interface AlbumRow extends DedupRow {
  mbid: string | null;
  owners: { userId: string; createdAt: Date }[];
  editions: CatalogId[];
  aliases: CatalogId[];
}

const CATALOG_ID = { source: true, sourceId: true } as const;

function pairOf({ source, sourceId }: CatalogId): CatalogId {
  return { source, sourceId };
}

function ids<T extends { id: number }>(rows: readonly T[]): number[] {
  return rows.map((row) => row.id);
}

// Spec 150, T016
@Injectable()
export class MusicAlbumFoldService {
  async fold(
    tx: Tx,
    survivor: AlbumRow,
    folded: AlbumRow[],
    mode: FoldMode,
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

    // Spec 150, REQ-17
    if (mode === 'editions') await this.moveEditions(tx, survivor, folded);

    await tx.musicAlbum.deleteMany({
      where: { id: { in: ids(folded) } },
    });

    const wanted: CatalogId[] = folded.flatMap((row) => [
      { source: row.source, sourceId: row.sourceId },
      ...row.editions.map(pairOf),
      ...row.aliases.map(pairOf),
    ]);
    if (mode === 'editions') {
      const sameFirst = [...folded].sort(
        (a, b) =>
          Number(sameTracklist(b.tracks, survivor.tracks)) -
          Number(sameTracklist(a.tracks, survivor.tracks)),
      );
      wanted.unshift(
        ...sameFirst.flatMap((row) =>
          row.mbid === null || row.mbid === survivor.mbid
            ? []
            : [
                {
                  source: MusicCatalogSource.MUSICBRAINZ,
                  sourceId: row.mbid,
                },
              ],
        ),
      );
    } else if (survivor.mbid === null) {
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

  // Spec 150, REQ-17
  private async moveEditions(
    tx: Tx,
    survivor: AlbumRow,
    folded: AlbumRow[],
  ): Promise<void> {
    await tx.musicAlbumEdition.updateMany({
      where: { albumId: { in: ids(folded) } },
      data: { albumId: survivor.id },
    });
    const own: CatalogId[] = folded.map((row) => ({
      source: row.source,
      sourceId: row.sourceId,
    }));
    const held = new Set(
      (await tx.musicAlbumEdition.findMany({ where: { OR: own } })).map(
        (edition) => `${edition.source}:${edition.sourceId}`,
      ),
    );
    await tx.musicAlbumEdition.createMany({
      data: folded
        .filter((row) => !held.has(`${row.source}:${row.sourceId}`))
        .map((row) => ({
          albumId: survivor.id,
          source: row.source,
          sourceId: row.sourceId,
          storefront: 'US',
          title: row.title,
          releaseDate: row.firstReleaseDate ?? null,
          trackCount: row.tracks.length,
        })),
      skipDuplicates: true,
    });
  }

  async loadRows(
    tx: Tx,
    artistId: number,
    options: { busy: boolean },
  ): Promise<AlbumRow[]> {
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
    // Spec 178, REQ-10
    const gains = await tx.musicAlbumGain.findMany({
      where: { albumId: { in: albumIds } },
    });
    const editions = await tx.musicAlbumEdition.findMany({
      where: { albumId: { in: albumIds } },
    });
    const aliases = await tx.musicAlbumAlias.findMany({
      where: { albumId: { in: albumIds } },
      orderBy: { id: 'asc' },
    });

    // Spec 150, REQ-17
    const working = options.busy
      ? new Set([
          ...(
            await tx.musicTrackDownload.findMany({
              where: { trackId: { in: trackIds }, ...ACTIVE_ROW_WHERE },
              select: { trackId: true },
            })
          ).map((download) => download.trackId),
        ])
      : new Set<number>();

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
        secondaryTypes: album.secondaryTypes as string[],
        firstReleaseDate: album.firstReleaseDate,
        storefront:
          editions.find(
            (edition) =>
              edition.albumId === album.id &&
              edition.source === album.source &&
              edition.sourceId === album.sourceId,
          )?.storefront ?? 'US',
        barcode: album.barcode,
        createdAt: album.createdAt,
        tracks: own,
        owners: owners.filter((owner) => owner.albumId === album.id),
        editions: editions
          .filter((edition) => edition.albumId === album.id)
          .map(pairOf),
        aliases: aliases
          .filter((alias) => alias.albumId === album.id)
          .map(pairOf),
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
        busy:
          options.busy &&
          (own.some((track) => working.has(track.id)) ||
            [...retags, ...cleans, ...gains].some(
              (run) =>
                run.albumId === album.id &&
                (run.status === 'QUEUED' || run.status === 'RUNNING'),
            )),
      };
    });
  }
}
