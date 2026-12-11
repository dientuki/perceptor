// Defends against a track reading no_match although YouTube Music returned the right song: a cap on
// the results handed to the scorer hides any song ranked below it, with no error anywhere. The album
// fallback that finds songs the song search never returns can fail the other way: another artist's
// record, or another edition of this one, downloads the wrong audio with every status green; running
// it when the search already matched, or re-reading the album per track, adds requests that get the
// IP blocked; and a swallowed bot check keeps the queue hitting YouTube. The album-qualified search
// adds the same risks: run when something already passed, it spends requests; adding a failing result
// changes what a no_match offers the user; and an error swallowed or thrown wrongly there either
// keeps hitting a blocking YouTube or loses the candidates already found.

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

type Row = [string, string, number, string?, ('song' | 'video')?];
type Release = { id: string; title: string; author?: string; artist: string; tracks: Row[] };

const youtube = vi.hoisted(() => ({
  songs: [] as unknown[],
  releases: [] as unknown[],
  requests: [] as string[],
  albumError: null as Error | null,
  override: null as null | ((request: string) => unknown[] | undefined),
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
          const contents =
            youtube.override?.(`${type}:${query}`) ??
            (type === 'song' ? youtube.songs : type === 'album' ? albumItems : []);
          return { contents: [{ type: 'MusicShelf', contents }] };
        },
        getAlbum: async (id: string) => {
          youtube.requests.push(`getAlbum:${id}`);
          const release = (youtube.releases as Release[]).find((r) => r.id === id)!;
          return {
            header: { title: release.title, strapline_text_one: release.artist },
            contents: release.tracks.map(([videoId, title, seconds, performer, rowType = 'song']) => ({
              artists: performer ? [{ name: performer }] : undefined,
              id: videoId,
              item_type: rowType,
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

  it('finds a compilation listed without its year range and takes only its song rows', async () => {
    const earth: TrackQuery = {
      artistName: 'UB40',
      trackTitle: 'The Earth Dies Screaming',
      albumTitle: 'The Very Best of UB40: 1980-2000',
      durationMs: 278_307,
    };
    youtube.releases = [
      {
        id: 'MPREb_rHkYd83bn17',
        title: 'The Very Best Of UB40',
        author: 'UB40',
        artist: 'UB40',
        tracks: [
          ['OiE1Ir0Gnxc', 'Sing Our Own Song', 248, undefined, 'video'],
          ['earthsong00', 'The Earth Dies Screaming', 279, undefined, 'song'],
        ],
      },
    ];
    expect(await chosen(earth)).toBe('earthsong00');
    expect(albumRequests()).toEqual(['album:UB40 The Very Best of UB40', 'getAlbum:MPREb_rHkYd83bn17']);
    const sing = { ...earth, trackTitle: 'Sing Our Own Song', durationMs: 247_400 };
    expect((await search(sing)).map((c) => c.videoId)).toEqual(['unrelated00']);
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

  const lips: TrackQuery = {
    artistName: 'Seal',
    trackTitle: 'Lips Like Sugar',
    albumTitle: '50 First Dates (Love Songs from the Original Motion Picture)',
    durationMs: 301_346,
    compilation: true,
  };
  const variousArtists: Release = {
    id: 'MPREb_fHuk16ibrVt',
    title: '50 First Dates (Love Songs from the Original Motion Picture)',
    artist: 'Various Artists',
    tracks: [
      ['lipssugar00', 'Lips Like Sugar (feat. Mikey Dread)', 302, 'Seal'],
      ['nobodyrow00', 'Drive', 267],
    ],
  };

  it("finds a compilation track on the Various Artists record, searched by the album title alone", async () => {
    youtube.releases = [variousArtists];
    expect(await chosen(lips)).toBe('lipssugar00');
    expect(albumRequests()).toEqual([
      'album:50 First Dates (Love Songs from the Original Motion Picture)',
      'getAlbum:MPREb_fHuk16ibrVt',
    ]);
  });

  it('ignores a record one artist put out under the same title as the compilation', async () => {
    youtube.releases = [{ ...variousArtists, artist: 'Seal' }];
    expect((await search(lips)).map((c) => c.videoId)).toEqual(['unrelated00']);
  });

  it("never credits a compilation row with no artist of its own to this track's artist", async () => {
    youtube.releases = [variousArtists];
    const drive = { ...lips, trackTitle: 'Drive', durationMs: 267_000 };
    expect((await search(drive)).map((c) => c.videoId)).toEqual(['unrelated00']);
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

const kalinka: TrackQuery = {
  artistName: 'Vomitron',
  trackTitle: 'Kalinka',
  albumTitle: 'No NES for the Wicked: Original Soundtrack',
  durationMs: 150_000,
};

const bandVideo = (id: string, title: string, seconds: number, channelId = 'vomitron') => ({
  id,
  item_type: 'video',
  title,
  duration: { seconds },
  authors: [{ name: 'Vomitron', channel_id: channelId }],
});

const QUALIFIED = 'Vomitron Kalinka No NES for the Wicked';

describe('searchYoutubeMusic: album-qualified search', () => {
  const search = (track: TrackQuery = kalinka, signal?: AbortSignal, pacer: Pacer = unpaced) =>
    searchYoutubeMusic(track, signal, pacer);
  const ids = async (track: TrackQuery = kalinka) => (await search(track)).map((c) => c.videoId);
  const searches = () => youtube.requests.filter((r) => r.startsWith('song:') || r.startsWith('video:'));
  const qualified = (answers: { song?: () => unknown[]; video?: () => unknown[] }) => {
    youtube.override = (request) => {
      if (request === `song:${QUALIFIED}`) return answers.song?.() ?? [];
      if (request === `video:${QUALIFIED}`) return answers.video?.() ?? [];
      return undefined;
    };
  };
  const fail = (message: string) => () => {
    throw new Error(message);
  };

  beforeEach(() => {
    clearAlbumCache();
    youtube.songs = [{ ...song('unrelated00', 'Another Theme', 150), artists: [{ name: 'Vomitron', channel_id: 'vomitron' }] }];
    youtube.releases = [];
    youtube.requests = [];
    youtube.albumError = null;
    qualified({ video: () => [bandVideo('kalinka0000', 'Kalinka', 150)] });
  });

  afterEach(() => {
    youtube.override = null;
    vi.restoreAllMocks();
  });

  it('adds the passing video found with the album, after the earlier candidates', async () => {
    const found = await search();
    expect(found.map((c) => c.videoId)).toEqual(['unrelated00', 'kalinka0000']);
    expect(found[1].kind).toBe('VIDEO');
    expect(searches().slice(2)).toEqual([`song:${QUALIFIED}`, `video:${QUALIFIED}`]);
    expect(youtube.requests.map((r) => r.split(':')[0])).toEqual(['song', 'video', 'album', 'song', 'video']);
  });

  it('reads a video as official from the channel of either song search', async () => {
    qualified({
      song: () => [{ ...song('othersong00', 'Another Theme', 150), artists: [{ name: 'Vomitron', channel_id: 'second' }] }],
      video: () => [bandVideo('kalinka0000', 'Kalinka', 150, 'second')],
    });
    const found = await search();
    expect(found.map((c) => [c.videoId, c.kind])).toEqual([['unrelated00', 'SONG'], ['kalinka0000', 'VIDEO']]);
  });

  it('adds no failing result and no duplicate', async () => {
    qualified({
      song: () => [song('othersong00', 'Another Theme', 150)],
      video: () => [bandVideo('toolong0000', 'Kalinka', 300), bandVideo('unrelated00', 'Another Theme', 150)],
    });
    expect(await ids()).toEqual(['unrelated00']);
    expect(searches()).toHaveLength(4);
  });

  it('is not made when the first searches already matched', async () => {
    youtube.songs = [{ ...song('kalinka0000', 'Kalinka', 150), artists: [{ name: 'Vomitron' }] }];
    await search();
    expect(searches()).toHaveLength(2);
  });

  it('is not made when the album fallback already matched', async () => {
    youtube.releases = [
      { id: 'MPREb_nes', title: 'No NES for the Wicked', artist: 'Vomitron', tracks: [['albumkalin0', 'Kalinka', 150]] },
    ];
    expect(await ids()).toEqual(['unrelated00', 'albumkalin0']);
    expect(searches()).toHaveLength(2);
  });

  it('is skipped with no album, and for a single named after its song', async () => {
    for (const albumTitle of ['', 'Kalinka', 'Kalinka (Single)']) {
      youtube.requests = [];
      await search({ ...kalinka, albumTitle });
      expect(searches(), albumTitle).toHaveLength(2);
    }
  });

  it('sends each of its requests through the pacer', async () => {
    let runs = 0;
    await search(kalinka, undefined, { ...unpaced, run: (fn) => ((runs += 1), fn()) });
    expect(runs).toBe(youtube.requests.length);
  });

  it('lets a 429 reach the caller, from the song or the video search', async () => {
    for (const answers of [{ song: fail('Request failed with status code 429') }, { video: fail('Request failed with status code 429') }]) {
      qualified(answers);
      await expect(search()).rejects.toThrow('429');
    }
  });

  it('lets an abort reach the caller', async () => {
    const controller = new AbortController();
    qualified({
      song: () => {
        controller.abort();
        throw controller.signal.reason;
      },
    });
    await expect(search(kalinka, controller.signal)).rejects.toThrow('abort');
  });

  it('keeps the earlier candidates on any other error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    qualified({ video: fail('parser exploded') });
    expect(await ids()).toEqual(['unrelated00']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('parser exploded'));
  });

  it('still runs when the album fallback failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    youtube.albumError = new Error('parser exploded');
    expect(await ids()).toEqual(['unrelated00', 'kalinka0000']);
  });
});

// Spec 139, REQ-16 NFR-9
describe('searchYoutubeMusic: track artist first', () => {
  const starship: TrackQuery = {
    artistName: 'Starship',
    trackArtistName: 'Jefferson Starship',
    trackTitle: 'Find Your Way Back',
    albumTitle: 'Nuclear Furniture',
    durationMs: 255_000,
  };
  const jefferson = {
    id: 'Ax0lwua4bqw',
    item_type: 'song',
    title: 'Find Your Way Back',
    duration: { seconds: 256 },
    artists: [{ name: 'Jefferson Starship', channel_id: 'js' }],
  };
  const search = (track: TrackQuery = starship) => searchYoutubeMusic(track, undefined, unpaced);
  const searches = () => youtube.requests.filter((r) => r.startsWith('song:') || r.startsWith('video:'));
  const OWN = 'Jefferson Starship Find Your Way Back';
  const ALBUM = 'Starship Find Your Way Back';

  beforeEach(() => {
    clearAlbumCache();
    youtube.songs = [];
    youtube.releases = [];
    youtube.requests = [];
    youtube.albumError = null;
    youtube.override = null;
  });

  afterEach(() => {
    youtube.override = null;
    vi.restoreAllMocks();
  });

  it('asks with the track artist first and stops when it matches', async () => {
    youtube.override = (request) => (request === `song:${OWN}` ? [jefferson] : undefined);
    expect((await search()).map((c) => c.videoId)).toEqual(['Ax0lwua4bqw']);
    expect(searches()).toEqual([`song:${OWN}`, `video:${OWN}`]);
  });

  it('asks the album artist pair once, only when nothing passed', async () => {
    await search();
    expect(searches().slice(0, 4)).toEqual([`song:${OWN}`, `video:${OWN}`, `song:${ALBUM}`, `video:${ALBUM}`]);
    expect(searches().filter((r) => r === `song:${ALBUM}`)).toHaveLength(1);
  });

  it('adds no request when the artists are equal or the track artist is absent', async () => {
    for (const track of [
      { ...starship, artistName: 'The Black Eyed Peas', trackArtistName: 'Black Eyed Peas' },
      { ...starship, trackArtistName: null },
      { ...starship, trackArtistName: '' },
    ]) {
      youtube.requests = [];
      await search(track);
      expect(searches().slice(0, 2)).toHaveLength(2);
      expect(searches().filter((r) => r.startsWith('song:') && !r.includes('Nuclear'))).toHaveLength(1);
    }
  });

  it('still looks the album up under the album artist', async () => {
    await search();
    expect(youtube.requests).toContain('album:Starship Nuclear Furniture');
  });

  it('lets a bot check in the second pair reach the caller', async () => {
    youtube.override = (request) => {
      if (request === `song:${ALBUM}`) throw new Error('Request failed with status code 429');
      return undefined;
    };
    await expect(search()).rejects.toThrow('429');
  });

  it('keeps the first pair candidates on any other error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    youtube.override = (request) => {
      if (request === `song:${OWN}`) return [{ ...jefferson, id: 'wrongsong00', title: 'Another Theme' }];
      if (request === `song:${ALBUM}`) throw new Error('parser exploded');
      return undefined;
    };
    expect((await search()).map((c) => c.videoId)).toEqual(['wrongsong00']);
  });
});
