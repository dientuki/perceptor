import type { TorrentResult } from '@/clients/indexer/types';
import { MusicReleaseFormat } from './entities/music-release-format.enum';
import {
  isMusicCandidate,
  isPack,
  musicFormat,
  rankMusicResults,
} from './music-ranking';

// These tests exist because a wrong format or pack reading fails with no error anywhere: an MP3
// release ranked above a FLAC one, or a discography taken for a single album, is picked by the
// automatic torrent fallback and downloaded, converted and filed into a library that looks
// complete and is wrong. Every marker is matched on word boundaries, so the tables pin both the real
// release titles each tier must recognise and the near-misses (`Flacon`, `V01`, a `320` inside a
// catalog number) that must not be read as a marker.

const { LOSSLESS_HIRES, LOSSLESS, MP3_320, MP3_V0, LOSSY_OTHER, UNKNOWN } =
  MusicReleaseFormat;

describe('musicFormat', () => {
  it.each([
    [
      'Pink Floyd - The Dark Side Of The Moon (1973) [FLAC 24bit-96kHz]',
      LOSSLESS_HIRES,
    ],
    [
      'Daft Punk - Random Access Memories (2013) [24-bit/88.2kHz FLAC]',
      LOSSLESS_HIRES,
    ],
    [
      'Radiohead - OK Computer OKNOTOK 1997 2017 (2017) FLAC 24/96',
      LOSSLESS_HIRES,
    ],
    ['Miles Davis - Kind Of Blue (1959) [Hi-Res FLAC]', LOSSLESS_HIRES],
    ['Fleetwood Mac - Rumours (1977) [FLAC 24-192]', LOSSLESS_HIRES],
    ['Pink Floyd - The Dark Side Of The Moon (1973) [FLAC]', LOSSLESS],
    ['Soda Stereo - Cancion Animal (1990) [ALAC]', LOSSLESS],
    ['Charly Garcia - Clics Modernos (1983) APE', LOSSLESS],
    ['Kraftwerk - Computerwelt (1981) [WavPack]', LOSSLESS],
    ['Bjork - Homogenic (1997) WV', LOSSLESS],
    ['Massive Attack - Mezzanine (1998) [WAV]', LOSSLESS],
    ['Portishead - Dummy (1994) Lossless', LOSSLESS],
    ['Daft Punk - Discovery (2001) [MP3 320]', MP3_320],
    ['Gorillaz - Demon Days (2005) MP3 CBR 320', MP3_320],
    ['The Strokes - Is This It (2001) 320kbps', MP3_320],
    ['Arctic Monkeys - AM (2013) [MP3-320K]', MP3_320],
    ['Interpol - Turn On The Bright Lights (2002) [MP3 V0]', MP3_V0],
    ['Blur - Parklife (1994) VBR V0', MP3_V0],
    ['Oasis - Definitely Maybe (1994) [MP3 256]', LOSSY_OTHER],
    ['Pulp - Different Class (1995) 192kbps', LOSSY_OTHER],
    ['Muse - Absolution (2003) [AAC]', LOSSY_OTHER],
    ['Air - Moon Safari (1998) OGG', LOSSY_OTHER],
    ['Beck - Odelay (1996) Opus', LOSSY_OTHER],
    ['Weezer - Pinkerton (1996) MP3', LOSSY_OTHER],
    ['Pixies - Doolittle (1989)', UNKNOWN],
    ['Pixies - Doolittle (1989) [Remastered]', UNKNOWN],
  ])('reads %s as %s', (title, format) => {
    expect(musicFormat(title)).toBe(format);
  });

  it('takes the best tier when a release ships two formats', () => {
    expect(musicFormat('Beck - Sea Change (2002) [FLAC + MP3 320]')).toBe(
      LOSSLESS,
    );
  });

  it('does not read FLAC inside a longer word such as Flacon', () => {
    expect(musicFormat('Flacon - Les Flacons Perdus (2019) [MP3 V0]')).toBe(
      MP3_V0,
    );
    expect(musicFormat('Flacon - Les Flacons Perdus (2019)')).toBe(UNKNOWN);
  });

  it('does not read V0 inside V01', () => {
    expect(musicFormat('Various - Trance Nation V01 (2004)')).toBe(UNKNOWN);
  });

  it('does not read 320 inside a catalog number', () => {
    expect(musicFormat('Aphex Twin - Syro (2014) [WARPCD320]')).toBe(UNKNOWN);
    expect(musicFormat('Burial - Untrue (2007) [HDBCD3201]')).toBe(UNKNOWN);
  });

  it('does not read a hi-res sample rate as a lossy bitrate when no lossless codec is named', () => {
    expect(musicFormat('Miles Davis - Kind Of Blue (1959) [24-192]')).toBe(
      UNKNOWN,
    );
  });

  it('ignores a marker that is part of the artist or album name', () => {
    const names = { artist: 'Opus', album: 'Live Is Life' };
    expect(musicFormat('Opus - Live Is Life (1985) [FLAC]', names)).toBe(
      LOSSLESS,
    );
    expect(musicFormat('Opus - Live Is Life (1985)', names)).toBe(UNKNOWN);
  });

  it('reads a null title as UNKNOWN', () => {
    expect(musicFormat(null)).toBe(UNKNOWN);
  });
});

