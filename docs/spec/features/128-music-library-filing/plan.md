---
title: Music tags, cover and library filing — Implementation Plan
spec_version: 0.1.2
last_updated: 2026-11-29
status: Implemented
---

# PLAN: Music tags, cover and library filing (`plan.md`)

## Approach

Filing is one more stage after `127`'s conversion, on the same rows and the same queue. When
`musicTrackConverted` records a final file, `api` enqueues a `music-file` job on the existing
`music-convert` queue. `worker` reads `musicFileDetails`, writes the tagged copy as
`<final>.part.<ext>` in the library, links it into place without ever replacing an existing file,
and reports `musicTrackFiled`. `api` then sets `MusicTrack.filePath`, deletes the converted input
from the downloads root, recomputes status (the track reads `COMPLETED`) and, once nothing of the
album is in flight, tells the media server about the album folder. `music` is untouched.

`api` owns every naming decision (layout, Various Artists, safe names, the album's fixed folder,
case-insensitive reuse of existing folders, the adoption prefix), because it also needs them before
a download, to adopt what the library already holds. It reads the library through its existing
read-only mount. The worker receives a resolved `outputRoot` plus a `relativeStem` and knows no
layout (spec NFR-1). That is the opposite of films, where the worker builds the path
(`services/worker/src/paths/build-output-path.ts`); the spec chose it for the adoption check, and
the film path is not touched.

What is reused rather than rebuilt:

- **`api`**
  - `MusicConvertQueueService` (`src/queue/music-convert-queue.service.ts`) produces the new job
    name on the same queue, with the same deterministic-`jobId`, `withdraw` and cancel-channel
    pattern.
  - `MusicConversionService` (`src/music-acquisition/music-conversion.service.ts`) is the template
    for the new `MusicFilingService`: `liveRow`/`gone()`, guarded `updateMany`, idempotent reports,
    `reconcileOrphans` called from `ProcessJobsService.reconcileOrphanedEncodes`, and the
    `onApplicationBootstrap` backfill.
  - `MusicFilesService` stays the only place that deletes a music file in the downloads root.
  - `MediaRootsService` (`resolveFromRoot('library', …)`, `containerToHostPath`) for the library
    root, the read-only adoption reads and the admin-only host path.
  - `TitleStatusService.recomputeMusicTrack` and `pipeline-status/music-status.ts` stay the one
    status writer and the one derivation; `COMPLETED` is added there, nowhere else.
  - `MediaServerService.notifyCreated` for the album folder (Plex's `scanContaining` and Jellyfin's
    `createdMedia` both take a folder).
  - `MusicBrainzClient.release`/`releaseGroup`/`artist` and its 1.1 s gate for the backfill; no new
    request type.
- **`worker`**
  - `jobs/music-convert.job.ts` is the template for `jobs/music-file.job.ts`: `reportOrGone`,
    `GoneError`, `deliverReport`, `musicConvertCancellation` for `music-convert:cancel`.
  - `getMetadata` (`src/ffmpeg/metadata.ts`) probes the cover; `runFfmpegCapture` resizes it when
    needed.
- **`web`**
  - `MusicFormatPanel` (Settings → Música) and `MediaManagerPanel` (the folder paths), `actions/
    settings.ts`'s key lists, `TrackList`/`StatusBadge` (which already know `COMPLETED`).

**Tag writer: mutagen, not FFmpeg.** Measured on 2026-11-29 against the published worker image
(FFmpeg 8.1.3): the Ogg muxer refuses an attached picture ("Unsupported codec id in stream 1"), and a
repeated Vorbis key keeps only the last value, so FFmpeg can satisfy neither REQ-8's three genres nor
REQ-9's cover for Opus. Mutagen (pure Python, pinned with `pip` beside the `ffsubsync` the image
already carries) writes ID3v2.3, Vorbis comments with repeated keys and `METADATA_BLOCK_PICTURE`,
FLAC pictures and MP4 atoms, and never touches the audio frames, which is REQ-7's "copied bit for
bit". It runs on the `.part` copy only.

**No-replace placement: `link` + `unlink`.** POSIX `rename` silently overwrites, which Article XII
forbids. The worker links `.part` to the final name (`EEXIST` means the file already exists, so it is
adopted, REQ-10), then unlinks the `.part`. Both names are in the same directory, so `link` cannot
hit `EXDEV`. Verified in the worker image: the second `ln` refuses with "File exists".

