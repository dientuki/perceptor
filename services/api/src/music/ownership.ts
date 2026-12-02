import { Prisma } from '@prisma/client';

export function ownedAlbumWhere(userId: string): Prisma.MusicAlbumWhereInput {
  return { users: { some: { userId } } };
}

// Spec 125, REQ-12
export function downloadedAlbumWhere(userId: string): Prisma.MusicAlbumWhereInput {
  return { ...ownedAlbumWhere(userId), status: 'COMPLETED' };
}

// Spec 125, REQ-15
export function heldArtistWhere(userId: string): Prisma.MusicArtistWhereInput {
  return {
    OR: [{ users: { some: { userId } } }, { albums: { some: ownedAlbumWhere(userId) } }],
  };
}
