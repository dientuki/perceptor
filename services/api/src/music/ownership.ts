import { Prisma } from '@prisma/client';

export function ownedAlbumWhere(userId: string): Prisma.MusicAlbumWhereInput {
  return { users: { some: { userId } } };
}

// Spec 155, REQ-1
export function followedOrOwnedAlbumWhere(
  userId: string,
): Prisma.MusicAlbumWhereInput {
  return {
    OR: [ownedAlbumWhere(userId), { artist: { users: { some: { userId } } } }],
  };
}

// Spec 125, REQ-12
export function startedAlbumWhere(userId: string): Prisma.MusicAlbumWhereInput {
  return {
    ...ownedAlbumWhere(userId),
    tracks: { some: { status: { not: 'MISSING' } } },
  };
}

// Spec 154, REQ-14
export function appearanceAlbumWhere(
  userId: string,
): Prisma.MusicAlbumWhereInput {
  return { compilation: true, ...ownedAlbumWhere(userId) };
}

// Spec 173, REQ-10
export function appearanceArtistWhere(
  userId: string,
): Prisma.MusicArtistWhereInput {
  return {
    OR: [
      {
        trackArtists: {
          some: {
            track: {
              artistOverrides: { none: {} },
              album: appearanceAlbumWhere(userId),
            },
          },
        },
      },
      {
        trackArtistOverrides: {
          some: { track: { album: ownedAlbumWhere(userId) } },
        },
      },
    ],
  };
}

// Spec 173, REQ-10
export function appearanceTrackWhere(
  artistId: number,
): Prisma.MusicTrackWhereInput {
  return {
    OR: [
      {
        artistOverrides: { none: {} },
        album: { compilation: true },
        trackArtists: { some: { artistId } },
      },
      { artistOverrides: { some: { artistId } } },
    ],
  };
}

// Spec 154, REQ-13
export function listedArtistWhere(
  userId: string,
): Prisma.MusicArtistWhereInput {
  return { OR: [heldArtistWhere(userId), appearanceArtistWhere(userId)] };
}

// Spec 125, REQ-15
export function heldArtistWhere(userId: string): Prisma.MusicArtistWhereInput {
  return {
    OR: [
      { users: { some: { userId } } },
      { albums: { some: ownedAlbumWhere(userId) } },
    ],
  };
}
