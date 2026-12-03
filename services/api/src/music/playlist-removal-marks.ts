import { Prisma } from '@prisma/client';

// Spec 129, REQ-10b T005
export async function markRemovedForCaller(
  tx: Prisma.TransactionClient,
  userId: string,
  albumIds: number[],
): Promise<void> {
  if (albumIds.length === 0) return;

  const tracks = await tx.musicTrack.findMany({
    where: { albumId: { in: albumIds } },
    select: { id: true },
  });
  if (tracks.length === 0) return;

  const matches = await tx.spotifyTrackMatch.findMany({
    where: { trackId: { in: tracks.map((track) => track.id) } },
    select: { spotifyTrackId: true },
  });
  if (matches.length === 0) return;

  const playlists = await tx.userMusicPlaylist.findMany({
    where: { userId },
    select: { id: true },
  });
  if (playlists.length === 0) return;

  const entries = await tx.userMusicPlaylistEntry.findMany({
    where: {
      playlistId: { in: playlists.map((playlist) => playlist.id) },
      spotifyTrackId: { in: matches.map((match) => match.spotifyTrackId) },
    },
    select: { spotifyTrackId: true },
  });
  const spotifyTrackIds = [
    ...new Set(entries.map((entry) => entry.spotifyTrackId)),
  ];
  if (spotifyTrackIds.length === 0) return;

  await tx.userMusicPlaylistRemoval.createMany({
    data: spotifyTrackIds.map((spotifyTrackId) => ({ userId, spotifyTrackId })),
    skipDuplicates: true,
  });
}
