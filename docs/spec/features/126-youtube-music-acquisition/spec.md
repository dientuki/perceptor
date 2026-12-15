---
title: Music acquisition from YouTube Music
spec_version: 0.1.3
author: Juan "Dientuki" Farias
created_at: 2026-11-28
last_updated: 2026-12-02
status: Implemented
services: [api, web, music, infra]
---

# SPEC: Music acquisition from YouTube Music (`spec.md`)

## Context & Goal

`125-music-catalog` lets a user find an artist or an album on MusicBrainz, register it and browse
it, and it deliberately acquires nothing: no music type carries a status (`125` REQ-17). This spec
is the sketch `docs/spec/music/M2-youtube-music-acquisition.md` (kept beside it as reference), and it is the main acquisition path for music. A registered track is looked up on
YouTube Music, the best match is picked automatically, and its audio stream is downloaded as it is,
never re-encoded. The tracklist always comes from Perceptor's own catalog rows (`MusicTrack`), so
the same path will serve a MusicBrainz album now and a Spotify playlist later (M5).

The work runs in a **new container, `music`**, a Node/TypeScript service on the same Alpine base as
`worker`. It searches YouTube Music from Node and downloads with a pinned yt-dlp (NFR-5).
It is separate from `worker` because yt-dlp breaks whenever YouTube changes, and fixing it must
never mean shipping a new encoder. It talks to `api` the way `worker` does: it takes jobs from a
Redis queue that `api` produces, and it reports every outcome back through GraphQL with
`SERVICE_TOKEN`. `api` never calls it, and it never touches the database (Article II). Because
`125`'s pages are built around albums, an acquisition is shaped like a season pack (`095`): one
source per album, shown as one row in `/downloads`, with one child per track that can be retried
or discarded on its own. Downloading a single track is an album source with one child.

This spec ends in the **downloads root**. A downloaded track reads `DOWNLOADED` and stays there.
Nothing reaches the destinations root and no music title reads `COMPLETED` until M4 (tags, cover,
layout, media server) files it. Format conversion is M3, and the torrent fallback is M6. The "no
match on YouTube Music" outcome defined here is the signal M6 will act on. The territory is `api`'s
`src/music/` and `src/downloads/` (a new source kind, the queue producer and the report mutations),
the new `services/music/`, compose and the release workflow for a sixth published image, and in
`web` the album and artist pages plus `/downloads`. In the root `CLAUDE.md` pipeline table, the
"Find release", "Download" and "Detect completion" stages gain music. "Scan", "Transcode", "Notify
media server" and "Browse library" do not change.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Status on music)**: A track and an album must carry an acquisition status. It uses
      the existing `MediaStatus` values `MISSING`, `QUEUED`, `DOWNLOADING`, `PAUSED`, `DOWNLOADED`
      and `ERROR`. Every existing track and album starts `MISSING`. No music title reads
      `ENCODING` or `COMPLETED` in this spec.
      - A track's status follows its own work: none (`MISSING`), waiting (`QUEUED`), being
        matched or downloaded (`DOWNLOADING`), held by a stop (`PAUSED`), its file present in the
        downloads root (`DOWNLOADED`), or its last attempt failed (`ERROR`).
      - An album's status is derived from its tracks. It reads the in-flight status of any track
        that has one, with `DOWNLOADING` above `QUEUED` above `PAUSED`. Otherwise it reads
        `DOWNLOADED` when every track is `DOWNLOADED`, then `ERROR` when any track is `ERROR`, and
        `MISSING` otherwise. An album also exposes how many of its tracks are `DOWNLOADED`.
      - Status is written by `api`'s single status writer (`089`'s `TitleStatusService`), notified by
        id. No other code writes a music status literal.
- [ ] **REQ-2 (Triggers)**: A user who holds an album (`UserMusicAlbum`) must be able to:
      - download the whole album, which acquires every track not already `DOWNLOADED` or in flight;
      - download one track;
      - from a followed artist's page, download everything missing, which does the album action
        for every album of that artist in the caller's library.

      Each action is idempotent. A track already `DOWNLOADED` or in flight is left alone, and
      repeating an action creates nothing new. An album has at most one live source at a time. A
      track action on an album that already has one adds the track to it instead of opening a
      second source.