describe('isPack', () => {
  it.each([
    'Pink Floyd - Discography 1967-2014 [FLAC]',
    'Soda Stereo - Discografia Completa (MP3 320)',
    'Charly García - Discografía [FLAC]',
    'The Beatles - Anthology 1 2 3 [FLAC]',
    'Led Zeppelin - The Complete Studio Recordings [FLAC]',
    'Queen - Studio Collection [24bit FLAC]',
    'David Bowie - Five Years Box Set [FLAC]',
    'Radiohead - 9 Albums [MP3 320]',
    'Metallica - 1983 - 2016 [FLAC]',
  ])('flags %s as a pack', (title) => {
    expect(isPack(title)).toBe(true);
  });

  it.each([
    'Pink Floyd - The Dark Side Of The Moon (1973) [FLAC]',
    'Daft Punk - Random Access Memories (2013) [Album] [FLAC]',
    'Radiohead - OK Computer OKNOTOK 1997 2017 (2017) FLAC',
    'Burial - Untrue (2007) [HDBCD3201]',
  ])('does not flag the single album %s', (title) => {
    expect(isPack(title)).toBe(false);
  });

  it('does not flag an album whose own title carries a pack word or a year range', () => {
    expect(
      isPack('Madonna - The Immaculate Collection (1990) [FLAC]', {
        artist: 'Madonna',
        album: 'The Immaculate Collection',
      }),
    ).toBe(false);
    expect(
      isPack('The Rolling Stones - Rewind 1971-1984 [FLAC]', {
        artist: 'The Rolling Stones',
        album: 'Rewind 1971-1984',
      }),
    ).toBe(false);
  });

  it('still flags a pack word outside the album title', () => {
    expect(
      isPack('Madonna - Discography incl. The Immaculate Collection [FLAC]', {
        artist: 'Madonna',
        album: 'The Immaculate Collection',
      }),
    ).toBe(true);
  });
});

function row(
  title: string | null,
  seeders: number,
  leechers = 0,
  id = title ?? 'x',
): TorrentResult {
  return {
    id,
    infoHash: null,
    title,
    size: 1,
    seeders,
    leechers,
    items: [{ downloadUrl: 'magnet:?xt=urn:btih:x' }],
    infoUrl: [{ downloadUrl: null }],
  };
}

describe('isMusicCandidate', () => {
  const names = { artist: 'Pink Floyd', album: 'The Dark Side of the Moon' };

  it('accepts a seeded release naming both the artist and the album', () => {
    expect(
      isMusicCandidate(
        row('Pink Floyd - The Dark Side Of The Moon (1973) [FLAC]', 5),
        names,
      ),
    ).toBe(true);
  });

  it('rejects an artist-only title', () => {
    expect(
      isMusicCandidate(
        row('Pink Floyd - Discography 1967-2014 [FLAC]', 50),
        names,
      ),
    ).toBe(false);
  });

  it('rejects a release with no seeder', () => {
    expect(
      isMusicCandidate(
        row('Pink Floyd - The Dark Side Of The Moon [FLAC]', 0, 9),
        names,
      ),
    ).toBe(false);
  });

  it('rejects an album name embedded in a longer word', () => {
    expect(
      isMusicCandidate(
        row('Pink Floyd - Wish You Were Here (1975) [FLAC]', 5),
        {
          artist: 'Pink Floyd',
          album: 'Here',
        },
      ),
    ).toBe(true);
    expect(
      isMusicCandidate(
        row('Pink Floyd - Wish You Were Here (1975) [FLAC]', 5),
        {
          artist: 'Pink Floyd',
          album: 'Her',
        },
      ),
    ).toBe(false);
  });

  it('matches across accents, case and an ampersand', () => {
    expect(
      isMusicCandidate(
        row('SIMON AND GARFUNKEL - Bridge Over Troubled Water [FLAC]', 3),
        {
          artist: 'Simon & Garfunkel',
          album: 'Bridge over Troubled Water',
        },
      ),
    ).toBe(true);
    expect(
      isMusicCandidate(row('Charly Garcia - Clics Modernos (1983) [FLAC]', 3), {
        artist: 'Charly García',
        album: 'Clics modernos',
      }),
    ).toBe(true);
  });
});

