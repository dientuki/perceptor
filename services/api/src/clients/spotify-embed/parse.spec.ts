import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EMBED_TRACK_LIMIT,
  EmbedNotFoundError,
  EmbedShapeError,
  parseEmbedAlbum,
  parseEmbedPage,
  parseEmbedTrack,
  parseAlbumPage,
} from './parse';

// Article IX: the embed page is unofficial and Spotify can reshape it at any
// time. A lenient reader (optional chaining, defaults) would then "succeed"
// with zero entries, blank titles or a non-playlist entity, and the import
// would store an empty or garbage playlist with no error anywhere. These cases
// run on a trimmed saved real page and mutated copies of it, and each mutation
// must throw a typed error naming the field that went missing.

const FIXTURES = join(__dirname, 'testing', 'fixtures');
const REAL_PAGE = readFileSync(join(FIXTURES, 'playlist-embed.html'), 'utf8');
const NOT_FOUND_PAGE = readFileSync(
  join(FIXTURES, 'playlist-embed-not-found.html'),
  'utf8',
);
const BLOB =
  /(<script id="__NEXT_DATA__" type="application\/json">)([\s\S]*?)(<\/script>)/;
const ENTITY = 'props.pageProps.state.data.entity';

type Json = Record<string, unknown>;

function at(root: Json, ...keys: string[]): Json {
  return keys.reduce((node, key) => node[key] as Json, root);
}

function mutated(change: (data: Json) => void): string {
  const match = BLOB.exec(REAL_PAGE);
  if (!match) throw new Error('fixture has no __NEXT_DATA__ blob');
  const data = JSON.parse(match[2]) as Json;
  change(data);
  return REAL_PAGE.replace(
    BLOB,
    (_all, open: string, _body: string, close: string) =>
      `${open}${JSON.stringify(data)}${close}`,
  );
}

function entity(data: Json): Json {
  return at(data, 'props', 'pageProps', 'state', 'data', 'entity');
}

function tracks(data: Json): Json[] {
  return entity(data).trackList as Json[];
}

function shapeErrorOf(html: string): EmbedShapeError {
  try {
    parseEmbedPage(html);
  } catch (error) {
    expect(error).toBeInstanceOf(EmbedShapeError);
    return error as EmbedShapeError;
  }
  throw new Error('expected parseEmbedPage to throw');
}