- [ ] **REQ-3 (Matching)**: For each track, the `music` service must search YouTube Music for the
      track's credited artist and title and score the results. The album title is used when it
      helps and the duration when MusicBrainz has one. It must prefer an official audio result
      (YouTube Music's "song") over a music video or an upload by another account at the same
      score. The best candidate that passes the threshold is downloaded. Every candidate considered
      is reported to `api` with its score and kept, up to 5 per track, so the correction in REQ-6
      can show them without searching again. The title, artist and album written anywhere later
      come from Perceptor's catalog rows, never from the YouTube title.
      A candidate passes when its normalized title and artist both score at least 0.85, it carries
      no version marker the track lacks, and, when the track has a duration, the durations differ by
      no more than the greater of 3 s and 2 %. These numbers were measured against a corpus of real
      albums (Amendments 0.1.2).
- [ ] **REQ-4 (No match)**: When no candidate passes, the track must read `ERROR` with
      `error.music.no_match`, which is not retryable by Retry alone. The candidates below the
      threshold are still kept and offered by REQ-6. This outcome is how M6 will know a track is
      not on YouTube Music.
- [ ] **REQ-5 (Download as served)**: The `music` service must download the best audio stream
      YouTube serves for the chosen video, usually Opus in WebM and sometimes AAC in M4A, and keep
      it **exactly as downloaded**. It does not re-encode, remux or change the container, and the
      extension is the one the format came with. The `music` image carries no `ffmpeg`, so yt-dlp
      cannot post-process the file even by mistake. Changing the container or the format is
      `worker`'s job in M3, against the format the administrator chose. The file lands inside the
      downloads root, in a per-album folder, and never anywhere under the destinations root. `api`
      records the file's path relative to the downloads root, plus the container, codec, bitrate
      and duration as yt-dlp reports them for the downloaded format, plus the YouTube video id it
      came from.
- [ ] **REQ-6 (Manual correction)**: On a track that has been matched (`DOWNLOADING`, `DOWNLOADED` or
      `ERROR`), any owner of the album must be able to say "this is not the right one". They see
      the kept candidates (title, channel, duration, result type, score, thumbnail and a link to
      watch it on YouTube) and either pick one or paste a YouTube or YouTube Music link. The chosen
      video is downloaded in place of the current one. The track's previous file in the downloads
      root is deleted only once the new file has been downloaded, so a failed replacement leaves the
      old file and the `DOWNLOADED` status as they were. A correction also counts as the match from
      then on: a later retry or "download album" downloads the chosen video and does not search
      again.
- [ ] **REQ-7 (Downloads queue)**: Every music source must appear in `/downloads` (`064`) as one row
      per album, labelled with the artist and album title. Its children are one entry per
      acquired track (disc and position, title, status, progress, and last error), using the same
      chevron as `095`. The parent shows `N de M` tracks downloaded. The sidebar badge
      (`activeDownloadCount`) counts an album with an active music source as an active title. A
      title the caller does not hold is read-only, as `Download.owned` already does.
- [ ] **REQ-8 (Controls)**: On the album row:
      - **Stop** (`downloadStop`) cancels the track being downloaded and holds every track still
        queued as `PAUSED`.
      - **Play** (`downloadStart`) queues them again.
      - **Delete** (`downloadDelete`) cancels any download in flight, withdraws every queue entry,
        deletes the source's files and folder inside the downloads root (`047`'s confinement) and
        returns each of its tracks to `MISSING`.

      On a track child, **Retry** acquires that track again and **Discard** withdraws it from the
      source, deleting its file in the downloads root if it has one, and returns it to `MISSING`.
      Retry re-matches the track only when no candidate was chosen by hand (REQ-6).
- [ ] **REQ-9 (Edition switch)**: `setMusicAlbumEdition` (`125` REQ-8) to a different edition
      first deletes the album's music source, live or holding files, exactly as REQ-8's Delete
      does, and only then replaces the tracklist, so a downloaded file never points at a track row
      that the switch replaced. Files already filed in the library are never touched (Article XII).
      Choosing the current edition changes nothing. If a download starts between that delete and
      the tracklist write, the switch is refused with `error.music.edition_locked` and nothing is
      replaced. `MusicAlbum.otherOwners` (users other than the caller who hold the album) lets
      `web`'s edition dialog say the switch also applies to them; it never refuses.
- [ ] **REQ-10 (Removal)**: When the last owner removes an album or an artist (`125` REQ-16), its
      music sources must be unwound first, exactly as REQ-8's Delete does, before the rows are
      deleted. If the unwind fails, nothing is removed and the error is returned, the same rule as
      `067`. A removal by an owner who is not the last touches no source.
- [ ] **REQ-11 (Disabled music)**: While `music_enabled` is `false`, the three acquisition triggers
      and the correction must be refused with `error.media.type_disabled` (`type: "music"`).
      Stop, Delete and Discard keep working, so a user can always clean up. Sources already queued
      are not started while music is off: they read `PAUSED` until it is turned back on and the
      user presses Play.
