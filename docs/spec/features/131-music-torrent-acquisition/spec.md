---
title: Music acquisition by torrent
spec_version: 0.1.3
author: Juan "Dientuki" Farias
created_at: 2026-12-02
last_updated: 2026-12-02
status: Approved
services: [api, web, worker, music]
---

# SPEC: Music acquisition by torrent (`spec.md`)

## Context & Goal

`126-youtube-music-acquisition` made YouTube Music the main way to acquire music, one track at a
time. Some albums cannot be acquired that way: YouTube Music does not carry them, or carries only
some tracks. Those tracks end in `ERROR` with `error.music.no_match` (`126` REQ-4), and today the
only remedy is to find each video by hand. YouTube also only serves lossy audio, so an installation
whose `music_format` is `flac` (`127`) can never get a lossless file, even though `127`'s rule
already keeps FLAC as FLAC and converts it down cleanly to Opus or MP3. This spec is the sketch
`docs/spec/music/M6-music-torrent-fallback.md`, which stays beside it as the reference the music
tests are written against.

The stack already has everything a torrent needs: Prowlarr (`indexer`) with FlareSolverr, qBittorrent
(`torrent`), the completion hook (`torrentCompleted`), `047`'s confined delete, and for music the
conversion (`127`) and filing (`128`) steps that start from a file in the downloads root. A music
torrent is normally a whole album, so a torrent source is an album source, the same shape `126`
already gives a YouTube source: one `MediaSource` per album with one `MusicTrackDownload` per track.
What is new is finding the release (searching Prowlarr's music categories and ranking releases by
audio format), choosing which files of the torrent to download when it holds more than the album,
and, once the torrent is complete, telling which file is which track. The `worker` reads each audio
file with `ffprobe` (duration, codec, disc/track/title tags) and `api` does the matching against
the album's tracklist. A matched file then goes through `127` and `128` exactly as a YouTube
download does. A file that matches nothing is reported, never guessed.

