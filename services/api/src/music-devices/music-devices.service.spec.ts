import { Prisma } from '@prisma/client';
import { SyncthingClient, SyncthingError } from '@/clients/syncthing/client';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { PrismaService } from '@/prisma/prisma.service';
import { SettingsService } from '@/settings/settings.service';
import { MusicDeviceRebuildService } from './music-device-rebuild.service';
import { MusicDevicesService } from './music-devices.service';
import { SyncthingSyncService } from './syncthing-sync.service';

// This suite exists because otherwise a broken ownership check or half-done link fails with no
// error anywhere: one user adds rules to, or removes, another user's phone; a rule on someone
// else's album copies it to your phone; a link Syncthing refused leaves a row that blocks that
// phone forever; or Syncthing's "never seen" reads as a phone last seen in 1970.
describe('MusicDevicesService', () => {
  const key = (value: string) => ({ response: { i18n: { key: value } } });

  let prisma: MusicPrismaFake;
  let service: MusicDevicesService;
  let syncthing: Record<string, jest.Mock>;

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    syncthing = {
      status: jest.fn().mockResolvedValue({ myID: 'SERVER' }),
      validateDeviceId: jest.fn(async (id: string) =>
        id === 'bad' ? null : id.toUpperCase(),
      ),
      putDevice: jest.fn().mockResolvedValue(undefined),
      connections: jest.fn().mockResolvedValue({ connections: {} }),
      deviceStats: jest
        .fn()
        .mockResolvedValue({ PHONE: { lastSeen: '1970-01-01T01:00:00+01:00' } }),
      completion: jest
        .fn()
        .mockResolvedValue({ completion: 40, needBytes: 12 }),
    };
    service = new MusicDevicesService(
      prisma as unknown as PrismaService,
      {
        assertPhoneSyncAvailable: async () => undefined,
      } as unknown as MediaCapabilitiesService,
      { getMap: async () => ({}) } as unknown as SettingsService,
      syncthing as unknown as SyncthingClient,
      { reconcile: async () => true } as unknown as SyncthingSyncService,
      { sweep: async () => undefined } as unknown as MusicDeviceRebuildService,
    );
  });

  const phone = (userId: string, syncthingDeviceId = 'PHONE') =>
    prisma.seed('musicDevice', {
      userId,
      syncthingDeviceId,
      name: 'Phone',
    });

  it("refuses every operation on another user's device or rule", async () => {
    const theirs = phone('b');
    const rule = prisma.seed('musicDeviceRule', {
      deviceId: theirs.id,
      kind: 'ALL',
    });
    const notFound = key(ERROR_KEYS.MUSIC_SYNC_DEVICE_NOT_FOUND);

    await expect(
      service.addRule(theirs.id, 'ALL', null, 'a'),
    ).rejects.toMatchObject(notFound);
    await expect(service.rename(theirs.id, 'x', 'a')).rejects.toMatchObject(
      notFound,
    );
    await expect(service.remove(theirs.id, 'a')).rejects.toMatchObject(
      notFound,
    );
    await expect(service.rebuild(theirs.id, 'a')).rejects.toMatchObject(
      notFound,
    );
    await expect(service.removeRule(rule.id, 'a')).rejects.toMatchObject(
      key(ERROR_KEYS.MUSIC_SYNC_RULE_NOT_FOUND),
    );

    expect(await service.list('a')).toEqual([]);
    expect(theirs.removedAt).toBeNull();
    expect(prisma.tables.musicDeviceRule).toHaveLength(1);
  });

  it('accepts a rule only on what the caller owns or follows', async () => {
    const mine = phone('a');
    const album = prisma.seed('musicAlbum', { artistId: 900 });
    prisma.seed('userMusicAlbum', { userId: 'b', albumId: album.id });
    const playlist = prisma.seed('userMusicPlaylist', { userId: 'b' });
    const artist = prisma.seed('musicArtist', {});
    prisma.seed('userMusicArtist', { userId: 'b', artistId: artist.id });
    const denied = key(ERROR_KEYS.MUSIC_NOT_AVAILABLE);

    for (const [kind, id] of [
      ['ALBUM', album.id],
      ['ARTIST', artist.id],
      ['PLAYLIST', playlist.id],
    ] as const) {
      await expect(
        service.addRule(mine.id, kind, id, 'a'),
      ).rejects.toMatchObject(denied);
    }
    expect(prisma.tables.musicDeviceRule).toHaveLength(0);

    prisma.seed('userMusicArtist', { userId: 'a', artistId: artist.id });
    await service.addRule(mine.id, 'ARTIST', artist.id, 'a');
    expect(prisma.tables.musicDeviceRule).toMatchObject([
      { deviceId: mine.id, kind: 'ARTIST', artistId: artist.id },
    ]);
    expect(mine.rebuildOwedAt).toBeInstanceOf(Date);
  });

  it('refuses a target that does not fit the kind, and a repeated rule', async () => {
    const mine = phone('a');
    const invalid = key(ERROR_KEYS.MUSIC_SYNC_RULE_INVALID);
    await expect(
      service.addRule(mine.id, 'ALL', 1, 'a'),
    ).rejects.toMatchObject(invalid);
    await expect(
      service.addRule(mine.id, 'ALBUM', null, 'a'),
    ).rejects.toMatchObject(invalid);

    prisma.musicDeviceRule.create = async () => {
      throw new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      });
    };
    await expect(
      service.addRule(mine.id, 'ALL', null, 'a'),
    ).rejects.toMatchObject(key(ERROR_KEYS.MUSIC_SYNC_RULE_EXISTS));
  });

  it('creates nothing for an unusable, own, taken or unreachable device', async () => {
    phone('b', 'TAKEN');
    await expect(service.add('  ', 'new', 'a')).rejects.toMatchObject(
      key(ERROR_KEYS.MUSIC_SYNC_DEVICE_NAME_INVALID),
    );
    await expect(service.add('x', 'bad', 'a')).rejects.toMatchObject(
      key(ERROR_KEYS.MUSIC_SYNC_DEVICE_ID_INVALID),
    );
    await expect(service.add('x', 'server', 'a')).rejects.toMatchObject(
      key(ERROR_KEYS.MUSIC_SYNC_DEVICE_IS_SERVER),
    );
    await expect(service.add('x', 'taken', 'a')).rejects.toMatchObject(
      key(ERROR_KEYS.MUSIC_SYNC_DEVICE_TAKEN),
    );
    syncthing.putDevice.mockRejectedValueOnce(new SyncthingError('down'));
    await expect(service.add('x', 'new', 'a')).rejects.toMatchObject(
      key(ERROR_KEYS.MUSIC_SYNC_SYNCTHING_UNAVAILABLE),
    );

    expect(prisma.tables.musicDevice).toHaveLength(1);

    await service.add(' Mine ', 'new', 'a');
    expect(prisma.tables.musicDevice[1]).toMatchObject({
      name: 'Mine',
      syncthingDeviceId: 'NEW',
    });
  });

  it('reads a never-seen phone as no date and a silent Syncthing as unreachable', async () => {
    const device = { id: 1, syncthingDeviceId: 'PHONE' };
    expect(await service.syncStatus(device, {})).toEqual({
      reachable: true,
      connected: false,
      lastSeenAt: null,
      completion: 40,
      needBytes: 12,
    });

    syncthing.connections.mockRejectedValueOnce(new SyncthingError('down'));
    expect(await service.syncStatus(device, {})).toMatchObject({
      reachable: false,
      completion: null,
    });
  });
});
