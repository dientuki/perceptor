import {
  autoSelectShared,
  isAudioPath,
  preselect,
  preselectShared,
} from './torrent-files';
import { AssignableAlbum, assignFiles } from './torrent-assign';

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

// Spec 132, REQ-5 AC-14 AC-15. This suite exists because the automatic selection starts a shared
// torrent with nobody looking: a rule that accepts a misassigned folder downloads one album's
// audio for another, which then fills its tracks from the wrong record or reads not_in_torrent;
// and a rule that accepts an unassigned folder while an album is short leaves its missing track
// unselected. Neither fails anywhere. The assignment is the real one, computed from the folder
// names of the live Black Mages discography, whose 2004 folder omits the "II".
describe('autoSelectShared', () => {
  const tracks = (folder: string, count: number, cue = true) => [
    ...Array.from({ length: count }, (_, i) => ({
      name: `${folder}/${String(i + 1).padStart(2, '0')} - Track.flac`,
    })),
    ...(cue ? [{ name: `${folder}/album.cue` }] : []),
  ];
  const select = (
    files: { name: string }[],
    albums: (AssignableAlbum & { tracks: number })[],
    options: { selected?: string[]; consumed?: string[] } = {},
  ) =>
    autoSelectShared(
      files,
      assignFiles(
        files.map((file) => file.name),
        albums,
      ),
      new Map(albums.map((album) => [album.id, album.tracks])),
      new Set(options.selected ?? []),
      new Set(options.consumed ?? []),
    );

  const MAGES = 'The Black Mages - Discography';
  const I_DIR = `${MAGES}/2003 - The Black Mages`;
  const II_DIR = `${MAGES}/2004 - The Black Mages - The Skies Above`;
  const III_DIR = `${MAGES}/2008 - The Black Mages III - Darkness and Starlight`;
  const I = { id: 1, title: 'The Black Mages', tracks: 10 };
  const II = { id: 2, title: 'The Black Mages II The Skies Above', tracks: 11 };
  const III = {
    id: 3,
    title: 'The Black Mages III Darkness and Starlight',
    tracks: 13,
  };
  const mages = [
    ...tracks(I_DIR, 10),
    ...tracks(II_DIR, 11),
    ...tracks(III_DIR, 13),
    { name: `${MAGES}/Covers/front.jpg` },
    { name: `${I_DIR}/rip.log` },
    { name: `${MAGES}/folder.jpg` },
    { name: `${MAGES}/back.jpg` },
  ];

  it('asks for the picker on the Black Mages layout with all three albums: II has no folder and I holds 21 files', () => {
    expect(select(mages, [I, II, III])).toBeNull();
  });

  it('asks for the picker with albums I and III only, because I holds more files than tracks', () => {
    expect(select(mages, [I, III])).toBeNull();
  });

  it('selects a clean two-of-nine discography by itself, leaving the other folders off', () => {
    const disco = 'Radiohead - Discography [FLAC]';
    const titles = [
      'Pablo Honey',
      'The Bends',
      'OK Computer',
      'Kid A',
      'Amnesiac',
      'Hail to the Thief',
      'In Rainbows',
      'The King of Limbs',
      'A Moon Shaped Pool',
    ];
    const files = [
      ...titles.flatMap((title, i) =>
        tracks(`${disco}/${1993 + i} - ${title}`, 10),
      ),
      { name: `${disco}/1997 - OK Computer/folder.jpg` },
      { name: `${disco}/Discography.nfo` },
    ];
    const okc = { id: 3, title: 'OK Computer', tracks: 10 };
    const kida = { id: 4, title: 'Kid A', tracks: 10 };

    const selected = select(files, [okc, kida]);

    expect(selected).toEqual(
      [
        ...tracks(`${disco}/1995 - OK Computer`, 10),
        ...tracks(`${disco}/1996 - Kid A`, 10),
      ].map((file) => file.name),
    );
  });

  it('asks for the picker when an album is one track short and a Bonus folder is unassigned', () => {
    const disco = 'Soda Stereo - Discografia';
    const files = [
      ...tracks(`${disco}/1990 - Cancion Animal`, 9),
      ...tracks(`${disco}/1992 - Dynamo`, 12),
      { name: `${disco}/Bonus/01 - Te para tres (demo).flac` },
    ];

    expect(
      select(files, [
        { id: 1, title: 'Canción animal', tracks: 10 },
        { id: 2, title: 'Dynamo', tracks: 12 },
      ]),
    ).toBeNull();
  });

  it('allows an unassigned folder once every album is complete', () => {
    const disco = 'Soda Stereo - Discografia';
    const files = [
      ...tracks(`${disco}/1990 - Cancion Animal`, 10),
      ...tracks(`${disco}/1992 - Dynamo`, 12),
      { name: `${disco}/Bonus/01 - Te para tres (demo).flac` },
    ];

    const selected = select(files, [
      { id: 1, title: 'Canción animal', tracks: 10 },
      { id: 2, title: 'Dynamo', tracks: 12 },
    ]);

    expect(selected).toHaveLength(24);
    expect(selected).not.toContain(
      `${disco}/Bonus/01 - Te para tres (demo).flac`,
    );
  });

  it('keeps the earlier selection but leaves out a file already consumed', () => {
    const disco = 'Soda Stereo - Discografia';
    const animal = tracks(`${disco}/1990 - Cancion Animal`, 2, false);
    const dynamo = tracks(`${disco}/1992 - Dynamo`, 2);
    const files = [...animal, ...dynamo];
    const scannedAnimal = { id: 1, title: 'Canción animal' };
    const dynamoAlbum = { id: 2, title: 'Dynamo' };

    const selected = autoSelectShared(
      files,
      assignFiles(
        files.map((file) => file.name),
        [scannedAnimal, dynamoAlbum],
      ),
      new Map([[dynamoAlbum.id, 2]]),
      new Set(animal.map((file) => file.name)),
      new Set([animal[0].name]),
    );

    expect(selected).toEqual([
      animal[1].name,
      ...dynamo.map((file) => file.name),
    ]);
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
