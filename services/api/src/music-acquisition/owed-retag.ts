import { Prisma } from '@prisma/client';

// Spec 169, REQ-8
export async function oweRetag(
  tx: Prisma.TransactionClient,
  albumIds: number[],
): Promise<number> {
  if (albumIds.length === 0) return 0;
  const filed = await tx.musicTrack.findMany({
    where: { albumId: { in: albumIds }, filePath: { not: null } },
    select: { albumId: true },
  });
  let owed = 0;
  for (const albumId of new Set(filed.map((track) => track.albumId))) {
    const owner = await tx.userMusicAlbum.findFirst({
      where: { albumId },
      select: { userId: true },
      orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
    });
    if (!owner) continue;
    const { count } = await tx.musicAlbum.updateMany({
      where: { id: albumId, retagOwedAt: null },
      data: { retagOwedAt: new Date(), retagOwedById: owner.userId },
    });
    owed += count;
  }
  return owed;
}