- [ ] **REQ-12 (The `music` service)**: A new `music` container must take the match and download jobs
      `api` enqueues and report the outcomes back through `api`'s GraphQL endpoint using
      `SERVICE_TOKEN`, the same way `worker` does. It needs no ingress, no Traefik route and no
      published port. It reads the job details it needs (artist, album, title, duration, ISRCs, the
      chosen or pasted video, the destination folder) from `api` when it starts a job, never from a
      snapshot taken when the job was enqueued, so a deleted or discarded track is noticed.
- [ ] **REQ-13 (YouTube blocks)**: When YouTube refuses the installation, the `music` service must
      report it as `error.music.youtube_blocked` and hold the whole queue instead of failing every
      remaining track one after another. Refusals include a bot check ("Sign in to confirm you're
      not a bot"), HTTP 429 and an IP block. The held tracks read `PAUSED`, and the album row shows
      the reason. Play, or the next trigger, releases the hold.
- [ ] **REQ-14 (YouTube cookies)**: Settings must gain a new **Música** tab, admin-only. On it an
      administrator can upload a `cookies.txt` (Netscape format, as exported by a browser extension)
      for the `music` service to send to YouTube, replace it, or remove it. These cookies are the
      usual way past REQ-13's bot check on a server IP.
      - The cookies are a secret. They are stored by `api`, never in `.env`, and are never returned
        to `web`, logged, or included in `settings`/`environmentInfo`. They go through their own
        operations, as `121`'s provider credentials do. `web` only learns whether cookies are
        configured and when they were uploaded.
      - The `music` service receives them only in the service-only job details (REQ-12). It never
        writes them anywhere outside its own process, except the temporary file yt-dlp reads, which
        it deletes when the job ends.
      - A file that is not in Netscape cookie format, or that holds no `youtube.com` cookie, is
        refused with `error.music.invalid_cookies`, and the stored cookies stay as they were.
      - With no cookies configured, everything works the same way and YouTube is reached
        anonymously.
      - When YouTube still answers with a bot check while cookies are configured, REQ-13 applies
        unchanged. The album row's message also says the cookies may have expired.
      - The tab states that the cookies belong to a real Google account and that YouTube can suspend
        an account used this way, so a secondary account is advised.

      `music_enabled` and `musicbrainz_contact` stay in Settings → General, where `125` put them.
- [ ] **REQ-15 (Terms of service notice)**: Downloading from YouTube is against YouTube's terms of
      service. The README, the Música tab and the first acquisition action a user takes must say so
      plainly. The first acquisition action in a browser shows the notice and lets the user go
      ahead. It is remembered in a `web` cookie, the same way `117` remembers the library display,
      so nothing is stored by `api`. No Setting gates YouTube acquisition beyond `music_enabled`.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Throttling)**: An installation must download at most one track at a time from
      YouTube, across every user and every album. It must also wait at least 3 s between the end of
      one track and the start of the next. Searches count as requests too and are paced the same
      way. The numbers are provisional, like REQ-3's threshold, and are tuned with the corpus.
- [ ] **NFR-2 (One instance)**: Exactly one `music` container runs per installation. A second one
      exits instead of competing for the queue, enforced the way `054`'s worker lease is.
- [ ] **NFR-3 (Crash recovery)**: When the `music` container starts, it must announce its boot to
      `api` before it takes any job. `api` then returns every track reading `DOWNLOADING` to
      `QUEUED`, since a process that has just started is downloading nothing, and clears that
      track's partial file in the downloads root. A track orphaned this way twice in a row fails
      with `error.music.interrupted` instead of looping. Restarting `api` alone never touches a live
      download.
- [ ] **NFR-4 (Reports are idempotent)**: Every report mutation the `music` service calls must be
      safe to receive more than once, so the service can retry a lost report until `api`
      acknowledges it, as `worker` does. A report about a track that was discarded, deleted or
      superseded by a correction is answered with `error.music.download_gone`. The service then
      abandons that job silently, deletes what it wrote and reports nothing else.
