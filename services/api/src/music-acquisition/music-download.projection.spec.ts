import {
  MusicDownloadRow,
  MusicSourceView,
  musicTorrentFields,
  musicTrackFileFacts,
  SharingSource,
  sharedTorrentFacts,
  toMusicDownload,
  toMusicTrackDownload,
} from './music-download.projection';

const track = (id: number) => ({
  id,
  discNumber: 1,
  position: id,
  title: `Track ${id}`,
});

const row = (
  id: number,
  status: MusicDownloadRow['status'],
  progress: number,
): MusicDownloadRow => ({
  id,
  trackId: id,
  status,
  progress,
  errorKey: null,
  retryable: false,
  discardedAt: null,
  convertedAt: status === 'READY' ? new Date() : null,
  filedAt: null,
});

const view = (rows: MusicDownloadRow[]): MusicSourceView => ({
  source: { id: 1, kind: 'YOUTUBE_MUSIC', errorKey: null },
  album: { id: 7, title: 'Album', status: 'DOWNLOADING' },
  artistName: 'Artist',
  tracks: rows.map((r) => track(r.trackId)),
  rows,
  owned: true,
  compressionEnabled: true,
});

// This suite exists because the parent row's scale is silent: `MusicTrackDownload.progress` is 0..1
// (Spec 126, REQ-7) while every other `Download.downloadProgress` is 0..100, and `web` renders the
// parent bar from the latter. Averaging the children without rescaling projects a half-downloaded
// album as 0.5, which `web` draws as a near-empty bar with no error anywhere. The row's `kind` is
// silent too (Spec 131, REQ-11): a music torrent projected with a hard-coded `YOUTUBE_MUSIC` renders
// in `web` as a YouTube album, with no torrent state and no file picker, and nothing fails. A
// retired torrent (Spec 132, REQ-3) projected with its old hash offers controls on a torrent
// qBittorrent no longer holds, again with no error.
describe('toMusicDownload', () => {
  it('projects a half-downloaded album as downloadProgress 50 while children stay 0..1', () => {
    const download = toMusicDownload(
      view([
        row(1, 'READY', 1),
        row(2, 'DOWNLOADING', 0.5),
        row(3, 'QUEUED', 0),
      ]),
    );

    expect(download.downloadProgress).toBe(50);
    expect(download.musicTracks.map((child) => child.progress)).toEqual([
      1, 0.5, 0,
    ]);
  });

  // Spec 172, REQ-14
  it('reads the disc of a disc upload source and null for every other source', () => {
    const disc = view([]);
    disc.source = { ...disc.source, musicDiscNumber: 2 };

    expect(toMusicDownload(disc).discNumber).toBe(2);
    expect(toMusicDownload(view([])).discNumber).toBeNull();
  });

  // Spec 172, REQ-14: five disc sources of one album must not all read ERROR for one failed track
  it('reads the status of a disc source from its own tracks, not from the album', () => {
    const disc = view([row(1, 'READY', 1), row(2, 'READY', 1)]);
    disc.album = { ...disc.album, status: 'ERROR' };
    disc.source = { ...disc.source, musicDiscNumber: 2 };

    expect(toMusicDownload(disc).status).toBe('DOWNLOADED');

    const failing = view([row(1, 'READY', 1), row(2, 'ERROR', 0)]);
    failing.album = { ...failing.album, status: 'ERROR' };
    failing.source = { ...failing.source, musicDiscNumber: 5 };

    expect(toMusicDownload(failing).status).toBe('ERROR');
  });

  it('keeps the album status for a source that covers no single disc', () => {
    const whole = view([row(1, 'READY', 1)]);
    whole.album = { ...whole.album, status: 'ERROR' };

    expect(toMusicDownload(whole).status).toBe('ERROR');
  });

  it('leaves downloadProgress undefined when no track is live', () => {
    expect(toMusicDownload(view([])).downloadProgress).toBeUndefined();
  });

  it('reads kind off the source, so a music torrent is never projected as YouTube', () => {
    const torrent = {
      ...view([]),
      source: { id: 1, kind: 'TORRENT_FILE', errorKey: null },
    };

    expect(toMusicDownload(torrent).kind).toBe('TORRENT_FILE');
    expect(toMusicDownload(view([])).kind).toBe('YOUTUBE_MUSIC');
  });

  // Spec 131, REQ-11
  it('mirrors the torrent progress on every child before the scan, and stops once the source is scanned', () => {
    const live = { rawState: 'downloading', progress: 0.3, dlspeed: 2_048 };
    const source = (status: 'DOWNLOADING' | 'SCANNED') => ({
      id: 1,
      kind: 'TORRENT_SEARCH',
      errorKey: null,
      status,
      infoHash: 'a'.repeat(40),
      releaseTitle: 'Artist - Album [FLAC]',
      awaitingFileSelection: false,
      unmatchedFiles: ['Bonus.flac', 42],
    });
    const rows = [row(1, 'DOWNLOADING', 0), row(2, 'QUEUED', 0)];

    const downloading = toMusicDownload({
      ...view(rows),
      source: source('DOWNLOADING'),
      live,
    });
    expect(downloading.downloadProgress).toBe(30);
    expect(downloading.musicTracks.map((child) => child.progress)).toEqual([
      0.3, 0.3,
    ]);
    expect(downloading).toMatchObject({
      torrentState: 'downloading',
      downloadSpeed: 2_048,
      releaseTitle: 'Artist - Album [FLAC]',
    });
    expect(downloading.unmatchedFiles).toEqual(['Bonus.flac']);

    const scanned = toMusicDownload({
      ...view([row(1, 'READY', 1), row(2, 'ERROR', 0)]),
      source: source('SCANNED'),
      live,
    });
    expect(scanned.musicTracks.map((child) => child.progress)).toEqual([1, 0]);
    expect(scanned.downloadProgress).toBe(50);
  });

  // Spec 132, REQ-3
  it('projects a retired torrent with infoHash null and no file picker, even if the row still carries a hash', () => {
    const torrent = {
      infoHash: 'a'.repeat(40),
      awaitingFileSelection: true,
      retiredAt: null as Date | null,
    };
    const project = (fields: ReturnType<typeof musicTorrentFields>) =>
      toMusicDownload({
        ...view([]),
        source: {
          id: 1,
          kind: 'TORRENT_SEARCH',
          errorKey: null,
          status: 'SCANNED',
          releaseTitle: null,
          unmatchedFiles: null,
          ...fields,
        },
      });

    expect(project(musicTorrentFields(torrent))).toMatchObject({
      infoHash: 'a'.repeat(40),
      awaitingFileSelection: true,
    });

    const retired = project(
      musicTorrentFields({ ...torrent, retiredAt: new Date() }),
    );
    expect(retired.infoHash ?? null).toBeNull();
    expect(retired.awaitingFileSelection).toBe(false);
    expect(
      project(musicTorrentFields({ ...torrent, infoHash: null })).infoHash ??
        null,
    ).toBeNull();
  });

  it('projects a YouTube row with no file picker and no unmatched files', () => {
    expect(toMusicDownload(view([]))).toMatchObject({
      awaitingFileSelection: false,
      unmatchedFiles: [],
    });
  });
});