// Spec 129, NFR-1 REQ-3 AC-3 AC-8
describe('parseEmbedPage', () => {
  it('reads the saved real page in order with every field', () => {
    expect(parseEmbedPage(REAL_PAGE)).toEqual({
      name: 'Today’s Top Hits',
      ownerName: 'Spotify',
      coverUrl:
        'https://i.scdn.co/image/ab67706f00000002e348e0feea8739b7d101c3d2',
      possiblyTruncated: false,
      entries: [
        {
          spotifyTrackId: '1o9mAOmNm3wT2NdyGV1Ard',
          title: 'Babydoll',
          artistLine: 'Jamie Miller',
          durationMs: 178822,
        },
        {
          spotifyTrackId: '3h5T5JypYU7huFiVYhv1dr',
          title: 'BbY WOW',
          artistLine: 'KAROL G,\u00a0Judeline,\u00a0rusowsky',
          durationMs: 225834,
        },
        {
          spotifyTrackId: '70cHKK8bHAfJrOGVnfRG9J',
          title: 'Nicole Kidman',
          artistLine: 'ADÉLA',
          durationMs: 181270,
        },
      ],
    });
  });

  it('keeps the artist line verbatim, including the no-break space Spotify joins artists with', () => {
    const line = parseEmbedPage(REAL_PAGE).entries[1].artistLine;
    expect(line.split(', ')).toHaveLength(1);
    expect(line.split(/,\s/u)).toEqual(['KAROL G', 'Judeline', 'rusowsky']);
  });

  it('marks exactly 100 entries as possibly truncated and 99 as not', () => {
    const grown = (count: number) =>
      mutated((data) => {
        const list = tracks(data);
        entity(data).trackList = Array.from({ length: count }, () => ({
          ...list[0],
        }));
      });
    expect(parseEmbedPage(grown(EMBED_TRACK_LIMIT)).possiblyTruncated).toBe(
      true,
    );
    expect(parseEmbedPage(grown(EMBED_TRACK_LIMIT - 1)).possiblyTruncated).toBe(
      false,
    );
  });

  it('keeps an entry with no duration, as null', () => {
    const html = mutated((data) => {
      delete tracks(data)[0].duration;
    });
    expect(parseEmbedPage(html).entries[0].durationMs).toBeNull();
  });

  it('reads a missing owner and cover as null rather than failing', () => {
    const html = mutated((data) => {
      entity(data).subtitle = '';
      delete entity(data).coverArt;
    });
    const playlist = parseEmbedPage(html);
    expect(playlist.ownerName).toBeNull();
    expect(playlist.coverUrl).toBeNull();
  });

  it('treats the real not-found page Spotify serves with HTTP 200 as not found', () => {
    expect(() => parseEmbedPage(NOT_FOUND_PAGE)).toThrow(EmbedNotFoundError);
  });

  it('treats an unplayable playlist entity as not found', () => {
    const html = mutated((data) => {
      entity(data).isPlayable = false;
    });
    expect(() => parseEmbedPage(html)).toThrow(EmbedNotFoundError);
  });

  it('names __NEXT_DATA__ when the blob is removed', () => {
    expect(shapeErrorOf(REAL_PAGE.replace(BLOB, '')).field).toBe(
      '__NEXT_DATA__',
    );
  });

  it('names __NEXT_DATA__ when the blob is not JSON', () => {
    const html = REAL_PAGE.replace(
      BLOB,
      (_all, open: string, _body: string, close: string) =>
        `${open}{not json${close}`,
    );
    expect(shapeErrorOf(html).field).toBe('__NEXT_DATA__');
  });

  it('names the entity path when the state moves', () => {
    const html = mutated((data) => {
      delete at(data, 'props', 'pageProps', 'state', 'data').entity;
    });
    expect(shapeErrorOf(html).field).toBe(ENTITY);
  });

  it.each([
    ['props', (data: Json) => delete data.props],
    ['props.pageProps', (data: Json) => delete at(data, 'props').pageProps],
    [
      'props.pageProps.state.data',
      (data: Json) => delete at(data, 'props', 'pageProps', 'state').data,
    ],
  ])('names %s when it is gone', (field, change) => {
    expect(shapeErrorOf(mutated(change)).field).toBe(field);
  });

  it('names pageProps.state when it is gone', () => {
    const html = mutated((data) => {
      delete at(data, 'props', 'pageProps').state;
    });
    expect(shapeErrorOf(html).field).toBe('props.pageProps.state');
  });

  it('refuses an entity that is not a playlist', () => {
    const html = mutated((data) => {
      entity(data).type = 'album';
    });
    expect(shapeErrorOf(html).field).toBe(`${ENTITY}.type`);
  });

  it('refuses a playlist with no name', () => {
    const html = mutated((data) => {
      delete entity(data).name;
    });
    expect(shapeErrorOf(html).field).toBe(`${ENTITY}.name`);
  });

  it('refuses a renamed trackList instead of reading zero entries', () => {
    const html = mutated((data) => {
      entity(data).tracks = entity(data).trackList;
      delete entity(data).trackList;
    });
    expect(shapeErrorOf(html).field).toBe(`${ENTITY}.trackList`);
  });

  it('refuses an entry without uri, naming its index', () => {
    const html = mutated((data) => {
      delete tracks(data)[1].uri;
    });
    expect(shapeErrorOf(html).field).toBe(`${ENTITY}.trackList[1].uri`);
  });

  it('refuses an entry whose uri is not a track id', () => {
    const html = mutated((data) => {
      tracks(data)[2].uri = 'spotify:episode:70cHKK8bHAfJrOGVnfRG9J';
    });
    expect(shapeErrorOf(html).field).toBe(`${ENTITY}.trackList[2].uri`);
  });

  it('refuses an entry without a title', () => {
    const html = mutated((data) => {
      tracks(data)[0].title = '  ';
    });
    expect(shapeErrorOf(html).field).toBe(`${ENTITY}.trackList[0].title`);
  });

  it('refuses an entry with an empty artist line', () => {
    const html = mutated((data) => {
      tracks(data)[1].subtitle = '';
    });
    expect(shapeErrorOf(html).field).toBe(`${ENTITY}.trackList[1].subtitle`);
  });

  it('refuses a trackList item that is not an object', () => {
    const html = mutated((data) => {
      (tracks(data) as unknown[])[0] = null;
    });
    expect(shapeErrorOf(html).field).toBe(`${ENTITY}.trackList[0]`);
  });
});

