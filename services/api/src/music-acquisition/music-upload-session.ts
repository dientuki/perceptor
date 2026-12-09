import { Prisma } from '@prisma/client';
import { ownedAlbumWhere } from '@/music/ownership';

// Spec 147, REQ-12 REQ-13
export function openMusicSessionWhere(
  mediaSourceId: number,
  userId: string,
): Prisma.MediaSourceWhereInput {
  return {
    id: mediaSourceId,
    kind: 'LOCAL_FOLDER',
    status: 'PENDING',
    musicAlbumId: { not: null },
    musicAlbum: ownedAlbumWhere(userId),
  };
}