- [ ] **NFR-5 (Independent updates)**: The `music` image is built and published like the other five:
      `ghcr.io/dientuki/perceptor-music:${PERCEPTOR_TAG}`, multi-arch for `linux/amd64` and
      `linux/arm64` (`083`), under the same single `PERCEPTOR_TAG`, with a `base`/`dev`/`builder`/
      `prod` Dockerfile. `install.sh`, `bin/dev`, `bin/prod`, `bin/build` and `bin/stop` include it.
      `bin/comments`, `bin/audit` and `bin/npm` cover it the same way they cover `worker`.
      - **Stack.** The service is Node/TypeScript on the same base image as `api`, `web` and `worker`,
        `node:26.13.1-alpine`, bumped together with theirs. It uses the same toolchain as `worker`:
        a BullMQ consumer, a GraphQL client and vitest. It searches YouTube Music from Node with a
        YouTube Music client library, and the library is chosen in `/plan-feature`. No Python
        runtime is installed for the service's own code.
      - **yt-dlp.** yt-dlp is an external program that the service runs, pinned to an exact version
        in the image. It never updates itself at runtime (`015`). The preferred form is yt-dlp's own
        musl standalone executable for amd64 and arm64, which bundles yt-dlp-ejs. If `/plan-feature`
        finds no such official build for both architectures, it is a pinned `pip install` over
        Alpine's `python3`, the way `worker` installs ffsubsync. That is the one place Python may
        appear. Node is yt-dlp's JavaScript runtime for YouTube. yt-dlp 2025.11.12 treats YouTube
        without a JavaScript runtime as deprecated and enables only Deno by default, so Node is
        enabled explicitly. The image has no `ffmpeg` (REQ-5). A single `bestaudio` format needs
        no merge, so yt-dlp does not need it.
      - **Updates.** A YouTube breakage is fixed by bumping the pin and cutting a new Perceptor
        release. All six images move to the new tag, and only `music`'s content changes. The
        `music` service reports the yt-dlp version it runs, and Settings → Environment shows it.
- [ ] **NFR-6 (Downloads root only)**: Nothing in this spec writes to or removes from the
      destinations root (Article XII is unaffected). Every file this spec deletes resolves inside
      the downloads root through `MediaRootsService`, and the container path never crosses the
      GraphQL boundary (Article V). The `music` service receives a resolved container directory in
      its job details and reports paths relative to the downloads root.
- [ ] **NFR-7 (Migration)**: The new status columns default to `MISSING` on every existing track and
      album, which is correct because nothing has been acquired yet. Every new table starts empty.
      No backfill.
- [ ] **NFR-8 (Constitution)**: Article II names `web` and `worker` as the only GraphQL consumers, and
      Article VIII says the two of them retype the schema. Both must name `music` as a third
      consumer, with the same rules: GraphQL only, never the database, and its slice retyped by
      hand. That is a MINOR amendment through `/constitution`, ratified before this spec is
      approved.

## GraphQL Contract Delta

Additive. Music ids are Perceptor's `Int` row ids, as in `125`. `Download` keeps every existing
field. A music source fills the new music fields and `musicTracks`, and leaves the film/series
fields null and `jobs` empty. `downloadStart`, `downloadStop` and `downloadDelete` keep their
signatures and accept a music source's `mediaSourceId`. `downloads` and `activeDownloadCount` start
including music sources, with no signature change.

