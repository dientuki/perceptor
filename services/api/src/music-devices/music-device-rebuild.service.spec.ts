import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SyncthingClient } from '@/clients/syncthing/client';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { SettingsService } from '@/settings/settings.service';
import { MusicDeviceRebuildService } from './music-device-rebuild.service';
import { SyncthingSyncService } from './syncthing-sync.service';

// This suite exists because otherwise a broken rebuild lifecycle fails with no error anywhere:
// two jobs rewrite one phone's folder at once, a change made during a rebuild never reaches the
// phone, a crashed rebuild reads "preparing" forever, a removed phone's row disappears while
// Syncthing still shares its folder, or a disk error is read as "this phone covers nothing" and
// the phone deletes its music.
describe('MusicDeviceRebuildService', () => {
  const GONE = { response: { i18n: { key: 'error.musicSync.device_gone' } } };

  let root: string;
  let prisma: MusicPrismaFake;
  let service: MusicDeviceRebuildService;
  let enqueued: number[];
  let settings: Record<string, string>;
  let listed: jest.Mock;
  let scan: jest.Mock;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'device-rebuild-'));
    await mkdir(join(root, 'Music', 'Artist'), { recursive: true });
    await writeFile(join(root, 'Music', 'Artist', 'own.flac'), 'own');
    await writeFile(join(root, 'Music', 'Artist', 'other.flac'), 'other');

    prisma = new MusicPrismaFake();
    enqueued = [];
    settings = { path_music: 'Music', path_devices: 'Phones/Sync/' };
    listed = jest.fn().mockResolvedValue(false);
    scan = jest.fn().mockResolvedValue(undefined);

    prisma.musicTrack.findMany = async ({ where, select }: any) => {
      const userId = select.album.select.users.where.userId;
      const [, byId] = where.OR;
      return prisma.tables.musicTrack
        .filter((track) => track.filePath !== null)
        .filter(
          (track) =>
            track.album.users.some((owner: any) => owner.userId === userId) ||
            byId.id.in.includes(track.id),
        )
        .map((track) => ({
          ...track,
          album: {
            ...track.album,
            users: track.album.users.filter(
              (owner: any) => owner.userId === userId,
            ),
          },
        }));
    };

    service = new MusicDeviceRebuildService(
      prisma as unknown as PrismaService,
      { getMap: async () => settings } as unknown as SettingsService,
      {
        resolveFromRoot: async () => root,
      } as unknown as MediaRootsService,
      {
        enqueueDeviceRebuild: async (id: number) => {
          enqueued.push(id);
          return true;
        },
      } as unknown as MusicConvertQueueService,
      { scan } as unknown as SyncthingClient,
      {
        reconcile: async () => true,
        isListed: listed,
      } as unknown as SyncthingSyncService,
    );
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const device = (data: Record<string, unknown> = {}) =>
    prisma.seed('musicDevice', {
      userId: 'a',
      syncthingDeviceId: 'PHONE',
      rebuildOwedAt: new Date(),
      ...data,
    });

  const track = (userId: string, filePath: string) =>
    prisma.seed('musicTrack', {
      filePath,
      album: { id: 1, artistId: 1, users: [{ userId }] },
      trackArtists: [],
    });

  const rebuilds = () => prisma.tables.musicDeviceRebuild;
  const owe = (row: Record<string, any>) => {
    row.rebuildOwedAt = new Date();
  };
  const run = async (id: number, errorKey: string | null = null) => {
    await service.started(id);
    await service.finished(id, 1, 0, errorKey);
  };

  describe('sweep', () => {
    it('gives a device no second rebuild while one is queued or running', async () => {
      const phone = device();
      await service.sweep();
      owe(phone);
      await service.sweep();
      await service.started(enqueued[0]);
      await service.sweep();

      expect(rebuilds()).toHaveLength(1);
      expect(enqueued).toHaveLength(1);
    });

    it('runs exactly once more after a marker set during a rebuild', async () => {
      const phone = device();
      await service.sweep();
      await service.started(enqueued[0]);
      owe(phone);
      await service.finished(enqueued[0], 0, 0, null);

      await service.sweep();
      await run(enqueued[1]);
      await service.sweep();

      expect(enqueued).toHaveLength(2);
    });

    it('stores a failed rebuild and no job when the devices folder overlaps the library', async () => {
      settings.path_devices = 'Music/Phones';
      const phone = device();

      await service.sweep();

      expect(enqueued).toEqual([]);
      expect(rebuilds()).toMatchObject([
        { state: 'FAILED', errorKey: 'error.settings.path_devices_overlap' },
      ]);
      expect(phone.rebuildOwedAt).toBeNull();
    });

    it('keeps the device owed and creates nothing when a covered file cannot be read', async () => {
      const phone = device();
      prisma.seed('musicDeviceRule', {
        deviceId: phone.id,
        kind: 'ALL',
        artistId: null,
        albumId: null,
        playlistId: null,
      });
      track('a', `Music/${'x'.repeat(300)}.flac`);

      await service.sweep();

      expect(rebuilds()).toEqual([]);
      expect(phone.rebuildOwedAt).not.toBeNull();
    });
  });

  describe('claim', () => {
    const allRule = (deviceId: number) =>
      prisma.seed('musicDeviceRule', {
        deviceId,
        kind: 'ALL',
        artistId: null,
        albumId: null,
        playlistId: null,
      });

    it("lists the device user's files only, in the folder named after the device id", async () => {
      const phone = device();
      allRule(phone.id);
      track('a', 'Music/Artist/own.flac');
      track('b', 'Music/Artist/other.flac');
      track('a', 'Music/Artist/gone.flac');
      await service.sweep();

      const details = await service.claim(enqueued[0]);

      expect(details).toEqual({
        rebuildId: enqueued[0],
        outputRoot: root,
        deviceFolder: `Phones/Sync/${phone.id}`,
        deleteFolder: false,
        files: [
          {
            libraryPath: 'Music/Artist/own.flac',
            devicePath: 'Artist/own.flac',
          },
        ],
        playlists: [],
      });
      expect(phone).toMatchObject({ fileCount: 1, totalBytes: 3n });
    });

    it('includes a playlist track and writes it in the playlist', async () => {
      const phone = device();
      const listedTrack = track('b', 'Music/Artist/other.flac');
      const playlist = prisma.seed('userMusicPlaylist', {
        userId: 'a',
        name: 'Road',
        entries: [{ position: 1, spotifyTrackId: 'sp1' }],
      });
      prisma.seed('spotifyTrackMatch', {
        spotifyTrackId: 'sp1',
        trackId: listedTrack.id,
      });
      prisma.seed('musicDeviceRule', {
        deviceId: phone.id,
        kind: 'PLAYLIST',
        artistId: null,
        albumId: null,
        playlistId: playlist.id,
      });
      await service.sweep();

      const details = await service.claim(enqueued[0]);

      expect(details.playlists).toEqual([
        { fileName: 'Road.m3u8', entries: ['Artist/other.flac'] },
      ]);
    });

    it('does not ask a linked device with nothing to cover to delete its folder', async () => {
      device();
      await service.sweep();

      await expect(service.claim(enqueued[0])).resolves.toMatchObject({
        deleteFolder: false,
        files: [],
      });
    });

    it('asks a removed device to empty and delete its folder', async () => {
      const phone = device({ removedAt: new Date() });
      allRule(phone.id);
      track('a', 'Music/Artist/own.flac');
      await service.sweep();

      await expect(service.claim(enqueued[0])).resolves.toMatchObject({
        deleteFolder: true,
        files: [],
        playlists: [],
      });
    });

    it('fails instead of answering an empty list when a covered file cannot be read, and owes it again', async () => {
      const phone = device();
      allRule(phone.id);
      await service.sweep();
      track('a', `Music/${'x'.repeat(300)}.flac`);

      await expect(service.claim(enqueued[0])).rejects.toMatchObject({
        code: 'ENAMETOOLONG',
      });
      expect(rebuilds()).toEqual([]);
      expect(phone.rebuildOwedAt).not.toBeNull();
    });

    it('answers device_gone for a rebuild whose device row is gone', async () => {
      const phone = device();
      await service.sweep();
      await prisma.musicDevice.delete({ where: { id: phone.id } });

      await expect(service.claim(enqueued[0])).rejects.toMatchObject(GONE);
    });
  });

  describe('finished', () => {
    it('changes nothing on a duplicate report', async () => {
      device();
      await service.sweep();
      await run(enqueued[0]);
      const first = { ...rebuilds()[0] };

      await expect(
        service.finished(enqueued[0], 9, 9, 'error.musicSync.link_failed'),
      ).resolves.toBe(true);

      expect(rebuilds()[0]).toEqual(first);
      expect(scan).toHaveBeenCalledTimes(1);
    });

    it('does not rescan after a failed rebuild', async () => {
      device();
      await service.sweep();
      await run(enqueued[0], 'error.musicSync.link_failed');

      expect(rebuilds()[0]).toMatchObject({ state: 'FAILED' });
      expect(scan).not.toHaveBeenCalled();
    });
  });

  describe('reconcileOrphans', () => {
    it('requeues an interrupted rebuild once and then fails it', async () => {
      device();
      await service.sweep();
      await service.started(enqueued[0]);

      await service.reconcileOrphans();
      expect(rebuilds()[0]).toMatchObject({
        state: 'QUEUED',
        startedAt: null,
        orphanCount: 1,
      });
      expect(enqueued).toEqual([enqueued[0], enqueued[0]]);

      await service.started(enqueued[0]);
      await service.reconcileOrphans();

      expect(rebuilds()[0]).toMatchObject({
        state: 'FAILED',
        errorKey: 'error.musicSync.rebuild_interrupted',
      });
      expect(enqueued).toHaveLength(2);
    });
  });

  describe('a removed device', () => {
    const rows = () => prisma.tables.musicDevice;

    it('keeps its row while Syncthing still lists it or does not answer', async () => {
      device({ removedAt: new Date(Date.now() - 1000) });
      listed.mockResolvedValue(true);
      await service.sweep();
      await run(enqueued[0]);
      expect(rows()).toHaveLength(1);

      listed.mockRejectedValue(new Error('no answer'));
      await service.sweep();
      expect(rows()).toHaveLength(1);

      listed.mockResolvedValue(false);
      await service.sweep();
      expect(rows()).toEqual([]);
    });

    it('keeps its row after a rebuild created before the removal ends', async () => {
      const phone = device();
      await service.sweep();
      await service.started(enqueued[0]);
      phone.removedAt = new Date(Date.now() + 1000);
      owe(phone);

      await service.finished(enqueued[0], 0, 0, null);

      expect(rows()).toHaveLength(1);
    });

    it('is owed again by the daily pass after its rebuild failed, not after it succeeded', async () => {
      const phone = device({ removedAt: new Date(Date.now() - 1000) });
      listed.mockResolvedValue(true);
      await service.sweep();
      await run(enqueued[0], 'error.musicSync.rebuild_refused');
      expect(rows()).toHaveLength(1);

      await service.oweEveryDevice();
      expect(phone.rebuildOwedAt).not.toBeNull();

      await service.sweep();
      await run(enqueued[1]);
      await service.oweEveryDevice();

      expect(phone.rebuildOwedAt).toBeNull();
    });
  });
});
