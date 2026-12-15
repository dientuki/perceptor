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
    // Spec 170, REQ-5
    musicTrackId: null,
    musicAlbum: ownedAlbumWhere(userId),
  };
}

// Spec 170, REQ-5
export function openMusicTrackSessionWhere(
  mediaSourceId: number,
  userId: string,
): Prisma.MediaSourceWhereInput {
  return {
    id: mediaSourceId,
    kind: 'LOCAL_FOLDER',
    status: 'PENDING',
    musicTrackId: { not: null },
    musicAlbum: ownedAlbumWhere(userId),
  };
}
