import {
  DeviceResolutionInput,
  DeviceRuleRow,
  DeviceTrackRow,
  resolveDeviceTargets,
} from './rule-resolution';

const USER_A = 'user-a';
const USER_B = 'user-b';
const SHARED_ARTIST = 1;
const VARIOUS = 9;

const track = (
  id: number,
  albumId: number,
  artistId: number,
  owners: string[],
  filePath: string | null,
  credits: number[] = [],
  hand: (number | null)[] = [],
): DeviceTrackRow => ({
  id,
  filePath,
  album: { id: albumId, artistId, users: owners.map((userId) => ({ userId })) },
  trackArtists: credits.map((credit) => ({ artistId: credit })),
  artistOverrides: hand.map((artistId) => ({ artistId })),
});

const TRACKS: DeviceTrackRow[] = [
  track(1, 10, SHARED_ARTIST, [USER_A], 'Music/Band/First/01 One.flac'),
  track(2, 10, SHARED_ARTIST, [USER_A], 'Music/Band/First/02 Two.flac'),
  track(3, 11, SHARED_ARTIST, [USER_B], 'Music/Band/Second/01 Bs.flac'),
  track(
    4,
    12,
    VARIOUS,
    [USER_A],
    'Music/Recopilaciones/Hits/01 Other.mp3',
    [2],
  ),
  track(5, 12, VARIOUS, [USER_A], 'Music/Recopilaciones/Hits/02 Guest.mp3', [
    SHARED_ARTIST,
  ]),
  track(6, 13, VARIOUS, [USER_B], 'Music/Recopilaciones/Mix/01 Guest.mp3', [
    SHARED_ARTIST,
  ]),
  track(7, 14, 3, [USER_A], 'Music/Solo/Only/01 Solo.opus'),
  track(8, 14, 3, [USER_A], null),
];

const rule = (kind: DeviceRuleRow['kind'], target?: number): DeviceRuleRow => ({
  kind,
  artistId: kind === 'ARTIST' ? target! : null,
  albumId: kind === 'ALBUM' ? target! : null,
  playlistId: kind === 'PLAYLIST' ? target! : null,
});

const input = (
  rules: DeviceRuleRow[],
  overrides: Partial<DeviceResolutionInput> = {},
): DeviceResolutionInput => ({
  userId: USER_A,
  pathMusic: 'Music',
  rules,
  tracks: TRACKS,
  playlists: [],
  matches: [],
  ...overrides,
});

const everyFile = () => Promise.resolve(100);

const devicePaths = async (rules: DeviceRuleRow[]) =>
  (await resolveDeviceTargets(input(rules), everyFile)).files.map(
    (file) => file.devicePath,
  );

