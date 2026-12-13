import {
  expandImages,
  imageRefusal,
  matchFiles,
  MatchableTrack,
  numbersFromName,
  ScannedFile,
} from './torrent-match';

// This suite exists because a wrong file-to-track match files a mislabeled song as COMPLETED, with
// no error anywhere: the library looks whole and track 6 plays
// track 11. Every case below is a way a real release names, numbers or times its files that a
// careless rule would match to the wrong track, or match at all when it should guess nothing.
// The tracklists and lengths are the real ones (MusicBrainz).
const OK_COMPUTER: MatchableTrack[] = [
  [1, 'Airbag', 284_000],
  [2, 'Paranoid Android', 383_000],
  [3, 'Subterranean Homesick Alien', 267_000],
  [4, 'Exit Music (For a Film)', 264_000],
  [5, 'Let Down', 299_000],
  [6, 'Karma Police', 261_000],
  [7, 'Fitter Happier', 117_000],
  [8, 'Electioneering', 230_000],
  [9, 'Climbing Up the Walls', 285_000],
  [10, 'No Surprises', 228_000],
  [11, 'Lucky', 259_000],
  [12, 'The Tourist', 324_000],
].map(([position, title, durationMs]) => ({
  id: 100 + (position as number),
  discNumber: 1,
  position: position as number,
  title: title as string,
  durationMs: durationMs as number,
}));

const THE_WALL: MatchableTrack[] = [
  {
    id: 201,
    discNumber: 1,
    position: 1,
    title: 'In the Flesh?',
    durationMs: 199_000,
  },
  {
    id: 202,
    discNumber: 1,
    position: 2,
    title: 'The Thin Ice',
    durationMs: 147_000,
  },
  {
    id: 203,
    discNumber: 1,
    position: 3,
    title: 'Another Brick in the Wall, Part 1',
    durationMs: 201_000,
  },
  {
    id: 211,
    discNumber: 2,
    position: 1,
    title: 'Hey You',
    durationMs: 280_000,
  },
  {
    id: 212,
    discNumber: 2,
    position: 2,
    title: 'Is There Anybody Out There?',
    durationMs: 164_000,
  },
  {
    id: 213,
    discNumber: 2,
    position: 3,
    title: 'Nobody Home',
    durationMs: 206_000,
  },
];

function file(
  relativePath: string,
  durationMs: number | null,
  extra: Partial<ScannedFile> = {},
): ScannedFile {
  return {
    relativePath,
    readable: true,
    durationMs,
    discTag: null,
    trackTag: null,
    titleTag: null,
    cueTrackCount: null,
    ...extra,
  };
}

function okComputerFiles(): ScannedFile[] {
  return OK_COMPUTER.map((t) =>
    file(
      `${String(t.position).padStart(2, '0')} - ${t.title}.flac`,
      (t.durationMs as number) + 400,
    ),
  );
}

function pairs(result: ReturnType<typeof matchFiles>): Record<number, string> {
  return Object.fromEntries(
    result.matches.map((m) => [m.trackId, m.file.relativePath]),
  );
}

