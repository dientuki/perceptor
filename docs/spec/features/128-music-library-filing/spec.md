---
title: Music tags, cover and library filing
spec_version: 0.1.2
author: Juan "Dientuki" Farias
created_at: 2026-11-29
last_updated: 2026-11-29
status: Implemented
services: [api, worker, web]
---

# SPEC: Music tags, cover and library filing (`spec.md`)

## Context & Goal

`126-youtube-music-acquisition` downloads a track into the downloads root and `127-music-audio-format`
brings it to its final format there (`MusicTrack.status` reads `DOWNLOADED` once
`musicTrackConverted` recorded the file). Nothing takes it further: no track ever reaches the
library, none carries a tag or a cover, and `COMPLETED` (left to "M4" by `126`) is never written.
This spec is that M4 (`docs/spec/music/M4-music-library-filing.md`). It closes the music half of
the "Transcode" and "Notify media server" stages of the root `CLAUDE.md` pipeline table, the part
that is the product for films: a normalized output, named, tagged and filed the same way whatever
its source.

The reference layout is the administrator's own hand-kept library (`~/Music`, about 5 200 MP3s in
195 artist folders), measured on 2026-11-29. It is flat under each album: `Artist/Album/NN Title.mp3`,
with a disc prefix only when the album has more than one disc (`Metallica/S&M/2-09 Enter Sandman.mp3`,
`Metallica/Garage Inc/1-01 Free Speech For The Dumb.mp3`), no year in the album folder, and albums
credited to *Various Artists* gathered under `Recopilaciones/Album/` with no artist level
(`Recopilaciones/Burlesque/02 Welcome To Burlesque.mp3`). A single-artist best-of stays under its
artist (`Whitney Houston/I Will Always Love You_ The Best of …`). A `:` in a name became `_`
(`Dream Theater/Metropolis Pt.2_ Scenes From A Memory`, `Regina Spektor/11_11`). Its tags are ID3v2.3:
title, artist (the track's own credit: `Cher` on the *Burlesque* soundtrack), album artist
(`Various Artists` there), album, track `N/total`, disc `N/total`, a year, one genre, `compilation = 1`
on a Various Artists album, and an embedded front cover of 200×200 to 500×500 JPEG. No `cover.jpg`
sits in any folder. That layout is the default; an administrator can pick one of a short, fixed set
of others.

Once this ships, a track that reaches its final format is tagged from the catalog (never from the
YouTube title), gets the album's cover embedded, and is moved into a `path_music` folder under the
destinations root, after which the track reads `COMPLETED` and its album follows. A track whose file
is already in the library, for example because `path_music` points at an existing hand-kept
collection, is adopted as `COMPLETED` without downloading anything. The configured media server is
told about the album folder.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Settings)**: The settings catalog must gain three installation-wide keys, read and
      written through the existing `settings`/`updateSettings` operations (admin-only, unchanged):
      - `path_music`: a `path` segment relative to the library root (Article V), the same kind as
        `path_movies`/`path_shows`/`path_shorts`. Seeded `Music`. Edited in Settings beside the other
        three folders, under the "music enabled" switch.
      - `music_library_layout`: one of `perceptor`, `album_year`, `disc_folders` (REQ-3). Default
        `perceptor`. Edited on Settings → Música, beside `127`'s format.
      - `music_compilations_folder`: the folder name for Various Artists albums (REQ-4). Seeded
        `Recopilaciones`. A single non-empty path segment: no `/`, no `\`, not `.` or `..`, no
        leading or trailing space, at most 255 bytes. Edited on Settings → Música.

      There is no per-user or per-album override: the library is shared by every owner.
- [ ] **REQ-2 (When filing happens)**: Each time a track reaches its final format
      (`musicTrackConverted`, `127`), `api` must file it into the library. While a track waits for
      or runs its filing it keeps reading `DOWNLOADED`. Once its file is in the library it reads
      `COMPLETED`, and an album reads `COMPLETED` once every one of its tracks does. A filing that
      fails leaves the track `ERROR` with the error's key (Errors table), the converted file
      untouched in the downloads root, and a Retry that files again without downloading or
      converting again.
- [ ] **REQ-3 (Layouts)**: The destination of a track, relative to `path_music`, must follow the
      active `music_library_layout`. `D` is the track's disc number, `NN` its position on the disc,
      zero-padded to two digits (three when that disc has 100 tracks or more). "Multi-disc" means
      the album's edition has more than one medium. `Year` is the year of the album's
      `firstReleaseDate`; a layout that uses it and an album with no date omits ` (Year)`.

      | Layout | Single disc | Multi-disc |
      | :-- | :-- | :-- |
      | `perceptor` | `Artist/Album/NN Title.ext` | `Artist/Album/D-NN Title.ext` |
      | `album_year` | `Artist/Album (Year)/NN - Title.ext` | `Artist/Album (Year)/D-NN - Title.ext` |
      | `disc_folders` | `Artist/Album (Year)/NN - Title.ext` | `Artist/Album (Year)/Disc D/NN - Title.ext` |

      `Artist` is the album's artist name (`MusicArtist.name`, not its sort name). `Title` is the
      catalog track title and `Album` the catalog album title, never the YouTube title. `.ext` is the
      final file's standard extension from `127` (`.opus`, `.ogg`, `.m4a`, `.mp3`, `.flac`).
      These three are the whole set (confirmed 2026-11-29).
- [ ] **REQ-4 (Various Artists)**: An album whose artist is MusicBrainz's *Various Artists*
      (`89ad4ac3-39f7-470e-963a-56509c546377`) must be filed under `music_compilations_folder` in
      place of the `Artist` level, in every layout (`Recopilaciones/Burlesque/02 Welcome To
      Burlesque.opus`). An album by one artist stays under that artist whatever its MusicBrainz type,
      a compilation, a soundtrack or a live album included.
- [ ] **REQ-5 (Safe names)**: Every name segment (artist, album, title, the compilations folder) must
      be made safe by the same rule films use (`services/worker/src/paths/build-output-path.ts`'s
      `sanitize`), plus `#`, which the administrator's earlier organising script also removed
      because these characters break phone players (decided 2026-11-29):
      - `:`, `-`, `'`, `#`, `<`, `>`, `"`, `/`, `\`, `|`, `?`, `*` and control characters are removed
        (`AC/DC` files as `ACDC`, `Rock 'N' Roll Damnation` as `Rock N Roll Damnation`);
      - runs of whitespace collapse to one space, and leading and trailing spaces and dots are
        trimmed (`Garage Inc.` files as `Garage Inc`);
      - a segment left empty becomes `_`;
      - a segment longer than 255 bytes in UTF-8 is cut at a character boundary, keeping the
        extension of a file name. `~/Music`'s 40-character truncation is not reproduced.

      The rule applies to the names only. The separators the layouts add themselves (`D-NN`,
      ` - `, ` (Year)`) are written after it and kept. Letters, accents, non-Latin scripts and other
      punctuation (`&`, `!`, `,`, `.` inside a name, `(`, `)`) are kept. Tags (REQ-7) carry the
      catalog names unchanged; only paths are sanitized. Adding `#` to the films' rule is not part of
      this spec.
