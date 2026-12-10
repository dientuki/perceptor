import { PrismaService } from '@/prisma/prisma.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicHoldReleaseService } from './music-hold-release.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
} from './testing/music-harness';
import { seedMusicTorrentSource } from './testing/music-prisma.fake';

// A track held by the automatic wait reads QUEUED with no BullMQ job (Spec 149, REQ-4 REQ-5 NFR-1),
// which looks exactly like a track waiting its turn. If the sweep misses it (it only remembers what
// it held, Redis was flushed, api restarted) the album reads "queued" for ever with no error
// anywhere. If it picks up too much, it sends requests during the wait, searches a matched row
// again, revives a discarded one or hands a torrent row to the music service.
describe('MusicHoldReleaseService', () => {
  let h: MusicHarness;
  let release: MusicHoldReleaseService;

  beforeEach(async () => {
    h = await createMusicHarness();
    release = new MusicHoldReleaseService(
      h.prisma as unknown as PrismaService,
      h.queue as unknown as MusicQueueService,
      h.hold,
    );
    await h.acquisition.acquireAlbum(h.album.id, OWNER);
    h.queue.enqueue.mockClear();
  });

  afterEach(() => h.cleanup());

  const row = (index: number) => h.liveOf(h.tracks[index].id);
  const enqueued = () => h.queue.enqueue.mock.calls.map(([id]) => id);

  it('enqueues nothing while a wait is active', async () => {
    const now = new Date();
    await h.hold.record(now);

    await release.sweep(now);

    expect(enqueued()).toEqual([]);
  });

  it('enqueues, once the wait is over, each queued row that has no job and no other', async () => {
    const now = new Date();
    await h.hold.record(now);
    const withJob = row(1).id;
    h.queue.hasJob.mockImplementation(async (id: number) => id === withJob);

    await release.sweep(new Date(now.getTime() + 60_000));

    expect(enqueued()).toEqual([row(0).id, row(2).id]);
  });

  it('enqueues a queued row with no job even when no wait was ever stored', async () => {
    await release.sweep();

    expect(enqueued()).toEqual([row(0).id, row(1).id, row(2).id]);
  });

  it('skips a matched match-only row, a discarded row, a stopped row and a music torrent row', async () => {
    Object.assign(row(0), { matchOnly: true, videoId: 'dQw4w9WgXcQ' });
    row(1).status = 'PAUSED';
    const discarded = row(2);
    discarded.discardedAt = new Date();
    const album = h.prisma.seed('musicAlbum', {
      artistId: h.artist.id,
      title: 'Signos',
    });
    const track = h.prisma.seed('musicTrack', {
      albumId: album.id,
      discNumber: 1,
      position: 1,
      title: 'Signos',
    });
    seedMusicTorrentSource(h.prisma, album.id, [track.id], 'QUEUED');

    await release.sweep();

    expect(enqueued()).toEqual([]);
  });

  it('still looks for a match for a match-only row that has none', async () => {
    Object.assign(row(0), { matchOnly: true, videoId: null });

    await release.sweep();

    expect(enqueued()).toContain(row(0).id);
  });
});
