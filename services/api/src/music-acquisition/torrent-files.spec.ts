import { isAudioPath, preselect, preselectShared } from './torrent-files';

// This suite exists because the preselection decides what qBittorrent downloads with no user in the
// loop. A rule that lets a discography through starts a 40 GB download nobody asked for, and a rule that asks for a picker on a clean album release leaves the source sitting
// in QUEUED forever on an automatic add. Neither fails anywhere: the torrent simply runs, or waits.
const OK_COMPUTER = [
  'Airbag',
  'Paranoid Android',
  'Subterranean Homesick Alien',
  'Exit Music (For a Film)',
  'Let Down',
  'Karma Police',
  'Fitter Happier',
  'Electioneering',
  'Climbing Up the Walls',
  'No Surprises',
  'Lucky',
  'The Tourist',
];

const root = 'Radiohead - OK Computer (1997) [FLAC]';
const albumFiles = OK_COMPUTER.map((title, i) => ({
  name: `${root}/${String(i + 1).padStart(2, '0')} - ${title}.flac`,
}));

describe('preselect', () => {
  it('selects every audio file and the cue, and starts with no picker for a clean album', () => {
    const files = [
      ...albumFiles,
      { name: `${root}/OK Computer.cue` },
      { name: `${root}/OK Computer.log` },
      { name: `${root}/folder.jpg` },
      { name: `${root}/Scans/back.png` },
    ];
    const result = preselect(files, 12);
    expect(result.needsPicker).toBe(false);
    expect(result.selected).toEqual([
      ...albumFiles.map((f) => f.name),
      `${root}/OK Computer.cue`,
    ]);
  });

  it('starts with no picker when there are fewer audio files than tracks', () => {
    expect(preselect(albumFiles.slice(0, 10), 12).needsPicker).toBe(false);
  });

  it('asks for the picker when there are more audio files than the album has tracks', () => {
    const files = [...albumFiles, { name: `${root}/13 - Lift (bonus).flac` }];
    expect(preselect(files, 12).needsPicker).toBe(true);
  });

  it('asks for the picker for a discography spread over several album folders', () => {
    const files = [
      ...albumFiles.slice(0, 3),
      {
        name: 'Radiohead - Discography/Kid A (2000)/01 - Everything in Its Right Place.flac',
      },
    ];
    expect(preselect(files, 12).needsPicker).toBe(true);
  });

  it('asks for the picker for a multi-disc release split into disc folders', () => {
    const files = [
      { name: 'Pink Floyd - The Wall/CD1/01 - In the Flesh.flac' },
      { name: 'Pink Floyd - The Wall/CD2/01 - Hey You.flac' },
    ];
    expect(preselect(files, 26).needsPicker).toBe(true);
  });

  it('asks for the picker when the torrent holds no audio file at all', () => {
    const result = preselect(
      [{ name: `${root}/OK Computer.cue` }, { name: `${root}/cover.jpg` }],
      12,
    );
    expect(result.needsPicker).toBe(true);
    expect(result.selected).toEqual([`${root}/OK Computer.cue`]);
  });

  it('treats a single-file torrent with no folder as one folder', () => {
    expect(preselect([{ name: '01 - Airbag.mp3' }], 12)).toEqual({
      selected: ['01 - Airbag.mp3'],
      needsPicker: false,
    });
  });
});

// The shared preselection (spec 132) exists because a discography backs several albums at once: the
// single-album rule would tick every album folder, including the ones nobody asked for, and a join
// that forgot the earlier selection would deselect files another album is still downloading.
// Both outcomes run silently in qBittorrent.
describe('preselectShared', () => {
  const disco = 'Radiohead - Discography [FLAC]';
  const okc = `${disco}/1997 - OK Computer`;
  const kida = `${disco}/2000 - Kid A`;
  const bends = `${disco}/1995 - The Bends`;
  const files = [
    { name: `${okc}/01 - Airbag.flac` },
    { name: `${okc}/02 - Paranoid Android.flac` },
    { name: `${okc}/OK Computer.cue` },
    { name: `${okc}/folder.jpg` },
    { name: `${kida}/01 - Everything in Its Right Place.flac` },
    { name: `${kida}/Kid A.cue` },
    { name: `${bends}/01 - Planet Telex.flac` },
    { name: `${disco}/Bonus/01 - Lift.flac` },
  ];
  const OKC = 1;
  const KID_A = 2;
  const assignment = new Map<string, number | null>([
    [`${okc}/01 - Airbag.flac`, OKC],
    [`${okc}/02 - Paranoid Android.flac`, OKC],
    [`${okc}/OK Computer.cue`, OKC],
    [`${okc}/folder.jpg`, OKC],
    [`${kida}/01 - Everything in Its Right Place.flac`, KID_A],
    [`${kida}/Kid A.cue`, KID_A],
    [`${bends}/01 - Planet Telex.flac`, null],
    [`${disco}/Bonus/01 - Lift.flac`, null],
  ]);

  it('selects the audio and cue files of every unscanned sharing album and always asks for the picker', () => {
    const result = preselectShared(
      files,
      assignment,
      new Set(),
      new Set([OKC, KID_A]),
    );
    expect(result).toEqual({
      selected: [
        `${okc}/01 - Airbag.flac`,
        `${okc}/02 - Paranoid Android.flac`,
        `${okc}/OK Computer.cue`,
        `${kida}/01 - Everything in Its Right Place.flac`,
        `${kida}/Kid A.cue`,
      ],
      needsPicker: true,
    });
  });

  it('leaves an unticked album folder and unassigned files unselected', () => {
    const { selected } = preselectShared(
      files,
      assignment,
      new Set(),
      new Set([OKC, KID_A]),
    );
    expect(selected).not.toContain(`${bends}/01 - Planet Telex.flac`);
    expect(selected).not.toContain(`${disco}/Bonus/01 - Lift.flac`);
  });

  it('keeps the earlier selection, unassigned or already scanned files included', () => {
    const { selected } = preselectShared(
      files,
      assignment,
      new Set([`${okc}/01 - Airbag.flac`, `${disco}/Bonus/01 - Lift.flac`]),
      new Set([KID_A]),
    );
    expect(selected).toEqual([
      `${okc}/01 - Airbag.flac`,
      `${kida}/01 - Everything in Its Right Place.flac`,
      `${kida}/Kid A.cue`,
      `${disco}/Bonus/01 - Lift.flac`,
    ]);
  });

  it('does not add the files of an album that was already scanned', () => {
    const { selected } = preselectShared(
      files,
      assignment,
      new Set(),
      new Set([KID_A]),
    );
    expect(selected).toEqual([
      `${kida}/01 - Everything in Its Right Place.flac`,
      `${kida}/Kid A.cue`,
    ]);
  });

  it('ignores an earlier selection naming a path the torrent does not hold', () => {
    const { selected } = preselectShared(
      files,
      assignment,
      new Set(['elsewhere/01.flac']),
      new Set(),
    );
    expect(selected).toEqual([]);
  });
});

describe('isAudioPath', () => {
  it.each([
    ['a lowercase flac', 'a/01.flac', true],
    ['an uppercase FLAC', 'a/01.FLAC', true],
    ['each listed lossy and lossless extension', 'a/x.wv', true],
    ['an aiff', 'a/x.aiff', true],
    ['a cue sheet', 'a/x.cue', false],
    ['a log', 'a/x.log', false],
    ['a name ending in flac with no dot', 'a/notflac', false],
    ['a dotfile named .flac', 'a/.flac', false],
  ])('answers for %s', (_label, path, expected) => {
    expect(isAudioPath(path)).toBe(expected);
  });
});
