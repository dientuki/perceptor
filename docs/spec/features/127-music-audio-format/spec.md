---
title: Music audio format and downward-only conversion
spec_version: 0.1.1
author: Juan "Dientuki" Farias
created_at: 2026-11-28
last_updated: 2026-11-28
status: Implemented
services: [api, worker, web]
---

# SPEC: Music audio format and downward-only conversion (`spec.md`)

## Context & Goal

`126-youtube-music-acquisition` downloads a track's best audio stream from YouTube Music and keeps
it exactly as served, usually Opus in WebM and sometimes AAC in M4A, in a per-album folder of the
downloads root. The track then reads `DOWNLOADED` and nothing else happens to it. `126` names format
and container conversion as this spec's job, in `worker`, because the `music` image carries no
`ffmpeg` on purpose (`126` REQ-5). This spec is the sketch `docs/spec/music/M3-audio-format.md`,
which stays in place, linked from the music README, as the reference the music tests are written
against.

An administrator chooses one target format for the installation: FLAC, Opus or MP3. With conversion
on, a track whose source is better than the target is converted down to it. A source that is
already at or below the target is never converted up: an Opus download is never turned into FLAC,
an MP3 never into Opus. With conversion off, every track keeps the format it arrived in. The
decision is read from `ffprobe` on the file, never from the file name or from what yt-dlp reported,
the same rule video follows (`011`). The work happens in the downloads root, in a new `worker` job
that `api` enqueues once per downloaded track. The track reads `ENCODING` while it waits for or
runs that job, and `DOWNLOADED` only once its file is in its final format. M4 then files that file
into the library without having to know how it got there. M6's torrent fallback is what will bring
FLAC sources. Until then, every source is YouTube's lossy stream, and the rule is mostly about which
lossy file is kept.

The territory is `api`'s `src/music-acquisition/` (enqueueing after `musicTrackDownloaded`, the new
details query and report mutations, Retry/Discard/Delete during a conversion), `src/title-status/`
and `src/pipeline-status/music-status` (a track's `ENCODING`), `src/settings/settings.catalog.ts`
(two keys), and `worker`'s queue consumers plus its boot announcement (`054`). In `web` it is the
Settings → Música tab (`126` REQ-14) and the status labels of `/downloads`, the album page and the
artist page. In the root `CLAUDE.md` pipeline table, "Transcode" gains music. "Find release",
"Download" and "Notify media server" do not change, and nothing reaches the destinations root.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Settings)**: The settings catalog must gain two installation-wide keys, edited by an
      administrator on Settings → Música (`126` REQ-14), through the existing `settings` /
      `updateSettings` operations:
      - `music_format`: one of `flac`, `opus`, `mp3`. Default `opus`.
      - `music_conversion_enabled`: boolean. Default `false`.

      There is no per-user or per-album override: the file in the downloads root, and later in the
      library, is shared by every owner. Video's `compression_enabled` and `compression_resolution`
      are independent of these two and do not affect music. While `music_format` is `mp3`, the tab
      states that converting a lossy source (Opus, AAC) to MP3 loses quality.
- [ ] **REQ-2 (Quality ranking)**: The rule must rank a source by the codec `ffprobe` reports:
      - **lossless** — `flac`, `alac`, any `pcm_*`, `wavpack`, `ape`, `tta`: highest;
      - **lossy, efficient** — `opus`, `vorbis`, and `aac` as decided in REQ-5;
      - **MP3** — `mp3`: lowest.

      The target formats rank the same way: `flac` lossless, `opus` efficient lossy, `mp3` lowest.
      A codec outside this list is never converted: the file is kept as it is, and a line naming the
      codec goes to the worker log. An unknown codec never fails the track.
- [ ] **REQ-3 (Decision)**: For each downloaded track the worker must decide one of three outcomes,
      from `ffprobe` on the file and the two settings as `api` resolves them when the worker asks
      (REQ-8):
      - **CONVERTED** — conversion is on and the source ranks above the target, or it is REQ-5's
        AAC-to-Opus case. The audio is
        re-encoded to the target format with REQ-4's parameters. A lossless source with a `flac`
        target that is not already FLAC (ALAC, WAV, …) is converted to FLAC, which loses nothing.
      - **REMUXED** or **KEPT** — conversion is off, or the source ranks at or below the target,
        or the source already is the target codec. The audio is never re-encoded. Whether its
        container changes is REQ-6.
      - A source with a `flac` target and a lossy codec is kept: never converted up.

      The outcome is recorded on the download row and shown to an administrator (REQ-9).