A user starts it from the album page. With an administrator's opt-in, `api` also chooses it on its
own: an album acquisition first matches every track on YouTube Music without downloading, and goes
to YouTube only when the whole album is there, to the best torrent otherwise. An album has one
source at a time, of either kind. The `music` service's only change is that match-only first pass. The territory is `api`'s `src/indexer/` and `src/clients/indexer/` (music categories and
ranking), `src/clients/torrent/` (file priorities), `src/music-acquisition/` and `src/downloads/`
(the torrent source, its completion, the matching, the controls), the `worker`'s queue consumers (a
read-only scan job) and in `web` the album page, the Settings → Torrent manager indexer catalog
(`112`) and `/downloads`. In the root `CLAUDE.md` pipeline table, "Find release", "Download",
"Detect completion" and "Scan files" gain a music torrent path. "Transcode", "Notify media server"
and "Browse library" are unchanged: they receive a music file the way `127`/`128` already do.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Music indexers)**: The admin indexer catalog (`112`) must also offer public torrent
      definitions that carry a music category (Prowlarr's 3000–3999), labelled `MUSIC`, beside
      `MOVIES`, `TV` and `ANIME`. A definition with only music categories is now offered. Nothing
      else about `112`'s add, remove, test or FlareSolverr tagging changes.
- [ ] **REQ-2 (Search)**: An owner of an album must be able to search the indexer for it from the
      album page. The query is prefilled as `<album artist> <album title>` and can be edited. The
      search is restricted to Prowlarr's music categories (3000–3999), so film and series releases
      never appear. A repeat of the same normalized query within 10 minutes is served from the same
      cache as `040`. Every row Prowlarr returns survives, grouped as `searchTorrents` groups them
      (`037`), and its `infoHash` is resolved lazily only for the release the user adds (`014`).
- [ ] **REQ-3 (Ranking)**: Each result must carry an audio format read from its release title, and
      results are ordered by format, then by seeders:
      1. `LOSSLESS_HIRES`: FLAC (or another lossless marker) together with a 24-bit or hi-res marker
         (`24bit`, `24-bit`, `24/96`, `24/192`, `Hi-Res`);
      2. `LOSSLESS`: `FLAC`, `ALAC`, `APE`, `WavPack`/`WV`, `WAV`, `Lossless`;
      3. `MP3_320`: `320`, `CBR 320`, `320kbps`;
      4. `MP3_V0`: `V0`, `VBR V0`;
      5. `LOSSY_OTHER`: any other bitrate or lossy codec named (`256`, `192`, `AAC`, `OGG`, `Opus`,
         `MP3` without a bitrate);
      6. `UNKNOWN`: no format marker.

      Markers are matched on word boundaries, case-insensitively, so they never match inside a
      longer word. A result is also flagged `pack` when its title names more than one album
      (`Discography`, `Discografia`, `Anthology`, `Collection`, `Complete`, `Box Set`, `Albums`,
      a year range such as `1990-2005`). A row is a `candidate` when it has at least one seeder and
      its normalized title contains both the album artist and the album title, using `126` REQ-3's
      normalization. `candidateRank` orders the candidates as above. A pack can be a candidate; it
      is flagged so the user sees it.
- [ ] **REQ-4 (Add a release)**: An owner must be able to add a search result, or paste a magnet, to
      an album. `api` hands it to qBittorrent with a save path in a per-album folder of the
      downloads root, as a film's torrent is today. The source covers every track of the album that
      is not `COMPLETED`: each gets a `MusicTrackDownload` row on the new source and reads `QUEUED`,
      then `DOWNLOADING` with the torrent's progress while the torrent downloads. A track already
      `COMPLETED` is never covered: nothing in this spec replaces a file in the library (Article
      XII) or upgrades one.
- [ ] **REQ-5 (One source per album)**: An album must have at most one music source that is
      *active*, whatever its kind. A source is active while any of its track rows is queued, paused,
      downloading, converting or filing, or holds a downloaded file not yet filed. A source whose
      rows have all been filed, discarded or failed is not active and blocks nothing.
      - Adding a torrent to an album with an active source is refused with
        `error.music.album_source_busy` unless the call carries `force`. With `force` (the user saw
        and accepted the replacement warning, `087`'s meaning), `api` first deletes the active source
        exactly as `126` REQ-8's Delete does, then adds the torrent. Tracks that source had already
        filed stay `COMPLETED`.
      - The YouTube triggers (`acquireMusicAlbum`, `acquireMusicTrack`, `setMusicTrackYoutube`) on an
        album with an active torrent source are refused with `error.music.album_torrent_active`.
        `acquireMusicArtist` skips such an album without an error.
      - Once a torrent source is no longer active, tracks it did not deliver can be acquired from
        YouTube Music again through `126`, which opens a new source.
- [ ] **REQ-6 (File selection)**: Once qBittorrent has the torrent's metadata, `api` must decide which
      of its files are downloaded, and deselect the rest in qBittorrent (priority "do not
      download"), so a discography downloads only the album.
      - The preselection is every audio file (`.flac`, `.mp3`, `.m4a`, `.ogg`, `.opus`, `.wav`,
        `.ape`, `.wv`, `.aiff`, `.alac`) plus every `.cue` file. Covers, logs and other files are
        deselected.
      - When the audio files sit in one folder and there are no more of them than the album has
        tracks, `api` applies the preselection and the download starts with no user step.
      - Otherwise, a manual add holds the source in `QUEUED` and the album's row in `/downloads`
        and the album page show a file picker: the torrent's tree, the preselection ticked, every
        file selectable. Confirming applies the selection and starts the download. A selection with
        no audio file is refused with `error.music.torrent_no_audio_selected`.
      - A torrent whose metadata has not arrived after 10 minutes fails the source with
        `error.music.torrent_no_metadata` (retryable: Retry re-adds it). The 10 minutes is
        provisional.
- [ ] **REQ-7 (Scan)**: When the torrent completes (`torrentCompleted`), `api` must stop it in
      qBittorrent (no seeding, `095`) and enqueue a scan in `worker`. The scan reads every selected
      audio file inside the source's folder with `ffprobe` and reports, per file, its path relative
      to the source's folder (`inputDir`), its duration, codec, and its disc number, track number and title tags
      when present. It writes nothing and moves nothing. A file `ffprobe` cannot read is reported as
      unreadable, not dropped.
- [ ] **REQ-8 (Matching)**: From the scan, `api` must match files to the covered tracks of the album's
      current edition:
      - A file's disc and track number come from its tags, else from a number at the start of its
        file name (`03`, `1-03`, `103` on a multi-disc album, `CD2/03`), else are unknown.
      - A file matches a track when its duration is within `126` REQ-3's tolerance (the greater of
        3 s and 2 %) of the track's, **and** either its disc and track number equal the track's or its
        normalized title tag or file-name title scores at least 0.85 against the track's title. When
        the track has no duration, the number and the title must both agree.
      - Fallback (amendment): after the pass above, when the files left unmatched and the tracks
        left missing are exactly the same number, a file whose disc and track number **and** title
        both agree with a missing track is matched to it even though its duration is outside the
        tolerance, provided the duration is within 10 % of the track's and the pair is the only
        candidate on both sides. A release that carries edits or other versions of a track (a
        compilation's Japanese edition) is filed instead of left `not_in_torrent`.
      - Each track takes at most one file and each file at most one track. A file that matches more
        than one track, or a track that more than one file matches equally, is left unmatched on
        both sides: nothing is guessed.
      - A matched track's row records the file and goes on to `127`'s conversion and `128`'s filing,
        as a YouTube download does after `musicTrackDownloaded`, and reads `ENCODING` and then
        `COMPLETED` as they define.
      - A covered track that no file matched reads `ERROR` with `error.music.not_in_torrent`, not
        retryable. Once the source is no longer active (REQ-5), YouTube or another torrent can fill it.
      - A file that matched no track is listed on the source as unmatched, with its path relative to
        the source's folder, and stays on disk until the source is deleted.
      - When no file matched any track, the source reads `ERROR` with `error.music.torrent_no_match`.
- [ ] **REQ-9 (CUE images)**: A selected audio file that a `.cue` file beside it describes as more
      than one track is a disc image, not a track. Such a source must fail as a whole with
      `error.music.cue_image_unsupported` before any of its files is matched, and nothing of it is
      converted or filed. Splitting an image is out of scope.
      Superseded for FLAC images by `141-music-cue-image-split`.
- [ ] **REQ-10 (Automatic fallback)**: An installation-wide setting `music_torrent_fallback_enabled`
      (boolean, default `false`), edited by an administrator on Settings → Música, must decide where
      an album acquisition goes when YouTube Music lacks part of it. With it off, `126` behaves
      exactly as today. With it on, the album is acquired from one place, whole:
      - **Match first.** `acquireMusicAlbum`, and `acquireMusicArtist` for each album it acts on,
        first match every covered track on YouTube Music (`126` REQ-3) **without downloading any**.
        The tracks read `DOWNLOADING` meanwhile, as `126` REQ-1 already defines "being matched".
        Searches are paced as `126` NFR-1 requires.
      - **Everything matched → YouTube.** When every covered track has a passing match, the album is
        downloaded from YouTube Music through `126`, reusing those matches without searching again.
      - **Something missing → torrent.** When at least one track has no passing match, `api`
        searches the indexer once for the album, as REQ-2 does, and adds the best release, the way
        `073`/`076` take `candidateRank === 1` for films: the first-ranked `candidate` (REQ-3) that
        is not a `pack`, with no format floor. The torrent covers every track not `COMPLETED`
        (REQ-4), the tracks YouTube did match included, and the YouTube source of the match phase is
        withdrawn with nothing downloaded. Each track keeps its YouTube candidates (`126` REQ-6).
      - **No torrent → YouTube for what it has.** When no release qualifies, or the chosen one would
        need the file picker once its metadata arrives (REQ-6; it is then removed from qBittorrent
        and its folder deleted, and no other release is tried), the album falls back to `126` as
        today: the matched tracks are downloaded from YouTube and the rest read `error.music.no_match`.
        One line goes to the `api` log.

      The fallback never uses `force` and runs at most once per album: it is not tried again until
      the album's edition changes (`126` REQ-9) or a user searches by hand. A later
      `acquireMusicAlbum` on that album skips straight to `126`'s ordinary path. `acquireMusicTrack`,
      `setMusicTrackYoutube`, the per-track Retry and `129`'s playlist and Spotify-link
      acquisitions are single-track actions and never take this path.
- [ ] **REQ-11 (Downloads queue)**: A music torrent source must appear in `/downloads` as one album
      row, like `126` REQ-7, labelled with the artist and album and carrying the release title, the
      torrent's progress and speed. Its children are the covered tracks. While the torrent
      downloads, every child shows the torrent's progress. After the scan, each child shows its own
      state, and the row lists the unmatched files. The badge (`activeDownloadCount`) counts it like
      any active source.
- [ ] **REQ-12 (Controls)**: On a music torrent row:
      - **Stop** stops the torrent in qBittorrent and holds its tracks as `PAUSED`; after the scan,
        it holds what `127`/`128` hold.
      - **Play** resumes it.
      - **Delete** removes the torrent from qBittorrent with its files, cancels and withdraws any
        scan, conversion or filing of the source, deletes the source's folder inside the downloads
        root (`047`), and returns every track the source had not filed to `MISSING`.
      - On a child, **Discard** and **Retry** keep `127`'s meaning after the scan. Before the scan
        Discard deselects nothing: it drops the track from the source, and the file it would have
        received is treated as unmatched. Retry is not offered for `not_in_torrent`.
      - A Retry on a source that failed with `torrent_no_metadata` re-adds the same release. One
        that failed in the scan (`error.music.scan_failed`) re-runs the scan without downloading
        again, the way Play resumes from the failed stage in `065`.
- [ ] **REQ-13 (Edition switch and removal)**: `setMusicAlbumEdition` (`126` REQ-9) and the last
      owner's removal (`126` REQ-10) must unwind a torrent source exactly as REQ-12's Delete does,
      including the torrent in qBittorrent. A failed unwind removes nothing, as in `067`.
- [ ] **REQ-14 (Music disabled)**: While `music_enabled` is `false`, the search, both add mutations,
      the file selection and the automatic fallback are refused or skipped with
      `error.media.type_disabled` (`type: "music"`). Stop, Delete and Discard keep working. A torrent
      already downloading keeps downloading, and its scan, conversion and filing still run, the
      same reasoning as `127` REQ-13: refusing them would leave tracks stuck.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No new container)**: The torrent path uses the existing `indexer`, `torrent`, `api` and
      `worker`. `music` keeps talking only to YouTube. Its one change is REQ-10's match-only job: it
      searches and reports `musicTrackMatched` as today, then stops without downloading. The scan runs on
      `worker`'s music queue (`127`'s `music-convert`, concurrency 1), never behind a video encode.
- [ ] **NFR-2 (Downloads root only)**: Every file this spec writes or deletes lies inside the
      downloads root, resolved through `MediaRootsService` (Article V). The scan only reads. Nothing
      under the destinations root is written except by `128`'s existing filing. Article XII needs
      no amendment.
- [ ] **NFR-3 (Crash recovery)**: A scan that reads as running when `worker` announces its boot
      (`054`) is requeued once. A second orphaning fails the source with
      `error.music.scan_interrupted` instead of looping.
- [ ] **NFR-4 (Reports are idempotent)**: The scan's report mutations must be safe to receive more
      than once, as every `worker` report is (`054`). A report about a source that was deleted or
      replaced is answered with `error.music.download_gone`, and the worker abandons the job
      silently.
- [ ] **NFR-5 (Tests where failure is silent)**: Two pure functions are owed table-driven tests,
      because a bug in either produces a library that looks complete and is wrong, with no error:
      - the format and pack parser (REQ-3), against real release titles, including a marker inside a
        longer word that must not match;
      - the file-to-track matching (REQ-8), against real tracklists, including a multi-disc album
        numbered `1-03`/`CD2/03`, a bonus track the edition lacks, two files with the same length and
        a track with no duration.
- [ ] **NFR-6 (Indexer load)**: The automatic fallback (REQ-10) makes at most one indexer search per
      album until its edition changes, and shares REQ-2's 10-minute cache.
- [ ] **NFR-7 (Migration)**: Every new column is nullable or defaulted to the value that is already
      true (no fallback tried, nothing awaiting selection). No backfill.
- [ ] **NFR-8 (Terms)**: `126` REQ-15's notice covers YouTube only. The first torrent action in a
      browser shows no new notice: torrenting is already offered for films and series with none.

## GraphQL Contract Delta

Additive. `Download` keeps every field. A music torrent source fills `musicAlbumId`,
`musicAlbumTitle`, `musicArtistName`, `musicTracks`, plus the existing torrent fields (`infoHash`,
`releaseTitle`, `torrentState`, `downloadProgress`, `downloadSpeed`), and `kind` reads
`TORRENT_SEARCH` or `TORRENT_FILE`. `downloadStart`, `downloadStop`, `downloadDelete`,
`musicTrackDownloadRetry` and `musicTrackDownloadDiscard` keep their signatures and accept it.
`torrentCompleted` keeps its signature and now also completes a music torrent.

```graphql
enum IndexerMediaCategory {
  MOVIES
  TV
  ANIME
  MUSIC
}

enum MusicReleaseFormat {
  LOSSLESS_HIRES
  LOSSLESS
  MP3_320
  MP3_V0
  LOSSY_OTHER
  UNKNOWN
}

type MusicTorrentResult {
  id: String!
  infoHash: String
  title: String
  size: Float
  seeders: Int!
  leechers: Int!
  items: [TorrentLink!]!
  infoUrl: [TorrentLink!]!
  format: MusicReleaseFormat!
  """Title names more than one album (REQ-3)."""
  pack: Boolean!
  candidate: Boolean!
  """1-based among candidates; null when `candidate` is false."""
  candidateRank: Int
}

type MusicTorrentFile {
  """Relative to the torrent's root, as qBittorrent lists it."""
  path: String!
  sizeBytes: Float!
  audio: Boolean!
  selected: Boolean!
}

type Download {
  # existing fields unchanged
  """True while a music torrent waits for the user's file selection (REQ-6)."""
  awaitingFileSelection: Boolean!
  """Music torrent files that matched no track, relative to the source's folder (REQ-8). Empty otherwise."""
  unmatchedFiles: [String!]!
}

"""Service principal only (REQ-7)."""
type MusicTorrentScanDetails {
  mediaSourceId: Int!
  """Resolved container directory of the source inside the downloads root."""
  inputDir: String!
  """Selected audio files and .cue files, relative to `inputDir`."""
  files: [String!]!
}

type MusicTrackDownloadDetails {
  # existing fields unchanged
  """REQ-10's first pass: search and report `musicTrackMatched`, then end the job without downloading."""
  matchOnly: Boolean!
}

input MusicScannedFileInput {
  """Relative to `inputDir`."""
  relativePath: String!
  readable: Boolean!
  durationMs: Int
  codec: String
  discTag: Int
  trackTag: Int
  titleTag: String
  """The number of tracks a .cue beside this file describes in it; null when no .cue refers to it."""
  cueTrackCount: Int
}

type Query {
  searchMusicTorrents(albumId: Int!, query: String): [MusicTorrentResult!]!
  musicTorrentFiles(mediaSourceId: Int!): [MusicTorrentFile!]!
  musicTorrentScanDetails(mediaSourceId: Int!): MusicTorrentScanDetails!
}

type Mutation {
  addTorrentToMusicAlbum(albumId: Int!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean = false): Download!
  addMagnetToMusicAlbum(albumId: Int!, magnet: String!, force: Boolean = false): Download!
  """`paths` as `musicTorrentFiles` lists them; every other file is deselected."""
  setMusicTorrentFiles(mediaSourceId: Int!, paths: [String!]!): Download!

  """Service principal only."""
  musicTorrentScanStarted(mediaSourceId: Int!): Boolean!
  musicTorrentScanned(mediaSourceId: Int!, files: [MusicScannedFileInput!]!): Boolean!
  musicTorrentScanFailed(mediaSourceId: Int!, errorKey: String!): Boolean!
}
```

The four service-principal operations reject a signed-in user with `error.auth.unauthenticated`
(`054`). `musicTorrentScanned` is where `api` runs REQ-8 and REQ-9; the worker reports facts only.

`music_torrent_fallback_enabled` joins the settings catalog read and written through
`settings`/`updateSettings` (admin-only, unchanged), as `127` added its two keys: kind boolean,
values `"true"`/`"false"`, default `"false"`. `web` sends it on every save of the Música tab.

### Queue payload

Frozen with the SDL (Article VIII): one new job on the existing `music-convert` queue, so a scan
never waits behind a video encode and stays serial with conversions and filings.

| Queue | Job name | Payload | Job id |
| :-- | :-- | :-- | :-- |
| `music-convert` | `music-torrent-scan` | `{ mediaSourceId: number }` | `music-torrent-scan-<mediaSourceId>` |

There is no cancel channel: the scan only reads, and a scan whose source was deleted meanwhile is
answered `error.music.download_gone`. `music`'s queue and payload do not change.

`music` must treat `matchOnly: true` as "report the match, download nothing". For a match-only job,
`api` answers `musicTrackMatched` as usual and never expects `musicTrackDownloadStarted`. A
`music` build that ignored the flag would download the album from YouTube and the torrent would
then cover tracks already acquired, so `music` ships in the same release.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_enabled` is `false`: `searchMusicTorrents`, both `add*ToMusicAlbum`, `setMusicTorrentFiles` | `ForbiddenException`, `error.media.type_disabled` (`type: "music"`) | `La música está deshabilitada en esta instalación.` (existing) |
| Caller does not hold the album, or the id does not exist; `musicTorrentFiles`/`setMusicTorrentFiles` on a source of an album the caller does not hold | `NotFoundException`, `error.music.not_available` | `Recurso no disponible para este usuario` (existing) |
| Indexer unreachable during `searchMusicTorrents` | existing `error.indexer.unavailable` | existing copy |
| `add*ToMusicAlbum` without `force` on an album with an active source (REQ-5) | `ConflictException`, `error.music.album_source_busy` | `Este álbum ya se está descargando. Si seguís, se borra esa descarga y se usa este torrent.` |
| `acquireMusicAlbum`/`acquireMusicTrack`/`setMusicTrackYoutube` on an album with an active torrent source (REQ-5) | `ConflictException`, `error.music.album_torrent_active` | `Este álbum se está descargando por torrent. Esperá a que termine o borrá esa descarga.` |
| `addMagnetToMusicAlbum` with an invalid magnet | existing `error.magnet.not_a_magnet` / `invalid_infohash` / `v2_unsupported` (`001`) | existing copy |
| Torrent client refuses the add or is unauthorized | existing `error.download.torrent_client_rejected` / `torrent_client_unauthorized` (`104`) | existing copy |
| `musicTorrentFiles`/`setMusicTorrentFiles` on a source that is not a music torrent, or not awaiting selection (`setMusicTorrentFiles` only) | `BadRequestException`, `error.music.torrent_selection_closed` | `Este torrent ya no espera que elijas archivos.` |
| `setMusicTorrentFiles` with no audio file among `paths`, or a path the torrent does not list | `BadRequestException`, `error.music.torrent_no_audio_selected` | `Elegí al menos un archivo de audio del torrent.` |
| Report about a deleted or replaced source (NFR-4) | `GoneException`, `error.music.download_gone` (existing) | — (never shown) |
| Service-only operation called by a user | `UnauthorizedException`, `error.auth.unauthenticated` | existing copy |

Error keys stored on a source or a track (`lastError`, never thrown):

| Key | On | Retryable | Copy |
| :-- | :-- | :-- | :-- |
| `error.music.torrent_no_metadata` | source | yes (re-adds) | `El torrent no consiguió sus datos en 10 minutos. Probá de nuevo o elegí otro.` |
| `error.music.cue_image_unsupported` | source | no | `Este torrent trae el disco en un solo archivo con .cue. Todavía no se puede separar en temas: elegí otro torrent.` |
| `error.music.torrent_no_match` | source | no | `Ningún archivo del torrent coincide con los temas del álbum.` |
| `error.music.scan_failed` | source | yes (re-scans) | `Falló la lectura de los archivos del torrent.` |
| `error.music.scan_interrupted` | source | yes (re-scans) | `La lectura de los archivos se interrumpió dos veces seguidas.` |
| `error.music.not_in_torrent` | track | no | `Este tema no está en el torrent.` |

Consumers:

- `web`'s search modal shows every thrown error as a toast and stays open. On `album_source_busy`
  it shows the replacement warning and, on confirm, repeats the call with `force: true`.
- The YouTube buttons show `album_torrent_active` as a toast.
- The file picker keeps itself open on `torrent_no_audio_selected` and closes on
  `torrent_selection_closed`, refreshing the row.
- `/downloads` and the album page show the stored keys, with Retry only when `retryable`.
- The Settings → Torrent manager catalog shows `MUSIC` as a fourth category label.
- `worker` abandons the scan on `download_gone`, retries a report on a network error or a 5xx, and
  on any other error logs and fails the job without retrying.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MediaSource` | new `awaitingFileSelection` | `false` | No |
| `MediaSource` | new `unmatchedFiles` (JSON list of paths) | null | No |
| `MediaSource` | new `scanStartedAt`, `scanOrphanCount` (NFR-3) | null, `0` | No |
| `MediaSource` | new `autoAdded` (REQ-10: added by the fallback, so a release that needs the picker falls back to YouTube instead of waiting for a user) | `false` | No |
| `MediaSource` | `musicAlbumId` (from `126`) now also set on `TORRENT_SEARCH`/`TORRENT_FILE` rows | unchanged | No |
| `MusicAlbum` | new `torrentFallbackAt` (REQ-10: set when the automatic fallback ran; cleared by an edition switch or a manual search) | null | No |
| `MusicTrackDownload` | new `matchOnly` (REQ-10's first pass) | `false` | No |
| `Setting` | `music_torrent_fallback_enabled` | `"false"` | Seeded by the production seed |

## Acceptance Criteria

- [ ] **AC-1**: In Settings → Torrent manager, "Add indexer" lists a public music-only tracker with
      the `MUSIC` label, and adding it works as any other.
- [ ] **AC-2**: On a registered album, "Buscar torrent" opens a modal prefilled with
      `<artist> <album>`. Every row is a music release (no film or series rows), FLAC releases sort
      above MP3 ones, a 24-bit FLAC above a plain FLAC, and a `Discography` row carries the pack
      flag.
- [ ] **AC-3**: Adding a single-album FLAC release on an album with nothing acquired creates one row in
      `/downloads` with the release title. Every track reads `DOWNLOADING` with the torrent's
      progress, then `ENCODING`, then `COMPLETED`. With `music_format` `flac` and conversion on, the
      library files are `.flac` with `128`'s tags. The torrent is stopped in qBittorrent once
      complete and its folder in the downloads root is gone after the last filing.
- [ ] **AC-4**: Adding a discography release opens the file picker with only the audio and `.cue`
      files ticked. Unticking every folder but the album's and confirming makes qBittorrent show
      every other file as "do not download", and the download size is only the album's.
      Confirming with no audio file ticked fails with "Elegí al menos un archivo de audio del
      torrent." and nothing changes.
- [ ] **AC-5**: A release whose tracklist has one bonus track the edition lacks and is missing one of
      the edition's tracks ends with that track reading "Este tema no está en el torrent." without
      Retry, the bonus file listed as unmatched on the row, and every other track `COMPLETED`.
- [ ] **AC-6**: A release that is one `.flac` image plus a `.cue` fails with "Este torrent trae el
      disco en un solo archivo con .cue…", and nothing new exists under the destinations root.
- [ ] **AC-7**: On an album with a YouTube download in flight, adding a torrent shows the replacement
      warning. Cancelling changes nothing. Confirming deletes the YouTube source (its tracks already
      `COMPLETED` stay so) and starts the torrent. While the torrent is active, "Descargar álbum"
      fails with "Este álbum se está descargando por torrent…".
- [ ] **AC-8**: With `music_torrent_fallback_enabled` on, "Descargar álbum" on an album YouTube Music
      carries whole downloads it from YouTube, and the `music` log shows every track matched before
      the first download starts. On an album where two tracks have no YouTube match, nothing is
      downloaded from YouTube: `api` adds the first-ranked torrent with no user action, covering
      every track of the album. Pressing "Descargar álbum" again later does not search the indexer
      a second time.
- [ ] **AC-15**: With the setting on and an album whose indexer search returns no candidate, the album
      falls back to YouTube: the matched tracks download and the other two read "No se encontró
      este tema en YouTube Music…". With the setting off, "Descargar álbum" behaves exactly as in
      `126` (no match-only pass, no indexer search).
- [ ] **AC-9**: Delete on a music torrent row mid-download removes the torrent from qBittorrent, the
      album's folder in the downloads root, and returns every track the source had not filed to
      `MISSING`. A late `torrentCompleted` for its hash is ignored.
- [ ] **AC-10**: Killing the `worker` during a scan and starting it again re-runs the scan once.
      Killing it during the second run fails the row with "La lectura de los archivos se
      interrumpió…", and Retry re-runs the scan without downloading again.
- [ ] **AC-11**: A magnet with no peers fails the row with "El torrent no consiguió sus datos…" after
      the metadata timeout, and Retry re-adds it.
- [ ] **AC-12**: With `music_enabled` off, `searchMusicTorrents` fails with
      `error.media.type_disabled`, while `downloadDelete` on an existing music torrent row succeeds.
- [ ] **AC-13**: User B, who does not hold the album, sees its torrent row in `/downloads` read-only,
      and `addTorrentToMusicAlbum` called as B fails with `error.music.not_available`.
- [ ] **AC-14**: `bin/npm api run test` runs the format parser and matching tables of NFR-5 and they
      pass.

## Out of Scope

- **Splitting CUE images.** REQ-9 refuses them. Splitting losslessly by the `.cue` is its own spec.
- **Upgrading a track already in the library.** A torrent covers only tracks not `COMPLETED`. A FLAC
  release never replaces a YouTube-sourced file in the library (Article XII, and quality upgrades
  are a deliberate omission).
- **Mixing sources inside one album at the same time.** One active source per album (REQ-5). Holes a
  torrent leaves are filled afterwards, not alongside. REQ-10 never splits an album between YouTube
  and a torrent: it picks one.
- **A format floor for the automatic fallback.** It takes the best release, as the film sweeps do.
  A user who wants another one deletes the source and picks by hand.
- **Racing several releases for one album.** `087`/`091`'s race rules stay video-only.
- **Torrents for a single track.** Every torrent is an album source. A user who wants one track by
  torrent adds the album's release and discards the rest.
- **Matching by audio fingerprint (AcoustID).** Matching uses duration, numbers and titles only.
- **Seeding.** A completed music torrent is stopped like a video one (`095`).
- **Searching Spotify or playlist entries by torrent.** `129`'s entries keep going through YouTube.
- **New-release watching.** M8.

## Amendments

### 0.1.1 — 2026-12-02 (during `/implement`, T005)

- **Add mode confirmed live.** On qBittorrent v5.3.0 (WebUI API 2.16.2), a torrent added with
  `stopCondition=MetadataReceived` read `queuedDL` while fetching metadata (queueing is on) and
  `stoppedDL` with 0 bytes downloaded once metadata arrived; `torrents/filePrio` applied while
  stopped. REQ-6 keeps this add mode; plan.md's `stopped=true` fallback is not used.
- Because `stoppedDL` maps to `PAUSED`, the metadata tick decides "metadata arrived" from the
  torrent's size or file list together with the source being in its pre-selection state, never from
  `PAUSED` alone. No contract change.

### 0.1.2 — 2026-12-02 (during `/implement`, T012)

- REQ-7's text said each scanned path is relative to the downloads root; the frozen SDL
  (`MusicScannedFileInput.relativePath`, "Relative to `inputDir`") and both plans say relative to
  the source's folder. REQ-7 now says `inputDir`. Wording only: the contract did not change.

### 0.1.3 — 2026-12-02 (during `/implement`, decided by the author)

- REQ-10: a release the fallback added (`autoAdded`) that gets no metadata in 10 minutes is **not**
  sent back to YouTube. It reads `error.music.torrent_no_metadata`, retryable, exactly like a manual
  add, and waits for the user, as a film's automatic acquisition does. Only a release that would need
  the file picker falls back to YouTube. This is what T010 implemented; no code change.