// This suite exists because the resolved list is all the worker ever sees: a wrong join sends
// another user's music to a phone, a missing "Aparece en" join or a lost playlist entry just
// leaves songs off it, and a track dropped from the union is deleted from the phone by the next
// rebuild. Every one of those is a successful rebuild with no error anywhere (Spec 156, NFR-9).
describe('resolveDeviceTargets', () => {
  it('covers with ALL only the albums of the device user', async () => {
    const targets = await resolveDeviceTargets(input([rule('ALL')]), everyFile);

    expect(targets.files.map((file) => file.libraryPath)).toEqual(
      [1, 2, 4, 5, 7].map((id) => TRACKS[id - 1].filePath),
    );
    expect(targets.fileCount).toBe(5);
    expect(targets.totalBytes).toBe(500);
  });

  it('covers with ARTIST the owned albums and the owned appearances, never another user’s', async () => {
    expect(await devicePaths([rule('ARTIST', SHARED_ARTIST)])).toEqual([
      'Band/First/01 One.flac',
      'Band/First/02 Two.flac',
      'Recopilaciones/Hits/02 Guest.mp3',
    ]);
  });

  // Spec 173, REQ-5
  it('matches an ARTIST rule through a hand artist and ignores a replaced catalog link', async () => {
    const tracks = [
      track(20, 30, 5, [USER_A], 'Music/Other/A/01 Hand.flac', [], [7]),
      track(21, 31, 5, [USER_A], 'Music/Other/B/01 Replaced.flac', [8], [null]),
      track(22, 32, 5, [USER_A], 'Music/Other/C/01 Plain.flac', [8]),
    ];
    const paths = async (artistId: number) =>
      (
        await resolveDeviceTargets(
          {
            userId: USER_A,
            pathMusic: 'Music',
            rules: [rule('ARTIST', artistId)],
            tracks,
            playlists: [],
            matches: [],
          },
          async () => 1,
        )
      ).files.map((file) => file.devicePath);
    expect(await paths(7)).toEqual(['Other/A/01 Hand.flac']);
    expect(await paths(8)).toEqual(['Other/C/01 Plain.flac']);
  });

  it('covers with ALBUM that album only, and nothing when the user does not own it', async () => {
    expect(await devicePaths([rule('ALBUM', 14)])).toEqual([
      'Solo/Only/01 Solo.opus',
    ]);
    expect(await devicePaths([rule('ALBUM', 11)])).toEqual([]);
  });

  it('lists a track once when several rules cover it', async () => {
    const paths = await devicePaths([
      rule('ALL'),
      rule('ARTIST', SHARED_ARTIST),
      rule('ALBUM', 10),
    ]);

    expect(paths).toHaveLength(5);
    expect(new Set(paths).size).toBe(5);
  });

  it('keeps the playlist track when the ARTIST rule that also covered it is gone', async () => {
    const playlists = [
      {
        id: 1,
        userId: USER_A,
        name: 'Mix',
        entries: [{ position: 0, spotifyTrackId: 's2' }],
      },
    ];
    const matches = [{ spotifyTrackId: 's2', trackId: 2 }];

    const targets = await resolveDeviceTargets(
      input([rule('PLAYLIST', 1)], { playlists, matches }),
      everyFile,
    );

    expect(targets.files.map((file) => file.devicePath)).toEqual([
      'Band/First/02 Two.flac',
    ]);
  });

  it('writes a playlist in its own order, leaving out what has no match or no file', async () => {
    const playlists = [
      {
        id: 1,
        userId: USER_A,
        name: 'Road',
        entries: [
          { position: 3, spotifyTrackId: 's1' },
          { position: 0, spotifyTrackId: 's7' },
          { position: 1, spotifyTrackId: 'unmatched' },
          { position: 2, spotifyTrackId: 'unfiled' },
          { position: 4, spotifyTrackId: 'gone' },
          { position: 5, spotifyTrackId: 's7' },
        ],
      },
    ];
    const matches = [
      { spotifyTrackId: 's1', trackId: 1 },
      { spotifyTrackId: 's7', trackId: 7 },
      { spotifyTrackId: 'unfiled', trackId: 8 },
      { spotifyTrackId: 'gone', trackId: 5 },
    ];

    const targets = await resolveDeviceTargets(
      input([rule('PLAYLIST', 1)], { playlists, matches }),
      (path) => Promise.resolve(path === TRACKS[4].filePath ? null : 100),
    );

    expect(targets.playlists).toEqual([
      {
        fileName: 'Road.m3u8',
        entries: [
          'Solo/Only/01 Solo.opus',
          'Band/First/01 One.flac',
          'Solo/Only/01 Solo.opus',
        ],
      },
    ]);
    expect(targets.fileCount).toBe(2);
    expect(targets.totalBytes).toBe(200);
  });

  it('ignores a playlist of another user and gives colliding names distinct files', async () => {
    const playlists = [
      { id: 3, userId: USER_A, name: 'rock', entries: [] },
      { id: 1, userId: USER_A, name: 'Rock', entries: [] },
      {
        id: 2,
        userId: USER_B,
        name: 'Theirs',
        entries: [{ position: 0, spotifyTrackId: 's3' }],
      },
    ];

    const targets = await resolveDeviceTargets(
      input([rule('PLAYLIST', 1), rule('PLAYLIST', 2), rule('PLAYLIST', 3)], {
        playlists,
        matches: [{ spotifyTrackId: 's3', trackId: 3 }],
      }),
      everyFile,
    );

    expect(targets.files).toEqual([]);
    expect(targets.playlists.map((playlist) => playlist.fileName)).toEqual([
      'Rock.m3u8',
      'rock (2).m3u8',
    ]);
  });
});