**Rejected alternative: filing inside the conversion job.** `127` deliberately keeps conversion
observable on its own in the downloads root, and a separate job keeps a filing failure from making
Retry re-convert.

**Rejected alternative: the worker fetching the cover.** The worker makes no Internet request
today; `api` already holds the Cover Art Archive URL and stages the image in the downloads root.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | `docs/spec/graphql-contract.md` gains a `128` section (settings keys, `COMPLETED`, `libraryPath`/`artistCredit`, the service-only query, three mutations, the queue job name, the error keys). The consumers' reference; the spec is already frozen. |
| 1 | `api` | Owns the migration, the settings keys, the naming rule, the queue producer, the details query, the three reports, adoption, the backfills and status. Nothing downstream has anything to call until this lands. |
| 2 | `worker` | Consumes the queue job and the contract; also adds mutagen to its image. |
| 2 | `web` | Renders the settings, `COMPLETED`, `libraryPath`, `artistCredit` and the new error keys. |

Steps 2 run **in parallel**: they share no files. Both can be built against the spec before `api`
lands; neither can be verified end to end until it does.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` (0.1.2) is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **The job goes on `music-convert`, named `music-file`.** Not a new queue. A new queue would need
  a new `Worker` with its own concurrency and could run beside a conversion; filing is short and
  must stay serial with conversion so two writes to one album never race.
- **The worker never deletes the converted input**, adopted or not. `api` deletes it inside
  `musicTrackFiled`, after recording `filePath`, as `127` does for its input. A worker that deleted
  it and crashed before reporting would leave a requeue with no input (`file_input_missing`, a
  needless re-download).
- **The worker never decides a path.** It uses `outputRoot` + `relativeStem` + its own extension,
  exactly. `relativeStem` is already sanitized and already uses an existing folder's spelling; a
  worker that "cleans" it again splits albums. The extension is the final file's own (the input's
  extension, since `127` already wrote it with the standard one).
- **Adoption is decided at two points and both are binding.** `api` before a download; the worker at
  filing time by `EEXIST` on the link or a file in the destination folder matching any of
  `heldPrefixes` (case-insensitive). In both cases the existing file is never opened for writing.
- **`MusicFileTags` is complete.** The worker writes every non-null, non-empty field and nothing
  else; it adds no tag of its own (no encoder tag, no `PERCEPTOR` group: that is `123`'s Matroska
  convention, not music's).
- **Status strings stay `String!`.** `COMPLETED` is a new value of a string.
- **`retryable` is `true` for all three new keys.** `api` decides from the key what Retry does:
  `file_failed`/`file_interrupted` file again; `file_input_missing` downloads again.
- **`musicFileDetails` does not check `music_enabled`**, like `127`'s details: an admin turning music
  off must not leave tracks stuck in `DOWNLOADED`.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`worker` and `web`. Never patch it from inside one slice (Constitution, Article VIII).

## Migrations

1. `music_library_filing` (`api`), additive only:
   - `music_tracks`: `artistCredit VARCHAR(1024) NULL`, `artistMbids JSON` (default `[]` set by
     Prisma, existing rows `[]`), `filePath VARCHAR(1000) NULL`.
   - `music_albums`: `libraryFolder VARCHAR(1000) NULL`, `metadataBackfilledAt DATETIME(3) NULL`.
   - `music_album_genres`, `music_artist_genres`: `votes INT NOT NULL DEFAULT 0`.
   - `music_track_downloads`: `fileStartedAt DATETIME(3) NULL`, `fileOrphanCount INT NOT NULL
     DEFAULT 0`, `filedAt DATETIME(3) NULL`.
2. **Backfill, not in SQL**, two boot passes:
   - NFR-9: every live row with `convertedAt` set and `filedAt` null is enqueued for filing.
   - NFR-6: every album with `metadataBackfilledAt` null and a synced tracklist is re-read through
     the MusicBrainz gate (edition + release group; the artist once if its genre votes are all 0),
     filling `artistCredit`, `artistMbids` and `votes`, then stamped. Albums registered after the
     migration are stamped at registration.
   - Settings seed: `path_music = Music`, `music_library_layout = perceptor`,
     `music_compilations_folder = Recopilaciones`.

Reversibility: dropping the columns restores `127`'s schema. Files already filed stay in the library
(Article XII) and their tracks fall back to reading `DOWNLOADED` with an input path that no longer
exists; a later re-apply of this migration re-adopts them through REQ-10 on the next download
attempt. Acceptable for the closed alpha on the `music` branch.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The naming rule disagrees with itself between the adoption check and the details query | No error: a held track is downloaded again and filed beside the original as a duplicate, or an album is split into two folders | One pure function in `api` (`music-filing/library-path.ts`) feeds both; table-driven test over the three layouts, single/multi-disc, Various Artists, ≥100 tracks, every removed character, trailing dots, empty and over-long segments (NFR-8) |
| `rename` used instead of `link` somewhere | A hand-kept library file is silently overwritten (Article XII) | The worker's placement is one function with a test against a real temporary directory: an existing final file is byte-identical afterwards and the job reports `adopted: true` |
| The library filesystem does not support hard links (some CIFS/FUSE mounts) | Every filing fails with `file_failed`, not silent but only discovered live | On `EPERM`/`ENOTSUP`/`ENOSYS` from `link`, the worker falls back to an `lstat` check followed by `rename`; the window is safe only because the queue runs at concurrency 1 and nothing else in Perceptor writes there. Logged once per job when the fallback is taken |
| Tags written with the wrong frame names | No error; Rhythmbox/VLC/Jellyfin show blanks or "Unknown artist" (AC-15) | The mutagen script is a fixed mapping table per container; a worker test probes a tagged sample of each container with `ffprobe` and asserts every field; AC-15 is a manual pass |
| Audio altered while tagging | No error; the library silently re-encoded or truncated | Mutagen only rewrites metadata blocks; test compares `ffmpeg -map 0:a -f md5` before and after for Opus, MP3, FLAC and M4A (AC-3) |
| Album folder fixed too late | Two tracks of one album filed under two layouts or spellings if a setting changes between them | `libraryFolder` is written by `musicFileDetails` for the first track (guarded `updateMany … where libraryFolder is null`) and read by every later one; adoption writes it too |
| `COMPLETED` overridden by a stale download row | The track reads `DOWNLOADED` or `ENCODING` after filing; the album never completes | `deriveMusicTrackStatus` takes the track's `filePath` and returns `COMPLETED` first; `music-status.spec.ts` gains those cases; `ACQUIRABLE` stays `MISSING`/`ERROR`, so a filed track is never re-acquired |
| Retry on a filing error re-downloads | Needless YouTube requests | `retry` checks the key: the file keys go to a new `retryFiling` beside `retryConversion`; unit test |
| Media server notified per track | A 20-track album triggers 20 scans | Notify only when, after the filing, no track of the album reads `QUEUED`/`DOWNLOADING`/`ENCODING`/`DOWNLOADED`; unit test |
| Cover fetch blocks filing | A slow Cover Art Archive delays every track | Fetched once per album with a 10 s timeout; a failure yields `coverPath: null` and is not retried for the album until the next filing run |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api run test
bin/cli worker npx --no tsc --noEmit
bin/npm worker run test
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments
bin/cli api npx prisma migrate status
bin/build dev worker
bin/cli worker python3 -c "import mutagen; print(mutagen.version_string)"
```