- [ ] **REQ-6 (One folder per album)**: All the tracks of an album must land in the same folder, even
      when they are filed days apart. The album's folder is fixed the first time one of its tracks is
      filed or adopted, and later tracks reuse it, even after the layout setting, the album's
      edition, its title or its artist's name changed. Existing artist and album folders are matched
      case-insensitively: when `Daft Punk/Discovery` exists, a track of `Daft punk`'s `discovery` goes
      there rather than into a second folder.
- [ ] **REQ-7 (Tags)**: Every filed file must carry these tags, all from the catalog:

      | Tag | Value |
      | :-- | :-- |
      | title | the track title |
      | artist | the track's own artist credit, as MusicBrainz writes it (join phrases included, `Cher feat. …`); the album's artist when the track has none |
      | album artist | the album's artist name (`Various Artists` for REQ-4's albums) |
      | album | the album title |
      | track | `N/total`, total being the number of tracks on that disc |
      | disc | `D/total`, total being the number of media of the edition (`1/1` on a single disc, as `~/Music`) |
      | date | the year of `firstReleaseDate`, omitted when unknown |
      | genre | up to three genres (REQ-8) |
      | ISRC | the track's first ISRC, omitted when it has none |
      | compilation | `1` on a REQ-4 album only |
      | MusicBrainz ids | recording (`MUSICBRAINZ_TRACKID`), release (`MUSICBRAINZ_ALBUMID`, the edition), release group (`MUSICBRAINZ_RELEASEGROUPID`), track artists (`MUSICBRAINZ_ARTISTID`) and album artist (`MUSICBRAINZ_ALBUMARTISTID`), in the names MusicBrainz Picard writes |

      The container decides the tag format: ID3v2.3 for MP3 (what `~/Music` uses and Rhythmbox and
      VLC read), Vorbis comments for Opus, Ogg Vorbis and FLAC, iTunes atoms for M4A. A tag the
      catalog cannot fill is omitted, never written empty. Any tag the downloaded file already
      carried (yt-dlp's or YouTube's) is removed. Tagging never re-encodes: the audio stream is
      copied bit for bit.