```graphql
type MusicTrack {
  # existing fields unchanged
  status: String!
  """YouTube video id of the current match or the hand-picked one; null before matching."""
  youtubeVideoId: String
  """True when the current video was picked or pasted by a user (REQ-6)."""
  youtubeChosenByUser: Boolean!
  """Filled while the track has a file in the downloads root."""
  audioContainer: String
  audioCodec: String
  audioBitrateKbps: Int
  lastError: DownloadError
}

type MusicAlbum {
  # existing fields unchanged
  status: String!
  downloadedTrackCount: Int!
}

enum MusicCandidateKind {
  SONG
  VIDEO
  UPLOAD
}

type MusicTrackCandidate {
  videoId: String!
  title: String!
  channel: String
  durationMs: Int
  kind: MusicCandidateKind!
  """0..1, as scored by the music service."""
  score: Float!
  passed: Boolean!
  thumbnailUrl: String
  watchUrl: String!
  selected: Boolean!
}

type MusicTrackDownload {
  id: Int!
  trackId: Int!
  discNumber: Int!
  position: Int!
  title: String!
  status: String!
  """0..1."""
  progress: Float!
  lastError: DownloadError
  retryable: Boolean!
}

type Download {
  # existing fields unchanged
  musicAlbumId: Int
  musicAlbumTitle: String
  musicArtistName: String
  """Empty for film/series sources."""
  musicTracks: [MusicTrackDownload!]!
}

input MusicCandidateInput {
  videoId: String!
  title: String!
  channel: String
  durationMs: Int
  kind: MusicCandidateKind!
  score: Float!
  passed: Boolean!
  thumbnailUrl: String
}

"""Read by the music service when it starts a job (REQ-12). Service principal only."""
type MusicTrackDownloadDetails {
  id: Int!
  artistName: String!
  albumTitle: String!
  trackTitle: String!
  durationMs: Int
  isrcs: [String!]!
  """Set when a candidate was chosen by hand or a previous match is reused; the service then skips searching."""
  youtubeVideoId: String
  """Resolved container directory inside the downloads root."""
  outputDir: String!
  """Netscape cookies.txt content uploaded in Settings → Música (REQ-14); null when none."""
  youtubeCookies: String
}

type YoutubeCookiesStatus {
  configured: Boolean!
  uploadedAt: DateTime
}

type EnvironmentInfo {
  # existing fields unchanged
  """Reported by the music service at boot; null until it has started once."""
  ytDlpVersion: String
}

type Query {
  musicTrackCandidates(trackId: Int!): [MusicTrackCandidate!]!
  musicTrackDownloadDetails(id: Int!): MusicTrackDownloadDetails!
  """Admin only."""
  youtubeCookiesStatus: YoutubeCookiesStatus!
}

type Mutation {
  acquireMusicAlbum(albumId: Int!): Download!
  acquireMusicTrack(trackId: Int!): Download!
  """One Download per album that had something to acquire; empty when nothing was missing."""
  acquireMusicArtist(artistId: Int!): [Download!]!
  """`youtube` is a video id, a youtube.com/watch, youtu.be or music.youtube.com link."""
  setMusicTrackYoutube(trackId: Int!, youtube: String!): MusicTrack!
  musicTrackDownloadRetry(id: Int!): Download!
  musicTrackDownloadDiscard(id: Int!): Download!

  """Admin only. `content` is the whole cookies.txt."""
  setYoutubeCookies(content: String!): YoutubeCookiesStatus!
  """Admin only. Idempotent."""
  clearYoutubeCookies: YoutubeCookiesStatus!

  """Service principal only. Returns how many tracks were requeued (NFR-3)."""
  musicServiceStarted(ytDlpVersion: String!): Int!
  musicTrackMatched(id: Int!, candidates: [MusicCandidateInput!]!, chosenVideoId: String): Boolean!
  musicTrackDownloadStarted(id: Int!): Boolean!
  musicTrackDownloadProgress(id: Int!, progress: Float!): Boolean!
  musicTrackDownloaded(
    id: Int!
    """Relative to `outputDir` from the job details (normally just the file name); api stores it relative to the downloads root."""
    relativePath: String!
    """As yt-dlp reports the downloaded format: `ext` (e.g. webm, m4a)."""
    container: String!
    """yt-dlp's `acodec` (e.g. opus, mp4a.40.2)."""
    codec: String!
    """yt-dlp's `abr`, rounded."""
    bitrateKbps: Int
    durationMs: Int!
  ): Boolean!
  musicTrackDownloadFailed(id: Int!, errorKey: String!, retryable: Boolean!): Boolean!
  """Holds the whole queue (REQ-13)."""
  musicServiceBlocked(id: Int!, errorKey: String!): Boolean!
}
```