Then the manual pass against a dev stack with `music_enabled` on and a media server configured:

1. **NFR-9 / AC-16 first**, on a database holding `127`'s converted tracks: restart `api`. Every
   `DOWNLOADED` track goes `COMPLETED`; `bin/mysql -e "select id, filePath from music_tracks where
   filePath is not null"` lists them. The `api` log shows the metadata backfill one request at a
   time. A second restart enqueues nothing and backfills nothing.
2. **AC-1, AC-10**: Settings shows the three fields; save `a/b` as the compilations folder.
3. **AC-2, AC-3, AC-4, AC-13**: download *Metallica — S&M*, a single-disc album and an album with no
   cover; `ls` the library folder (`bin/bash worker`), `ffprobe` and md5 one file.
4. **AC-5, AC-6, AC-7**: switch the layout, download a Various Artists soundtrack and an *AC/DC*
   album.
5. **AC-8**: copy part of `~/Music` into a scratch library, point `path_music` at it, download
   *Daft Punk — Discovery*; `sha256sum` the held files before and after.
6. **AC-9, AC-11**: `chmod -w` the album folder on the host; `docker kill` the worker during a
   filing, twice on one track (stop the worker, queue a large FLAC track, start it, kill it).
7. **AC-12, AC-14**: watch the `api` log for one notification per album; remove the album and list
   the folder.
8. **AC-15**: open the Opus and MP3 runs in VLC and Rhythmbox on the host.