describe('numbersFromName', () => {
  it.each([
    [
      'NN Title',
      '03 Subterranean Homesick Alien.flac',
      false,
      { disc: null, track: 3 },
    ],
    [
      'NN - Title',
      '03 - Subterranean Homesick Alien.flac',
      false,
      { disc: null, track: 3 },
    ],
    [
      'NN. Title',
      '03. Subterranean Homesick Alien.flac',
      false,
      { disc: null, track: 3 },
    ],
    [
      'NN_Title',
      '03_subterranean_homesick_alien.mp3',
      false,
      { disc: null, track: 3 },
    ],
    ['a bare number', '03.flac', false, { disc: null, track: 3 }],
    [
      'D-NN',
      '1-03 Another Brick in the Wall, Part 1.flac',
      true,
      { disc: 1, track: 3 },
    ],
    ['D.NN', '2.03 Nobody Home.flac', true, { disc: 2, track: 3 }],
    [
      'CDn/NN',
      'The Wall/CD2/03 - Nobody Home.flac',
      true,
      { disc: 2, track: 3 },
    ],
    [
      'Disc n/NN',
      'The Wall/Disc 2/03 - Nobody Home.flac',
      true,
      { disc: 2, track: 3 },
    ],
    [
      'DNN on a multi-disc album',
      '203 Nobody Home.flac',
      true,
      { disc: 2, track: 3 },
    ],
    [
      'DNN on a single-disc album',
      '103 Subterranean Homesick Alien.flac',
      false,
      { disc: null, track: 103 },
    ],
    [
      'a year prefix',
      '1997 - OK Computer.flac',
      false,
      { disc: null, track: null },
    ],
    ['no number', 'Karma Police.flac', false, { disc: null, track: null }],
    [
      'a Windows separator',
      'The Wall\\CD1\\02 The Thin Ice.flac',
      true,
      { disc: 1, track: 2 },
    ],
  ])('reads %s', (_label, path, multiDisc, expected) => {
    expect(numbersFromName(path, multiDisc)).toEqual(expected);
  });
});

