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
import {
  YoutubePlaylistReadInput,
  YoutubeVideoReadInput,
} from './entities/youtube-playlist-read.entity';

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
        titleOverride: null,
        durationMs: 200_000,
        filePath: files ? `Soda/Album/2-0${position}.opus` : null,
        youtubeVideoId: `old${position}`,
        youtubeChosenByUser: false,
        youtubeFromPlaylist: false,
      }),
    );
  const readOf = (id: number) =>
    h.prisma.rows('youtubePlaylistRead', { id })[0];
  const cleanRuns = () => h.prisma.rows('musicAlbumClean');
  const set = (force = false) => discs.set(h.album.id, 2, URL, force, OWNER);

  // Spec 162, REQ-1
  it('queues a DISC_VIDEO read carrying the paste force for a single-video link, touching nothing', async () => {
    const disc2 = seedDisc2(true);
    const view = await discs.set(
      h.album.id,
      2,
      'https://youtu.be/dQw4w9WgXcQ',
      true,
      OWNER,
    );
    expect(view.state).toBe('READING');
    const [read] = h.prisma.rows('youtubePlaylistRead');
    expect(read.kind).toBe('DISC_VIDEO');
    expect(read.youtubeReference).toBe('dQw4w9WgXcQ');
    expect(read.forceAccepted).toBe(true);
    expect(cleanRuns()).toHaveLength(0);
    for (const track of disc2)
      expect(h.track(track.id).youtubeVideoId).toMatch(/^old/);
  });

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

  // Spec 161, AC-22
  it('takes only its own slice of a playlist that lists the whole album', async () => {
    const disc2 = seedDisc2(false);
    await set();
    const read = h.prisma.rows('youtubePlaylistRead')[0];
    await reads.report(read.id, entries(['a1', 'a2', 'a3', 'b1', 'b2']));

    expect(readOf(read.id).state).toBe('DONE');
    expect(readOf(read.id).replacedCount).toBe(2);
    expect(h.track(disc2[0].id).youtubeVideoId).toBe('b1');
    expect(h.track(disc2[1].id).youtubeVideoId).toBe('b2');
    for (const track of disc1())
      expect(h.track(track.id).youtubeVideoId ?? null).toBeNull();
  });

  // Spec 161, AC-22
  it('takes the first disc slice of a whole-album playlist and ignores a hidden video of another disc', async () => {
    seedDisc2(false);
    await discs.set(h.album.id, 1, URL, false, OWNER);
    const [read] = h.prisma.rows('youtubePlaylistRead');
    await reads.report(read.id, entries(['a1', 'a2', 'a3', 'b1', '']));

    expect(readOf(read.id).state).toBe('DONE');
    expect(disc1().map((track) => h.track(track.id).youtubeVideoId)).toEqual([
      'a1',
      'a2',
      'a3',
    ]);
  });

  const timed = (list: [string, number][]): YoutubePlaylistReadInput => ({
    ...entries(list.map(([id]) => id)),
    entries: entries(list.map(([id]) => id)).entries.map((entry, index) => ({
      ...entry,
      durationMs: list[index][1],
    })),
  });

  // Spec 161, AC-23
  it('skips a short intro video before a whole-album run that fits by duration', async () => {
    const disc2 = seedDisc2(false);
    await set();
    const read = h.prisma.rows('youtubePlaylistRead')[0];
    await reads.report(
      read.id,
      timed([
        ['intro', 5_000],
        ['a1', 200_500],
        ['a2', 199_600],
        ['a3', 200_000],
        ['b1', 200_900],
        ['b2', 199_200],
      ]),
    );

    expect(readOf(read.id).state).toBe('DONE');
    expect(h.track(disc2[0].id).youtubeVideoId).toBe('b1');
    expect(h.track(disc2[1].id).youtubeVideoId).toBe('b2');
  });

  // Spec 161, AC-23
  it('still fails the count when two runs fit equally well', async () => {
    seedDisc2(false);
    await set();
    const read = h.prisma.rows('youtubePlaylistRead')[0];
    await reads.report(
      read.id,
      timed([
        ['x1', 200_000],
        ['x2', 200_000],
        ['x3', 200_000],
        ['x4', 200_000],
        ['x5', 200_000],
        ['x6', 200_000],
      ]),
    );

    expect(readOf(read.id).state).toBe('FAILED');
    expect(readOf(read.id).errorKey).toBe(
      'error.music.youtube_disc_track_count_mismatch',
    );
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

  // Spec 162, REQ-5 REQ-6 REQ-7 NFR-5
  describe('DISC_VIDEO', () => {
    const VIDEO = 'https://youtu.be/dQw4w9WgXcQ';
    const video = (
      overrides: Partial<YoutubeVideoReadInput> = {},
    ): YoutubeVideoReadInput => ({
      youtubeVideoId: 'dQw4w9WgXcQ',
      title: 'Full album',
      channelName: 'Soda',
      durationMs: 400_000,
      isLive: false,
      chapters: [
        { title: 'One', startMs: 0 },
        { title: 'Two', startMs: 200_000 },
      ],
      description: '',
      ...overrides,
    });
    const paste = async (force: boolean) => {
      await discs.set(h.album.id, 2, VIDEO, force, OWNER);
      return h.prisma.rows('youtubePlaylistRead').slice(-1)[0];
    };
    const untouched = (disc2: ReturnType<typeof seedDisc2>) => {
      expect(cleanRuns()).toHaveLength(0);
      expect(h.convertQueue.enqueueClean).not.toHaveBeenCalled();
      for (const track of disc2) {
        expect(h.track(track.id).filePath).not.toBeNull();
        expect(h.track(track.id).youtubeVideoId).toMatch(/^old/);
        expect(h.track(track.id).youtubeSegmentStartMs ?? null).toBeNull();
      }
    };

    it('fails a pairing that does not fit and cancels, discards and cleans nothing', async () => {
      const disc2 = seedDisc2(true);
      const read = await paste(true);
      await reads.reportVideo(
        read.id,
        video({
          chapters: [
            { title: 'One', startMs: 0 },
            { title: 'Two', startMs: 100_000 },
            { title: 'Three', startMs: 250_000 },
          ],
        }),
      );
      expect(readOf(read.id).state).toBe('FAILED');
      expect(readOf(read.id).errorKey).toBe(
        'error.music.youtube_disc_segment_count_mismatch',
      );
      untouched(disc2);
    });

    it('waits for confirmation without cutting points and touches nothing until confirmed', async () => {
      const disc2 = seedDisc2(true);
      const read = await paste(true);
      await reads.reportVideo(read.id, video({ chapters: [] }));
      expect(readOf(read.id).state).toBe('AWAITING_CONFIRMATION');
      expect(readOf(read.id).segmentSource).toBe('TRACK_DURATIONS');
      const [view] = await discs.list(h.album.id);
      expect(view.tracksDurationMs).toBe(400_000);
      expect(view.videoDurationMs).toBe(400_000);
      untouched(disc2);
      expect(await discs.dismiss(h.album.id, 2, OWNER)).toBe(true);
      expect(h.prisma.rows('youtubePlaylistRead')).toHaveLength(0);
      untouched(disc2);
    });

    it('refuses a live video before reading anything else', async () => {
      const disc2 = seedDisc2(true);
      const read = await paste(true);
      await reads.reportVideo(read.id, video({ isLive: true }));
      expect(readOf(read.id).errorKey).toBe(
        'error.music.youtube_disc_video_not_vod',
      );
      untouched(disc2);
    });

    it('answers nothing_to_confirm when the latest read is not waiting', async () => {
      seedDisc2(false);
      expect(
        await rejectionKey(discs.confirmDurations(h.album.id, 2, OWNER)),
      ).toBe('error.music.youtube_disc_nothing_to_confirm');
      const read = await paste(true);
      expect(
        await rejectionKey(discs.confirmDurations(h.album.id, 2, OWNER)),
      ).toBe('error.music.youtube_disc_nothing_to_confirm');
      expect(readOf(read.id).state).toBe('READING');
    });

    it('fails the read with album_replace_required when an unforced paste is confirmed after the disc gained files', async () => {
      const disc2 = seedDisc2(false);
      const read = await paste(false);
      await reads.reportVideo(read.id, video({ chapters: [] }));
      expect(readOf(read.id).state).toBe('AWAITING_CONFIRMATION');
      for (const track of disc2) {
        h.track(track.id).filePath = `Soda/Album/2-0${track.position}.opus`;
        h.track(track.id).youtubeVideoId = `old${track.position}`;
      }
      const view = await discs.confirmDurations(h.album.id, 2, OWNER);
      expect(view.state).toBe('FAILED');
      expect(view.lastError?.key).toBe('error.music.album_replace_required');
      untouched(disc2);
    });

    it('writes the video and its segment on every track of that disc only after a good pairing', async () => {
      const disc2 = seedDisc2(false);
      const read = await paste(false);
      await reads.reportVideo(read.id, video());
      expect(readOf(read.id).state).toBe('DONE');
      expect(readOf(read.id).segmentSource).toBe('CHAPTERS');
      expect(h.track(disc2[0].id)).toMatchObject({
        youtubeVideoId: 'dQw4w9WgXcQ',
        youtubeChosenByUser: true,
        youtubeSegmentStartMs: 0,
        youtubeSegmentEndMs: 200_000,
      });
      expect(h.track(disc2[1].id)).toMatchObject({
        youtubeSegmentStartMs: 200_000,
        youtubeSegmentEndMs: 400_000,
      });
      for (const track of disc1()) {
        expect(h.track(track.id).youtubeVideoId ?? null).toBeNull();
        expect(h.track(track.id).youtubeSegmentStartMs ?? null).toBeNull();
      }
    });

    it('pairs and replaces a video whose description ends each line with a start time, with no confirmation', async () => {
      const disc2 = seedDisc2(false);
      const read = await paste(false);
      await reads.reportVideo(
        read.id,
        video({ chapters: [], description: 'One 0:00\nTwo 3:20' }),
      );
      expect(readOf(read.id).state).toBe('DONE');
      expect(readOf(read.id).segmentSource).toBe('DESCRIPTION');
      expect(h.track(disc2[0].id)).toMatchObject({
        youtubeSegmentStartMs: 0,
        youtubeSegmentEndMs: 200_000,
      });
      expect(h.track(disc2[1].id)).toMatchObject({
        youtubeSegmentStartMs: 200_000,
        youtubeSegmentEndMs: 400_000,
      });
    });

    // Spec 162, REQ-16 REQ-19 REQ-20
    describe('review', () => {
      const skewed = () =>
        video({
          chapters: [
            { title: 'One', startMs: 0 },
            { title: 'Two', startMs: 100_000 },
          ],
        });
      const good = [
        { startMs: 0, endMs: 200_000 },
        { startMs: 200_000, endMs: 400_000 },
      ];

      // Spec 162, REQ-17
      it('shows the readable title in a review row when one is set, else the catalog title', async () => {
        const disc2 = seedDisc2(true);
        h.track(disc2[0].id).titleOverride = 'Readable One';
        const read = await paste(true);
        await reads.reportVideo(read.id, skewed());
        const [view] = await discs.list(h.album.id);
        expect(view.reviewSegments?.map((r) => r.trackTitle)).toEqual([
          'Readable One',
          'Disc2 2',
        ]);
      });

      it('waits in AWAITING_REVIEW with the proposal stored, touching nothing, while a count mismatch still fails', async () => {
        const disc2 = seedDisc2(true);
        const read = await paste(true);
        await reads.reportVideo(read.id, skewed());
        expect(readOf(read.id).state).toBe('AWAITING_REVIEW');
        expect(readOf(read.id).segmentSource).toBe('CHAPTERS');
        expect(readOf(read.id).segments).toEqual([
          { startMs: 0, endMs: 100_000 },
          { startMs: 100_000, endMs: 400_000 },
        ]);
        untouched(disc2);
        const [view] = await discs.list(h.album.id);
        expect(view.reviewSegments).toHaveLength(2);
        expect(view.reviewSegments?.[0]).toMatchObject({
          position: 1,
          trackDurationMs: 200_000,
          toleranceMs: 16_000,
        });

        const next = await paste(true);
        await reads.reportVideo(
          next.id,
          video({
            chapters: [
              { title: 'One', startMs: 0 },
              { title: 'Two', startMs: 100_000 },
              { title: 'Three', startMs: 250_000 },
            ],
          }),
        );
        expect(readOf(next.id).state).toBe('FAILED');
        expect(readOf(next.id).errorKey).toBe(
          'error.music.youtube_disc_segment_count_mismatch',
        );
      });

      // Spec 162, REQ-21 AC-25 AC-28: a video in another order is stored by title and waits for review.
      describe('a video in another order', () => {
        const reorder = (disc2: ReturnType<typeof seedDisc2>) => {
          h.track(disc2[0].id).durationMs = 100_000;
          h.track(disc2[1].id).durationMs = 300_000;
        };
        const swapped = (first: string, second: string) =>
          video({
            chapters: [
              { title: first, startMs: 0 },
              { title: second, startMs: 300_000 },
            ],
          });

        it('stores the title pairing in track order and waits, cleaning and queueing nothing', async () => {
          const disc2 = seedDisc2(true);
          reorder(disc2);
          const read = await paste(true);
          await reads.reportVideo(read.id, swapped('Disc2 2', 'Disc2 1'));
          expect(readOf(read.id).state).toBe('AWAITING_REVIEW');
          expect(readOf(read.id).segments).toEqual([
            { startMs: 300_000, endMs: 400_000 },
            { startMs: 0, endMs: 300_000 },
          ]);
          untouched(disc2);
        });

        it('stores the order seed when the title pairing does not lower the count', async () => {
          const disc2 = seedDisc2(true);
          h.track(disc2[0].id).durationMs = 100_000;
          h.track(disc2[1].id).durationMs = 100_000;
          const read = await paste(true);
          await reads.reportVideo(read.id, swapped('Disc2 2', 'Disc2 1'));
          expect(readOf(read.id).state).toBe('AWAITING_REVIEW');
          expect(readOf(read.id).segments).toEqual([
            { startMs: 0, endMs: 300_000 },
            { startMs: 300_000, endMs: 400_000 },
          ]);
          untouched(disc2);
        });

        it('pins through a readable title when the catalog title is Japanese', async () => {
          const disc2 = seedDisc2(true);
          reorder(disc2);
          h.track(disc2[0].id).title = '日本語の曲';
          h.track(disc2[0].id).titleOverride = 'Readable One';
          const read = await paste(true);
          await reads.reportVideo(read.id, swapped('Disc2 2', 'Readable One'));
          expect(readOf(read.id).state).toBe('AWAITING_REVIEW');
          expect(readOf(read.id).segments).toEqual([
            { startMs: 300_000, endMs: 400_000 },
            { startMs: 0, endMs: 300_000 },
          ]);
          untouched(disc2);
        });
      });

      it('leaves the read waiting when a confirmation is refused', async () => {
        const disc2 = seedDisc2(false);
        const read = await paste(true);
        await reads.reportVideo(read.id, skewed());
        const overlapping = [
          { startMs: 0, endMs: 250_000 },
          { startMs: 200_000, endMs: 400_000 },
        ];
        expect(
          await rejectionKey(
            discs.confirmSegments(h.album.id, 2, overlapping, false, OWNER),
          ),
        ).toBe('error.music.youtube_disc_segments_invalid');
        expect(
          await rejectionKey(
            discs.confirmSegments(
              h.album.id,
              2,
              [
                { startMs: 0, endMs: 100_000 },
                { startMs: 100_000, endMs: 400_000 },
              ],
              false,
              OWNER,
            ),
          ),
        ).toBe('error.music.youtube_disc_segment_duration_mismatch');
        expect(readOf(read.id).state).toBe('AWAITING_REVIEW');
        expect(readOf(read.id).segmentsReviewed).toBeFalsy();
        expect(h.track(disc2[0].id).youtubeVideoId).toMatch(/^old/);
      });

      it('writes the edited segments and segmentsReviewed once, and a second confirmation finds nothing', async () => {
        const disc2 = seedDisc2(false);
        const read = await paste(true);
        await reads.reportVideo(read.id, skewed());
        const view = await discs.confirmSegments(
          h.album.id,
          2,
          good,
          false,
          OWNER,
        );
        expect(view.state).toBe('DONE');
        expect(view.segmentsReviewed).toBe(true);
        expect(readOf(read.id).segments).toEqual(good);
        expect(h.track(disc2[0].id)).toMatchObject({
          youtubeVideoId: 'dQw4w9WgXcQ',
          youtubeSegmentStartMs: 0,
          youtubeSegmentEndMs: 200_000,
        });
        expect(h.track(disc2[1].id)).toMatchObject({
          youtubeSegmentStartMs: 200_000,
          youtubeSegmentEndMs: 400_000,
        });
        expect(
          await rejectionKey(
            discs.confirmSegments(h.album.id, 2, good, false, OWNER),
          ),
        ).toBe('error.music.youtube_disc_nothing_to_confirm');
      });

      it('accepts an out-of-window segment only with acceptOutOfWindow and dismisses a review', async () => {
        seedDisc2(false);
        const read = await paste(true);
        await reads.reportVideo(read.id, skewed());
        const off = [
          { startMs: 0, endMs: 100_000 },
          { startMs: 100_000, endMs: 400_000 },
        ];
        const view = await discs.confirmSegments(
          h.album.id,
          2,
          off,
          true,
          OWNER,
        );
        expect(view.state).toBe('DONE');

        const again = await paste(true);
        await reads.reportVideo(again.id, skewed());
        expect(await discs.dismiss(h.album.id, 2, OWNER)).toBe(true);
      });

      it('confirms from AWAITING_CONFIRMATION with edited segments', async () => {
        seedDisc2(false);
        const read = await paste(true);
        await reads.reportVideo(read.id, video({ chapters: [] }));
        const view = await discs.confirmSegments(
          h.album.id,
          2,
          good,
          false,
          OWNER,
        );
        expect(view.state).toBe('DONE');
        expect(view.segmentSource).toBe('TRACK_DURATIONS');
        expect(view.segmentsReviewed).toBe(true);
      });
    });

    it('writes no segment when an item of the clean failed', async () => {
      const disc2 = seedDisc2(true);
      const read = await paste(true);
      await reads.reportVideo(read.id, video());
      const [first, second] = h.prisma.rows('musicAlbumCleanItem');
      await cleans.finished(first.id, 'DELETED', null);
      await cleans.finished(second.id, 'FAILED', null);
      expect(readOf(read.id).state).toBe('FAILED');
      for (const track of disc2) {
        expect(h.track(track.id).youtubeVideoId).toMatch(/^old/);
        expect(h.track(track.id).youtubeSegmentStartMs ?? null).toBeNull();
      }
    });

    // Spec 162, AC-30
    describe('a video holding the whole album', () => {
      const WHOLE = 1_000_000;

      it('cuts only its own disc out of chapters that cover every disc', async () => {
        const disc2 = seedDisc2(false);
        const read = await paste(false);
        await reads.reportVideo(
          read.id,
          video({
            durationMs: WHOLE,
            chapters: [0, 1, 2, 3, 4].map((index) => ({
              title: `Ch ${index + 1}`,
              startMs: index * 200_000,
            })),
          }),
        );
        expect(readOf(read.id).state).toBe('DONE');
        expect(h.track(disc2[0].id)).toMatchObject({
          youtubeSegmentStartMs: 600_000,
          youtubeSegmentEndMs: 800_000,
        });
        expect(h.track(disc2[1].id)).toMatchObject({
          youtubeSegmentStartMs: 800_000,
          youtubeSegmentEndMs: WHOLE,
        });
        for (const track of disc1())
          expect(h.track(track.id).youtubeVideoId ?? null).toBeNull();
      });

      it('offers the album-wide catalog cut, shows the album total, and pins its own run once confirmed', async () => {
        const disc2 = seedDisc2(false);
        const read = await paste(false);
        await reads.reportVideo(
          read.id,
          video({ durationMs: WHOLE, chapters: [] }),
        );
        expect(readOf(read.id).state).toBe('AWAITING_CONFIRMATION');
        const [listed] = await discs.list(h.album.id);
        expect(listed.tracksDurationMs).toBe(WHOLE);

        await discs.confirmDurations(h.album.id, 2, OWNER);
        expect(readOf(read.id).state).toBe('DONE');
        expect(h.track(disc2[0].id).youtubeSegmentStartMs).toBe(600_000);
        expect(h.track(disc2[1].id).youtubeSegmentEndMs).toBe(WHOLE);
      });
    });
  });
  // Spec 172, REQ-10 REQ-16: a disc read must be judged by its own disc. A gate that answers for the
  // whole album refuses disc 1's read while disc 2 is being replaced (the read fails with the old
  // videos still in place), and a gate that ignores a whole-album clean writes videos over files
  // that are being deleted. Neither shows anywhere but a failed read.
  describe('disc-scoped gates', () => {
    const disc2Replace = () => {
      const session = h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'READY',
        musicAlbumId: h.album.id,
        musicDiscNumber: 2,
        downloadPath: 'imports/disc-2',
      });
      const run = h.prisma.seed('musicAlbumClean', {
        albumId: h.album.id,
        status: 'RUNNING',
        removeAfter: false,
        switchAfter: false,
        replaceSourceId: session.id,
      });
      return { session, run };
    };
    const withItems = (runId: number, trackIds: number[]) =>
      trackIds.forEach((trackId) =>
        h.prisma.seed('musicAlbumCleanItem', {
          cleanId: runId,
          trackId,
          relativePath: 'a.opus',
        }),
      );
    const pasteDisc1 = () => discs.set(h.album.id, 1, URL, false, OWNER);
    const disc1Entries = () => entries(['n1', 'n2', 'n3']);

    it('applies a disc 1 read reported while disc 2 replace clean is RUNNING', async () => {
      const disc2 = seedDisc2(true);
      const { run } = disc2Replace();
      withItems(
        run.id,
        disc2.map((track) => track.id),
      );
      await pasteDisc1();
      const read = h.prisma.rows('youtubePlaylistRead')[0];

      await reads.report(read.id, disc1Entries());

      expect(readOf(read.id).state).toBe('DONE');
      expect(h.liveOf(h.tracks[0].id).videoId).toBe('n1');
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(1);
    });

    it('refuses a disc 2 paste while disc 2 clean is running', async () => {
      const disc2 = seedDisc2(false);
      const { run } = disc2Replace();
      withItems(
        run.id,
        disc2.map((track) => track.id),
      );

      expect(await rejectionKey(set(true))).toBe('error.music.clean_running');
      expect(h.prisma.rows('youtubePlaylistRead')).toHaveLength(0);
    });

    it('refuses a disc 1 paste, and fails its read, while a whole-album clean is open', async () => {
      seedDisc2(false);
      await pasteDisc1();
      const read = h.prisma.rows('youtubePlaylistRead')[0];
      h.prisma.seed('musicAlbumClean', {
        albumId: h.album.id,
        status: 'RUNNING',
        removeAfter: true,
        switchAfter: false,
        replaceSourceId: null,
      });

      await reads.report(read.id, disc1Entries());

      expect(readOf(read.id).state).toBe('FAILED');
      expect(readOf(read.id).errorKey).toBe('error.music.clean_running');
      expect(await rejectionKey(pasteDisc1())).toBe(
        'error.music.clean_running',
      );
    });

    it('refuses a paste on a disc with an open upload session and fails its read when one opens later', async () => {
      seedDisc2(false);
      await pasteDisc1();
      const read = h.prisma.rows('youtubePlaylistRead')[0];
      h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'PENDING',
        musicAlbumId: h.album.id,
        musicDiscNumber: 1,
        downloadPath: 'imports/disc-1',
      });

      await reads.report(read.id, disc1Entries());

      expect(readOf(read.id).state).toBe('FAILED');
      expect(readOf(read.id).errorKey).toBe('error.music.disc_upload_open');
      expect(await rejectionKey(pasteDisc1())).toBe(
        'error.music.disc_upload_open',
      );
      expect(await set(true).then((view) => view.state)).toBe('READING');
    });
  });
});
