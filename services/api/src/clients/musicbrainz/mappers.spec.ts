import {
  mapArtist,
  mapEdition,
  mapReleaseDetail,
  mapUrlRelations,
  parseCatalogUrl,
} from './mappers';
import { MbRawArtist, MbRawMedium, MbRawRelease, MbRawTrack } from './types';
import { pickEdition } from '@/music/edition';
import { catalogAlbumFromMusicBrainz } from '@/music/catalog/from-musicbrainz';
import { creditedArtistData } from '@/music/rows';
import { parseCreditedArtists } from '@/music/track-artists';

function tracks(count: number, prefix: string): MbRawTrack[] {
  return Array.from({ length: count }, (_, i) => ({
    position: i + 1,
    title: `${prefix} ${i + 1}`,
    length: 200000,
    recording: { id: `${prefix}-rec-${i + 1}` },
  })) as MbRawTrack[];
}

function medium(
  position: number,
  format: string,
  count: number,
  prefix: string,
): MbRawMedium {
  return {
    position,
    format,
    'track-count': count,
    tracks: tracks(count, prefix),
  };
}

const CD_PLUS_DVD: MbRawRelease = {
  id: '0b516e82-f10a-456f-86d1-42ae0bde0b37',
  title: 'Follow the Cipher',
  status: 'Official',
  date: '2018-05-11',
  media: [medium(1, 'CD', 11, 'cd'), medium(2, 'DVD-Video', 16, 'video')],
};

const CD_ONLY: MbRawRelease = {
  id: '75838a0c-eb6d-456a-9d09-cb60139fcbaf',
  title: 'Follow the Cipher',
  status: 'Official',
  date: '2018-05-11',
  media: [medium(1, 'CD', 11, 'cd')],
};

const DVD_AUDIO: MbRawRelease = {
  id: '11111111-0000-0000-0000-000000000000',
  title: 'Surround Mix',
  status: 'Official',
  date: '2004-01-01',
  media: [medium(1, 'CD', 10, 'cd'), medium(2, 'DVD-Audio', 10, 'dvda')],
};

// This suite exists because a release's video media (the DVD-Video of a
// CD+DVD edition: music videos, vlogs, interviews) used to count toward the
// edition's track count and turn into MusicTrack rows that YouTube
// acquisition then tried to download, with no error anywhere (Spec 125, REQ-8
// AC-8). Edition selection and the tracklist must ignore video media, while
// audio formats that merely sound like video (DVD-Audio) must still count.

describe('video media are ignored by editions', () => {
  it('does not count a DVD-Video medium toward the track count', () => {
    expect(mapEdition(CD_PLUS_DVD).trackCount).toBe(11);
  });

  it('lists no track from a DVD-Video medium', () => {
    const detail = mapReleaseDetail(CD_PLUS_DVD);
    expect(detail.tracks).toHaveLength(11);
    expect(detail.tracks.every((t) => t.discNumber === 1)).toBe(true);
  });

  it('keeps listing every medium in the informational format label', () => {
    expect(mapEdition(CD_PLUS_DVD).format).toBe('CD + DVD-Video');
  });

  it('counts a CD-only release as before', () => {
    expect(mapEdition(CD_ONLY).trackCount).toBe(11);
    expect(mapReleaseDetail(CD_ONLY).tracks).toHaveLength(11);
  });

  it('still counts a DVD-Audio medium and keeps its disc position', () => {
    expect(mapEdition(DVD_AUDIO).trackCount).toBe(20);
    const detail = mapReleaseDetail(DVD_AUDIO);
    expect(detail.tracks).toHaveLength(20);
    expect(detail.tracks.some((t) => t.discNumber === 2)).toBe(true);
  });

  it('keeps the MusicBrainz position of an audio medium after a video one', () => {
    const release: MbRawRelease = {
      ...CD_ONLY,
      media: [medium(1, 'DVD', 5, 'v'), medium(2, 'CD', 3, 'cd')],
    };
    expect(mapReleaseDetail(release).tracks.map((t) => t.discNumber)).toEqual([
      2, 2, 2,
    ]);
  });

  it('treats any format containing Video as video', () => {
    const release: MbRawRelease = {
      ...CD_ONLY,
      media: [medium(1, 'Enhanced Video CD', 4, 'v')],
    };
    expect(mapEdition(release).trackCount).toBe(0);
    expect(mapReleaseDetail(release).tracks).toHaveLength(0);
  });

  it('picks an edition whose listed tracks are all audio', () => {
    const picked = pickEdition([CD_PLUS_DVD, CD_ONLY].map(mapEdition));
    const raw = [CD_PLUS_DVD, CD_ONLY].find((r) => r.id === picked?.mbid)!;
    expect(picked?.trackCount).toBe(11);
    expect(mapReleaseDetail(raw).tracks).toHaveLength(11);
  });
});

