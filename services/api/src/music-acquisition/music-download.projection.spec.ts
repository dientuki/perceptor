import { MusicDownloadRow, MusicSourceView, toMusicDownload } from './music-download.projection';

const track = (id: number) => ({ id, discNumber: 1, position: id, title: `Track ${id}` });

const row = (id: number, status: MusicDownloadRow['status'], progress: number): MusicDownloadRow => ({
  id,
  trackId: id,
  status,
  progress,
  errorKey: null,
  retryable: false,
  discardedAt: null,
  convertedAt: status === 'READY' ? new Date() : null,
  filedAt: null,
});

const view = (rows: MusicDownloadRow[]): MusicSourceView => ({
  source: { id: 1, errorKey: null },
  album: { id: 7, title: 'Album', status: 'DOWNLOADING' },
  artistName: 'Artist',
  tracks: rows.map((r) => track(r.trackId)),
  rows,
  owned: true,
  compressionEnabled: true,
});

// This suite exists because the parent row's scale is silent: `MusicTrackDownload.progress` is 0..1
// (Spec 126, REQ-7) while every other `Download.downloadProgress` is 0..100, and `web` renders the
// parent bar from the latter. Averaging the children without rescaling projects a half-downloaded
// album as 0.5, which `web` draws as a near-empty bar with no error anywhere.
describe('toMusicDownload', () => {
  it('projects a half-downloaded album as downloadProgress 50 while children stay 0..1', () => {
    const download = toMusicDownload(view([row(1, 'READY', 1), row(2, 'DOWNLOADING', 0.5), row(3, 'QUEUED', 0)]));

    expect(download.downloadProgress).toBe(50);
    expect(download.musicTracks!.map((child) => child.progress)).toEqual([1, 0.5, 0]);
  });

  it('leaves downloadProgress undefined when no track is live', () => {
    expect(toMusicDownload(view([])).downloadProgress).toBeUndefined();
  });
});
