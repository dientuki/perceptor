import { Prisma } from '@prisma/client';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

export type CleanRunInput = {
  albumId: number;
  userId: string;
  trackIds: number[] | null;
  removeAfter: boolean;
  replaceSourceId: number | null;
  // Spec 151, REQ-1 REQ-3 NFR-1
  includeAdopted: boolean;
  switchAfter: boolean;
  switchTarget: Prisma.InputJsonValue | null;
  // Spec 161, REQ-17
  discReplaceReadId?: number | null;
};

// Spec 147, REQ-8
export async function createCleanRun(
  tx: Prisma.TransactionClient,
  input: CleanRunInput,
) {
  const { albumId, userId, trackIds, removeAfter, replaceSourceId } = input;
  const { includeAdopted, switchAfter, switchTarget } = input;
  const tracks = await tx.musicTrack.findMany({
    where: { albumId },
    select: { id: true, filePath: true, fileAdopted: true },
    orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
  });
  const covered = tracks.flatMap((track) =>
    track.filePath !== null &&
    (trackIds === null || trackIds.includes(track.id))
      ? [{ ...track, filePath: track.filePath }]
      : [],
  );
  const wanted = includeAdopted
    ? covered
    : covered.filter((t) => !t.fileAdopted);
  if (wanted.length === 0) {
    if (includeAdopted) return null;
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_CLEAN_NOTHING);
  }
  const skipped = covered.length - wanted.length;
  const run = await tx.musicAlbumClean.create({
    data: {
      albumId,
      requestedById: userId,
      removeAfter,
      total: covered.length,
      skippedAdopted: skipped,
      processed: skipped,
      startedAt: new Date(),
      replaceSourceId,
      switchAfter,
      discReplaceReadId: input.discReplaceReadId ?? null,
      ...(switchTarget === null ? {} : { switchTarget }),
    },
  });
  await tx.musicAlbumCleanItem.createMany({
    data: wanted.map((track) => ({
      cleanId: run.id,
      trackId: track.id,
      relativePath: track.filePath,
      allowAdopted: includeAdopted && track.fileAdopted,
    })),
  });
  const items = await tx.musicAlbumCleanItem.findMany({
    where: { cleanId: run.id },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return { run, itemIds: items.map((item) => item.id) };
}

// Spec 147, REQ-8; Spec 172, REQ-16
export async function hasOpenClean(
  client: Pick<Prisma.TransactionClient, 'musicAlbumClean'>,
  albumId: number,
  discNumber?: number,
): Promise<boolean> {
  const touchesDisc: Prisma.MusicAlbumCleanWhereInput[] =
    discNumber === undefined
      ? []
      : [
          { removeAfter: true },
          { switchAfter: true },
          { replaceSource: { musicDiscNumber: null, musicTrackId: null } },
          { items: { some: { track: { discNumber } } } },
        ];
  const open = await client.musicAlbumClean.count({
    where: {
      albumId,
      status: { in: ['QUEUED', 'RUNNING'] },
      ...(discNumber === undefined ? {} : { OR: touchesDisc }),
    },
  });
  return open > 0;
}