`musicTrackMatched` with `chosenVideoId: null` is the no-match outcome (REQ-4). `api` writes
`error.music.no_match` itself, and the service sends no separate failure. The eight
service-principal operations (`musicTrackDownloadDetails` and the seven report mutations) reject a
signed-in user with `error.auth.unauthenticated`, as `encodeWorkerStarted` does (`054`), because a
user calling them would corrupt live state.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_enabled` is `false`: the three `acquire*`, `setMusicTrackYoutube`, `musicTrackDownloadRetry`, `musicTrackCandidates` | `ForbiddenException`, `error.media.type_disabled` (`type: "music"`) | `La música está deshabilitada en esta instalación.` |
| Caller does not hold the album (or the artist, for `acquireMusicArtist`), or the id does not exist | `NotFoundException`, `error.music.not_available` | `Recurso no disponible para este usuario` |
| `setMusicTrackYoutube` with a string that is neither an 11-character video id nor a YouTube / YouTube Music link carrying one | `BadRequestException`, `error.music.invalid_youtube_link` | `Ese no es un enlace de YouTube válido.` |
| `setMusicAlbumEdition` when a download started during the switch (REQ-9) | `ConflictException`, `error.music.edition_locked` | `El álbum empezó a descargarse mientras cambiabas la edición. Probá de nuevo.` |
| `musicTrackDownloadRetry`/`Discard` on an id that is not a track of a live music source | `NotFoundException`, `error.source.not_found` (existing) | existing copy |
| Unwind failure during last-owner removal (REQ-10) | existing `067` error | existing copy |
| Service report about a discarded, deleted or superseded track download (NFR-4) | `GoneException`, `error.music.download_gone` | — (never shown, the service abandons silently) |
| `setYoutubeCookies` with content that is not Netscape cookie format or holds no `youtube.com` cookie | `BadRequestException`, `error.music.invalid_cookies` | `El archivo no es un cookies.txt válido de YouTube.` |
| `youtubeCookiesStatus`/`setYoutubeCookies`/`clearYoutubeCookies` called by a non-admin | existing `AdminGuard` error | existing copy |
| Service-only operation called by a user | `UnauthorizedException`, `error.auth.unauthenticated` | existing copy |

Error keys stored on a track (`lastError`, shown on the track child and the album page, never
thrown):

| Key | Retryable | Copy |
| :-- | :-- | :-- |
| `error.music.no_match` | no (REQ-6 resolves it) | `No se encontró este tema en YouTube Music. Elegí un candidato o pegá un enlace.` |
| `error.music.youtube_blocked` | yes | `YouTube está bloqueando las descargas de esta instalación. Probá de nuevo más tarde.` |
| `error.music.youtube_blocked_with_cookies` | yes | `YouTube está bloqueando las descargas aunque hay cookies cargadas. Puede que hayan vencido: subí unas nuevas en Configuración → Música.` |
| `error.music.video_unavailable` | no (REQ-6 resolves it) | `El video elegido ya no está disponible.` |
| `error.music.download_failed` | yes | `Falló la descarga del tema.` |
| `error.music.interrupted` | yes | `La descarga se interrumpió dos veces seguidas.` |

Consumers:

- `web`'s acquisition buttons show every thrown error as a toast and leave the button usable.
- `web` keeps the correction dialog open on `invalid_youtube_link`.
- The edition dialog shows `edition_locked` inline.
- The Música tab shows `invalid_cookies` inline and keeps showing the previous status.
- `web` shows the stored keys on the track child in `/downloads` and on the album's track list,
  with Retry offered only when `retryable` is true.
- `music` abandons a job on `download_gone`. It retries a report on a network error or a 5xx. On
  any other error it logs and fails the job without retrying.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `SourceKind` | new value `YOUTUBE_MUSIC` | — | No |
| `MediaSource` | new `musicAlbumId` → `MusicAlbum` (cascade), indexed; holds `QUEUED`/`PAUSED` hold reason in existing `errorKey` | nullable | No |
| `MusicTrack` | new `status MediaStatus`, `youtubeVideoId`, `youtubeChosenByUser` | `MISSING`, null, `false` | No (defaults are correct) |
| `MusicAlbum` | new `status MediaStatus` | `MISSING` | No |
| `MusicTrackDownload` | new: `mediaSourceId`, `trackId`, `status`, `progress`, `relativePath`, `audioContainer`, `audioCodec`, `audioBitrateKbps`, `durationMs`, `errorKey`, `retryable`, `orphanCount`, `discardedAt`; indexed on (`mediaSourceId`, `trackId`), not unique: a correction or a re-acquire after Discard adds a second row to the same source, and "one live row per track" is enforced in code under the album lock | file fields and error nullable | No |
| `MusicTrackCandidate` | new: `trackId`, `videoId`, `title`, `channel`, `durationMs`, `kind`, `score`, `passed`, `thumbnailUrl`; replaced whole on every `musicTrackMatched` | `channel`/`durationMs`/`thumbnailUrl` nullable | No |
| `MusicCandidateKind` | new enum `SONG`/`VIDEO`/`UPLOAD` | — | No |
| `Setting` | rows `youtube_cookies` (secret, empty), `youtube_cookies_uploaded_at` (empty) and `yt_dlp_version` (empty, written by `musicServiceStarted`), seeded by the production seed; none of them readable through `settings` | — | Seeded, no data backfill |

Candidates belong to the track, not to a download, so a deleted source keeps them for REQ-6 and a
later Retry. They are dropped with the track.

## Acceptance Criteria

- [x] **AC-1**: After the migration, `bin/mysql -e "select distinct status from music_tracks"` prints
      only `MISSING`. The album page of a registered album shows every track as missing and offers
      "Descargar álbum".
- [x] **AC-2**: Pressing "Descargar álbum" on a 10-track album creates exactly one row in `/downloads`,
      labelled with the artist and album. Its chevron opens 10 children. The tracks go `QUEUED` →
      `DOWNLOADING` → `DOWNLOADED` one at a time, with at least 3 s between two downloads in the
      `music` log. The parent ends at `10 de 10`, and the album reads `DOWNLOADED`. No album reads
      `COMPLETED`.
- [x] **AC-3**: After AC-2, the album's folder in the downloads root holds 10 files in the container
      YouTube served (`.webm`, or `.m4a`). `ffprobe` on one, run from the `worker` container, shows
      the codec and bitrate `api` stored for it. `docker compose exec music which ffmpeg` finds
      nothing, and nothing new exists under the destinations root.
- [x] **AC-4**: Pressing "Descargar álbum" again on that album creates no new row. Pressing
      "Descargar tema" on one missing track of a partly downloaded album adds that track to the
      album's existing source instead of opening a second row.
- [x] **AC-5**: A track whose YouTube Music search returns only music videos and covers by other
      channels under the threshold reads `ERROR` with "No se encontró este tema en YouTube Music…"
      and no Retry. The correction dialog lists the candidates with their scores. Picking one
      downloads it and the track reads `DOWNLOADED`.
- [x] **AC-6**: Pasting `https://music.youtube.com/watch?v=<id>` on a `DOWNLOADED` track replaces its
      file. During the download the old file is still on disk, and after it only the new one is.
      Pasting `https://example.com/x` fails with "Ese no es un enlace de YouTube válido." and nothing
      changes.
