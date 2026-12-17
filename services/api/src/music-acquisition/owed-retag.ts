import { Prisma } from '@prisma/client';

// Spec 169, REQ-8; Spec 174, REQ-11
export async function oweRetag(
  tx: Prisma.TransactionClient,
  albumIds: number[],
  requestedById?: string,
): Promise<number> {
  if (albumIds.length === 0) return 0;
  const filed = await tx.musicTrack.findMany({
    where: {
      albumId: { in: albumIds },
      filePath: { not: null },
      fileAdopted: false,
    },
    select: { albumId: true },
  });
  let owed = 0;
  for (const albumId of new Set(filed.map((track) => track.albumId))) {
    let userId = requestedById;
    if (userId === undefined) {
      const owner = await tx.userMusicAlbum.findFirst({
        where: { albumId },
        select: { userId: true },
        orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
      });
      if (!owner) continue;
      userId = owner.userId;
    }
    const { count } = await tx.musicAlbum.updateMany({
      where: { id: albumId, retagOwedAt: null },
      data: { retagOwedAt: new Date(), retagOwedById: userId },
    });
    owed += count;
  }
  return owed;
}