- [ ] **REQ-4 (Output parameters)**: A conversion must write the highest quality the target allows,
      with fixed parameters per target, never chosen per file:
      - FLAC: compression level 8, the source's sample rate and bit depth kept;
      - Opus: 192 kbps VBR, whether the source is lossless or AAC (REQ-5);
      - MP3: LAME `-V0` VBR, whether the source is lossless or lossy. VBR already spends bits only
        where the audio needs them, so no per-source cap is added.

      Sample rate is never raised. MP3 output is at most 48 kHz. Opus output is 48 kHz, as the
      format requires. Channels are kept (a stereo source stays stereo).
- [ ] **REQ-5 (AAC)**: AAC ranks with Opus, as an efficient lossy codec above MP3. With conversion
      on, it is the one exception to "only above the target": an AAC source with target `opus` is
      **converted** to Opus, so that every lossy file in an Opus library shares one codec. This is a
      deliberate lossy-to-lossy conversion at the same rank, never upward. With target `mp3` it is
      converted to MP3 like any source above the target, and with target `flac` it is kept, since
      that would be upward. Vorbis is not covered by this exception: with target `opus` it is kept.
      No current acquisition path produces Vorbis.
- [ ] **REQ-6 (Container)**: When the audio is not re-encoded, the file is remuxed losslessly into its
      codec's standard container: Opus → `.opus` (Ogg), Vorbis → `.ogg`, AAC → `.m4a`, MP3 → `.mp3`,
      FLAC → `.flac`. The audio packets are copied untouched. This turns YouTube's usual `.webm` into
      `.opus`, which reads as `REMUXED`. `KEPT` means the file was already in its standard container
      and was left byte for byte as downloaded, for example an `.m4a` AAC with target `flac`. A codec
      outside REQ-2's list is kept in whatever container it came in.
      A converted file is always written in its target's standard container: `.flac`, `.opus`
      (Ogg) or `.mp3`.
- [ ] **REQ-7 (Status)**: A track's status must read `ENCODING` from the moment its download is
      reported (`musicTrackDownloaded`) until the worker reports its final file, and `DOWNLOADED`
      only after that. This applies to every downloaded track, whatever REQ-3 decides, so
      `DOWNLOADED` always means "in its final format".
      - An album's derived status (`126` REQ-1) gains `ENCODING` among the in-flight statuses,
        ordered `DOWNLOADING` above `ENCODING` above `QUEUED` above `PAUSED`. `downloadedTrackCount`
        counts only `DOWNLOADED` tracks.
      - The status is written by `api`'s single status writer (`089`), as `126` REQ-1 requires.
      - In `/downloads`, the track child reads `ENCODING` with no progress bar. The parent's
        `N de M` counts finished tracks only.
- [ ] **REQ-8 (Settings resolved late)**: The worker must read the two settings from `api` when it
      starts a conversion job, not from a snapshot taken when the job was enqueued, the same timing
      as `compressionEnabled` (`032`). A setting changed while tracks are waiting applies to every
      job that has not started yet.
- [ ] **REQ-9 (Final file)**: When a conversion job finishes, the track's single file in the downloads
      root must be the final one:
      - The new file is written beside the downloaded one under a temporary name and renamed into
        place. Only then is the downloaded file deleted. At no point is the track left with
        neither file.
      - `api` records the final file's path relative to the downloads root and its container,
        codec, bitrate and duration as the worker measured them with `ffprobe`. These replace the
        values `music` reported for the downloaded stream, so `MusicTrack.audioContainer`/
        `audioCodec`/`audioBitrateKbps` always describe the file that is there.
      - The outcome (`CONVERTED`, `REMUXED`, `KEPT`) is stored and exposed to administrators.
      - The conversion writes no tags and no cover. Those are M4.