// This suite exists because a shared torrent's row (Spec 132, REQ-8) is silent in two ways. Each
// album scans its own files plus the unassigned ones, so every album's `unmatchedFiles` holds the
// unassigned files it did not match: copied through, a file one album matched still reads as
// unmatched on its sibling's row, and a file no album matched only shows on whichever row happens to
// be read. And `sharedWithAlbums` is the only thing that tells the user a Stop on this row stops
// other albums too; listing the row's own album, or none, renders with no error anywhere.
describe('sharedTorrentFacts', () => {
  const sharing = (
    id: number,
    albumId: number,
    albumTitle: string,
    unmatchedFiles: string[] | null,
    status: SharingSource['status'] = 'SCANNED',
  ): SharingSource => ({
    id,
    albumId,
    albumTitle,
    status,
    errorKey: null,
    unmatchedFiles,
  });

  it('names the other albums, ordered by title, never the row itself', () => {
    const sources = [
      sharing(1, 10, 'Pyromania', []),
      sharing(2, 20, 'Hysteria', []),
      sharing(3, 30, 'Adrenalize', []),
    ];

    expect(sharedTorrentFacts(2, sources).sharedWithAlbums).toEqual([
      'Adrenalize',
      'Pyromania',
    ]);
  });

  it('is empty for a single-album torrent and passes its unmatched files through', () => {
    const facts = sharedTorrentFacts(1, [
      sharing(1, 10, 'Hysteria', ['Hysteria/Bonus.flac', 'Extra.flac']),
    ]);

    expect(facts).toEqual({
      sharedWithAlbums: [],
      unmatchedFiles: ['Hysteria/Bonus.flac', 'Extra.flac'],
    });
  });

  it('lists its own unmatched files plus the unassigned files every scanned album left unmatched', () => {
    const sources = [
      sharing(1, 10, 'Pyromania', [
        'Pyromania/Bonus.flac',
        'Interview.flac',
        'Live.flac',
      ]),
      sharing(2, 20, 'Hysteria', ['Hysteria/Demo.flac', 'Interview.flac']),
    ];

    expect(sharedTorrentFacts(1, sources).unmatchedFiles).toEqual([
      'Pyromania/Bonus.flac',
      'Interview.flac',
    ]);
    expect(sharedTorrentFacts(2, sources).unmatchedFiles).toEqual([
      'Hysteria/Demo.flac',
      'Interview.flac',
    ]);
  });

  it('counts only scanned albums: one not yet scanned neither hides nor claims an unassigned file', () => {
    const sources = [
      sharing(1, 10, 'Pyromania', ['Interview.flac']),
      sharing(2, 20, 'Hysteria', null, 'DOWNLOADING'),
    ];

    expect(sharedTorrentFacts(1, sources).unmatchedFiles).toEqual([
      'Interview.flac',
    ]);
    expect(sharedTorrentFacts(2, sources).unmatchedFiles).toEqual([
      'Interview.flac',
    ]);
  });

  // Spec 132, REQ-6 REQ-8
  it('lists a file on the row of the album the user chose for its folder, not the one its name gives', () => {
    const sources = [
      sharing(1, 10, 'Pyromania', ['Hysteria/Demo.flac']),
      sharing(2, 20, 'Hysteria', []),
    ];
    const choices = [{ folder: 'Hysteria', albumId: 10 }];

    expect(sharedTorrentFacts(1, sources).unmatchedFiles).toEqual([]);
    expect(sharedTorrentFacts(1, sources, choices).unmatchedFiles).toEqual([
      'Hysteria/Demo.flac',
    ]);
    expect(sharedTorrentFacts(2, sources, choices).unmatchedFiles).toEqual([]);
  });

  it('reaches the projected row, and a row with no shared facts reads an empty list', () => {
    const shared = sharedTorrentFacts(1, [
      sharing(1, 10, 'Pyromania', ['Interview.flac']),
      sharing(2, 20, 'Hysteria', ['Interview.flac']),
    ]);

    expect(toMusicDownload({ ...view([]), shared })).toMatchObject({
      sharedWithAlbums: ['Hysteria'],
      unmatchedFiles: ['Interview.flac'],
    });
    expect(toMusicDownload(view([])).sharedWithAlbums).toEqual([]);
  });

  // Spec 147, REQ-5
  it('reads a filed track from an upload session as UPLOAD, never TORRENT', () => {
    const file = (kind: string | undefined, videoId: string | null = null) => ({
      id: 1,
      status: 'READY' as const,
      errorKey: null,
      discardedAt: null,
      relativePath: 'imports/x/01.flac',
      audioContainer: 'flac',
      audioCodec: 'flac',
      audioBitrateKbps: null,
      conversion: null,
      convertedAt: null,
      filedAt: new Date(),
      videoId,
      mediaSource: kind === undefined ? undefined : { kind },
    });

    expect(musicTrackFileFacts([file('LOCAL_FOLDER')]).source).toBe('UPLOAD');
    expect(musicTrackFileFacts([file('TORRENT_FILE')]).source).toBe('TORRENT');
    expect(musicTrackFileFacts([file(undefined)]).source).toBe('TORRENT');
    expect(
      musicTrackFileFacts([file('YOUTUBE_MUSIC', 'dQw4w9WgXcQ')]).source,
    ).toBe('YOUTUBE');
  });
});

