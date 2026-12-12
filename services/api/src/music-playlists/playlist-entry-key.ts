import { PrismaService } from '@/prisma/prisma.service';
import { isUniqueViolation } from '@/music/rows';

export type EntryKey =
  | { kind: 'spotify'; id: string }
  | { kind: 'youtube'; id: string };

export type SharedMatch = {
  trackId: number;
  albumId: number;
  chosenByUser: boolean;
};

export function spotifyKey(id: string): EntryKey {
  return { kind: 'spotify', id };
}

export function youtubeKey(id: string): EntryKey {
  return { kind: 'youtube', id };
}

// Spec 161, REQ-8 REQ-9
export function entryKeyOf(row: {
  spotifyTrackId?: string | null;
  youtubeVideoId?: string | null;
}): EntryKey | null {
  if (row.spotifyTrackId) return spotifyKey(row.spotifyTrackId);
  if (row.youtubeVideoId) return youtubeKey(row.youtubeVideoId);
  return null;
}

export function entryKeyString(key: EntryKey): string {
  return `${key.kind}:${key.id}`;
}

export function entryWhere(
  key: EntryKey,
): { spotifyTrackId: string } | { youtubeVideoId: string } {
  return key.kind === 'spotify'
    ? { spotifyTrackId: key.id }
    : { youtubeVideoId: key.id };
}

// Spec 161, REQ-9
export async function findSharedMatch(
  prisma: PrismaService,
  key: EntryKey,
): Promise<SharedMatch | null> {
  const match =
    key.kind === 'spotify'
      ? await prisma.spotifyTrackMatch.findUnique({
          where: { spotifyTrackId: key.id },
        })
      : await prisma.youtubeVideoMatch.findUnique({
          where: { youtubeVideoId: key.id },
        });
  if (!match) return null;
  const track = await prisma.musicTrack.findUnique({
    where: { id: match.trackId },
    select: { albumId: true },
  });
  if (!track) return null;
  return {
    trackId: match.trackId,
    albumId: track.albumId,
    chosenByUser: match.chosenByUser,
  };
}

// Spec 129, REQ-8 REQ-8b; Spec 161, REQ-9
export async function recordSharedMatch(
  prisma: PrismaService,
  key: EntryKey,
  trackId: number,
): Promise<number> {
  try {
    if (key.kind === 'spotify')
      await prisma.spotifyTrackMatch.create({
        data: { spotifyTrackId: key.id, trackId },
      });
    else
      await prisma.youtubeVideoMatch.create({
        data: { youtubeVideoId: key.id, trackId },
      });
    return trackId;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const winner = await findSharedMatch(prisma, key);
    if (!winner) throw error;
    return winner.trackId;
  }
}

// Spec 129, REQ-10b; Spec 161, REQ-8
export async function hasRemovalMark(
  prisma: PrismaService,
  userId: string,
  key: EntryKey,
): Promise<boolean> {
  const mark =
    key.kind === 'spotify'
      ? await prisma.userMusicPlaylistRemoval.findUnique({
          where: { userId_spotifyTrackId: { userId, spotifyTrackId: key.id } },
        })
      : await prisma.userMusicPlaylistYoutubeRemoval.findUnique({
          where: { userId_youtubeVideoId: { userId, youtubeVideoId: key.id } },
        });
  return mark !== null;
}

export async function clearRemovalMark(
  prisma: PrismaService,
  userId: string,
  key: EntryKey,
): Promise<void> {
  if (key.kind === 'spotify')
    await prisma.userMusicPlaylistRemoval.deleteMany({
      where: { userId, spotifyTrackId: key.id },
    });
  else
    await prisma.userMusicPlaylistYoutubeRemoval.deleteMany({
      where: { userId, youtubeVideoId: key.id },
    });
}