// The artist-only rule (spec 132) exists because the artist search has no album to require: keeping
// 131's rule hides every discography, and dropping the artist check marks every row a candidate.
// Both look like a working search.
describe('isMusicCandidate with no album', () => {
  const artistOnly = { artist: 'Pink Floyd', album: null };

  it('accepts a seeded discography naming the artist', () => {
    expect(
      isMusicCandidate(
        row('Pink Floyd - Discography 1967-2014 [FLAC]', 50),
        artistOnly,
      ),
    ).toBe(true);
  });

  it('accepts a single album of the artist too', () => {
    expect(
      isMusicCandidate(
        row('Pink Floyd - The Dark Side Of The Moon (1973) [FLAC]', 5),
        artistOnly,
      ),
    ).toBe(true);
  });

  it('rejects a release of another artist', () => {
    expect(
      isMusicCandidate(row('Radiohead - Discography [FLAC]', 50), artistOnly),
    ).toBe(false);
  });

  it('rejects the artist name embedded in a longer word', () => {
    expect(
      isMusicCandidate(
        row('Pink Floydian Slip - Tribute [FLAC]', 50),
        artistOnly,
      ),
    ).toBe(false);
  });

  it('rejects a discography with no seeder', () => {
    expect(
      isMusicCandidate(
        row('Pink Floyd - Discography [FLAC]', 0, 12),
        artistOnly,
      ),
    ).toBe(false);
  });
});

describe('isPack with no album', () => {
  it('flags a discography on the artist alone', () => {
    expect(
      isPack('Pink Floyd - Discography 1967-2014 [FLAC]', {
        artist: 'Pink Floyd',
        album: null,
      }),
    ).toBe(true);
  });

  it('still ignores a pack word that is part of the artist name', () => {
    expect(
      isPack('The Complete - Stranger (2001) [FLAC]', {
        artist: 'The Complete',
        album: null,
      }),
    ).toBe(false);
  });
});

describe('rankMusicResults', () => {
  const names = { artist: 'Pink Floyd', album: 'The Dark Side of the Moon' };

  it('orders by format, then seeders, then leechers, and numbers only the candidates', () => {
    const ranked = rankMusicResults(
      [
        row('Pink Floyd - The Dark Side Of The Moon [MP3 320]', 400, 0, 'mp3'),
        row('Pink Floyd - The Dark Side Of The Moon [FLAC]', 10, 1, 'flac-a'),
        row('Pink Floyd - The Dark Side Of The Moon [FLAC]', 10, 5, 'flac-b'),
        row('Pink Floyd - Discography 1967-2014 [FLAC 24bit]', 80, 0, 'disco'),
        row(
          'Pink Floyd - The Dark Side Of The Moon [24bit FLAC]',
          0,
          3,
          'dead',
        ),
        row('Pink Floyd - The Dark Side Of The Moon (1973)', 900, 0, 'unknown'),
      ],
      names,
    );

    expect(ranked.map((r) => r.id)).toEqual([
      'disco',
      'dead',
      'flac-b',
      'flac-a',
      'mp3',
      'unknown',
    ]);
    expect(
      ranked.map((r) => [r.id, r.format, r.pack, r.candidate, r.candidateRank]),
    ).toEqual([
      ['disco', LOSSLESS_HIRES, true, false, null],
      ['dead', LOSSLESS_HIRES, false, false, null],
      ['flac-b', LOSSLESS, false, true, 1],
      ['flac-a', LOSSLESS, false, true, 2],
      ['mp3', MP3_320, false, true, 3],
      ['unknown', UNKNOWN, false, true, 4],
    ]);
  });

  it('keeps a pack that names the album as a candidate, flagged', () => {
    const [only] = rankMusicResults(
      [
        row(
          'Pink Floyd - The Dark Side Of The Moon + Wish You Were Here (2 Albums) [FLAC]',
          4,
        ),
      ],
      names,
    );
    expect(only).toMatchObject({
      pack: true,
      candidate: true,
      candidateRank: 1,
    });
  });

  it('ranks a discography as a candidate in the artist search, flagged and not penalized', () => {
    const ranked = rankMusicResults(
      [
        row('Pink Floyd - The Wall (1979) [MP3 320]', 300, 0, 'wall'),
        row('Pink Floyd - Discography 1967-2014 [FLAC]', 20, 0, 'disco'),
        row('Radiohead - Discography [FLAC]', 900, 0, 'other'),
      ],
      { artist: 'Pink Floyd', album: null },
    );
    expect(
      ranked.map((r) => [r.id, r.pack, r.candidate, r.candidateRank]),
    ).toEqual([
      ['other', true, false, null],
      ['disco', true, true, 1],
      ['wall', false, true, 2],
    ]);
  });

  it('carries every input row through, untitled ones included', () => {
    const ranked = rankMusicResults([row(null, 3, 0, 'nameless')], names);
    expect(ranked).toEqual([
      expect.objectContaining({
        id: 'nameless',
        format: UNKNOWN,
        pack: false,
        candidate: false,
        candidateRank: null,
      }),
    ]);
  });
});
