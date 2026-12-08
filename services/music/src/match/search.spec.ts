// Defends against a track reading no_match although YouTube Music returned the right song: a cap on
// the results handed to the scorer hides any song ranked below it, with no error anywhere. The album
// fallback that finds songs the song search never returns can fail the other way: another artist's
// record, or another edition of this one, downloads the wrong audio with every status green; running
// it when the search already matched, or re-reading the album per track, adds requests that get the
// IP blocked; and a swallowed bot check keeps the queue hitting YouTube.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pacer } from '../pacing';
import type { TrackQuery } from './candidate';
import { scoreCandidates } from './score';
import { ALBUM_CACHE_TTL_MS, clearAlbumCache, searchYoutubeMusic } from './search';

const song = (id: string, title: string, seconds: number) => ({
  id,
  item_type: 'song',
  title,
  duration: { seconds },
  artists: [{ name: 'Andrew Hulshult', channel_id: 'artist' }],
});

const songs = Array.from({ length: 20 }, (_, i) =>
  i === 11 ? song('rightsong00', 'Dusk', 163) : song(`other${i}`, `Another Theme ${i}`, 163),
);

type Release = { id: string; title: string; author?: string; artist: string; tracks: [string, string, number, string?][] };

const youtube = vi.hoisted(() => ({
  songs: [] as unknown[],
  releases: [] as unknown[],
  requests: [] as string[],
  albumError: null as Error | null,
}));

vi.mock('youtubei.js', () => ({
  Innertube: {
    create: async () => ({
      music: {
        search: async (query: string, { type }: { type: string }) => {
          youtube.requests.push(`${type}:${query}`);
          if (type === 'album' && youtube.albumError) throw youtube.albumError;
          const albumItems = (youtube.releases as Release[]).map((r) => ({
            id: r.id,
            item_type: 'album',
            title: r.title,
            author: r.author ? { name: r.author } : undefined,
          }));
          const contents = type === 'song' ? youtube.songs : type === 'album' ? albumItems : [];
          return { contents: [{ type: 'MusicShelf', contents }] };
        },
        getAlbum: async (id: string) => {
          youtube.requests.push(`getAlbum:${id}`);
          const release = (youtube.releases as Release[]).find((r) => r.id === id)!;
          return {
            header: { title: release.title, strapline_text_one: release.artist },
            contents: release.tracks.map(([videoId, title, seconds, performer]) => ({
              artists: performer ? [{ name: performer }] : undefined,
              id: videoId,
              item_type: 'song',
              title,
              duration: { seconds },
            })),
          };
        },
      },
    }),
  },
}));

const unpaced: Pacer = { wait: async () => {}, done: () => {}, run: (fn) => fn() };

const dusk: TrackQuery = {
  artistName: 'Andrew Hulshult',
  trackTitle: 'Dusk',
  albumTitle: 'DUSK: Original Game Soundtrack',
  durationMs: 163_013,
};

describe('searchYoutubeMusic: every returned result reaches the scorer', () => {
  beforeEach(() => {
    youtube.songs = songs;
  });

  it('lets the song ranked 12th be chosen', async () => {
    const found = await searchYoutubeMusic(dusk, undefined, unpaced);
    expect(found).toHaveLength(20);
    expect(scoreCandidates(dusk, found).chosen?.videoId).toBe('rightsong00');
  });
});

const soundtrack: Release = {
  id: 'MPREb_dusk',
  title: 'Dusk (Original Game Soundtrack)',
  author: 'Andrew Hulshult',
  artist: 'Andrew Hulshult',
  tracks: [
    ['albumdusk00', 'Dusk', 164],
    ['albumkeep00', 'Keepers of the Gate', 200],
  ],
};

