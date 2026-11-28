import { MediaStatus } from '@prisma/client';
import {
  deriveMusicAlbumStatus,
  deriveMusicTrackStatus,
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
  ...extra,
});

// A wrong music status is a plausible word on screen and nothing else: an album that reads
// DOWNLOADED while a track is still MISSING, or MISSING while a track downloads, makes the album
// page and the /downloads badge lie with no error in any log (Spec 126, REQ-1). The cases pin
// each rung of that ladder: a track in flight beats DOWNLOADED, DOWNLOADING beats QUEUED beats
// PAUSED, ERROR is read only when nothing is in flight, and an album with any track neither
// DOWNLOADED nor in flight reads MISSING, never DOWNLOADED. On the track side, a discarded row
// never decides the status, and a correction that failed leaves the superseded file's DOWNLOADED
// in place (Spec 126, REQ-6) instead of reading ERROR over a file that is still on disk.
describe('deriveMusicTrackStatus', () => {
  it('reads MISSING with no download row', () => {
    expect(deriveMusicTrackStatus([])).toBe('MISSING');
  });

  it.each([
    ['PENDING', 'QUEUED'],
    ['QUEUED', 'QUEUED'],
    ['DOWNLOADING', 'DOWNLOADING'],
    ['PAUSED', 'PAUSED'],
    ['READY', 'DOWNLOADED'],
    ['ERROR', 'ERROR'],
  ] as const)('maps a live %s row to %s', (source, expected) => {
    expect(deriveMusicTrackStatus([row(1, source)])).toBe(expected);
  });

  it('ignores a discarded row, so a discarded track reads MISSING', () => {
    expect(
      deriveMusicTrackStatus([
        row(1, 'DOWNLOADING', { discardedAt: new Date() }),
      ]),
    ).toBe('MISSING');
  });

  it('reads the newest live row, not an older one', () => {
    expect(deriveMusicTrackStatus([row(2, 'QUEUED'), row(1, 'ERROR')])).toBe('QUEUED');
  });

  it('reads the replacement in flight over a superseded file', () => {
    expect(
      deriveMusicTrackStatus([
        row(1, 'READY', { discardedAt: new Date() }),
        row(2, 'DOWNLOADING'),
      ]),
    ).toBe('DOWNLOADING');
  });

  it('keeps DOWNLOADED when a correction failed and the superseded file is still there', () => {
    expect(
      deriveMusicTrackStatus([
        row(1, 'READY', { discardedAt: new Date() }),
        row(2, 'ERROR'),
      ]),
    ).toBe('DOWNLOADED');
  });

  it('reads ERROR once the superseded file is gone', () => {
    expect(
      deriveMusicTrackStatus([
        row(1, 'READY', { discardedAt: new Date(), relativePath: null }),
        row(2, 'ERROR'),
      ]),
    ).toBe('ERROR');
  });
});

describe('deriveMusicAlbumStatus', () => {
  const album = (...statuses: MediaStatus[]) => deriveMusicAlbumStatus(statuses);

  it('reads MISSING for an album with no tracks', () => {
    expect(album()).toBe('MISSING');
  });

  it('reads DOWNLOADED only when every track is DOWNLOADED', () => {
    expect(album('DOWNLOADED', 'DOWNLOADED')).toBe('DOWNLOADED');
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

  it('reads ERROR only when nothing is in flight', () => {
    expect(album('ERROR', 'DOWNLOADED', 'MISSING')).toBe('ERROR');
    expect(album('ERROR', 'QUEUED')).toBe('QUEUED');
    expect(album('ERROR', 'PAUSED')).toBe('PAUSED');
  });
});