// This suite exists because the hold deadline is silent: a row projected with a deadline after its
// album's wait ended (or for a row that is not held) makes `web` show "waiting for MusicBrainz" on a
// track that is already filing, with no error anywhere (Spec 157, REQ-4).
describe('toMusicDownload filingHeldUntil', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const since = new Date('2026-12-11T11:55:00Z');
  const holdingAlbum = {
    id: 7,
    title: 'Album',
    status: 'DOWNLOADING',
    source: 'ITUNES' as const,
    editionSource: null as 'MUSICBRAINZ' | null,
    enrichmentCheckedAt: null as Date | null,
    filingHoldSince: since,
  };
  const project = (
    held: boolean,
    album: Partial<typeof holdingAlbum>,
    at: Date = now,
  ) =>
    toMusicTrackDownload(
      { ...row(1, 'READY', 1), filingHeldAt: held ? since : null },
      track(1),
      { ...holdingAlbum, ...album },
      at,
    ).filingHeldUntil;

  it('reports the album deadline for a held row of a holding album', () => {
    expect(project(true, {})).toEqual(new Date('2026-12-11T12:05:00Z'));
  });

  it('is null for a row that is not held', () => {
    expect(project(false, {})).toBeNull();
  });

  it('is null once the album was enriched or the deadline passed', () => {
    expect(project(true, { enrichmentCheckedAt: now })).toBeNull();
    expect(project(true, {}, new Date('2026-12-11T12:06:00Z'))).toBeNull();
  });
});

