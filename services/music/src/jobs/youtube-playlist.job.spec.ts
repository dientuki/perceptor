// Defends against: A report sent after the read was cancelled would recreate rows the user
// removed: download_gone from any call must end the job with nothing further reported.
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { KeyedError } from '../i18n/keyed-error';
import { createPacer } from '../pacing';
import { PlaylistNotFoundError } from '../read/classify-read-failure';
import type { PlaylistReadResult } from '../read/to-report';
import { handleYoutubePlaylist, runYoutubePlaylist, type YoutubePlaylistDeps } from './youtube-playlist.job';

const gone = () => new KeyedError('error.music.download_gone', 'gone');

const RESULT: PlaylistReadResult = {
  youtubePlaylistId: 'PL1',
  title: 'List',
  ownerName: null,
  coverUrl: null,
  albumTitle: null,
  albumArtist: null,
  albumPage: false,
  items: [{ videoId: 'a', title: 'A', musicArtists: ['X'], channels: [], durationSeconds: 60 }],
  hasMore: false,
};

const VIDEO = {
  youtubeVideoId: 'v1',
  title: 'T',
  channelName: null,
  durationSeconds: 60,
  isLive: false,
  isUpcoming: false,
  chapters: [],
  description: 'd',
};

function deps(overrides: Partial<YoutubePlaylistDeps['reports']> = {}, read?: YoutubePlaylistDeps['read']) {
  const reports = {
    details: vi.fn(async () => ({ id: 7, youtubeReference: 'PL1', kind: 'PLAYLIST' as const, maxEntries: 100 })),
    read: vi.fn(async () => true),
    videoRead: vi.fn(async () => true),
    failed: vi.fn(async () => true),
    ...overrides,
  };
  const value: YoutubePlaylistDeps = {
    reports,
    read: read ?? vi.fn(async () => RESULT),
    readVideo: vi.fn(async () => VIDEO),
    pacer: createPacer(0),
  };
  return { value, reports };
}

describe('runYoutubePlaylist DISC_VIDEO', () => {
  it('reads the video and reports it with youtubeVideoRead', async () => {
    const { value, reports } = deps({ details: vi.fn(async () => ({ id: 7, youtubeReference: 'v1', kind: 'DISC_VIDEO' as const, maxEntries: 100 })) });
    expect(await runYoutubePlaylist(7, value)).toBe('read');
    expect(reports.videoRead).toHaveBeenCalledOnce();
    expect(reports.read).not.toHaveBeenCalled();
  });

  it('reports a private video as video_unavailable, not retryable', async () => {
    const { value, reports } = deps({ details: vi.fn(async () => ({ id: 7, youtubeReference: 'v1', kind: 'DISC_VIDEO' as const, maxEntries: 100 })) });
    value.readVideo = vi.fn(async () => { throw new Error('This video is private'); });
    expect(await runYoutubePlaylist(7, value)).toBe('failed');
    expect(reports.failed).toHaveBeenCalledWith(7, 'error.music.video_unavailable', false);
  });
});

describe('runYoutubePlaylist', () => {
  it('reports the read playlist', async () => {
    const { value, reports } = deps();
    expect(await runYoutubePlaylist(7, value)).toBe('read');
    expect(reports.read).toHaveBeenCalledOnce();
    expect(reports.failed).not.toHaveBeenCalled();
  });

  it('abandons when the details answer download_gone, reporting nothing', async () => {
    const { value, reports } = deps({ details: vi.fn(async () => { throw gone(); }) });
    expect(await runYoutubePlaylist(7, value)).toBe('gone');
    expect(reports.read).not.toHaveBeenCalled();
    expect(reports.failed).not.toHaveBeenCalled();
  });

  it('abandons when the read report answers download_gone, with no failure report after it', async () => {
    const { value, reports } = deps({ read: vi.fn(async () => { throw gone(); }) });
    expect(await runYoutubePlaylist(7, value)).toBe('gone');
    expect(reports.failed).not.toHaveBeenCalled();
  });

  it('abandons when the failure report answers download_gone', async () => {
    const { value } = deps({ failed: vi.fn(async () => { throw gone(); }) }, vi.fn(async () => { throw new PlaylistNotFoundError('PL1'); }));
    expect(await runYoutubePlaylist(7, value)).toBe('gone');
  });

  it('reports a failed read with the classified key', async () => {
    const { value, reports } = deps({}, vi.fn(async () => { throw new PlaylistNotFoundError('PL1'); }));
    expect(await runYoutubePlaylist(7, value)).toBe('failed');
    expect(reports.failed).toHaveBeenCalledWith(7, 'error.music.playlist_not_found', false);
    expect(reports.read).not.toHaveBeenCalled();
  });
});

describe('handleYoutubePlaylist', () => {
  it('refuses a job with no read id', async () => {
    await expect(handleYoutubePlaylist({ id: '1', data: {} } as unknown as Job<{ youtubePlaylistReadId: number }>, deps().value)).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('turns any other api error into an unrecoverable failure', async () => {
    const { value } = deps({ details: vi.fn(async () => { throw new Error('boom'); }) });
    await expect(handleYoutubePlaylist({ id: '1', data: { youtubePlaylistReadId: 7 } } as Job<{ youtubePlaylistReadId: number }>, value)).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
