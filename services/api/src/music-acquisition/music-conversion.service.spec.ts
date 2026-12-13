import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicServiceResolver } from './music-service.resolver';
import { MusicConversionService } from './music-conversion.service';
import { MusicReportsService } from './music-reports.service';
import { MusicFilingService } from './music-filing.service';
import { MusicCandidateKind } from './entities/music-candidate-kind.enum';
import {
  createMusicHarness,
  errorKeyOf,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';

const VIDEO = 'dQw4w9WgXcQ';
const OTHER_VIDEO = 'oHg5SJYRHA0';

// This suite exists because every conversion report lands on live state with no user watching
// (Spec 127, REQ-9 REQ-10 REQ-12 REQ-13 NFR-3 AC-13 AC-14): a repeated `musicTrackConverted` that
// is refused makes the worker delete the final file it just wrote; deleting the downloaded input
// before the final file is recorded leaves a crash window with neither file; a superseded file
// dropped when the replacement is merely downloaded leaves a correction whose conversion fails
// with no file at all; `details` gated on `music_enabled` leaves tracks stuck in `ENCODING`; and a
// user reaching these operations rewrites a track's file facts. Each of those answers `true` or
// fails quietly, so nothing surfaces. Rows live in an in-memory Prisma fake and files in a real
// mkdtemp downloads root.
describe('MusicConversionService', () => {
  let h: MusicHarness;
  let folder: string;

  beforeEach(async () => {
    h = await createMusicHarness();
    folder = join('music', String(h.album.id));
    await h.acquisition.acquireAlbum(h.album.id, OWNER);
  });

  afterEach(() => h.cleanup());

  const row = (index = 0) => h.liveOf(h.tracks[index].id);
  const file = (name: string) => join(h.downloadsRoot, folder, name);
  const download = async (index: number, name: string, video = VIDEO) => {
    const id = row(index).id;
    await h.reports.started(id);
    await h.reports.matched(
      id,
      [
        {
          videoId: video,
          title: 't',
          channel: 'c',
          durationMs: 200_000,
          kind: MusicCandidateKind.SONG,
          score: 0.9,
          passed: true,
          thumbnailUrl: null,
        },
      ],
      video,
    );
    await h.writeDownloaded(join(folder, name), `downloaded ${name}`);
    await h.reports.downloaded(id, name, 'webm', 'opus', 160, 200_000);
    return id;
  };
  const writeFinal = (name: string) =>
    h.writeDownloaded(join(folder, name), `final ${name}`);

  describe('details', () => {
    it('serves the resolved input path and the two settings as stored', async () => {
      const id = await download(0, '1-1.webm');
      h.settings.music_format = 'mp3';
      h.settings.music_conversion_enabled = 'true';

      await expect(h.conversion.details(id)).resolves.toEqual({
        id,
        inputPath: file('1-1.webm'),
        targetFormat: 'mp3',
        conversionEnabled: true,
      });
    });

    it('answers while music is disabled, so queued conversions still finish', async () => {
      const id = await download(0, '1-1.webm');
      h.settings.music_enabled = 'false';

      await expect(h.conversion.details(id)).resolves.toMatchObject({
        id,
        targetFormat: 'opus',
        conversionEnabled: false,
      });
      expect(row().status).toBe('READY');
    });

    it('answers download_gone for a row still downloading, already converted or discarded', async () => {
      const downloading = row(1).id;
      const converted = await download(0, '1-1.webm');
      await writeFinal('1-1.opus');
      await h.conversion.converted(
        converted,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );
      const discarded = await download(2, '1-3.webm');
      h.prisma.rows('musicTrackDownload', { id: discarded })[0].discardedAt =
        new Date();

      for (const id of [downloading, converted, discarded]) {
        expect(await rejectionKey(h.conversion.details(id))).toBe(
          ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
        );
      }
    });
  });

  describe('started', () => {
    it('marks the row running once and accepts the repeat', async () => {
      const id = await download(0, '1-1.webm');

      await expect(h.conversion.started(id)).resolves.toBe(true);
      const first = row().convertStartedAt;
      await expect(h.conversion.started(id)).resolves.toBe(true);

      expect(first).toBeInstanceOf(Date);
      expect(row().convertStartedAt).toBe(first);
      expect(h.track(h.tracks[0].id).status).toBe('ENCODING');
    });
  });

  describe('converted', () => {
    it('records the final file, then deletes the input, and accepts the repeat without deleting again', async () => {
      const id = await download(0, '1-1.webm');
      await h.conversion.started(id);
      await writeFinal('1-1.mp3');
      const original = h.files.deleteFile.bind(h.files);
      const recordedWhenDeleting: unknown[] = [];
      const deletes = jest
        .spyOn(h.files, 'deleteFile')
        .mockImplementation(async (path: string) => {
          recordedWhenDeleting.push({
            ...h.prisma.rows('musicTrackDownload', { id })[0],
          });
          return original(path);
        });

      await expect(
        h.conversion.converted(
          id,
          '1-1.mp3',
          'CONVERTED',
          'mp3',
          'mp3',
          245,
          199_000,
        ),
      ).resolves.toBe(true);
      expect(deletes).toHaveBeenCalledTimes(1);
      deletes.mockClear();
      await expect(
        h.conversion.converted(
          id,
          '1-1.mp3',
          'CONVERTED',
          'mp3',
          'mp3',
          245,
          199_000,
        ),
      ).resolves.toBe(true);

      expect(recordedWhenDeleting).toEqual([
        expect.objectContaining({
          relativePath: join(folder, '1-1.mp3'),
          convertedAt: expect.any(Date),
        }),
      ]);
      expect(deletes).not.toHaveBeenCalled();
      expect(row()).toMatchObject({
        status: 'READY',
        relativePath: join(folder, '1-1.mp3'),
        conversion: 'CONVERTED',
        audioContainer: 'mp3',
        audioCodec: 'mp3',
        audioBitrateKbps: 245,
        durationMs: 199_000,
        convertStartedAt: null,
      });
      expect(existsSync(file('1-1.webm'))).toBe(false);
      expect(existsSync(file('1-1.mp3'))).toBe(true);
      expect(h.track(h.tracks[0].id).status).toBe('DOWNLOADED');
    });

    // Spec 136, REQ-7 AC-6
    it('stores the source facts of the downloaded input and never overwrites them on a repeated report', async () => {
      const id = await download(0, '1-1.webm');
      await writeFinal('1-1.opus');

      await h.conversion.converted(
        id,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
        {
          sourceCodec: 'opus',
          sourceBitrateKbps: 158,
          sourceBitrateMode: 'vbr',
          sourceBitDepth: null,
          sourceSampleRateHz: 48_000,
        },
      );
      await h.conversion.converted(
        id,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
        {
          sourceCodec: 'flac',
          sourceBitrateKbps: 900,
          sourceBitrateMode: 'CBR',
          sourceBitDepth: 24,
          sourceSampleRateHz: 96_000,
        },
      );

      expect(row()).toMatchObject({
        sourceCodec: 'opus',
        sourceBitrateKbps: 158,
        sourceBitrateMode: 'VBR',
        sourceBitDepth: null,
        sourceSampleRateHz: 48_000,
      });
    });

    it('accepts a report without facts, or with an unknown mode, storing nulls', async () => {
      const id = await download(0, '1-1.webm');
      await writeFinal('1-1.opus');

      await expect(
        h.conversion.converted(
          id,
          '1-1.opus',
          'REMUXED',
          'ogg',
          'opus',
          160,
          200_000,
          {
            sourceCodec: 'opus',
            sourceBitrateKbps: 0,
            sourceBitrateMode: 'ABR',
          },
        ),
      ).resolves.toBe(true);

      expect(row()).toMatchObject({
        sourceCodec: 'opus',
        sourceBitrateKbps: null,
        sourceBitrateMode: null,
        sourceBitDepth: null,
        sourceSampleRateHz: null,
      });
    });

    // Spec 147, REQ-8
    it('records the final file but enqueues no filing while a clean is open', async () => {
      const id = await download(0, '1-1.webm');
      await writeFinal('1-1.opus');
      h.prisma.seed('musicAlbumClean', { albumId: h.album.id });

      await h.conversion.converted(
        id,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );

      expect(row().convertedAt).toBeInstanceOf(Date);
      expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
    });

    // Spec 157, REQ-2
    it('holds the filing of an album whose enrichment is unsettled instead of enqueueing it', async () => {
      const id = await download(0, '1-1.webm');
      await writeFinal('1-1.opus');
      Object.assign(h.album, {
        source: 'ITUNES',
        editionSource: null,
        enrichmentCheckedAt: null,
        filingHoldSince: null,
      });

      await h.conversion.converted(
        id,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );

      expect(row().convertedAt).toBeInstanceOf(Date);
      expect(row().filingHeldAt).toBeInstanceOf(Date);
      expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
    });

    it('enqueues the filing once the final file is recorded, and not again on the repeat', async () => {
      const id = await download(0, '1-1.webm');
      await writeFinal('1-1.opus');
      h.convertQueue.enqueueFiling.mockImplementation(async () => {
        expect(row().convertedAt).toBeInstanceOf(Date);
        return true;
      });

      await h.conversion.converted(
        id,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );
      await h.conversion.converted(
        id,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );

      expect(h.convertQueue.enqueueFiling).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueueFiling).toHaveBeenCalledWith(id);
    });

    it('keeps the input when it is the final file (KEPT)', async () => {
      const id = await download(0, '1-1.m4a');

      await h.conversion.converted(
        id,
        '1-1.m4a',
        'KEPT',
        'mov,mp4,m4a,3gp,3g2,mj2',
        'aac',
        128,
        null,
      );

      expect(existsSync(file('1-1.m4a'))).toBe(true);
      expect(row()).toMatchObject({
        conversion: 'KEPT',
        relativePath: join(folder, '1-1.m4a'),
        durationMs: 200_000,
      });
    });

    it.each([
      ['a path outside the album folder', '../9999/1-1.mp3', 'CONVERTED'],
      ['an absolute path', '/etc/passwd', 'CONVERTED'],
      ['an unknown conversion', '1-1.mp3', 'UPSCALED'],
    ])(
      'refuses %s, fails the row and leaves the input',
      async (_label, path, conversion) => {
        const id = await download(0, '1-1.webm');

        await expect(
          h.conversion.converted(id, path, conversion, 'mp3', 'mp3', 1, 1),
        ).rejects.toBeDefined();

        expect(row()).toMatchObject({
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_CONVERT_FAILED,
          retryable: true,
          relativePath: join(folder, '1-1.webm'),
          convertedAt: null,
        });
        expect(existsSync(file('1-1.webm'))).toBe(true);
      },
    );

    it('answers download_gone to a different final path on an already converted row', async () => {
      const id = await download(0, '1-1.webm');
      await writeFinal('1-1.opus');
      await h.conversion.converted(
        id,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );

      expect(
        await rejectionKey(
          h.conversion.converted(
            id,
            '1-1.mp3',
            'CONVERTED',
            'mp3',
            'mp3',
            1,
            1,
          ),
        ),
      ).toBe(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
      expect(existsSync(file('1-1.opus'))).toBe(true);
    });
  });

  // Spec 141, NFR-2 REQ-6: the image is the input of every sibling track.
  describe('disc image segments', () => {
    const IMAGE = 'album.flac';
    const asSegments = async () => {
      await writeFinal(IMAGE);
      return h.tracks.slice(0, 2).map((_track, index) =>
        Object.assign(row(index), {
          status: 'READY',
          relativePath: join(folder, IMAGE),
          cueTrackNumber: index + 1,
          cueStartFrame: index * 100,
          cueEndFrame: (index + 1) * 100,
        }),
      );
    };

    it('hands the range to the worker and keeps the image after each converted report', async () => {
      const rows = await asSegments();
      await expect(h.conversion.details(rows[1].id)).resolves.toMatchObject({
        inputPath: file(IMAGE),
        segment: { startFrame: 100, endFrame: 200, trackNumber: 2 },
      });

      for (const [index, segment] of rows.entries()) {
        const name = `album.track-0${index + 1}.flac`;
        await writeFinal(name);
        await h.conversion.converted(
          segment.id,
          name,
          'REMUXED',
          'flac',
          'flac',
          null,
          1000,
        );
        await h.conversion.converted(
          segment.id,
          name,
          'REMUXED',
          'flac',
          'flac',
          null,
          1000,
        );

        expect(existsSync(file(IMAGE))).toBe(true);
        expect(row(index)).toMatchObject({
          relativePath: join(folder, name),
          cueStartFrame: null,
          cueEndFrame: null,
          cueTrackNumber: index + 1,
        });
      }
    });

    it('refuses a report naming the image as the track file', async () => {
      const [first] = await asSegments();

      await rejectionKey(
        h.conversion.converted(
          first.id,
          IMAGE,
          'REMUXED',
          'flac',
          'flac',
          null,
          1000,
        ),
      );

      expect(existsSync(file(IMAGE))).toBe(true);
      expect(row()).toMatchObject({ status: 'ERROR', cueStartFrame: 0 });
    });

    it('deletes only the per-track scratch of an orphaned segment', async () => {
      const [first] = await asSegments();
      first.convertStartedAt = new Date();
      await writeFinal(`${IMAGE}.track-01.convert.part`);
      await writeFinal(`${IMAGE}.track-02.convert.part`);

      await h.conversion.reconcileOrphans();

      expect(existsSync(file(`${IMAGE}.track-01.convert.part`))).toBe(false);
      expect(existsSync(file(`${IMAGE}.track-02.convert.part`))).toBe(true);
      expect(existsSync(file(IMAGE))).toBe(true);
    });
  });

  // Spec 162, NFR-2: a millisecond segment shares one lossy video between every track of the disc;
  // deleting or overwriting it after the first cut leaves the other tracks with nothing to cut.
  describe('video segments', () => {
    const VIDEO_FILE = 'video.webm';
    const asVideoSegments = async () => {
      await writeFinal(VIDEO_FILE);
      return h.tracks.slice(0, 2).map((_track, index) =>
        Object.assign(row(index), {
          status: 'READY',
          relativePath: join(folder, VIDEO_FILE),
          cueTrackNumber: index + 1,
          segmentStartMs: index * 60_000,
          segmentEndMs: (index + 1) * 60_000,
        }),
      );
    };

    it('hands the millisecond range to the worker', async () => {
      const rows = await asVideoSegments();
      await expect(h.conversion.details(rows[1].id)).resolves.toMatchObject({
        inputPath: file(VIDEO_FILE),
        segment: { startMs: 60_000, endMs: 120_000, trackNumber: 2 },
      });
    });

    it('never deletes the shared input and clears the segment once the cut is recorded', async () => {
      const rows = await asVideoSegments();
      for (const [index, segment] of rows.entries()) {
        const name = `video.track-0${index + 1}.opus`;
        await writeFinal(name);
        await h.conversion.converted(
          segment.id,
          name,
          'CONVERTED',
          'opus',
          'opus',
          128,
          60_000,
        );
        expect(existsSync(file(VIDEO_FILE))).toBe(true);
        expect(row(index)).toMatchObject({
          relativePath: join(folder, name),
          segmentStartMs: null,
          segmentEndMs: null,
          cueTrackNumber: index + 1,
        });
      }
    });

    it('refuses a report naming the shared input as the cut', async () => {
      const [first] = await asVideoSegments();

      await rejectionKey(
        h.conversion.converted(
          first.id,
          VIDEO_FILE,
          'REMUXED',
          'opus',
          'opus',
          null,
          1000,
        ),
      );

      expect(existsSync(file(VIDEO_FILE))).toBe(true);
      expect(row()).toMatchObject({ status: 'ERROR', segmentStartMs: 0 });
    });

    it('deletes only the per-track scratch of an orphaned segment', async () => {
      const [first] = await asVideoSegments();
      first.convertStartedAt = new Date();
      await writeFinal(`${VIDEO_FILE}.track-01.convert.part`);
      await writeFinal(`${VIDEO_FILE}.track-02.convert.part`);

      await h.conversion.reconcileOrphans();

      expect(existsSync(file(`${VIDEO_FILE}.track-01.convert.part`))).toBe(
        false,
      );
      expect(existsSync(file(`${VIDEO_FILE}.track-02.convert.part`))).toBe(
        true,
      );
      expect(existsSync(file(VIDEO_FILE))).toBe(true);
    });
  });

  describe('failed', () => {
    it('writes ERROR with the key, keeps the downloaded file and its path, and accepts the repeat', async () => {
      const id = await download(0, '1-1.webm');
      await h.conversion.started(id);

      await h.conversion.failed(id, ERROR_KEYS.MUSIC_CONVERT_UNREADABLE, true);
      await expect(
        h.conversion.failed(id, ERROR_KEYS.MUSIC_CONVERT_UNREADABLE, true),
      ).resolves.toBe(true);

      expect(row()).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_CONVERT_UNREADABLE,
        retryable: true,
        relativePath: join(folder, '1-1.webm'),
        convertStartedAt: null,
      });
      expect(existsSync(file('1-1.webm'))).toBe(true);
      expect(h.track(h.tracks[0].id).status).toBe('ERROR');
      expect(
        await rejectionKey(
          h.conversion.converted(
            id,
            '1-1.opus',
            'REMUXED',
            'ogg',
            'opus',
            1,
            1,
          ),
        ),
      ).toBe(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
    });
  });

  describe('after a correction', () => {
    const correct = async () => {
      const oldId = await download(0, '1-1.webm', OTHER_VIDEO);
      await writeFinal('1-1.mp3');
      await h.conversion.converted(
        oldId,
        '1-1.mp3',
        'CONVERTED',
        'mp3',
        'mp3',
        245,
        200_000,
      );
      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);
      const freshId = row().id;
      await h.reports.started(freshId);
      await h.writeDownloaded(join(folder, '1-1.m4a'));
      await h.reports.downloaded(
        freshId,
        '1-1.m4a',
        'm4a',
        'mp4a.40.2',
        128,
        200_000,
      );
      return { oldId, freshId };
    };

    it('keeps the previous final file and the DOWNLOADED status when the replacement fails to convert', async () => {
      const { oldId, freshId } = await correct();

      await h.conversion.failed(freshId, ERROR_KEYS.MUSIC_CONVERT_FAILED, true);

      expect(existsSync(file('1-1.mp3'))).toBe(true);
      expect(
        h.prisma.rows('musicTrackDownload', { id: oldId })[0].relativePath,
      ).toBe(join(folder, '1-1.mp3'));
      expect(h.track(h.tracks[0].id).status).toBe('DOWNLOADED');
    });

    it('deletes the previous final file only once the replacement is converted, and forgets its path', async () => {
      const { oldId, freshId } = await correct();
      expect(existsSync(file('1-1.mp3'))).toBe(true);
      await writeFinal('1-1.opus');

      await h.conversion.converted(
        freshId,
        '1-1.opus',
        'CONVERTED',
        'ogg',
        'opus',
        192,
        200_000,
      );

      expect(existsSync(file('1-1.mp3'))).toBe(false);
      expect(existsSync(file('1-1.m4a'))).toBe(false);
      expect(existsSync(file('1-1.opus'))).toBe(true);
      expect(
        h.prisma.rows('musicTrackDownload', { id: oldId })[0],
      ).toMatchObject({ relativePath: null, conversion: null });
      expect(h.track(h.tracks[0].id).status).toBe('DOWNLOADED');
    });

    it('keeps the file when the replacement was converted under the previous final name', async () => {
      const { freshId } = await correct();
      await writeFinal('1-1.mp3');

      await h.conversion.converted(
        freshId,
        '1-1.mp3',
        'CONVERTED',
        'mp3',
        'mp3',
        240,
        200_000,
      );

      expect(existsSync(file('1-1.mp3'))).toBe(true);
    });

    it('answers download_gone to every report about the superseded row', async () => {
      const oldId = await download(0, '1-1.webm', OTHER_VIDEO);
      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);

      for (const late of [
        h.conversion.details(oldId),
        h.conversion.started(oldId),
        h.conversion.converted(
          oldId,
          '1-1.opus',
          'REMUXED',
          'ogg',
          'opus',
          160,
          1,
        ),
        h.conversion.failed(oldId, ERROR_KEYS.MUSIC_CONVERT_FAILED, true),
      ]) {
        expect(await rejectionKey(late)).toBe(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
      }
    });
  });

  // Spec 127, NFR-2 AC-8: a worker killed mid-conversion leaves the row reading running forever
  // unless its boot requeues it, and a requeue with no allowance loops on a file that kills FFmpeg.
  describe('reconcileOrphans', () => {
    it('requeues a first orphan once, deleting its scratch, and fails the second with convert_interrupted', async () => {
      const id = await download(0, '1-1.webm');
      await h.conversion.started(id);
      const scratch = await h.writeDownloaded(
        join(folder, '1-1.webm.convert.part'),
        'partial',
      );
      h.convertQueue.enqueue.mockClear();

      await expect(h.conversion.reconcileOrphans()).resolves.toBe(1);

      expect(row()).toMatchObject({
        status: 'READY',
        convertStartedAt: null,
        convertOrphanCount: 1,
        convertedAt: null,
      });
      expect(existsSync(scratch)).toBe(false);
      expect(existsSync(file('1-1.webm'))).toBe(true);
      expect(h.convertQueue.enqueue).toHaveBeenCalledWith(id);
      expect(h.track(h.tracks[0].id).status).toBe('ENCODING');

      await h.conversion.started(id);
      await h.writeDownloaded(
        join(folder, '1-1.webm.convert.part'),
        'partial again',
      );
      h.convertQueue.enqueue.mockClear();

      await h.conversion.reconcileOrphans();

      expect(row()).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_CONVERT_INTERRUPTED,
        retryable: true,
        convertStartedAt: null,
        relativePath: join(folder, '1-1.webm'),
      });
      expect(existsSync(scratch)).toBe(false);
      expect(existsSync(file('1-1.webm'))).toBe(true);
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
      expect(h.track(h.tracks[0].id).status).toBe('ERROR');
    });

    it('leaves a conversion that was never started, a converted row and a discarded one alone', async () => {
      const waiting = await download(0, '1-1.webm');
      const converted = await download(1, '1-2.webm');
      await h.conversion.started(converted);
      await writeFinal('1-2.opus');
      await h.conversion.converted(
        converted,
        '1-2.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );
      const discarded = await download(2, '1-3.webm');
      await h.conversion.started(discarded);
      await h.acquisition.discard(discarded, OWNER);
      h.convertQueue.enqueue.mockClear();

      await expect(h.conversion.reconcileOrphans()).resolves.toBe(0);

      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
      expect(
        h.prisma.rows('musicTrackDownload', { id: waiting })[0]
          .convertOrphanCount,
      ).toBe(0);
    });
  });

  // Spec 127, NFR-1 AC-11: a 126-era download reads ENCODING from the migration on; without the
  // boot pass nothing ever converts it, and a pass that re-enqueues a started row runs it twice.
  describe('backfill', () => {
    it('enqueues a downloaded, unconverted, unstarted row and skips a converted or started one', async () => {
      const legacy = await download(0, '1-1.webm');
      const converted = await download(1, '1-2.webm');
      await h.conversion.started(converted);
      await writeFinal('1-2.opus');
      await h.conversion.converted(
        converted,
        '1-2.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );
      const started = await download(2, '1-3.webm');
      await h.conversion.started(started);
      h.convertQueue.enqueue.mockClear();

      await expect(h.conversion.backfill()).resolves.toBe(1);

      expect(h.convertQueue.enqueue.mock.calls).toEqual([[legacy]]);
    });

    it('enqueues nothing once every row is converted, so a second boot is a no-op', async () => {
      const id = await download(0, '1-1.webm');
      await writeFinal('1-1.opus');
      await h.conversion.converted(
        id,
        '1-1.opus',
        'REMUXED',
        'ogg',
        'opus',
        160,
        200_000,
      );
      h.convertQueue.enqueue.mockClear();

      await expect(h.conversion.backfill()).resolves.toBe(0);
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
    });
  });

  // Spec 143, REQ-8 NFR-1: a late report that lands, or a boot pass that requeues, restarts a
  // conversion the user stopped, with no error anywhere.
  describe('a conversion the user stopped', () => {
    const stopped = async () => {
      const id = await download(0, '1-1.webm');
      await h.conversion.started(id);
      await h.acquisition.stop(row().mediaSourceId, OWNER);
      expect(row()).toMatchObject({
        status: 'PAUSED',
        relativePath: join(folder, '1-1.webm'),
      });
      return id;
    };

    it('answers download_gone to every late report and writes nothing', async () => {
      const id = await stopped();
      await writeFinal('1-1.opus');
      const before = { ...row() };

      for (const late of [
        () => h.conversion.started(id),
        () =>
          h.conversion.converted(
            id,
            '1-1.opus',
            'REMUXED',
            'ogg',
            'opus',
            160,
            1,
          ),
        () => h.conversion.failed(id, ERROR_KEYS.MUSIC_CONVERT_FAILED, true),
      ]) {
        expect(await rejectionKey(late())).toBe(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
      }

      expect(row()).toEqual(before);
      expect(existsSync(file('1-1.webm'))).toBe(true);
    });

    it('is not requeued by the boot backfill nor by the orphan recovery', async () => {
      await stopped();
      h.convertQueue.enqueue.mockClear();

      await expect(h.conversion.backfill()).resolves.toBe(0);
      row().convertStartedAt = new Date();
      await expect(h.conversion.reconcileOrphans()).resolves.toBe(0);

      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
      expect(row().status).toBe('PAUSED');
    });
  });

  describe('MusicServiceResolver', () => {
    const user: AuthPrincipal = {
      type: 'user',
      id: OWNER,
      username: 'owner',
      jti: 'j',
    };

    it('rejects a signed-in user on the conversion and disc video operations before touching anything', async () => {
      const unreachable = new Proxy(
        {},
        {
          get: () => () => {
            throw new Error('reached the service');
          },
        },
      );
      const resolver = new MusicServiceResolver(
        unreachable as MusicReportsService,
        unreachable as MusicConversionService,
        unreachable as MusicFilingService,
        unreachable as never,
      );

      const calls: (() => Promise<unknown>)[] = [
        () => resolver.musicConvertDetails(user, 1),
        () => resolver.musicConvertStarted(user, 1),
        () =>
          resolver.musicTrackConverted(
            user,
            1,
            'a.opus',
            'REMUXED',
            'ogg',
            'opus',
            160,
            1,
            null,
            null,
            null,
            null,
            null,
          ),
        () =>
          resolver.musicConvertFailed(
            user,
            1,
            ERROR_KEYS.MUSIC_CONVERT_FAILED,
            true,
          ),
        // Spec 162, GraphQL Contract Delta: the disc video operations share the principal check
        () => resolver.musicDiscVideoDownloadDetails(user, 1),
        () => resolver.musicDiscVideoDownloadStarted(user, 1),
        () => resolver.musicDiscVideoDownloadProgress(user, 1, 0.5),
        () =>
          resolver.musicDiscVideoDownloaded(
            user,
            1,
            'a.webm',
            'webm',
            'opus',
            null,
            null,
          ),
        () =>
          resolver.musicDiscVideoDownloadFailed(
            user,
            1,
            ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
            true,
          ),
      ];
      for (const call of calls) {
        let key: string | undefined;
        try {
          await call();
        } catch (error) {
          key = errorKeyOf(error);
        }
        expect(key).toBe(ERROR_KEYS.AUTH_UNAUTHENTICATED);
      }
    });
  });
});