describe('searchYoutubeMusic: album fallback', () => {
  const search = (track: TrackQuery = dusk, signal?: AbortSignal) => searchYoutubeMusic(track, signal, unpaced);
  const chosen = async (track: TrackQuery = dusk) => scoreCandidates(track, await search(track)).chosen?.videoId ?? null;
  const albumRequests = () => youtube.requests.filter((r) => r.startsWith('album:') || r.startsWith('getAlbum:'));

  beforeEach(() => {
    clearAlbumCache();
    youtube.songs = [song('unrelated00', 'Another Theme', 163)];
    youtube.releases = [soundtrack];
    youtube.requests = [];
    youtube.albumError = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('asks for no album when the search already matched', async () => {
    youtube.songs = songs;
    await search();
    expect(albumRequests()).toEqual([]);
  });

  it('finds the track on its album by title and duration, filling artist and album from the header', async () => {
    const found = await search();
    expect(albumRequests()).toEqual(['album:Andrew Hulshult DUSK', 'getAlbum:MPREb_dusk']);
    expect(found.map((c) => c.videoId)).toEqual(['unrelated00', 'albumdusk00']);
    expect(found[1]).toMatchObject({ channel: 'Andrew Hulshult', album: soundtrack.title, kind: 'SONG' });
    expect(scoreCandidates(dusk, found).chosen?.videoId).toBe('albumdusk00');
  });

  it('adds nothing when the album track has the wrong duration', async () => {
    youtube.releases = [{ ...soundtrack, tracks: [['albumdusk00', 'Dusk', 240]] }];
    expect((await search()).map((c) => c.videoId)).toEqual(['unrelated00']);
  });

  it('never reads an album the search lists under another artist', async () => {
    youtube.releases = [{ ...soundtrack, author: 'Somebody Else', artist: 'Somebody Else' }];
    expect(await chosen()).toBeNull();
    expect(albumRequests()).toEqual(['album:Andrew Hulshult DUSK']);
  });

  it("rejects another artist's album that only its header names", async () => {
    youtube.releases = [{ ...soundtrack, author: undefined, artist: 'Somebody Else' }];
    expect(await chosen()).toBeNull();
  });

  it("rejects another artist's album even when its track credits this artist", async () => {
    youtube.releases = [
      { ...soundtrack, author: undefined, artist: 'Somebody Else', tracks: [['albumdusk00', 'Dusk', 164, 'Andrew Hulshult']] },
    ];
    expect(await chosen()).toBeNull();
  });

  it('rejects a different record by the same artist', async () => {
    youtube.releases = [{ ...soundtrack, title: 'Dungeons of Dusk' }];
    expect(await chosen()).toBeNull();
    expect(albumRequests()).toHaveLength(1);
  });

  it('rejects an edition carrying a version marker the track does not name', async () => {
    const title = 'The Complete Dusk Sessions Of The Old Mill';
    const track = { ...dusk, albumTitle: 'The Complete Dusk Of The Old Mill' };
    youtube.releases = [{ ...soundtrack, title }];
    expect(await chosen(track)).toBeNull();
  });

  it('reads the album once for the other tracks of it, until the entry expires', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await search();
    const keepers = { ...dusk, trackTitle: 'Keepers of the Gate', durationMs: 200_000 };
    expect(await chosen(keepers)).toBe('albumkeep00');
    expect(albumRequests()).toHaveLength(2);
    vi.setSystemTime(Date.now() + ALBUM_CACHE_TTL_MS);
    await search();
    expect(albumRequests()).toHaveLength(4);
  });

  it('keeps the search results when the album lookup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    youtube.albumError = new Error('parser exploded');
    expect((await search()).map((c) => c.videoId)).toEqual(['unrelated00']);
  });

  it('lets a 429 reach the caller', async () => {
    youtube.albumError = new Error('Request failed with status code 429');
    await expect(search()).rejects.toThrow('429');
  });

  it('lets an abort reach the caller', async () => {
    const controller = new AbortController();
    const pacer: Pacer = {
      ...unpaced,
      run: async (fn) => {
        const result = await fn();
        if (youtube.requests.at(-1)?.startsWith('video:')) controller.abort();
        else if (controller.signal.aborted) throw controller.signal.reason;
        return result;
      },
    };
    await expect(searchYoutubeMusic(dusk, controller.signal, pacer)).rejects.toThrow('abort');
  });

  it('sends every album request through the pacer', async () => {
    let runs = 0;
    await searchYoutubeMusic(dusk, undefined, { ...unpaced, run: (fn) => ((runs += 1), fn()) });
    expect(runs).toBe(youtube.requests.length);
  });
});
