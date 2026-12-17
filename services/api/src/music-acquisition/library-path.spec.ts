import {
  albumFolder,
  heldPrefixes,
  MusicLibraryLayout,
  padWidthFor,
  renamedStem,
  safeSegment,
  trackStem,
} from './library-path';

function bytes(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

// This suite exists because one rule names every file the music library holds and feeds both the
// filing and the adoption check (Spec 128, REQ-3 REQ-5 REQ-10 NFR-8). A wrong rule raises no error anywhere: a whole library is
// filed under wrong names, an album is split across two folders, or adoption misses a held track
// and it is silently downloaded and filed a second time beside the original.
describe('library-path', () => {
  describe('safeSegment', () => {
    it.each([
      ['AC/DC', 'ACDC'],
      ["Rock 'N' Roll Damnation", 'Rock N Roll Damnation'],
      ['S&M', 'S&M'],
      ['Garage Inc.', 'Garage Inc'],
      ['Re: Load', 'Re Load'],
      ['Spider-Man', 'SpiderMan'],
      ['Track #1', 'Track 1'],
      ['a<b>c', 'abc'],
      ['say "hi"', 'say hi'],
      ['back\\slash', 'backslash'],
      ['pi|pe', 'pipe'],
      ['why?', 'why'],
      ['star*', 'star'],
      ['tab\there', 'tab here'],
      ['bell\x07char', 'bellchar'],
      ['nul\x00char', 'nulchar'],
      ['  many    spaces  ', 'many spaces'],
      ['...dots...', 'dots'],
      ['. . .', '_'],
      ['', '_'],
      ['???', '_'],
      ['Hello, World! (Live) & more', 'Hello, World! (Live) & more'],
      ['Café Ñandú', 'Café Ñandú'],
      ['東京事変', '東京事変'],
    ])('turns %j into %j', (input, expected) => {
      expect(safeSegment(input)).toBe(expected);
    });

    it('cuts a 300-byte multibyte name to 255 bytes at a code point boundary', () => {
      const name = 'ñ'.repeat(150);
      const out = safeSegment(name);
      expect(bytes(out)).toBeLessThanOrEqual(255);
      expect(out).toBe('ñ'.repeat(127));
    });

    it('never splits a four-byte code point', () => {
      const out = safeSegment('🎸'.repeat(80));
      expect(bytes(out)).toBe(252);
      expect(out).toBe('🎸'.repeat(63));
    });

    it('trims a trailing dot or space exposed by the cut', () => {
      const out = safeSegment(`${'a'.repeat(254)}. tail`);
      expect(out).toBe('a'.repeat(254));
    });
  });

  describe('albumFolder', () => {
    const base = {
      artistName: 'Metallica',
      compilation: false,
      albumTitle: 'S&M',
      year: 1999,
      compilationsFolder: 'Recopilaciones',
    };

    it.each<[MusicLibraryLayout, number | null, string]>([
      ['perceptor', 1999, 'Metallica/S&M'],
      ['perceptor', null, 'Metallica/S&M'],
      ['album_year', 1999, 'Metallica/S&M (1999)'],
      ['album_year', null, 'Metallica/S&M'],
      ['disc_folders', 1999, 'Metallica/S&M (1999)'],
      ['disc_folders', null, 'Metallica/S&M'],
    ])('files a %s album with year %p as %j', (layout, year, expected) => {
      expect(albumFolder({ ...base, layout, year })).toBe(expected);
    });

    it('sanitizes the artist and the album title', () => {
      expect(
        albumFolder({
          ...base,
          layout: 'album_year',
          artistName: 'AC/DC',
          albumTitle: "Rock 'N' Roll Train: Live.",
          year: 2008,
        }),
      ).toBe('ACDC/Rock N Roll Train Live (2008)');
    });

    it.each<MusicLibraryLayout>(['perceptor', 'album_year', 'disc_folders'])(
      'files a Various Artists album under the compilations folder in the %s layout',
      (layout) => {
        const folder = albumFolder({
          ...base,
          layout,
          artistName: 'Various Artists',
          compilation: true,
          albumTitle: 'Burlesque',
          year: 2010,
        });
        expect(folder.startsWith('Recopilaciones/Burlesque')).toBe(true);
      },
    );

    it('keeps a single-artist compilation under its artist', () => {
      expect(
        albumFolder({
          ...base,
          layout: 'perceptor',
          albumTitle: 'Garage Inc.',
        }),
      ).toBe('Metallica/Garage Inc');
    });

    // Spec 154, REQ-3
    it('files an album flagged as a compilation there whatever its artist is', () => {
      expect(
        albumFolder({
          ...base,
          layout: 'perceptor',
          compilation: true,
          albumTitle: 'Burlesque',
        }),
      ).toBe('Recopilaciones/Burlesque');
    });

    it('sanitizes the compilations folder too', () => {
      expect(
        albumFolder({
          ...base,
          layout: 'perceptor',
          compilation: true,
          compilationsFolder: 'Comps: Various',
          albumTitle: 'Burlesque',
        }),
      ).toBe('Comps Various/Burlesque');
    });

    it('keeps the year suffix inside 255 bytes when the album title is long', () => {
      const folder = albumFolder({
        ...base,
        layout: 'album_year',
        albumTitle: 'ñ'.repeat(150),
        year: 2001,
      });
      const albumSegment = folder.split('/')[1];
      expect(albumSegment.endsWith(' (2001)')).toBe(true);
      expect(bytes(albumSegment)).toBeLessThanOrEqual(255);
    });
  });

  describe('padWidthFor', () => {
    it.each([
      [1, 2],
      [99, 2],
      [100, 3],
      [150, 3],
    ])('pads a disc of %d tracks to %d digits', (count, width) => {
      expect(padWidthFor(count)).toBe(width);
    });
  });

  describe('trackStem and heldPrefixes', () => {
    const cases: Array<{
      layout: MusicLibraryLayout;
      multiDisc: boolean;
      disc: number;
      position: number;
      padWidth: number;
      title: string;
      stem: string;
      prefix: string;
    }> = [
      {
        layout: 'perceptor',
        multiDisc: false,
        disc: 1,
        position: 2,
        padWidth: 2,
        title: 'Welcome To Burlesque',
        stem: '02 Welcome To Burlesque',
        prefix: '02 ',
      },
      {
        layout: 'perceptor',
        multiDisc: true,
        disc: 2,
        position: 9,
        padWidth: 2,
        title: 'Enter Sandman',
        stem: '2-09 Enter Sandman',
        prefix: '2-09 ',
      },
      {
        layout: 'album_year',
        multiDisc: false,
        disc: 1,
        position: 9,
        padWidth: 2,
        title: 'Enter Sandman',
        stem: '09 - Enter Sandman',
        prefix: '09 - ',
      },
      {
        layout: 'album_year',
        multiDisc: true,
        disc: 2,
        position: 9,
        padWidth: 2,
        title: 'Enter Sandman',
        stem: '2-09 - Enter Sandman',
        prefix: '2-09 - ',
      },
      {
        layout: 'disc_folders',
        multiDisc: false,
        disc: 1,
        position: 9,
        padWidth: 2,
        title: 'Enter Sandman',
        stem: '09 - Enter Sandman',
        prefix: '09 - ',
      },
      {
        layout: 'disc_folders',
        multiDisc: true,
        disc: 2,
        position: 9,
        padWidth: 2,
        title: 'Enter Sandman',
        stem: 'Disc 2/09 - Enter Sandman',
        prefix: '09 - ',
      },
      {
        layout: 'perceptor',
        multiDisc: false,
        disc: 1,
        position: 7,
        padWidth: 3,
        title: 'Short',
        stem: '007 Short',
        prefix: '007 ',
      },
      {
        layout: 'perceptor',
        multiDisc: true,
        disc: 1,
        position: 104,
        padWidth: 3,
        title: 'Long',
        stem: '1-104 Long',
        prefix: '1-104 ',
      },
      {
        layout: 'disc_folders',
        multiDisc: true,
        disc: 3,
        position: 12,
        padWidth: 3,
        title: 'Deep',
        stem: 'Disc 3/012 - Deep',
        prefix: '012 - ',
      },
      {
        layout: 'album_year',
        multiDisc: false,
        disc: 1,
        position: 1,
        padWidth: 2,
        title: "Rock 'N' Roll: AC/DC #1",
        stem: '01 - Rock N Roll ACDC 1',
        prefix: '01 - ',
      },
      {
        layout: 'perceptor',
        multiDisc: false,
        disc: 1,
        position: 3,
        padWidth: 2,
        title: '...',
        stem: '03 _',
        prefix: '03 ',
      },
    ];

    it.each(cases)(
      'names $layout multiDisc=$multiDisc track $disc-$position as $stem',
      (c) => {
        expect(trackStem(c)).toBe(c.stem);
        expect(heldPrefixes(c)).toEqual([c.prefix]);
      },
    );

    it.each(cases)(
      'has a held prefix the $layout multiDisc=$multiDisc file name itself starts with',
      (c) => {
        const fileName = trackStem(c).split('/').pop() as string;
        for (const prefix of heldPrefixes(c)) {
          expect(fileName.toLowerCase().startsWith(prefix.toLowerCase())).toBe(
            true,
          );
        }
      },
    );

    it('cuts a long title so the file name plus an 8-byte extension stays within 255 bytes', () => {
      const stem = trackStem({
        layout: 'album_year',
        multiDisc: true,
        disc: 2,
        position: 9,
        padWidth: 2,
        title: 'ñ'.repeat(150),
      });
      expect(stem.startsWith('2-09 - ')).toBe(true);
      expect(bytes(stem) + 8).toBeLessThanOrEqual(255);
    });
  });
  // Spec 173, REQ-11
  describe('renamedStem', () => {
    const prefixes = ['19 '];

    it('cleans the title as filing does and keeps the held prefix', () => {
      expect(renamedStem('19 Idea', 'Idea: Opening/TV #2', prefixes)).toBe(
        '19 Idea OpeningTV 2',
      );
    });

    it('keeps the disc folder of a disc_folders stem', () => {
      expect(renamedStem('Disc 2/05 - Old', 'New', ['05 - '])).toBe(
        'Disc 2/05 - New',
      );
    });

    it('applies the filing length cap to the title', () => {
      const out = renamedStem('19 Idea', 'ñ'.repeat(200), prefixes)!;
      expect(bytes(`${out}.opus`)).toBeLessThanOrEqual(255);
      expect(out.startsWith('19 ')).toBe(true);
    });

    it('returns null when the cleaned name equals the current stem', () => {
      expect(renamedStem('19 Idea', 'Idea?', prefixes)).toBeNull();
    });

    it('returns null for a renumbered track whose stem no longer starts with a held prefix', () => {
      expect(renamedStem('07 Idea', 'Other', prefixes)).toBeNull();
    });
  });
});