- [ ] **REQ-10 (Failure)**: A conversion that fails must leave the downloaded file untouched and
      remove any temporary file. The track then reads `ERROR`, with `error.music.convert_failed`
      (retryable) for an FFmpeg failure, or `error.music.convert_unreadable` (retryable, by downloading again) when
      `ffprobe` finds no audio stream in the downloaded file.
      - **Retry** on that track re-runs only the conversion. It does not search YouTube or download
        again while the downloaded file is still there, the way Play resumes from the stage that
        failed in `065`.
      - **Retry** on an `error.music.convert_unreadable` track downloads it again, through `126`'s
        path.
- [ ] **REQ-11 (Controls during a conversion)**: `126` REQ-8's controls must keep their meaning while
      a track is `ENCODING`:
      - **Delete** on the album and **Discard** on the track cancel a running conversion, withdraw
        the queued ones, and delete every file of the source or track, temporary ones included,
        inside the downloads root only (`047`).
      - **Stop** does not interrupt conversions. They need no YouTube request and finish in
        seconds. Stop holds what is still waiting to be downloaded, as `126` defines it.
      - **Play** and the acquisition triggers do not enqueue a second conversion for a track that
        already has one queued or running.
- [ ] **REQ-12 (Correction)**: When `126` REQ-6 replaces a `DOWNLOADED` track's video, the new download
      goes through this spec's conversion like any other. The track's previous final file is deleted
      only once the replacement has reached its own final file, so a failed download or a failed
      conversion of the replacement leaves the previous file and the `DOWNLOADED` status as they
      were.
- [ ] **REQ-13 (Music disabled)**: While `music_enabled` is `false`, conversions already queued or
      running still finish. They touch only files already downloaded, and refusing them would only
      leave tracks stuck in `ENCODING`.
- [ ] **REQ-14 (No retroactive conversion)**: Changing `music_format` or `music_conversion_enabled`
      must never re-convert a track that is already `DOWNLOADED`. There is no bulk "re-convert"
      action in this spec. A user who wants a track in the new format discards it and downloads it
      again.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Existing downloads)**: Tracks downloaded under `126` before this spec ships read
      `DOWNLOADED` with a file that never went through the rule. On its first boot with this spec,
      `api` must enqueue one conversion for each of them, once. Each reads `ENCODING` until its job
      finishes, and after that the track is in the same state as one downloaded after this spec.
      This is the same one-time boot pass `108` uses for files never read.
- [ ] **NFR-2 (Crash recovery)**: When the `worker` announces its boot (`encodeWorkerStarted`, `054`),
      `api` must also reconcile every music conversion that reads as running. It requeues each from
      scratch once, after removing its temporary file. A second orphaning of the same conversion
      fails it with `error.music.convert_interrupted` instead of looping.
- [ ] **NFR-3 (Reports are idempotent)**: Every report mutation the worker calls for a conversion must
      be safe to receive more than once, so the worker can retry a lost report until `api`
      acknowledges it (`054`). A report about a download row that was discarded, deleted or
      superseded by a correction is answered with `error.music.download_gone`. The worker then
      abandons the job silently, deletes the files it wrote and reports nothing else.
- [ ] **NFR-4 (Throughput)**: Music conversions must not wait behind video encodes, and must not
      slow a video encode noticeably. They run on their own queue, one at a time. A video encode
      already uses every core, and a conversion takes seconds on one core.
- [ ] **NFR-5 (Downloads root only)**: Every file this spec writes or deletes lies inside the
      downloads root, resolved through `MediaRootsService` (Article V). Nothing under the
      destinations root is touched, so Article XII needs no amendment. The worker receives a
      resolved container path in the job details. No container path crosses into `web`.
- [ ] **NFR-6 (Tests where failure is silent)**: The decision (REQ-2, REQ-3, REQ-5) is a pure function
      of a probe and two settings. A bug there produces a library silently converted upward, or
      lossy-to-lossy outside REQ-5's one case, without anyone noticing, so it is owed a table-driven test covering every
      source rank against every target with conversion on and off.

## GraphQL Contract Delta

### Settings catalog

No SDL change. Two keys join the catalog read and written through `settings`/`updateSettings`
(admin-only, unchanged):