// Article IX: the album and track embed pages are as unofficial as the
// playlist one. A lenient reader would turn a reshaped page into an album with
// no tracks or a track with a blank artist, and the link import would search
// MusicBrainz for garbage and register the wrong album with no error anywhere.
// The saved pages are real ones; each mutation must name the field that went.

const NEON = readFileSync(
  join(FIXTURES, 'album-embed-neon-airlines.html'),
  'utf8',
);
const CIPHER = readFileSync(
  join(FIXTURES, 'album-embed-follow-the-cipher.html'),
  'utf8',
);
const TRACK = readFileSync(join(FIXTURES, 'track-embed.html'), 'utf8');

function mutate(page: string, change: (data: Json) => void): string {
  const match = BLOB.exec(page);
  if (!match) throw new Error('fixture has no __NEXT_DATA__ blob');
  const data = JSON.parse(match[2]) as Json;
  change(data);
  return page.replace(
    BLOB,
    (_all, open: string, _body: string, close: string) =>
      `${open}${JSON.stringify(data)}${close}`,
  );
}

function fieldOf(parse: (html: string) => unknown, html: string): string {
  try {
    parse(html);
  } catch (error) {
    expect(error).toBeInstanceOf(EmbedShapeError);
    return (error as EmbedShapeError).field;
  }
  throw new Error('expected a throw');
}

// Spec 129, REQ-15 NFR-1 NFR-2
describe('parseEmbedAlbum', () => {
  it('reads Neon Airlines with its artist line and eleven tracks', () => {
    const album = parseEmbedAlbum(NEON);
    expect(album.name).toBe('Neon Airlines');
    expect(album.artistLine).toBe('LukHash');
    expect(album.entries).toHaveLength(11);
    expect(album.entries[0]).toEqual({
      spotifyTrackId: '4VuRjav7wrH7Aq6bzYwirU',
      title: 'Showdown',
      artistLine: 'LukHash',
      durationMs: 156857,
    });
  });

  it('reads Follow the Cipher with eleven tracks', () => {
    const album = parseEmbedAlbum(CIPHER);
    expect(album.name).toBe('Follow the Cipher');
    expect(album.artistLine).toBe('Follow The Cipher');
    expect(album.entries).toHaveLength(11);
  });

  it('refuses a track entity read as an album', () => {
    expect(fieldOf(parseEmbedAlbum, TRACK)).toBe(`${ENTITY}.type`);
  });

  it('refuses an album with no artist line', () => {
    const html = mutate(NEON, (d) => {
      delete entity(d).subtitle;
    });
    expect(fieldOf(parseEmbedAlbum, html)).toBe(`${ENTITY}.subtitle`);
  });

  it('refuses an album with no name', () => {
    const html = mutate(NEON, (d) => {
      delete entity(d).name;
    });
    expect(fieldOf(parseEmbedAlbum, html)).toBe(`${ENTITY}.name`);
  });

  it('refuses an album whose trackList is gone instead of reading zero tracks', () => {
    const html = mutate(NEON, (d) => {
      delete entity(d).trackList;
    });
    expect(fieldOf(parseEmbedAlbum, html)).toBe(`${ENTITY}.trackList`);
  });

  it('refuses an empty trackList', () => {
    const html = mutate(NEON, (d) => {
      entity(d).trackList = [];
    });
    expect(fieldOf(parseEmbedAlbum, html)).toBe(`${ENTITY}.trackList`);
  });

  it('refuses a track entry without a uri, naming its index', () => {
    const html = mutate(NEON, (d) => {
      delete tracks(d)[3].uri;
    });
    expect(fieldOf(parseEmbedAlbum, html)).toBe(`${ENTITY}.trackList[3].uri`);
  });

  it('treats an unplayable album as not found', () => {
    const html = mutate(NEON, (d) => {
      entity(d).isPlayable = false;
    });
    expect(() => parseEmbedAlbum(html)).toThrow(EmbedNotFoundError);
  });
});