// This suite exists because `assignableFiles` is the only thing `web` checks before showing the manual
// match selector (Spec 165, REQ-1 REQ-2): an offer on a YouTube source, a retired one, a non-owner's
// row or a disc image lets a person file a 45-minute image as one song, or a stranger assign files
// to somebody else's album, with no error anywhere; and a `trackDurationMs` read off the downloaded
// file instead of the catalog hides exactly the gap the feature exists to show.
describe('toMusicDownload assignableFiles', () => {
  const NOT_IN_TORRENT = 'error.music.not_in_torrent';
  const eligible = (): MusicSourceView => {
    const rows = [
      row(1, 'READY', 1),
      { ...row(2, 'ERROR', 0), errorKey: NOT_IN_TORRENT },
    ];
    return {
      source: {
        id: 1,
        kind: 'TORRENT_SEARCH',
        errorKey: null,
        status: 'SCANNED',
        musicTorrentId: 5,
        retiredAt: null,
        unmatchedFiles: ['a.flac', 'disc.flac', 'old.flac'],
        unmatchedFileFacts: [
          { path: 'a.flac', durationMs: 409_000, image: false },
          { path: 'disc.flac', durationMs: 2_700_000, image: true },
        ],
      },
      album: { id: 7, title: 'Album', status: 'DOWNLOADING' },
      artistName: 'Artist',
      tracks: rows.map((r) => track(r.trackId)),
      rows,
      owned: true,
      compressionEnabled: true,
    };
  };
  const assignable = (v: MusicSourceView) => toMusicDownload(v).assignableFiles;

  it('offers the listed files minus images, with null duration for a path that has no fact', () => {
    expect(assignable(eligible())).toEqual([
      { path: 'a.flac', durationMs: 409_000 },
      { path: 'old.flac', durationMs: null },
    ]);
  });

  it('offers a source whose scan found no match at all', () => {
    const v = eligible();
    v.source = {
      ...v.source,
      status: 'ERROR',
      errorKey: 'error.music.torrent_no_match',
    };

    expect(assignable(v)).toHaveLength(2);
  });

  it('reads a duration from a sharing source when this source has no fact for the path', () => {
    const v = eligible();
    v.source = { ...v.source, unmatchedFileFacts: null };
    v.sharing = [
      {
        id: 2,
        albumId: 8,
        albumTitle: 'Other',
        status: 'SCANNED',
        errorKey: null,
        unmatchedFiles: ['a.flac'],
        unmatchedFileFacts: [
          { path: 'a.flac', durationMs: 1000, image: false },
        ],
      },
    ];

    expect(assignable(v)[0]).toEqual({ path: 'a.flac', durationMs: 1000 });
  });

  it.each([
    [
      'the caller is not an owner',
      (v: MusicSourceView) => ({ ...v, owned: false }),
    ],
    [
      'the source is a YouTube source',
      (v: MusicSourceView) => ({
        ...v,
        source: { ...v.source, kind: 'YOUTUBE_MUSIC' },
      }),
    ],
    [
      'the source is an upload',
      (v: MusicSourceView) => ({
        ...v,
        source: { ...v.source, kind: 'LOCAL_FOLDER' },
      }),
    ],
    [
      'the source has no torrent row',
      (v: MusicSourceView) => ({
        ...v,
        source: { ...v.source, musicTorrentId: null },
      }),
    ],
    [
      'the source is retired',
      (v: MusicSourceView) => ({
        ...v,
        source: { ...v.source, retiredAt: new Date() },
      }),
    ],
    [
      'the source is still scanning',
      (v: MusicSourceView) => ({
        ...v,
        source: { ...v.source, status: 'READY' as const },
      }),
    ],
    [
      'the source failed with another key',
      (v: MusicSourceView) => ({
        ...v,
        source: {
          ...v.source,
          status: 'ERROR' as const,
          errorKey: 'error.music.cue_invalid',
        },
      }),
    ],
    [
      'no track reads not_in_torrent',
      (v: MusicSourceView) => ({
        ...v,
        rows: v.rows.map((r) => ({
          ...r,
          status: 'READY' as const,
          errorKey: null,
        })),
      }),
    ],
    [
      'the only not_in_torrent row was discarded',
      (v: MusicSourceView) => ({
        ...v,
        rows: v.rows.map((r) =>
          r.errorKey === NOT_IN_TORRENT ? { ...r, discardedAt: new Date() } : r,
        ),
      }),
    ],
  ])('is empty when %s', (_name, mutate) => {
    expect(assignable(mutate(eligible()))).toEqual([]);
  });

  it('keeps the plain unmatched list whatever assignableFiles says', () => {
    const v = { ...eligible(), owned: false };

    expect(toMusicDownload(v).unmatchedFiles).toEqual([
      'a.flac',
      'disc.flac',
      'old.flac',
    ]);
  });

  it('projects the catalog duration of the track, never the downloaded file duration', () => {
    const child = toMusicTrackDownload(
      { ...row(2, 'ERROR', 0), errorKey: NOT_IN_TORRENT, matchedByHand: true },
      { ...track(2), durationMs: 432_000 },
    );

    expect(child.trackDurationMs).toBe(432_000);
    expect(child.matchedByHand).toBe(true);
    expect(toMusicTrackDownload(row(3, 'READY', 1), track(3))).toMatchObject({
      trackDurationMs: null,
      matchedByHand: false,
    });
  });
});
