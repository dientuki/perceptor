import { MediaStatus } from '@prisma/client';
import {
  deriveMusicAlbumStatus,
  deriveMusicTrackStatus,
  musicDownloadRowStatus,
  MusicTrackDownloadRow,
} from './music-status';

const row = (
  id: number,
  status: MusicTrackDownloadRow['status'],
  extra: Partial<MusicTrackDownloadRow> = {},
): MusicTrackDownloadRow => ({
  id,
  status,
  discardedAt: null,
  relativePath: status === 'READY' ? `music/1/${id}.webm` : null,
  convertedAt: status === 'READY' ? new Date() : null,
  filedAt: null,
  ...extra,
});

const status = (
  downloads: MusicTrackDownloadRow[],
  filePath: string | null = null,
) => deriveMusicTrackStatus({ filePath, downloads });

// A wrong music status is a plausible word on screen and nothing else: an album that reads
// DOWNLOADED while a track is still MISSING, or MISSING while a track downloads, makes the album
// page and the /downloads badge lie with no error in any log (Spec 126, REQ-1). The cases pin
// each rung of that ladder: a track in flight beats DOWNLOADED, DOWNLOADING beats QUEUED beats
// PAUSED, ERROR is read only when nothing is in flight, and an album with any track neither
// DOWNLOADED nor in flight reads MISSING, never DOWNLOADED. On the track side, a discarded row
// never decides the status, and a correction that failed leaves the superseded file's DOWNLOADED
// in place (Spec 126, REQ-6) instead of reading ERROR over a file that is still on disk.
// Since Spec 127, REQ-7, a downloaded row is DOWNLOADED only once its conversion recorded the final
// file: a READY row with no convertedAt reads ENCODING, or the UI calls a .webm still waiting for
// its conversion DOWNLOADED with nothing anywhere saying otherwise.
// Since Spec 128, REQ-2 REQ-13, the track's own filePath outranks every download row: a filed or
// adopted track reads COMPLETED even when a later Retry or a stale row reads ERROR or in flight,
// or a library file would show as missing and be downloaded again over itself. An album reads
// COMPLETED only once every track does, never while one is still waiting for its filing.
describe('deriveMusicTrackStatus', () => {
  it('reads MISSING with no download row', () => {
    expect(status([])).toBe('MISSING');
  });

  it.each([
    ['PENDING', 'QUEUED'],
    ['QUEUED', 'QUEUED'],
    ['DOWNLOADING', 'DOWNLOADING'],
    ['PAUSED', 'PAUSED'],
    ['READY', 'DOWNLOADED'],
    ['ERROR', 'ERROR'],
  ] as const)('maps a live %s row to %s', (source, expected) => {
    expect(status([row(1, source)])).toBe(expected);
  });

  it('reads a READY or SCANNED row that is not converted yet as ENCODING', () => {
    expect(status([row(1, 'READY', { convertedAt: null })])).toBe('ENCODING');
    expect(
      status([
        row(1, 'SCANNED', {
          relativePath: 'music/1/1.webm',
          convertedAt: null,
        }),
      ]),
    ).toBe('ENCODING');
  });

  it('reads the same row DOWNLOADED once it is converted', () => {
    expect(status([row(1, 'READY', { convertedAt: new Date() })])).toBe(
      'DOWNLOADED',
    );
  });

  it('reads the replacement ENCODING over a superseded file', () => {
    expect(
      status([
        row(1, 'READY', { discardedAt: new Date() }),
        row(2, 'READY', { convertedAt: null }),
      ]),
    ).toBe('ENCODING');
  });

  it('counts a superseded file that was never converted as a file when the replacement failed', () => {
    expect(
      status([
        row(1, 'READY', { discardedAt: new Date(), convertedAt: null }),
        row(2, 'ERROR'),
      ]),
    ).toBe('DOWNLOADED');
  });

  it('ignores a discarded row, so a discarded track reads MISSING', () => {
    expect(status([row(1, 'DOWNLOADING', { discardedAt: new Date() })])).toBe(
      'MISSING',
    );
  });

  it('reads the newest live row, not an older one', () => {
    expect(status([row(2, 'QUEUED'), row(1, 'ERROR')])).toBe('QUEUED');
  });

  it('reads the replacement in flight over a superseded file', () => {
    expect(
      status([
        row(1, 'READY', { discardedAt: new Date() }),
        row(2, 'DOWNLOADING'),
      ]),
    ).toBe('DOWNLOADING');
  });

  it('keeps DOWNLOADED when a correction failed and the superseded file is still there', () => {
    expect(
      status([row(1, 'READY', { discardedAt: new Date() }), row(2, 'ERROR')]),
    ).toBe('DOWNLOADED');
  });

  it('reads COMPLETED for a filed track, over every download row', () => {
    const path = '/library/Artist/Album/01 Song.opus';
    expect(status([], path)).toBe('COMPLETED');
    for (const source of [
      'PENDING',
      'QUEUED',
      'DOWNLOADING',
      'PAUSED',
      'READY',
      'ERROR',
    ] as const) {
      expect(status([row(1, source)], path)).toBe('COMPLETED');
    }
    expect(status([row(1, 'READY', { convertedAt: null })], path)).toBe(
      'COMPLETED',
    );
    expect(
      status(
        [row(1, 'READY', { discardedAt: new Date() }), row(2, 'ERROR')],
        path,
      ),
    ).toBe('COMPLETED');
  });

  it('keeps a converted track waiting for its filing DOWNLOADED', () => {
    expect(status([row(1, 'READY', { convertedAt: new Date() })])).toBe(
      'DOWNLOADED',
    );
  });

  it('reads ERROR once the superseded file is gone', () => {
    expect(
      status([
        row(1, 'READY', { discardedAt: new Date(), relativePath: null }),
        row(2, 'ERROR'),
      ]),
    ).toBe('ERROR');
  });
});