describe('matchFiles', () => {
  it('matches a whole album named NN - Title, one file per track', () => {
    const result = matchFiles(okComputerFiles(), OK_COMPUTER, { discCount: 1 });
    expect(result.missingTrackIds).toEqual([]);
    expect(result.unmatchedFiles).toEqual([]);
    expect(pairs(result)[106]).toBe('06 - Karma Police.flac');
    expect(pairs(result)[111]).toBe('11 - Lucky.flac');
  });

  it('leaves a bonus track the edition lacks unmatched, and a missing track missing', () => {
    const files = okComputerFiles().filter(
      (f) => !f.relativePath.startsWith('12'),
    );
    files.push(file('13 - Lift.flac', 248_000));
    const result = matchFiles(files, OK_COMPUTER, { discCount: 1 });
    expect(result.unmatchedFiles).toEqual(['13 - Lift.flac']);
    expect(result.missingTrackIds).toEqual([112]);
    expect(result.matches).toHaveLength(11);
  });

  it('keeps two files of the same length apart by their numbers and titles', () => {
    const files = [
      file('06 - Karma Police.flac', 260_000),
      file('11 - Lucky.flac', 260_000),
    ];
    const result = matchFiles(files, OK_COMPUTER, { discCount: 1 });
    expect(pairs(result)).toEqual({
      106: '06 - Karma Police.flac',
      111: '11 - Lucky.flac',
    });
  });

  it('guesses nothing when two files of the same length match one track equally', () => {
    const files = [
      file('Karma Police.flac', 261_000),
      file('Karma Police (copy).mp3', 261_000),
    ];
    const result = matchFiles(files, OK_COMPUTER, { discCount: 1 });
    expect(result.matches).toEqual([]);
    expect(result.missingTrackIds).toContain(106);
    expect(result.unmatchedFiles).toEqual([
      'Karma Police.flac',
      'Karma Police (copy).mp3',
    ]);
  });

  it('guesses nothing for a file that matches two tracks', () => {
    const tracks: MatchableTrack[] = [
      { id: 1, discNumber: 1, position: 1, title: 'Intro', durationMs: 60_000 },
      { id: 2, discNumber: 2, position: 1, title: 'Intro', durationMs: 61_000 },
    ];
    const result = matchFiles([file('Intro.flac', 60_500)], tracks, {
      discCount: 2,
    });
    expect(result.matches).toEqual([]);
    expect(result.missingTrackIds).toEqual([1, 2]);
    expect(result.unmatchedFiles).toEqual(['Intro.flac']);
  });

  it('refuses a file whose number and title agree but whose length does not', () => {
    const result = matchFiles(
      [file('06 - Karma Police.flac', 299_000)],
      OK_COMPUTER,
      { discCount: 1 },
    );
    expect(result.matches).toEqual([]);
  });

  it('matches a file by number and title when the length is off by up to 10 % and nothing else claims either side', () => {
    const tracks: MatchableTrack[] = [
      {
        id: 1,
        discNumber: 1,
        position: 13,
        title: 'Powerslave',
        durationMs: 432_384,
      },
      {
        id: 2,
        discNumber: 1,
        position: 15,
        title: 'Iron Maiden (Live)',
        durationMs: 285_898,
      },
    ];
    const result = matchFiles(
      [
        file('13. Iron Maiden - Powerslave.flac', 409_427),
        file('15. Iron Maiden - Iron Maiden (Live).flac', 261_360),
      ],
      tracks,
      { discCount: 1 },
    );
    expect(result.matches.map((m) => m.trackId).sort()).toEqual([1, 2]);
    expect(result.missingTrackIds).toEqual([]);
    expect(result.unmatchedFiles).toEqual([]);
  });

  it('still refuses number and title agreeing at more than 10 % off', () => {
    const result = matchFiles(
      [file('06 - Karma Police.flac', 299_000)],
      OK_COMPUTER,
      { discCount: 1 },
    );
    expect(result.matches).toEqual([]);
  });

  it('accepts the duration within 3 s on a short track and within 2 % on a long one', () => {
    const short = matchFiles(
      [file('07 - Fitter Happier.flac', 119_900)],
      OK_COMPUTER,
      { discCount: 1 },
    );
    expect(pairs(short)).toEqual({ 107: '07 - Fitter Happier.flac' });
    const long = matchFiles(
      [file('02 - Paranoid Android.flac', 390_500)],
      OK_COMPUTER,
      { discCount: 1 },
    );
    expect(pairs(long)).toEqual({ 102: '02 - Paranoid Android.flac' });
    const tooLong = matchFiles(
      [file('02 - Paranoid Android.flac', 391_000)],
      OK_COMPUTER,
      { discCount: 1 },
    );
    expect(tooLong.matches).toEqual([]);
  });

  it('matches by number alone when the file carries no title', () => {
    const result = matchFiles(
      [file('Track05.flac', 299_000, { trackTag: 5 })],
      OK_COMPUTER,
      { discCount: 1 },
    );
    expect(pairs(result)).toEqual({ 105: 'Track05.flac' });
  });

  it('matches by title alone when the file carries no number', () => {
    const result = matchFiles(
      [file('Radiohead - No Surprises.flac', 228_500)],
      OK_COMPUTER,
      { discCount: 1 },
    );
    expect(pairs(result)).toEqual({ 110: 'Radiohead - No Surprises.flac' });
  });

  it('lets the tags win over a contradictory file name', () => {
    const files = [file('05 Let Down.flac', 261_000, { trackTag: 6 })];
    const result = matchFiles(files, OK_COMPUTER, { discCount: 1 });
    expect(pairs(result)).toEqual({ 106: '05 Let Down.flac' });
  });

  it('lets a title tag win over a meaningless file name', () => {
    const files = [
      file('track_x.flac', 285_000, { titleTag: 'Climbing Up the Walls' }),
    ];
    const result = matchFiles(files, OK_COMPUTER, { discCount: 1 });
    expect(pairs(result)).toEqual({ 109: 'track_x.flac' });
  });

  describe('a track with no duration', () => {
    const tracks = OK_COMPUTER.map((t) =>
      t.position === 4 ? { ...t, durationMs: null } : t,
    );

    it('matches when both the number and the title agree', () => {
      const result = matchFiles(
        [file('04 - Exit Music (For a Film).flac', 264_000)],
        tracks,
        { discCount: 1 },
      );
      expect(pairs(result)).toEqual({
        104: '04 - Exit Music (For a Film).flac',
      });
    });

    it('refuses the number alone', () => {
      const result = matchFiles([file('04.flac', 264_000)], tracks, {
        discCount: 1,
      });
      expect(result.matches).toEqual([]);
    });

    it('refuses the title alone', () => {
      const result = matchFiles(
        [file('Exit Music (For a Film).flac', 264_000)],
        tracks,
        { discCount: 1 },
      );
      expect(result.matches).toEqual([]);
    });
  });

  describe('a multi-disc album', () => {
    it('matches D-NN, CDn/NN and DNN names to the right disc', () => {
      const files = [
        file('1-03.flac', 201_000),
        file('CD2/01.flac', 280_000),
        file('202.flac', 164_000),
        file('Disc 2/03.flac', 206_000),
      ];
      const result = matchFiles(files, THE_WALL, { discCount: 2 });
      expect(pairs(result)).toEqual({
        203: '1-03.flac',
        211: 'CD2/01.flac',
        212: '202.flac',
        213: 'Disc 2/03.flac',
      });
    });

    it('never puts a disc-2 file on the same-numbered disc-1 track', () => {
      const tracks: MatchableTrack[] = [
        {
          id: 1,
          discNumber: 1,
          position: 3,
          title: 'Alpha',
          durationMs: 200_000,
        },
        {
          id: 2,
          discNumber: 2,
          position: 3,
          title: 'Beta',
          durationMs: 200_000,
        },
      ];
      const result = matchFiles([file('CD2/03.flac', 200_000)], tracks, {
        discCount: 2,
      });
      expect(pairs(result)).toEqual({ 2: 'CD2/03.flac' });
    });

    it('does not read a bare number as disc 1 when the album has several discs', () => {
      const result = matchFiles([file('03.flac', 201_000)], THE_WALL, {
        discCount: 2,
      });
      expect(result.matches).toEqual([]);
    });

    it('reads the disc count from the edition, not from the tracks still to cover', () => {
      const discTwoOnly = THE_WALL.filter((t) => t.discNumber === 2);
      const result = matchFiles([file('203.flac', 206_000)], discTwoOnly, {
        discCount: 2,
      });
      expect(pairs(result)).toEqual({ 213: '203.flac' });
    });
  });

  it('reads 103 as track 103 on a single-disc album, which matches nothing', () => {
    const result = matchFiles([file('103.flac', 267_000)], OK_COMPUTER, {
      discCount: 1,
    });
    expect(result.matches).toEqual([]);
    expect(result.unmatchedFiles).toEqual(['103.flac']);
    expect(result.missingTrackIds).toContain(103);
  });

  it('never matches an unreadable file, even with a perfect name', () => {
    const result = matchFiles(
      [file('06 - Karma Police.flac', null, { readable: false })],
      OK_COMPUTER,
      { discCount: 1 },
    );
    expect(result.matches).toEqual([]);
    expect(result.unmatchedFiles).toEqual(['06 - Karma Police.flac']);
  });
});