// This suite exists because the recording disambiguation is the only place
// MusicBrainz says a track is a live recording when its title does not; if the
// mapper drops it again, `music` rejects every correct "(Live at …)" candidate
// and the track reads no_match with no error anywhere (Spec 139, REQ-5).

describe('recording disambiguation', () => {
  function release(disambiguation?: string): MbRawRelease {
    return {
      ...CD_ONLY,
      media: [
        {
          position: 1,
          format: 'CD',
          'track-count': 1,
          tracks: [
            {
              position: 1,
              title: 'Perfect Strangers',
              length: 300000,
              recording: {
                id: 'rec-1',
                title: 'Perfect Strangers',
                disambiguation,
              },
            },
          ],
        },
      ],
    };
  }

  it('carries the recording disambiguation onto the track', () => {
    const live =
      'live, 1995-01-31: Ronnie Scott’s Jazz Club, London, England, UK';
    expect(
      mapReleaseDetail(release(live)).tracks[0].recordingDisambiguation,
    ).toBe(live);
  });

  it('maps an empty disambiguation to null', () => {
    expect(
      mapReleaseDetail(release('')).tracks[0].recordingDisambiguation,
    ).toBeNull();
  });

  it('maps an absent disambiguation to null', () => {
    expect(
      mapReleaseDetail(release()).tracks[0].recordingDisambiguation,
    ).toBeNull();
  });
});

// Spec 140, REQ-11: a URL form read wrongly links nothing (or another record),
// and the artist's newer albums never arrive, with no error anywhere.
describe('parseCatalogUrl', () => {
  it.each([
    ['https://www.discogs.com/artist/3840', 'DISCOGS', 'artist', '3840'],
    [
      'https://www.discogs.com/artist/3840-Radiohead',
      'DISCOGS',
      'artist',
      '3840',
    ],
    [
      'https://www.discogs.com/es/artist/3840-Radiohead',
      'DISCOGS',
      'artist',
      '3840',
    ],
    [
      'https://www.discogs.com/master/21491',
      'DISCOGS',
      'album',
      'master:21491',
    ],
    [
      'https://discogs.com/release/249504-Title',
      'DISCOGS',
      'album',
      'release:249504',
    ],
    [
      'https://music.apple.com/us/artist/radiohead/657515',
      'ITUNES',
      'artist',
      '657515',
    ],
    ['https://music.apple.com/gb/artist/657515', 'ITUNES', 'artist', '657515'],
    [
      'https://music.apple.com/us/album/ok-computer/1097861387?uo=4',
      'ITUNES',
      'album',
      '1097861387',
    ],
    [
      'https://itunes.apple.com/us/artist/id657515',
      'ITUNES',
      'artist',
      '657515',
    ],
    [
      'https://itunes.apple.com/jp/album/ok-computer/id1097861387',
      'ITUNES',
      'album',
      '1097861387',
    ],
  ])('reads %s', (url, source, kind, id) => {
    expect(parseCatalogUrl(url)).toEqual({ source, kind, id });
  });

  it.each([
    'https://www.discogs.com/label/2294-Parlophone',
    'https://music.apple.com/us/music-video/x/123',
    'https://example.com/artist/3840',
    'https://evildiscogs.com/artist/3840',
    'not a url',
  ])('ignores %s', (url) => {
    expect(parseCatalogUrl(url)).toBeNull();
  });

  it('keeps only the relations of the asked kind, once each', () => {
    const relations = [
      'https://www.discogs.com/artist/3840',
      'https://www.discogs.com/artist/3840-Radiohead',
      'https://www.discogs.com/master/21491',
      'https://radiohead.com/',
    ].map((resource) => ({ url: { resource } }));

    expect(mapUrlRelations({ relations }, 'artist')).toEqual([
      { source: 'DISCOGS', kind: 'artist', id: '3840' },
    ]);
  });
});

describe('mapArtist name', () => {
  const base = {
    id: 'a',
    name: 'アンティック-珈琲店-',
    'sort-name': 'An Cafe',
    type: 'Group',
  };

  it('keeps a Latin name, accents included', () => {
    expect(
      mapArtist({ ...base, name: 'Árbol', 'sort-name': 'Arbol' }).name,
    ).toBe('Árbol');
  });

  it('prefers the primary English alias for a non-Latin name', () => {
    const aliases = [{ name: 'Antic Cafe', locale: 'en', primary: true }];
    expect(mapArtist({ ...base, aliases }).name).toBe('Antic Cafe');
  });

  it('falls back to the sort name', () => {
    expect(mapArtist(base).name).toBe('An Cafe');
  });

  it('reorders the sort name of a person', () => {
    const raw = {
      ...base,
      name: '宇多田ヒカル',
      'sort-name': 'Utada, Hikaru',
      type: 'Person',
    };
    expect(mapArtist(raw).name).toBe('Hikaru Utada');
  });
});