// Spec 129, REQ-16 NFR-1 NFR-2
describe('parseEmbedTrack', () => {
  it('reads the saved track page', () => {
    expect(parseEmbedTrack(TRACK)).toEqual({
      spotifyTrackId: '4uLU6hMCjMI75M1A2tKUQC',
      title: 'Never Gonna Give You Up',
      artistLine: 'Rick Astley',
      durationMs: 213573,
    });
  });

  it('joins several artists with a comma and a space', () => {
    const html = mutate(TRACK, (d) => {
      entity(d).artists = [{ name: 'A' }, { name: 'B' }];
    });
    expect(parseEmbedTrack(html).artistLine).toBe('A, B');
  });

  it('keeps a missing duration as null', () => {
    const html = mutate(TRACK, (d) => {
      delete entity(d).duration;
    });
    expect(parseEmbedTrack(html).durationMs).toBeNull();
  });

  it('refuses an album entity read as a track', () => {
    expect(fieldOf(parseEmbedTrack, NEON)).toBe(`${ENTITY}.type`);
  });

  it('refuses a track with no artists array', () => {
    const html = mutate(TRACK, (d) => {
      delete entity(d).artists;
    });
    expect(fieldOf(parseEmbedTrack, html)).toBe(`${ENTITY}.artists`);
  });

  it('refuses an empty artists array', () => {
    const html = mutate(TRACK, (d) => {
      entity(d).artists = [];
    });
    expect(fieldOf(parseEmbedTrack, html)).toBe(`${ENTITY}.artists`);
  });

  it('refuses an artist without a name, naming its index', () => {
    const html = mutate(TRACK, (d) => {
      entity(d).artists = [{ name: 'A' }, {}];
    });
    expect(fieldOf(parseEmbedTrack, html)).toBe(`${ENTITY}.artists[1].name`);
  });

  it('refuses a track with no title', () => {
    const html = mutate(TRACK, (d) => {
      delete entity(d).title;
    });
    expect(fieldOf(parseEmbedTrack, html)).toBe(`${ENTITY}.title`);
  });

  it('refuses a uri that is not a track id', () => {
    const html = mutate(TRACK, (d) => {
      entity(d).uri = 'spotify:episode:4uLU6hMCjMI75M1A2tKUQC';
    });
    expect(fieldOf(parseEmbedTrack, html)).toBe(`${ENTITY}.uri`);
  });
});

// Spec 142, REQ-11
describe('parseAlbumPage', () => {
  it('reads the release date and the artist id of the album page', () => {
    expect(
      parseAlbumPage(
        '<meta name="music:musician" content="https://open.spotify.com/artist/7wjvo55aw6958lhNBlodwt"/>' +
          '<meta name="music:release_date" content="2015-07-31"/>',
      ),
    ).toEqual({
      releaseDate: '2015-07-31',
      artistId: '7wjvo55aw6958lhNBlodwt',
    });
  });

  it('answers nulls when the page carries neither', () => {
    expect(parseAlbumPage('<html><head></head></html>')).toEqual({
      releaseDate: null,
      artistId: null,
    });
  });
});
