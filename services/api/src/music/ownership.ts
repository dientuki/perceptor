import { Prisma } from '@prisma/client';

export function ownedAlbumWhere(userId: string): Prisma.MusicAlbumWhereInput {
  return { users: { some: { userId } } };
}

// Spec 125, REQ-12
export function startedAlbumWhere(userId: string): Prisma.MusicAlbumWhereInput {
  return { ...ownedAlbumWhere(userId), tracks: { some: { status: { not: 'MISSING' } } } };
}

// Spec 125, REQ-15
export function heldArtistWhere(userId: string): Prisma.MusicArtistWhereInput {
  return {
    OR: [{ users: { some: { userId } } }, { albums: { some: ownedAlbumWhere(userId) } }],
  };
}
