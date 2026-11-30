import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EMBED_TRACK_LIMIT,
  EmbedNotFoundError,
  EmbedShapeError,
  parseEmbedPage,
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
