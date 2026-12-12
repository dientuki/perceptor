import { Prisma } from '@prisma/client';

// Spec 129, REQ-10b T005; Spec 161, REQ-8 T005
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
  const trackIds = tracks.map((track) => track.id);

  const playlists = await tx.userMusicPlaylist.findMany({
    where: { userId },
    select: { id: true },
  });
  if (playlists.length === 0) return;
  const playlistIds = playlists.map((playlist) => playlist.id);

  const spotifyMatches = await tx.spotifyTrackMatch.findMany({
    where: { trackId: { in: trackIds } },
    select: { spotifyTrackId: true },
  });
  if (spotifyMatches.length > 0) {
    const entries = await tx.userMusicPlaylistEntry.findMany({
      where: {
        playlistId: { in: playlistIds },
        spotifyTrackId: { in: spotifyMatches.map((m) => m.spotifyTrackId) },
      },
      select: { spotifyTrackId: true },
    });
    const spotifyTrackIds = [
      ...new Set(
        entries.flatMap((entry) =>
          entry.spotifyTrackId === null ? [] : [entry.spotifyTrackId],
        ),
      ),
    ];
    if (spotifyTrackIds.length > 0)
      await tx.userMusicPlaylistRemoval.createMany({
        data: spotifyTrackIds.map((spotifyTrackId) => ({
          userId,
          spotifyTrackId,
        })),
        skipDuplicates: true,
      });
  }

  const youtubeMatches = await tx.youtubeVideoMatch.findMany({
    where: { trackId: { in: trackIds } },
    select: { youtubeVideoId: true },
  });
  if (youtubeMatches.length > 0) {
    const entries = await tx.userMusicPlaylistEntry.findMany({
      where: {
        playlistId: { in: playlistIds },
        youtubeVideoId: { in: youtubeMatches.map((m) => m.youtubeVideoId) },
      },
      select: { youtubeVideoId: true },
    });
    const youtubeVideoIds = [
      ...new Set(
        entries.flatMap((entry) =>
          entry.youtubeVideoId === null ? [] : [entry.youtubeVideoId],
        ),
      ),
    ];
    if (youtubeVideoIds.length > 0)
      await tx.userMusicPlaylistYoutubeRemoval.createMany({
        data: youtubeVideoIds.map((youtubeVideoId) => ({
          userId,
          youtubeVideoId,
        })),
        skipDuplicates: true,
      });
  }
}