- [x] **AC-7**: With the `music` container stopped, "Descargar álbum" still succeeds and the tracks
      read `QUEUED`. Starting the container drains them.
- [x] **AC-8**: Killing the `music` container (`docker kill`) mid-download and starting it again
      leaves no track stuck in `DOWNLOADING`. The interrupted track's partial file is gone and the
      track is downloaded again from the start. `docker compose restart api` during a download does
      not interrupt it.
- [x] **AC-9**: Simulating a bot check (the `music` service pointed at a stub that answers YouTube's
      "Sign in to confirm you're not a bot") holds the queue: the remaining tracks read `PAUSED`, the
      album row shows "YouTube está bloqueando…", and no further track is attempted until Play.
- [ ] **AC-10**: Delete on an album row mid-download stops the running download. The album's folder
      in the downloads root is removed, every track reads `MISSING`, and a late
      `musicTrackDownloaded` for one of them is answered with `error.music.download_gone`, which the
      `music` log shows as abandoned.
- [x] **AC-11**: Discard on one downloaded track removes only that file and returns only that track to
      `MISSING`. The parent's `N de M` drops by one.
- [ ] **AC-12**: `setMusicAlbumEdition` on an album with a download deletes that download and
      replaces the tracklist; the files already in the library stay. With another owner, the
      edition dialog shows "Otro usuario tiene este álbum: la edición cambia también para ese
      usuario." and the switch still works.
- [ ] **AC-13**: User B, who does not hold the album, sees its row in `/downloads` read-only, and
      `acquireMusicAlbum(albumId: <A's album>)` called as B fails with `error.music.not_available`.
- [x] **AC-14**: With `music_enabled` turned off, `acquireMusicAlbum` fails with
      `error.media.type_disabled`, while `downloadDelete` on an existing music row still succeeds.
- [ ] **AC-15**: The last owner removing an album with a live download unwinds it first: the album's
      folder in the downloads root and every row are gone. With the queue unreachable during the
      unwind, the removal fails and nothing is deleted.
- [ ] **AC-16**: Calling `musicServiceStarted` with a user's JWT fails with
      `error.auth.unauthenticated` and requeues nothing. Starting a second `music` container while
      one runs makes the second exit with status 1.
- [ ] **AC-17**: `docker manifest inspect ghcr.io/dientuki/perceptor-music:<tag>` lists `linux/amd64`
      and `linux/arm64`, and a fresh `install.sh` installation starts a healthy `music` container.
- [ ] **AC-19**: An admin uploads a valid `cookies.txt` in Settings → Música. The tab then reads
      "configured" with the upload date. The `settings` and `environmentInfo` responses and the
      `api` and `music` logs never contain a cookie value. While a track downloads, yt-dlp is given a
      cookies file, and that file is gone once the job ends.
- [ ] **AC-20**: Uploading a `.txt` with no `youtube.com` cookie fails with "El archivo no es un
      cookies.txt válido de YouTube.", and the cookies stored before keep working. A non-admin
      calling `setYoutubeCookies` is refused.
- [x] **AC-21**: Settings → Environment shows the yt-dlp version pinned in the `music` image.
- [x] **AC-22**: The first "Descargar álbum" in a fresh browser shows the YouTube terms-of-service
      notice. Accepting it starts the download, and the next acquisition in that browser shows no
      notice.
- [x] **AC-18**: With the corpus of real albums the threshold is measured against (REQ-3), the
      measured precision and recall and the final threshold and pacing numbers are recorded in this
      spec's Amendments.

## Amendments

### 0.1.4 (2026-12-15, user decision)

