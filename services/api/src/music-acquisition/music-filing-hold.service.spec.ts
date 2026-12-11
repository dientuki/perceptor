import type { PrismaService } from '@/prisma/prisma.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { FILING_HOLD_MS } from './filing-hold';
import { MusicFilingHoldService } from './music-filing-hold.service';
import { createMusicHarness, MusicHarness } from './testing/music-harness';

// This suite exists because a held filing that is never released, or released twice, raises no
// error anywhere: the track just stays unfiled forever, or two filings race over one file and
// the second tags it from a stale album. It also defends the gate itself: a filing queued while
// its album still awaits enrichment is tagged from the catalog's poorer data for good
// (Spec 157, REQ-2 REQ-5).
describe('MusicFilingHoldService', () => {
  let h: MusicHarness;
  let service: MusicFilingHoldService;
  let rowId: number;

  beforeEach(async () => {
    h = await createMusicHarness();
    Object.assign(h.album, {
      source: 'ITUNES',
      editionSource: null,
      enrichmentCheckedAt: null,
      filingHoldSince: null,
    });
    const source = h.prisma.seed('mediaSource', { musicAlbumId: h.album.id });
    const row = h.prisma.seed('musicTrackDownload', {
      mediaSourceId: source.id,
      trackId: h.tracks[0].id,
      status: 'READY',
      convertedAt: new Date(),
      filedAt: null,
      discardedAt: null,
      fileStartedAt: null,
      filingHeldAt: null,
      relativePath: 'music/1/01.flac',
    });
    rowId = row.id;
    service = new MusicFilingHoldService(
      h.prisma as unknown as PrismaService,
      h.convertQueue as unknown as MusicConvertQueueService,
    );
  });

  afterEach(() => h.cleanup());

  const row = () => h.prisma.rows('musicTrackDownload', { id: rowId })[0];
  const expire = () =>
    (h.album.filingHoldSince = new Date(Date.now() - FILING_HOLD_MS - 1000));

  it('marks the row and stamps the album once, and never queues a held row', async () => {
    await service.enqueueOrHold(rowId, h.album.id);
    const stamp = h.album.filingHoldSince as Date;
    await service.enqueueOrHold(rowId, h.album.id);

    expect(stamp).toBeInstanceOf(Date);
    expect(h.album.filingHoldSince).toBe(stamp);
    expect(row().filingHeldAt).toBeInstanceOf(Date);
    expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
  });

  it('queues straight away for an album that does not await enrichment', async () => {
    h.album.source = 'MUSICBRAINZ';

    await service.enqueueOrHold(rowId, h.album.id);

    expect(row().filingHeldAt).toBeNull();
    expect(h.convertQueue.enqueueFiling).toHaveBeenCalledTimes(1);
  });

  it('releases a held row once when enrichment settles', async () => {
    await service.enqueueOrHold(rowId, h.album.id);
    h.album.enrichmentCheckedAt = new Date();

    await service.release();

    expect(row().filingHeldAt).toBeNull();
    expect(h.convertQueue.enqueueFiling).toHaveBeenCalledTimes(1);
    expect(h.convertQueue.enqueueFiling).toHaveBeenCalledWith(rowId);
  });

  it('keeps a row held while the album still holds', async () => {
    await service.enqueueOrHold(rowId, h.album.id);

    await service.release();

    expect(row().filingHeldAt).toBeInstanceOf(Date);
    expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
  });

  it('releases once at the deadline and logs it', async () => {
    const log = jest
      .spyOn(
        (service as unknown as { logger: { log: () => void } }).logger,
        'log',
      )
      .mockImplementation(() => undefined);
    await service.enqueueOrHold(rowId, h.album.id);
    expire();

    await service.release();

    expect(h.convertQueue.enqueueFiling).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      `music filing hold of album ${h.album.id} ended at its deadline without settled enrichment`,
    );
  });

  it('never queues a row twice over two consecutive sweeps', async () => {
    await service.enqueueOrHold(rowId, h.album.id);
    h.album.enrichmentCheckedAt = new Date();

    await service.release();
    await service.release();

    expect(h.convertQueue.enqueueFiling).toHaveBeenCalledTimes(1);
  });

  it('does not queue when another sweep cleared the row between the read and the clear', async () => {
    await service.enqueueOrHold(rowId, h.album.id);
    h.album.enrichmentCheckedAt = new Date();
    const original = h.prisma.musicTrackDownload.findMany;
    h.prisma.musicTrackDownload.findMany = async (args: never) => {
      const found = await original(args);
      row().filingHeldAt = null;
      return found;
    };

    await service.release();

    expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
  });

  it('skips an album with an open clean', async () => {
    await service.enqueueOrHold(rowId, h.album.id);
    h.album.enrichmentCheckedAt = new Date();
    h.prisma.seed('musicAlbumClean', {
      albumId: h.album.id,
      status: 'RUNNING',
    });

    await service.release();

    expect(row().filingHeldAt).toBeInstanceOf(Date);
    expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
  });
});