describe('musicDownloadRowStatus', () => {
  it('reads a filed row COMPLETED and an unfiled converted row DOWNLOADED', () => {
    expect(
      musicDownloadRowStatus({
        status: 'READY',
        convertedAt: new Date(),
        filedAt: new Date(),
      }),
    ).toBe('COMPLETED');
    expect(
      musicDownloadRowStatus({
        status: 'READY',
        convertedAt: new Date(),
        filedAt: null,
      }),
    ).toBe('DOWNLOADED');
  });
});

describe('deriveMusicAlbumStatus', () => {
  const album = (...statuses: MediaStatus[]) =>
    deriveMusicAlbumStatus(statuses);

  it('reads MISSING for an album with no tracks', () => {
    expect(album()).toBe('MISSING');
  });

  it('reads DOWNLOADED only when every track is DOWNLOADED', () => {
    expect(album('DOWNLOADED', 'DOWNLOADED')).toBe('DOWNLOADED');
  });

  it('reads COMPLETED only when every track is COMPLETED', () => {
    expect(album('COMPLETED', 'COMPLETED')).toBe('COMPLETED');
    expect(album('COMPLETED', 'DOWNLOADED')).toBe('DOWNLOADED');
    expect(album('COMPLETED', 'ENCODING')).toBe('ENCODING');
    expect(album('COMPLETED', 'MISSING')).toBe('MISSING');
    expect(album('COMPLETED', 'ERROR')).toBe('ERROR');
  });

  it('reads MISSING for a partial album, never DOWNLOADED', () => {
    expect(album('DOWNLOADED', 'MISSING', 'DOWNLOADED')).toBe('MISSING');
  });

  it('lets a track in flight beat DOWNLOADED', () => {
    expect(album('DOWNLOADED', 'QUEUED')).toBe('QUEUED');
    expect(album('DOWNLOADED', 'PAUSED')).toBe('PAUSED');
  });

  it('ranks DOWNLOADING above QUEUED above PAUSED', () => {
    expect(album('PAUSED', 'QUEUED', 'DOWNLOADING')).toBe('DOWNLOADING');
    expect(album('PAUSED', 'QUEUED')).toBe('QUEUED');
  });

  it('ranks ENCODING below DOWNLOADING and above QUEUED and PAUSED', () => {
    expect(album('ENCODING', 'DOWNLOADING')).toBe('DOWNLOADING');
    expect(album('PAUSED', 'QUEUED', 'ENCODING')).toBe('ENCODING');
    expect(album('DOWNLOADED', 'ENCODING')).toBe('ENCODING');
    expect(album('ERROR', 'ENCODING')).toBe('ENCODING');
  });

  it('reads ERROR only when nothing is in flight', () => {
    expect(album('ERROR', 'DOWNLOADED', 'MISSING')).toBe('ERROR');
    expect(album('ERROR', 'QUEUED')).toBe('QUEUED');
    expect(album('ERROR', 'PAUSED')).toBe('PAUSED');
  });
});
