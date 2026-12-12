import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { MusicFilingService } from '@/music-acquisition/music-filing.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { MusicQueueService } from '@/queue/music-queue.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import type { TitleStatusService } from '@/title-status/title-status.service';
import type { MusicLibraryService } from '@/music/music-library.service';
import { MusicCleanService } from '@/music-clean/music-clean.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from '@/music-acquisition/testing/music-harness';
import { seedMusicTorrentSource } from '@/music-acquisition/testing/music-prisma.fake';
import { YoutubePlaylistReadService } from './youtube-playlist-read.service';
import { MusicAlbumDiscPlaylistService } from './music-album-disc-playlist.service';
import { YoutubePlaylistReadInput } from './entities/youtube-playlist-read.entity';

// A disc playlist deletes library files on the strength of a read that has not happened yet, so
// this suite exists because each of these goes wrong with no error anywhere: a clean started
// before the read is known good (or whose counts do not pair) deletes the user's files and writes
// nothing back; a video written before the clean finished, or after an item failed, leaves tracks
// pointing at a video while the old file is still filed; a replacement of disc 2 that reaches disc
// 1 deletes files the user never mentioned; and a paste with no warning accepted deletes silently.
describe('MusicAlbumDiscPlaylistService', () => {
  let h: MusicHarness;
  let discs: MusicAlbumDiscPlaylistService;
  let reads: YoutubePlaylistReadService;
  let cleans: MusicCleanService;
  const URL = 'https://www.youtube.com/playlist?list=PLdisc2';

  beforeEach(async () => {
    h = await createMusicHarness();
    reads = new YoutubePlaylistReadService(
      h.prisma as unknown as PrismaService,
      h.queue as unknown as MusicQueueService,
      h.reports,
    );
    discs = new MusicAlbumDiscPlaylistService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      reads,
      h.acquisition,
      h.replacer,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.titleStatus as unknown as TitleStatusService,
    );
    cleans = new MusicCleanService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.acquisition,
      new MediaRootsService([]),
      h.titleStatus as unknown as TitleStatusService,
      {
        enqueuePendingForAlbum: jest.fn(),
        dropCoverIfIdle: jest.fn(),
        notifyAlbum: jest.fn(),
      } as unknown as MusicFilingService,
      { removeAlbum: jest.fn() } as unknown as MusicLibraryService,
      h.torrentCleanup,
      discs,
    );
  });

  afterEach(() => h.cleanup());

  const entries = (ids: string[]): YoutubePlaylistReadInput => ({
    youtubePlaylistId: 'PLdisc2',
    title: 'Disc',
    entries: ids.map((videoId, index) => ({
      position: index + 1,
      videoId,
      title: `T${index + 1}`,
      artistLine: 'A',
      artistIsMusicArtist: true,
      durationMs: 1000,
    })),
    truncated: false,
  });

  const disc1 = () => h.tracks;
  const seedDisc2 = (files: boolean) =>
    [1, 2].map((position) =>
      h.prisma.seed('musicTrack', {
        albumId: h.album.id,
        discNumber: 2,
        position,
        title: `Disc2 ${position}`,
        durationMs: 200_000,
        isrcs: [],
        filePath: files ? `Soda/Album/2-0${position}.opus` : null,
        youtubeVideoId: `old${position}`,
        youtubeChosenByUser: false,
        youtubeFromPlaylist: false,
      }),
    );
  const readOf = (id: number) =>
    h.prisma.rows('youtubePlaylistRead', { id })[0];
  const cleanRuns = () => h.prisma.rows('musicAlbumClean');
  const set = (force = false) =>
    discs.set(h.album.id, 2, URL, force, OWNER);

  it('writes nothing and cleans nothing when the read fails or its count does not pair', async () => {
    const disc2 = seedDisc2(true);
    const view = await set(true);
    expect(view.state).toBe('READING');
    const [read] = h.prisma.rows('youtubePlaylistRead');

    await reads.reportFailed(read.id, 'error.music.playlist_not_found');
    expect(readOf(read.id).state).toBe('FAILED');

    const second = await set(true);
    expect(second.state).toBe('READING');
    const next = h.prisma.rows('youtubePlaylistRead')[0];
    await reads.report(next.id, entries(['a', 'b', 'c']));

    expect(readOf(next.id).state).toBe('FAILED');
    expect(readOf(next.id).errorKey).toBe(
      'error.music.youtube_disc_track_count_mismatch',
    );
    expect(readOf(next.id).errorParams).toEqual({ entries: 3, tracks: 2 });
    expect(cleanRuns()).toHaveLength(0);
    expect(h.convertQueue.enqueueClean).not.toHaveBeenCalled();
    for (const track of disc2) {
      expect(h.track(track.id).filePath).not.toBeNull();
      expect(h.track(track.id).youtubeVideoId).toMatch(/^old/);
    }
  });

  it('replaces disc 2 only after its clean finished with every item deleted, and leaves disc 1 alone', async () => {
    const disc2 = seedDisc2(true);
    for (const track of disc1()) {
      h.track(track.id).filePath = `Soda/Album/1-0${track.position}.opus`;
    }
    await set(true);
    const read = h.prisma.rows('youtubePlaylistRead')[0];
    await reads.report(read.id, entries(['n1', 'n2']));

    const [run] = cleanRuns();
    expect(run.discReplaceReadId).toBe(read.id);
    expect(h.prisma.rows('musicAlbumCleanItem')).toHaveLength(2);
    expect(readOf(read.id).state).toBe('READING');
    expect(h.track(disc2[0].id).youtubeVideoId).toBe('old1');

    const [first, second] = h.prisma.rows('musicAlbumCleanItem');
    await cleans.finished(first.id, 'DELETED', null);
    expect(h.track(disc2[0].id).youtubeVideoId).toBe('old1');
    await cleans.finished(second.id, 'DELETED', null);

    expect(readOf(read.id).state).toBe('DONE');
    expect(readOf(read.id).replacedCount).toBe(2);
    expect(h.track(disc2[0].id).youtubeVideoId).toBe('n1');
    expect(h.track(disc2[1].id).youtubeVideoId).toBe('n2');
    expect(h.track(disc2[0].id).youtubeChosenByUser).toBe(true);
    expect(h.liveOf(disc2[0].id).videoId).toBe('n1');
    for (const track of disc1()) {
      expect(h.track(track.id).filePath).not.toBeNull();
      expect(h.track(track.id).youtubeVideoId ?? null).toBeNull();
      expect(h.downloadsOf(track.id)).toHaveLength(0);
    }
  });

  it('writes no video and fails the read when an item of the clean failed', async () => {
    const disc2 = seedDisc2(true);
    await set(true);
    const read = h.prisma.rows('youtubePlaylistRead')[0];
    await reads.report(read.id, entries(['n1', 'n2']));

    const [first, second] = h.prisma.rows('musicAlbumCleanItem');
    await cleans.finished(first.id, 'DELETED', null);
    await cleans.finished(second.id, 'FAILED', null);

    expect(readOf(read.id).state).toBe('FAILED');
    expect(readOf(read.id).errorKey).toBe(
      'error.music.youtube_disc_replace_clean_failed',
    );
    expect(h.track(disc2[0].id).youtubeVideoId).toBe('old1');
    expect(h.track(disc2[1].id).youtubeVideoId).toBe('old2');
    expect(h.track(disc2[1].id).filePath).not.toBeNull();
  });

  it('writes the videos and acquires at once when the disc holds no file', async () => {
    const disc2 = seedDisc2(false);
    await set();
    const read = h.prisma.rows('youtubePlaylistRead')[0];
    await reads.report(read.id, entries(['n1', 'n2']));

    expect(cleanRuns()).toHaveLength(0);
    expect(readOf(read.id).state).toBe('DONE');
    expect(h.liveOf(disc2[1].id).videoId).toBe('n2');
  });

  it('refuses a disc with files unless the replacement was accepted', async () => {
    seedDisc2(true);
    const key = await rejectionKey(set(false));
    expect(key).toBe('error.music.album_replace_required');
    await expect(set(false)).rejects.toMatchObject({
      response: { i18n: { params: { files: 2, inFlight: 0 } } },
    });
    expect(h.prisma.rows('youtubePlaylistRead')).toHaveLength(0);
  });

  it('refuses while a torrent source is active on the album', async () => {
    const disc2 = seedDisc2(false);
    seedMusicTorrentSource(
      h.prisma,
      h.album.id,
      disc2.map((track) => track.id),
    );
    expect(await rejectionKey(set(true))).toBe(
      'error.music.album_torrent_active',
    );
    expect(h.prisma.rows('youtubePlaylistRead')).toHaveLength(0);
  });

  it('refuses a disc the album does not have', async () => {
    expect(await rejectionKey(discs.set(h.album.id, 9, URL, true, OWNER))).toBe(
      'error.music.album_disc_not_found',
    );
  });
});