- [ ] **REQ-8 (Genres)**: The genre tag must hold the album's MusicBrainz genres with the most votes,
      up to three, most-voted first, ties broken by name. An album with no genre takes its artist's
      the same way; with neither, the tag is omitted. Vorbis comments and iTunes atoms carry one value
      per genre. MP3 carries only the most-voted genre in one `TCON`, as every file in `~/Music`
      does: ID3v2.3 has no portable multi-value genre (decided 2026-11-29).
- [ ] **REQ-9 (Cover)**: Every filed file must embed the album's front cover as a JPEG of at most
      500×500, the aspect kept, never upscaled, marked as the front cover. The cover is the edition's
      front image on the Cover Art Archive, falling back to the release group's. It is fetched once
      per album, not once per track. An album with no cover, or whose cover cannot be fetched or
      decoded, is filed without one and without an error. No `cover.jpg` or other sidecar is
      written into the album folder.
- [ ] **REQ-10 (Adopt what the library already holds)**: A track whose file is already in the library
      must read `COMPLETED` without being downloaded or overwritten. A track is held when its album
      folder (REQ-6, matched case-insensitively) holds a regular audio file (`.mp3`, `.opus`, `.ogg`,
      `.m4a`, `.flac`) whose name starts with that track's number prefix under the active layout
      (`2-09 `, `09 - `…), whatever the title after it and whatever the format. Two checks:
      - before a track is queued for download (`downloadMusicAlbum`/`downloadMusicTrack`, `126`), a
        held track is marked `COMPLETED` and gets no download, so a hand-kept library costs no
        YouTube request;
      - at filing time, when the destination or a held file already exists, the existing file is
        left exactly as it is (Article XII), the track is recorded as `COMPLETED` pointing at it, and
        the converted file in the downloads root is deleted.

      An adopted file is never retagged, renamed, moved or given a cover.
- [ ] **REQ-11 (Media server)**: After filing, `api` must tell the configured media server (`072`:
      none, Jellyfin or Plex) about the album folder, as a host path through
      `MediaRootsService.containerToHostPath()`. It tells it once per album when no other track of
      that album is still queued, downloading, converting or filing, and not once per track. A
      failed notification is logged and changes no status. An adoption (REQ-10) notifies nothing.
- [ ] **REQ-12 (Track data)**: Each track must carry its artist credit as MusicBrainz writes it and
      the MusicBrainz ids of its credited artists, read from the same release lookup `125` already
      makes (no extra MusicBrainz request at registration or on an edition switch). Each album and
      artist genre must carry MusicBrainz's vote count, from the same lookups `125` already makes.
- [ ] **REQ-13 (Visible to the user)**: The album page and "Mi música" (`126`) must show `COMPLETED`
      tracks and albums with the label films use. An administrator sees, on the album page, each
      filed track's library path as a host path (Article V: never the container path). A track's
      `ERROR` from filing shows its last error with Retry, in `/downloads` and on the album page, as
      `127`'s conversion errors do.