// Spec 154, REQ-2 REQ-10
describe('compilation and track artists', () => {
  it('lists one artist per credit entry, named as credited', () => {
    const [track] = mapReleaseDetail({
      ...CD_ONLY,
      media: [
        {
          position: 1,
          format: 'CD',
          'track-count': 1,
          tracks: [
            {
              position: 1,
              title: 'Lips Like Sugar',
              recording: { id: 'r1', title: 'Lips Like Sugar' },
              'artist-credit': [
                {
                  name: 'Seal',
                  joinphrase: ', ',
                  artist: { id: 'a1', name: 'Seal' },
                },
                {
                  name: 'Mikey Dread',
                  artist: { id: 'a2', name: 'Michael Campbell' },
                },
              ],
            },
          ],
        },
      ],
    }).tracks;

    expect(track.artists).toEqual([
      {
        name: 'Seal',
        mainName: 'Seal',
        mbid: 'a1',
        source: 'MUSICBRAINZ',
        sourceId: 'a1',
      },
      {
        name: 'Mikey Dread',
        mainName: 'Michael Campbell',
        mbid: 'a2',
        source: 'MUSICBRAINZ',
        sourceId: 'a2',
      },
    ]);
  });

  it.each([
    ['89ad4ac3-39f7-470e-963a-56509c546377', true],
    ['a74b1b7f-71a5-4011-9441-d0b5e4122711', false],
  ])(
    'derives the flag from the release group artist %s',
    (artistMbid, expected) => {
      const album = catalogAlbumFromMusicBrainz(
        {
          mbid: 'g',
          title: 'x',
          primaryType: 'Album',
          secondaryTypes: ['Compilation'],
          firstReleaseDate: null,
          year: null,
          artistMbid,
          artistName: 'x',
          genres: [],
        },
        { editionMbid: 'e', barcode: null, tracks: [] },
      );

      expect(album.compilation).toBe(expected);
    },
  );
});

// This block exists because the main name crosses the mapper, the stored JSON and the parser: lost
// at any of them, a guest keeps two spellings in the library with no error anywhere (Spec 180).
describe('track credit main name', () => {
  it('keeps the printed and the main name from the release to the parsed credit', () => {
    const [track] = mapReleaseDetail({
      id: 'r1',
      title: 'Album',
      media: [
        {
          position: 1,
          tracks: [
            {
              position: 1,
              title: 'Boss La Rosh',
              recording: { id: 'rec1' },
              'artist-credit': [
                { name: 'BLiSS', artist: { id: 'mb-bliss', name: 'Bliss' } },
              ],
            },
          ],
        },
      ],
    } as never).tracks;

    const [parsed] = parseCreditedArtists(creditedArtistData(track.artists));

    expect(parsed).toMatchObject({ name: 'BLiSS', mainName: 'Bliss' });
  });
});

// Spec 179, REQ-1 REQ-2: a guest named by the wrong rule is written to the file in Japanese, or as
// "Yamane, Michiru", with no error anywhere.
describe('Latin main name of a credited artist', () => {
  function parsedCredit(artist: MbRawArtist) {
    const [track] = mapReleaseDetail({
      ...CD_ONLY,
      media: [
        {
          position: 1,
          format: 'CD',
          'track-count': 1,
          tracks: [
            {
              position: 1,
              title: 'Track',
              recording: { id: 'rec1', title: 'Track' },
              'artist-credit': [{ name: artist.name, artist }],
            },
          ],
        },
      ],
    }).tracks;
    return parseCreditedArtists(creditedArtistData(track.artists))[0];
  }

  it.each<[string, string, string | undefined, string | undefined, string]>([
    ['a person', '山根ミチル', 'Yamane, Michiru', 'Person', 'Michiru Yamane'],
    [
      'a group ending in ", The"',
      'シートベルツ',
      'Seatbelts, The',
      'Group',
      'The Seatbelts',
    ],
    ['any other group', 'アンティック-珈琲店-', 'An Cafe', 'Group', 'An Cafe'],
    [
      'a Japanese sort name',
      '山根ミチル',
      'やまね みちる',
      'Person',
      '山根ミチル',
    ],
    ['no sort name', '山根ミチル', undefined, 'Person', '山根ミチル'],
    ['no type', '山根ミチル', 'Yamane, Michiru', undefined, 'Yamane, Michiru'],
    ['a Latin name', 'Bliss', 'Bliss, The', 'Person', 'Bliss'],
  ])('names %s', (_case, name, sortName, type, mainName) => {
    expect(
      parsedCredit({ id: 'a', name, 'sort-name': sortName, type }),
    ).toMatchObject({ name, mainName });
  });

  it('gives a registered group the same article order', () => {
    expect(
      mapArtist({
        id: 'a',
        name: 'シートベルツ',
        'sort-name': 'Seatbelts, The',
        type: 'Group',
      }).name,
    ).toBe('The Seatbelts');
  });
});
