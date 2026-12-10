import type { Prisma } from '@prisma/client';

type Db = Prisma.TransactionClient;

export interface OweTargets {
  albumIds?: number[];
  userIds?: string[];
  playlistIds?: number[];
  deviceIds?: number[];
  all?: boolean;
}

export interface LostOwnership {
  albumIds?: number[];
  artistIds?: number[];
}

// Spec 156, REQ-7 REQ-9
export async function oweDeviceRebuilds(
  db: Db,
  targets: OweTargets,
): Promise<void> {
  const {
    albumIds = [],
    playlistIds = [],
    deviceIds = [],
    all = false,
  } = targets;
  const userIds = [...(targets.userIds ?? [])];
  const selected: Prisma.MusicDeviceWhereInput[] = [];

  if (all) selected.push({ removedAt: null });

  if (albumIds.length > 0) {
    const owners = await db.userMusicAlbum.findMany({
      where: { albumId: { in: albumIds } },
      select: { userId: true },
    });
    userIds.push(...owners.map((owner) => owner.userId));
  }
  if (userIds.length > 0) {
    selected.push({ removedAt: null, userId: { in: [...new Set(userIds)] } });
  }

  // Spec 156, REQ-4 REQ-7
  if (albumIds.length > 0 || playlistIds.length > 0) {
    const rules = await db.musicDeviceRule.findMany({
      where:
        albumIds.length > 0
          ? { kind: 'PLAYLIST' }
          : { kind: 'PLAYLIST', playlistId: { in: playlistIds } },
      select: { deviceId: true },
    });
    if (rules.length > 0) {
      selected.push({
        removedAt: null,
        id: { in: rules.map((rule) => rule.deviceId) },
      });
    }
  }

  // Spec 156, REQ-9
  if (deviceIds.length > 0) selected.push({ id: { in: deviceIds } });

  if (selected.length === 0) return;
  await db.musicDevice.updateMany({
    where: { OR: selected },
    data: { rebuildOwedAt: new Date() },
  });
}

// Spec 156, REQ-13
export async function dropRulesForLostOwnership(
  db: Db,
  userId: string,
  lost: LostOwnership = {},
): Promise<void> {
  const rules = await db.musicDeviceRule.findMany({
    where: { device: { userId }, kind: { in: ['ALBUM', 'ARTIST'] } },
    select: {
      id: true,
      deviceId: true,
      kind: true,
      albumId: true,
      artistId: true,
    },
  });
  if (rules.length === 0) return;

  const owned = await db.userMusicAlbum.findMany({
    where: { userId },
    select: { albumId: true, album: { select: { artistId: true } } },
  });
  const followed = await db.userMusicArtist.findMany({
    where: { userId },
    select: { artistId: true },
  });
  const albums = new Set(owned.map((row) => row.albumId));
  const artists = new Set([
    ...owned.map((row) => row.album.artistId),
    ...followed.map((row) => row.artistId),
  ]);

  const checked = (ids: number[] | undefined, id: number) =>
    !ids || ids.includes(id);
  const dropped = rules.filter((rule) => {
    if (rule.kind === 'ALBUM') {
      return (
        checked(lost.albumIds, rule.albumId!) && !albums.has(rule.albumId!)
      );
    }
    return (
      checked(lost.artistIds, rule.artistId!) && !artists.has(rule.artistId!)
    );
  });
  if (dropped.length === 0) return;

  await db.musicDeviceRule.deleteMany({
    where: { id: { in: dropped.map((rule) => rule.id) } },
  });
  await oweDeviceRebuilds(db, {
    deviceIds: dropped.map((rule) => rule.deviceId),
  });
}