- **A link no longer needs a prior match.** `setMusicTrackYoutube` accepted a link only on a track
  already searched, so a `MISSING` track of an album never acquired (`170`'s modal offers the link
  field there) was refused. The guard and `error.music.not_matched_yet` are gone; the link is accepted
  on any owned track. Changed: REQ-6's refusal row and the correction dialog's error list.

### 0.1.3 (2026-12-02, user decision)

- **Edition switch no longer refuses.** Deleting the download by hand before every switch made a
  wrong automatic edition costly to fix. The user decided the switch deletes the album's download
  itself, and that an album other users hold only shows a notice. Changed: REQ-9, AC-12 (unticked,
  re-verify), the `edition_locked` row and copy (now only the race). New: `MusicAlbum.otherOwners: Int!`.

### 0.1.1 (2026-11-28, during `/implement`)

- **Contract:** `MusicTrack.status`, `MusicAlbum.status` and `MusicTrackDownload.status` are
  `String!`, not `MediaStatus!`. No `MediaStatus` GraphQL enum exists: `Movie`, `Show`, `Episode`
  and `Download` all send `status` as `String!`, and this keeps one convention. The JSON on the wire
  is unchanged. No consumer had been built against 0.1.0.
- **Data model:** `MusicTrackDownload` is indexed on (`mediaSourceId`, `trackId`), not unique. The
  correction (REQ-6) and a re-acquire after Discard both add a second row to the same source, which
  a unique constraint would refuse.

### 0.1.2 (2026-11-28, T032, AC-18)

- **Matching, measured.** `bin/npm music run measure-matching` over the recorded corpus in
  `services/music/fixtures/matching/` (6 albums, 69 tracks), at threshold 0.85. The script measures
  two scenarios: the results as YouTube Music returned them, and the same results with every
  `SONG` removed, which is what a track missing from the music catalog looks like (the official
  audio exists only as a video).

  | Duration tolerance | As searched: precision / recall | Songs removed: precision / recall |
  | :-- | :-- | :-- |
  | `max(3 s, 2 %)` | 100 % / 94.1 % | 100 % / 87.5 % |
  | `max(3 s, 3 %)` | 100 % / 98.5 % | 94.1 % / 100 % |

  **Both stay where 0.1.1 put them: threshold 0.85, tolerance `max(3 s, 2 %)`.** At 3 % the second
  scenario picks two wrong videos, the artists' own official music videos of a different cut whose
  length falls inside the window (Radiohead "Paranoid Android", The Beatles "Something"). A wrong
  pick is downloaded and looks done; a miss reads `no_match` and asks for a hand pick (REQ-6), so
  precision wins over recall. The threshold barely matters on this corpus (0.70–0.95 give the same
  result), and 0.85 keeps a margin. The precision is only as wide as the corpus: a wrong pick seen
  in use is recorded as a new fixture and measured again, never fixed by moving a constant by feel.
  A per-kind tolerance (wider for `SONG` only) is the obvious next experiment and is not part of
  this spec.
- **Pacing (NFR-1) stays 3 s between YouTube requests**, still provisional: the live pass (T031)
  ran several whole albums at that gap and never met a bot check, but it says nothing about a
  larger library over days. The first real `musicServiceBlocked` is the measurement that moves it.

## Out of Scope

- **Filing into the library, tags, embedded cover, the media server and `COMPLETED`.** All of that
  is M4. A downloaded track stays in the downloads root as `DOWNLOADED`.
- **Format and container conversion.** M3, in `worker`. It takes whatever container and codec
  YouTube served (WebM/Opus, M4A/AAC) and converts it to the format the administrator chose,
  downward only. `music` hands over the file untouched.
- **Torrent fallback.** M6. `error.music.no_match` is its future trigger, but nothing here falls
  back automatically.
- **Automatic acquisition sweeps and new-release watching.** M8. There is no `autoAcquire` switch for
  music and no scheduled task. Every acquisition starts from a user's press.
- **Asking for Premium streams on purpose.** With a Premium account's cookies, YouTube may serve a
  256 kbps AAC stream. REQ-5 takes the best audio stream served, so it may get picked, but nothing
  here asks for it, checks for it or tells the user about it.
- **Moving `music_enabled` or `musicbrainz_contact` to the Música tab.** They stay in General.
- **Spotify.** M5 brings playlists. This spec only guarantees that M5 can feed the same tracks.
- **Several sources racing for one album.** Only one music source per album is live (REQ-2), so
  `087`/`091`'s race rules do not apply to music.
- **A `music` subagent under `.claude/agents/`.** It is needed before `/implement`, so `/plan-feature`
  schedules it as an `[orch]` task. It is not a requirement of the feature itself.