| Key | Kind | Values | Default |
| :-- | :-- | :-- | :-- |
| `music_format` | enum | `flac`, `opus`, `mp3` | `opus` |
| `music_conversion_enabled` | boolean | `"true"`, `"false"` | `"false"` |

`web` sends both explicitly on every save of the Música tab, as it does for `compression_enabled`.

### Status values

`MusicTrack.status`, `MusicAlbum.status` and `MusicTrackDownload.status` stay `String!` (`126`'s
Amendments). They may now also read `ENCODING`. A consumer that only knew `126`'s six values must
show `ENCODING` with the same label films use.

### New and changed types

```graphql
type MusicTrack {
  # existing fields unchanged; audioContainer/audioCodec/audioBitrateKbps now describe the final file

  """
  How the current file reached its final format: CONVERTED, REMUXED or KEPT. Null while no final
  file exists. Admin-only; null for other callers.
  """
  audioConversion: String
}

"""Service-only (SERVICE_TOKEN). Read by the worker when it starts a conversion."""
type MusicConvertDetails {
  """MusicTrackDownload id."""
  id: Int!
  """Resolved container path of the downloaded file inside the downloads root."""
  inputPath: String!
  """`music_format` as stored: flac, opus or mp3."""
  targetFormat: String!
  """`music_conversion_enabled`."""
  conversionEnabled: Boolean!
}

type Query {
  """Service-only."""
  musicConvertDetails(id: Int!): MusicConvertDetails!
}

type Mutation {
  """Service-only. The worker took the job; the row reads as running."""
  musicConvertStarted(id: Int!): Boolean!

  """Service-only. The final file is in place and the downloaded one deleted (REQ-9)."""
  musicTrackConverted(
    id: Int!
    """Relative to the directory of `inputPath` (normally just the file name)."""
    relativePath: String!
    """CONVERTED, REMUXED or KEPT."""
    conversion: String!
    """ffprobe's format name of the final file, e.g. ogg, flac, mp3, mov."""
    container: String!
    """ffprobe's codec_name, e.g. opus, flac, mp3, aac."""
    codec: String!
    bitrateKbps: Int
    durationMs: Int
  ): Boolean!

  """Service-only. The downloaded file is left untouched (REQ-10)."""
  musicConvertFailed(id: Int!, errorKey: String!, retryable: Boolean!): Boolean!
}
```

The `Download`/`MusicTrackDownload` types shown in `/downloads` gain no field: the child's status
reads `ENCODING` and its `lastError` carries the new keys.

### Queue payload (frozen like the SDL, Article VIII)