// Spec 141, REQ-1 REQ-4 REQ-9 REQ-10
describe('disc images', () => {
  const cuesOf = (tracks: typeof OK_COMPUTER, discNumber?: number) =>
    tracks.map((track, index) => ({
      number: track.position,
      title: track.title,
      discNumber: discNumber ?? null,
      startFrame: index * 20_000,
      endFrame: index === tracks.length - 1 ? null : (index + 1) * 20_000,
      durationMs: track.durationMs as number,
    }));
  const image = (path: string, extra: Partial<ScannedFile> = {}) =>
    file(path, 3_200_000, {
      cueTrackCount: OK_COMPUTER.length,
      codec: 'flac',
      cueTracks: cuesOf(OK_COMPUTER),
      ...extra,
    });

  it('reads no track number or title from the name of the image', () => {
    const entries = expandImages([image('01 - Karma Police.flac')]);
    const result = matchFiles(entries, OK_COMPUTER, { discCount: 1 });
    expect(result.matches.map((m) => [m.trackId, m.file.cue?.number])).toEqual(
      OK_COMPUTER.map((track) => [track.id, track.position]),
    );
    expect(result.unmatchedFiles).toEqual([]);
  });

  it('refuses a non-FLAC image as unsupported and an uncuttable FLAC one as invalid', () => {
    expect(imageRefusal([image('album.ape', { codec: 'ape' })])).toBe(
      'unsupported',
    );
    expect(imageRefusal([image('album.flac', { codec: 'wavpack' })])).toBe(
      'unsupported',
    );
    expect(imageRefusal([image('album.flac', { cueTracks: null })])).toBe(
      'invalid',
    );
    expect(imageRefusal([image('album.flac')])).toBeNull();
    expect(
      imageRefusal(okComputerFiles().map((f) => ({ ...f, cueTrackCount: 1 }))),
    ).toBeNull();
  });

  it('fills two discs from one image each, reading the disc from the folder or file name', () => {
    const discs = [OK_COMPUTER.slice(0, 6), OK_COMPUTER.slice(6)].map(
      (half, disc) =>
        half.map((track, index) => ({
          ...track,
          discNumber: disc + 1,
          position: index + 1,
        })),
    );
    const tracks = discs.flat();
    for (const paths of [
      ['CD1/album.flac', 'CD2/album.flac'],
      ['Album Disc 1.flac', 'Album Disc 2.flac'],
    ]) {
      const entries = expandImages(
        paths.map((path, disc) =>
          image(path, {
            cueTracks: cuesOf(discs[disc]).map((cue) => ({
              ...cue,
              title: null,
            })),
          }),
        ),
      );
      const result = matchFiles(entries, tracks, { discCount: 2 });
      expect(result.matches).toHaveLength(tracks.length);
      expect(pairs(result)[tracks[0].id]).toBe(paths[0]);
      expect(pairs(result)[tracks[tracks.length - 1].id]).toBe(paths[1]);
    }
  });

  // Spec 141, REQ-4
  it('keeps an instrumental disc apart from the same-length original disc', () => {
    const song = (
      disc: number,
      id: number,
      position: number,
      base: string,
      ms: number,
    ) => ({
      id,
      discNumber: disc,
      position,
      title: disc === 2 ? `${base} (instrumental version)` : base,
      durationMs: ms,
    });
    const bases: Array<[string, number]> = [
      ['Ghost in the Moon', 591_000],
      ['Book of Shallows', 297_000],
    ];
    const tracks = [1, 2].flatMap((disc) =>
      bases.map(([base, ms], i) => song(disc, disc * 10 + i, i + 1, base, ms)),
    );
    const cd2 = file('Avantasia - Moonglow CD 2.flac', 888_000, {
      cueTrackCount: 2,
      codec: 'flac',
      cueTracks: bases.map(([base, ms], i) => ({
        number: i + 1,
        title: `${base} (Instrumental Version)`,
        discNumber: null,
        startFrame: i * 1000,
        endFrame: null,
        durationMs: ms,
      })),
    });
    const result = matchFiles(expandImages([cd2]), tracks, { discCount: 2 });
    expect(result.matches.map((m) => m.trackId).sort()).toEqual([20, 21]);
    expect(result.missingTrackIds.sort()).toEqual([10, 11]);
  });

  // Spec 141, REQ-3 REQ-4
  it("matches a cut that carries the next track's pregap when number and title agree", () => {
    const tracks = [
      {
        id: 1,
        discNumber: 1,
        position: 1,
        title: 'Maniac',
        durationMs: 266_000,
      },
      {
        id: 2,
        discNumber: 1,
        position: 2,
        title: 'Heart',
        durationMs: 229_000,
      },
    ];
    const cue = (number: number, title: string, durationMs: number) => ({
      number,
      title,
      discNumber: null,
      startFrame: number * 1000,
      endFrame: null,
      durationMs,
    });
    const cd1 = file('Avantasia - Moonglow CD 1.flac', 501_000, {
      cueTrackCount: 2,
      codec: 'flac',
      cueTracks: [
        cue(1, 'Maniac', 272_300),
        cue(2, 'Heart (Bonus Track)', 229_000),
      ],
    });
    const result = matchFiles(expandImages([cd1]), tracks, { discCount: 1 });
    expect(result.matches.map((m) => m.trackId).sort()).toEqual([1, 2]);

    const wrong = file('x.flac', 501_000, {
      cueTrackCount: 2,
      codec: 'flac',
      cueTracks: [cue(1, 'Maniac', 300_000), cue(2, 'Heart', 229_000)],
    });
    expect(
      matchFiles(expandImages([wrong]), tracks, { discCount: 1 })
        .missingTrackIds,
    ).toEqual([1]);
  });
});
