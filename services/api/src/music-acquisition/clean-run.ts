import { Prisma } from '@prisma/client';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

export type CleanRunInput = {
  albumId: number;
  userId: string;
  trackIds: number[] | null;
  removeAfter: boolean;
  replaceSourceId: number | null;
};

// Spec 147, REQ-8
export async function createCleanRun(
  tx: Prisma.TransactionClient,
  input: CleanRunInput,
) {
  const { albumId, userId, trackIds, removeAfter, replaceSourceId } = input;
  const replace = replaceSourceId !== null;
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
  const wanted = replace ? covered : covered.filter((t) => !t.fileAdopted);
  if (wanted.length === 0) {
    if (replace) return null;
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_CLEAN_NOTHING);
  }
  const skipped = replace ? 0 : covered.length - wanted.length;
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
    },
  });
  await tx.musicAlbumCleanItem.createMany({
    data: wanted.map((track) => ({
      cleanId: run.id,
      trackId: track.id,
      relativePath: track.filePath,
      allowAdopted: replace && track.fileAdopted,
    })),
  });
  const items = await tx.musicAlbumCleanItem.findMany({
    where: { cleanId: run.id },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return { run, itemIds: items.map((item) => item.id) };
}

// Spec 147, REQ-8
export async function hasOpenClean(
  client: Pick<Prisma.TransactionClient, 'musicAlbumClean'>,
  albumId: number,
): Promise<boolean> {
  const open = await client.musicAlbumClean.count({
    where: { albumId, status: { in: ['QUEUED', 'RUNNING'] } },
  });
  return open > 0;
}