- Queue `music-convert`, job name `music-convert`, payload `{ trackDownloadId: number }` (the
  same key `126`'s `music` queue uses), produced by `api`, consumed by `worker` only. `api`'s `src/queue/types.ts` and `worker`'s copy
  carry it.
- Pub/sub channel `music-convert:cancel`, message `{ trackDownloadId: number }`, the same
  posture as `encode:cancel` (`047`): meaningful only to a running job, never persisted.

### Errors

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `updateSettings` with `music_format` outside `flac`/`opus`/`mp3` | `BadRequestException`, `error.setting.expected_enum` (existing) | existing copy |
| `updateSettings` with `music_conversion_enabled` not `"true"`/`"false"` | `BadRequestException`, `error.setting.expected_boolean` (existing) | existing copy |
| FFmpeg failed during a conversion (as `lastError` on the track) | report key `error.music.convert_failed`, retryable | `No se pudo convertir el tema. Probá de nuevo.` |
| `ffprobe` found no audio stream in the downloaded file | report key `error.music.convert_unreadable`, retryable: Retry downloads again | `El archivo descargado no tiene audio legible. Reintentá para descargarlo de nuevo.` |
| A conversion was orphaned by a worker crash twice in a row | report key `error.music.convert_interrupted`, retryable: Retry converts again | `La conversión se interrumpió dos veces seguidas.` |
| A report or `musicConvertDetails` for a row discarded, deleted or superseded | `NotFoundException`, `error.music.download_gone` (existing, `126`) | not shown: the worker abandons silently |
| `musicConvertDetails` or any of the three report mutations called by a signed-in user | `error.auth.unauthenticated` (existing, as `054`'s `encodeWorkerStarted`) | not shown |

What each consumer does with them:

- **`worker`**: `download_gone` → abandon silently, delete what it wrote, report nothing more. Any
  other error from a report → retry the report until acknowledged (NFR-3). A failure of its own
  → `musicConvertFailed` with the key above, never a raw FFmpeg message.
- **`web`**: the three new keys show in the track child's last error in `/downloads` and on the
  album page, with Retry where `retryable` is true. `api`, not `web`, decides whether a Retry
  converts again or downloads again (REQ-10), so `web` needs no branch on the key. The two settings errors show on the Música tab's save.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrackDownload` | new `conversion` (`CONVERTED`/`REMUXED`/`KEPT`, `VarChar(16)`) | nullable; null until the final file exists | No |
| `MusicTrackDownload` | new `convertedAt` (`DateTime`) — set when the final file is in place; a downloaded row with it null reads `ENCODING` | nullable | Yes, through NFR-1's boot pass, not the migration |
| `MusicTrackDownload` | new `convertStartedAt` (`DateTime`) — set by `musicConvertStarted`, cleared on requeue; what NFR-2 reconciles | nullable | No |
| `MusicTrackDownload` | new `convertOrphanCount` (`Int`) | default `0` | No |
| `Setting` rows | `music_format = opus`, `music_conversion_enabled = false`, written by the seed | — | Seed only |

`MediaStatus` already holds `ENCODING`. No enum changes.

## Acceptance Criteria

- [x] **AC-1**: With `music_conversion_enabled` off, "Descargar álbum" on a 10-track album shows each
      track go `DOWNLOADING` → `ENCODING` → `DOWNLOADED` in `/downloads`. The album ends at
      `10 de 10`, `DOWNLOADED`. `ffprobe` on a file in the album folder, run from the `worker`
      container, shows the codec and bitrate `music` downloaded (Opus about 130–160 kbps) in an Ogg
      container. The folder holds `.opus` files and no `.webm`, and `audioConversion` reads
      `REMUXED`.
      *Verified 2026-11-28, on a 4-track album:* "Blew" with conversion off, polled every 0.5 s:
      track 1 read `DOWNLOADING` → `ENCODING` → `DOWNLOADED`, the album ended `DOWNLOADED` 4 de 4,
      the folder holds `86–89.opus` only, all `REMUXED`; `ffprobe` on an `.opus` gives `opus`/`ogg`
      at about 122 kbps (YouTube served 103–126 kbps on this run, below the 130–160 the criterion
      guessed). A 15-track album ("Incesticide") gave the same per track for the 10 that matched; 5
      failed `126` matching (`no_match`), so it never reached N de N.
- [x] **AC-2**: With conversion on and `music_format = mp3`, a downloaded Opus track ends as one
      `.mp3` file in the album folder, encoded VBR (`ffprobe` shows a bitrate
      that varies by track, not a flat 320 kbps). The original download is
      gone from the folder, and the track shows `audioCodec = mp3` and, to an administrator,
      `audioConversion = CONVERTED`.
      *Verified 2026-11-28:* "On a Plain" (d61) with `mp3`/on went `DOWNLOADING` → `ENCODING` →
      `DOWNLOADED`; the folder holds only `61.mp3`, `ffprobe` `mp3`, 48 kHz, 277 kbps average with five
      distinct frame sizes in the first 200 frames (VBR); the admin's album page shows "Converted",
      and `musicb` (non-admin) gets `audioConversion: null`.
- [x] **AC-3**: With conversion on and `music_format = flac`, a downloaded Opus track is never
      re-encoded. Its file is an `.opus` whose codec is still `opus` with its bitrate unchanged, and
      `audioConversion` reads `REMUXED`, never `CONVERTED`. No `.flac` file exists in the folder.
      *Verified 2026-11-28:* `flac`/on, "Stain" (d90) re-downloaded; the worker logged
      `target=flac enabled=true -> REMUXED`, the folder holds `90.opus` (`opus`, 118 kbps, stream copy)
      and no `.flac`.
- [ ] **AC-4**: With conversion on and `music_format = opus`, a track YouTube served as AAC (`.m4a`)
      ends as one `.opus` file whose codec is `opus` at about 192 kbps, with
      `audioConversion = CONVERTED`. With conversion off, the same track ends as an `.m4a` AAC file
      reading `KEPT`.
      *Not verified:* every candidate YouTube served in this pass was Opus; no video whose best
      audio stream is AAC was found to paste. The rule is covered by `decide-conversion.spec.ts`
      (AAC → `opus` `CONVERTED`; `.m4a` AAC with conversion off `KEPT`).
- [x] **AC-5 (failure)**: With the `worker` container stopped, a track is downloaded and reads
      `ENCODING`. Its file is overwritten with 1 KB of zeros, then the `worker` is started. The track
      reads `ERROR` with "El archivo descargado no tiene audio legible…". No temporary file is left
      in the folder. Retry on it downloads the track again (one new request in the `music` log) and
      it ends `DOWNLOADED`.
      *Verified 2026-11-28:* worker stopped, "Been a Son" (d69) read `ENCODING`; `69.webm` overwritten with
      1 KB of zeros; on start the row read `ERROR` `convert_unreadable` ("The downloaded file has no
      readable audio. Retry to download it again."), no `.convert.part` in the folder; Retry made a new
      row (d70), the `music` log shows `track download 70: downloaded`, and it ended `DOWNLOADED`
      `70.opus`.
- [x] **AC-6 (failure)**: A conversion made to fail in FFmpeg (for example, with the folder made
      read-only during the job) reads `ERROR` with `error.music.convert_failed`, and the downloaded
      file is still in the folder, unchanged (same size and checksum). After restoring write access,
      Retry converts it with no new request in the `music` log.
      *Verified 2026-11-28:* folder `751` `chmod 555` with the worker stopped; on start d63 read `ERROR`
      `convert_failed` (FFmpeg exit 243), `63.webm` md5 `22bf0c33…` before and after, no temporary
      file; after `chmod 2775`, Retry converted the same row d63 to `REMUXED` `63.opus` with no new
      line in the `music` log.
- [x] **AC-7**: Delete on an album row while one of its tracks is converting removes the album folder
      from the downloads root. No temporary file and no finished output appears afterwards, and the
      tracks read `MISSING`.
      *Verified 2026-11-28:* Retry on "Love Buzz" restarted a one-hour FLAC → Opus conversion
      (`68.flac.convert.part` growing); Delete on the "Blew" row: the worker logged `cancellation
      applied to music conversion 68` and `cancelled, reporting nothing`, `music/334` no longer exists
      after FFmpeg exited, and all four tracks read `MISSING`.
- [x] **AC-8**: `docker kill` on the `worker` during a music conversion, then starting it again, makes
      the track go back to `ENCODING` and end `DOWNLOADED`. Doing it twice to the same conversion
      ends that track in `ERROR` with "La conversión se interrumpió dos veces seguidas."
      *Verified 2026-11-28:* with d68 pointed at a one-hour FLAC (test setup), `docker compose kill
      worker` mid-conversion, then start: after the lease expired the row was requeued with
      `convertOrphanCount = 1` and ended `CONVERTED` `68.opus` (213 kbps), the `.flac` input deleted
      by `api`. Repeated with two kills on the same conversion: `ERROR`
      `error.music.convert_interrupted`, retryable, input kept, no `.convert.part`; the UI shows "The
      conversion was interrupted twice in a row."
- [x] **AC-9**: With an album fully `DOWNLOADED` as Opus, switching to `mp3` with conversion on and
      saving leaves every existing file exactly as it was. A track downloaded afterwards ends as MP3.
      A track that reads `ENCODING` (worker stopped) when the setting changes and is converted after
      the worker starts uses the new setting.
      *Verified 2026-11-28:* existing files md5-identical after switching to `mp3`/on; "On a Plain"
      downloaded afterwards ended `.mp3` (AC-2); "Love Buzz" (d68) waited `ENCODING` while the target
      was switched from `mp3` to `opus`, and on worker start ended `REMUXED` `68.opus`.
- [x] **AC-10**: `updateSettings` with `music_format = "aac"` is refused with `error.setting.expected_enum`
      and the stored value is unchanged. A non-admin's `updateSettings` is refused, as it already is.
      *Verified 2026-11-28:* forcing `aac` into the Música form's select and saving showed
      `"music_format" must be one of: flac, opus, mp3` and the stored value stayed `mp3`; `musicb`'s
      `updateSettings` answered `error.auth.admin_required`.
- [x] **AC-11**: On a database holding `DOWNLOADED` tracks from `126`, the first `api` boot with this
      spec shows each of them `ENCODING` and then `DOWNLOADED`. A second boot enqueues nothing.
      *Verified 2026-11-28:* the first boot logged `music conversion backfill: 11/11 enqueued`; the
      worker reported `REMUXED` for all 11 and `music_tracks` shows 11 `DOWNLOADED`, each folder
      holding only `.opus` (`ffprobe`: `opus`/`ogg`, ~125 kbps). After `docker compose restart api`
      no backfill line is logged and 0 rows are `READY` with `convertedAt` null.
- [ ] **AC-12**: While a music conversion runs, a video encode already running keeps reporting progress.
      A video encode queued behind it is not needed for the conversion to start, and the reverse
      holds too: the conversion does not wait for the encode to finish.
      *Not verified:* the dev stack had no film or episode with a source to encode during this
      pass. Structurally the conversion runs on its own `music-convert` queue and `Worker`
      (concurrency 1), separate from `encode`.
- [x] **AC-13**: Calling `musicConvertDetails` or `musicTrackConverted` with a user's session token
      returns `error.auth.unauthenticated` and changes nothing.
      *Verified 2026-11-28:* with a test session for `musicb` (10-minute Redis session, deleted after),
      both answered `error.auth.unauthenticated`; row 41 kept `music/320/41.opus` / `REMUXED`.
- [x] **AC-14**: A `126` correction (paste a link) on a `DOWNLOADED` MP3 track, with the new
      download's conversion forced to fail, leaves the previous `.mp3` in place and the track
      `DOWNLOADED`.
      *Verified 2026-11-28:* worker stopped, "On a Plain" (`61.mp3`) corrected to its Song
      candidate; the new row d92 waited `ENCODING` with `92.webm`; folder `chmod 555`, worker
      started: d92 `ERROR` `convert_failed`, `61.mp3` md5 `69401488…` unchanged and the track reads
      `DOWNLOADED`. (A first attempt with the "(Audio)" video failed in `music` with
      `video_unavailable`, which also left the `.mp3` in place.)
- [x] **AC-15**: `bin/npm worker run test` includes the decision table of NFR-6 and passes.
      *Verified 2026-11-28:* `src/music/decide-conversion.spec.ts` (72-case table plus invariants);
      `bin/npm worker run test` → 74 files, 1228 tests passed.

## Out of Scope

- **Tags, cover art, ReplayGain, file naming and filing into the library.** M4. The conversion writes
  no tags, and the file stays in the downloads root.
- **Re-converting the existing collection when the setting changes.** REQ-14. A bulk re-convert
  would need its own spec: it rewrites files a user may already be listening to, and it would never
  run upward anyway.
- **Per-user or per-album format.** The file is shared by every owner. A per-device format belongs to
  phone sync (M7), which applies the same downward rule to its own copy.
- **Lossless sources in practice.** Only M6 (torrents) brings FLAC. This spec defines the rule for it
  and tests it with a local file through the decision table, but no acquisition path produces one
  yet.
- **Premium AAC 256 kbps streams.** `126` does not ask for them. If one arrives, REQ-5 treats it like
  any AAC.
- **Changes to the `music` service.** It keeps downloading the stream untouched and reporting it.
  `api` enqueues the conversion when it receives `musicTrackDownloaded`, so `music` needs no change
  and keeps no `ffmpeg`.
- **A progress bar for conversions.** A track converts in seconds. The child shows `ENCODING` with no
  percentage, and no progress mutation is added.

## Amendments

- **0.1.1 (2026-11-28, `/plan-feature`)**: the queue payload and cancel message use
  `trackDownloadId`, the key `126`'s `music` queue already uses, instead of
  `musicTrackDownloadId`. `error.music.convert_unreadable` and `error.music.convert_interrupted` are
  reported `retryable: true`. Retry was already defined on both (REQ-10, NFR-2), and `126`'s Retry
  only acts on a retryable row. `api` picks the path from the key.