- [ ] **REQ-14 (Removal)**: Removing an album or artist (`067`'s rules, as `126` applied them) must
      never touch a filed or adopted file (Article XII). Switching an album's edition must not move,
      rename or delete a filed file; tracks of the new edition that are not held are filed into the
      album's existing folder (REQ-6).

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Who writes the library)**: Only `worker` writes under the destinations root, as for
      films (`api` mounts it read-only). The filing runs on `127`'s `music-convert` queue
      (concurrency 1), so it never waits behind a video encode. `api` decides the destination (REQ-3
      to REQ-6, REQ-10's prefix) and hands the worker a resolved `outputRoot` and relative path stem
      (Article V); the worker appends the extension and knows no layout. The adoption check before a
      download is `api`'s, read through its read-only mount.
- [ ] **NFR-2 (Atomic and write-only)**: The worker writes the tagged file to `<final>.part.<ext>`
      beside its destination and renames it into place, refusing to rename over an existing file
      (that case is REQ-10's adoption). The `.part` file is removed on every failure or cancellation.
      Nothing else under the destinations root is removed or overwritten. This scratch site is named
      by constitution Article XII as of v1.10.1, at `services/worker/src/jobs/music-file.job.ts`; the
      job must live at that path or the Check line moves with it.
- [ ] **NFR-3 (Cover fetch)**: `api` fetches the cover (it already holds the Cover Art Archive URL,
      `125`) and stages the original under `.perceptor/music-cover/` in the downloads root; the
      worker resizes and embeds it. The worker makes no Internet request. The staged cover is deleted
      when no track of its album is waiting for filing.
- [ ] **NFR-4 (Crash recovery)**: A filing interrupted by a worker crash must recover the way `127`'s
      conversion does (NFR-2 there): on the worker's boot announcement, `api` requeues a filing left
      running, once; a second orphaning of the same row fails it with `error.music.file_interrupted`.
      The leftover `.part` file is cleared before every filing.
- [ ] **NFR-5 (Idempotent reports)**: Every report the worker sends for a filing is safe to receive
      more than once and is retried until `api` acknowledges it, as for `127`'s conversion reports.
- [ ] **NFR-6 (Backfill)**: Tracks and genres registered before this spec carry no artist credit and
      no vote count. A one-time pass at `api`'s boot re-reads each such album's edition and release
      group through `125`'s MusicBrainz gate (at least 1.1 s per request), fills both, and records
      that it did so; until it reaches an album, that album files with the album artist as track
      artist and genres ordered by name. A failed lookup leaves the album for the next boot.
- [ ] **NFR-7 (Settings take effect for new files only)**: Changing `path_music`,
      `music_library_layout` or `music_compilations_folder` moves nothing already filed (Article XII).
      It applies to albums with no filed or adopted track yet (REQ-6 keeps the others in their
      folder). Settings → Música says so beside the two fields.
- [ ] **NFR-9 (Tracks converted before this spec)**: Every track `127` left `DOWNLOADED` (converted,
      never filed) must be filed on `api`'s first boot after the upgrade, by the same boot pass
      pattern as `127`'s NFR-1, without any user action; a second boot enqueues nothing.
- [ ] **NFR-8 (Tests where failure is silent)**: The destination rule (REQ-3 to REQ-6, REQ-10's
      prefix) and the tag set (REQ-7, REQ-8) need tests: a bug in either files a whole library under
      wrong names, splits an album, or leaves tags players misread, with no error anywhere. The
      refusal to rename over an existing file needs a test against a real temporary directory, since
      a bug there overwrites a library file.

## GraphQL Contract Delta

### Settings catalog

No SDL change for the settings. Three keys join the catalog read and written through
`settings`/`updateSettings` (admin-only, unchanged):

| Key | Kind | Values | Default |
| :-- | :-- | :-- | :-- |
| `path_music` | path (library root) | a segment relative to the library root | `Music` |
| `music_library_layout` | enum | `perceptor`, `album_year`, `disc_folders` | `perceptor` |
| `music_compilations_folder` | folder name | one safe path segment (REQ-1) | `Recopilaciones` |

`web` sends `music_library_layout` and `music_compilations_folder` on every save of the Música tab,
and `path_music` with the other folder paths.

### Status values

`MusicTrack.status` and `MusicAlbum.status` stay `String!`. They may now read `COMPLETED`, which
consumers already show for films and episodes.

### New and changed types

```graphql
type MusicTrack {
  # existing fields unchanged

  """
  Host path of the filed or adopted file. Admin-only; null for other callers and while the track
  has no file in the library.
  """
  libraryPath: String

  """The track's artist credit as MusicBrainz writes it; null when the catalog has none."""
  artistCredit: String
}

"""Service-only (SERVICE_TOKEN). Read by the worker when it starts filing a track."""
type MusicFileDetails {
  """MusicTrackDownload id."""
  id: Int!
  """Resolved container path of the converted file inside the downloads root."""
  inputPath: String!
  """
  Resolved container path of the destinations root. Not `path_music` itself: an album keeps the
  folder it was first filed under even after `path_music` changes (REQ-6, NFR-7).
  """
  outputRoot: String!
  """
  Destination relative to `outputRoot`, without extension, already made safe (REQ-5) and starting
  with the album's library folder, e.g. `Music/Metallica/S&M/2-09 Enter Sandman`.
  """
  relativeStem: String!
  """
  File-name prefixes that mean "this track is already held" in the destination folder
  (REQ-10), e.g. ["2-09 "]. Compared case-insensitively.
  """
  heldPrefixes: [String!]!
  """Resolved container path of the staged cover in the downloads root; null when there is none."""
  coverPath: String
  tags: MusicFileTags!
}

"""Service-only. Every field the worker writes (REQ-7); null or empty means omit."""
type MusicFileTags {
  title: String!
  artist: String!
  albumArtist: String!
  album: String!
  trackNumber: Int!
  trackTotal: Int!
  discNumber: Int!
  discTotal: Int!
  year: Int
  """Most-voted first, at most three."""
  genres: [String!]!
  isrc: String
  compilation: Boolean!
  recordingMbid: String!
  releaseMbid: String!
  releaseGroupMbid: String!
  artistMbids: [String!]!
  albumArtistMbid: String!
}

type Query {
  """Service-only."""
  musicFileDetails(id: Int!): MusicFileDetails!
}

type Mutation {
  """Service-only. The worker took the filing job; the row reads as running."""
  musicFileStarted(id: Int!): Boolean!

  """
  Service-only. The file is in the library (or an existing one was kept: `adopted`, REQ-10).
  `api` then deletes the converted input from the downloads root; the worker never does.
  """
  musicTrackFiled(
    id: Int!
    """Relative to `outputRoot`, extension included."""
    relativePath: String!
    adopted: Boolean!
  ): Boolean!

  """Service-only. Nothing was written to the library; the converted input is untouched."""
  musicFileFailed(id: Int!, errorKey: String!, retryable: Boolean!): Boolean!
}
```

### Queue payload (frozen like the SDL, Article VIII)

- Queue `music-convert` (`127`), new job name `music-file`, payload `{ trackDownloadId: number }`,
  produced by `api`, consumed by `worker` only. `api`'s `src/queue/types.ts` and `worker`'s copy
  carry it.
- Pub/sub channel `music-convert:cancel` (`127`) also cancels a running `music-file` job, same
  message `{ trackDownloadId: number }`.

### Errors

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `updateSettings` with `music_library_layout` outside the three values | `BadRequestException`, `error.setting.expected_enum` (existing) | existing copy |
| `updateSettings` with `music_compilations_folder` empty, with `/`, `\`, `.`/`..`, edge spaces or over 255 bytes | `BadRequestException`, new `error.setting.expected_folder_name` | `El valor de {key} tiene que ser un nombre de carpeta válido, sin barras` |
| `updateSettings` with a `path_music` outside the library root | existing path-setting errors | existing copy |
| Writing, tagging or renaming the file failed (as `lastError` on the track) | report key `error.music.file_failed`, retryable | `No se pudo guardar el tema en la biblioteca. Probá de nuevo.` |
| The converted input is missing from the downloads root | report key `error.music.file_input_missing`, retryable: Retry downloads again | `No se encontró el archivo descargado. Reintentá para descargarlo de nuevo.` |
| A filing was orphaned by a worker crash twice in a row | report key `error.music.file_interrupted`, retryable | `El guardado en la biblioteca se interrumpió dos veces seguidas.` |
| A report or `musicFileDetails` for a row discarded, deleted or superseded | `NotFoundException`, `error.music.download_gone` (existing, `126`) | not shown: the worker abandons silently |
| `musicFileDetails` or any of the three report mutations called by a signed-in user | `error.auth.unauthenticated` (existing) | not shown |

What each consumer does with them:

- **`worker`**: `download_gone` → abandon silently, remove its `.part`, report nothing more. Any other
  error from a report → retry the report until acknowledged (NFR-5). A failure of its own →
  `musicFileFailed` with a key above, never a raw FFmpeg or filesystem message. A missing cover file
  is not a failure (REQ-9).
- **`web`**: the three new report keys show as the track's last error in `/downloads` and on the
  album page, with Retry where `retryable`; `api` decides whether Retry files again or downloads
  again. `expected_folder_name` shows on the Música tab's save. `libraryPath` shows to an admin only,
  `artistCredit` on the album page's track list when it differs from the album artist.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrack` | new `artistCredit` (`VarChar(1024)`) | nullable | Yes, NFR-6's boot pass |
| `MusicTrack` | new `artistMbids` (`Json`, list of MBIDs) | default `[]` | Yes, NFR-6 |
| `MusicTrack` | new `filePath` (relative to the destinations root, extension included) | nullable; set on filing or adoption | No |
| `MusicAlbum` | new `libraryFolder` (relative to the destinations root), fixed at the first filed or adopted track (REQ-6) | nullable | No |
| `MusicAlbum` | new `metadataBackfilledAt` (`DateTime`), NFR-6's marker | nullable | Set by the pass |
| `MusicAlbumGenre`, `MusicArtistGenre` | new `votes` (`Int`) | default `0` | Yes, NFR-6 |
| `MusicTrackDownload` | new `fileStartedAt` (`DateTime`), `fileOrphanCount` (`Int`), `filedAt` (`DateTime`) | nullable / `0` / nullable | No |
| `Setting` rows | `path_music = Music`, `music_library_layout = perceptor`, `music_compilations_folder = Recopilaciones`, via the seed | — | Seed only |

## Acceptance Criteria

- [ ] **AC-1**: On a fresh install, `settings` returns `path_music = Music`,
      `music_library_layout = perceptor` and `music_compilations_folder = Recopilaciones`. Settings
      shows the music folder beside the film/series/shorts folders and the other two on the Música
      tab.
- [ ] **AC-2**: With the defaults, downloading *Metallica — S&M* (two discs) leaves
      `<library>/Music/Metallica/S&M/1-01 The Ecstasy of Gold.opus` … `2-10 Battery.opus` (titles as
      MusicBrainz spells them), every track and the album read `COMPLETED`, and nothing of the album
      is left in the downloads root.
- [ ] **AC-3**: `ffprobe` on `2-09 Enter Sandman.opus` from AC-2 shows title `Enter Sandman`, artist
      and album artist `Metallica`, album `S&M`, track `9/10`, disc `2/2`, the year `1999`, up to
      three genres, the MusicBrainz ids, and an attached front cover no larger than 500×500; its
      audio stream's MD5 (`ffmpeg -map 0:a -f md5`) equals the converted file's before filing.
- [x] **AC-4**: A single-disc album files as `Artist/Album/NN Title.ext` with no disc prefix and
      `disc 1/1` in its tags.
- [ ] **AC-5**: With `music_library_layout = disc_folders`, a newly downloaded two-disc album files as
      `Artist/Album (Year)/Disc 1/01 - Title.ext`; an album that already had a track filed under
      `perceptor` keeps its folder.
- [ ] **AC-6**: A Various Artists album (the *Burlesque* soundtrack) files under
      `Music/Recopilaciones/Burlesque/`, with album artist `Various Artists`, each track's own artist
      (`Cher`) and `compilation = 1`; a single-artist best-of stays under its artist's folder.
- [ ] **AC-7**: *AC/DC*'s `Rock 'N' Roll Damnation` files as `ACDC/…/NN Rock N Roll Damnation.ext`, a
      title with `:`, `#` or `?` files without them, and a title with a trailing dot files without
      it, while the file's tags keep `AC/DC` and the original title.
- [ ] **AC-8**: With `path_music` pointed at a copy of `~/Music`, downloading *Daft Punk — Discovery*
      queues no download for the tracks whose `NN ` file exists under `Daft Punk/Discovery`, reads
      them `COMPLETED` straight away, and leaves those files byte-identical (`sha256sum` before and
      after).
- [ ] **AC-9** (failure path): With the music library folder made read-only on the host, a track's
      filing ends `ERROR` with "No se pudo guardar el tema en la biblioteca. Probá de nuevo.", no
      `.part` file remains, and the converted file is still in the downloads root. After restoring
      the permission, Retry files it with no new YouTube request.
- [ ] **AC-10** (failure path): `updateSettings` with `music_compilations_folder = "a/b"` fails with
      `error.setting.expected_folder_name` and writes nothing.
- [ ] **AC-11** (failure path): Killing the worker container during a filing, then starting it,
      requeues that filing once and completes it; doing it twice on the same track ends it
      `ERROR` with `error.music.file_interrupted`.
- [ ] **AC-12**: With Jellyfin configured and its music library pointed at `path_music`, the album
      from AC-2 appears in Jellyfin after its last track is filed, through one notification for the
      album folder (`api` log), not one per track.
- [ ] **AC-13**: An album with no cover on the Cover Art Archive files with no attached picture and no
      error.
- [ ] **AC-14**: Removing the album from AC-2 as its last owner deletes its rows and leaves every file
      under `Music/Metallica/S&M/` in place.
- [ ] **AC-15**: VLC and Rhythmbox, opening the files from AC-2 (Opus) and from an MP3 run of the same
      album (`music_conversion_enabled` on, `music_format = mp3`), show title, artist, album, track
      and disc numbers, year, genre and cover.
- [x] **AC-16**: After upgrading an install with albums registered under `125`–`127`, the boot pass
      fills `artistCredit` and genre `votes` for each of them, one MusicBrainz request at a time
      (`api` log), and a second boot does not repeat it.

## Out of Scope

- **A free-form naming template.** The layouts are a fixed enum, decided on 2026-11-29: a template
  parser is a new way to file a whole library under broken names, for no shape the presets miss today.
  A new preset is a one-line enum addition in a later spec.
- **Reorganizing or retagging files already in the library.** Article XII: a changed setting, a new
  edition, a corrected title or a better cover applies to files filed from then on. A library-wide
  retag would need its own spec and an Article XII amendment, as `123` did for Matroska tags.
- **Matching a hand-kept library by title or audio fingerprint.** REQ-10 adopts by album folder and
  track number only. A folder spelled differently from MusicBrainz (`Garage Inc` vs `Garage Inc.` is
  handled by REQ-5; `AC DC` vs `ACDC` or a translated title is not) is not adopted, and its tracks are downloaded into a
  second folder.
- **Reconciling `COMPLETED`/`MISSING` against the media server** (`069` for films). Jellyfin's and
  Plex's music libraries are not indexed by `072`'s media-server index; REQ-10's filesystem check is
  the only source of "already held".
- **ReplayGain or loudness tags.** They need an analysis pass over every track and players disagree
  on them; a later spec if wanted.
- **Lyrics, `cover.jpg`/`folder.jpg` sidecars, artist images.** `~/Music` has none.
- **Navidrome or another music-only server.** Jellyfin and Plex only, as `072` configured them.
- **Format and conversion.** `127`. **Phone sync.** M7. **Torrent-sourced albums.** M6, which will
  file through this spec unchanged.

## Amendments

### 0.1.2 — 2026-11-29 (before approval, during `/plan-feature`)

- NFR-9 added: tracks `127` left converted but never filed are filed by a boot pass. Without it they
  would stay `DOWNLOADED` forever after the upgrade.
- `MusicFileDetails.outputRoot` is the destinations root, not `path_music`, and `relativeStem`
  starts with the album's library folder, so an album keeps its folder after `path_music` changes.
- `musicTrackFiled`'s description states that `api`, not the worker, deletes the converted input,
  as `127` does for its own input.

### Spec 164 (2026-12-13)

- **ISRC removed (2026-12-13, spec `164`).** `164` supersedes every passage of this spec that reads, stores, exposes or writes an ISRC: `MusicTrack.isrcs` and the ISRC tag no longer exist, and the matching acceptance criteria no longer apply.
