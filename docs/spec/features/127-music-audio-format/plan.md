---
title: Music audio format and downward-only conversion — Implementation Plan
spec_version: 0.1.1
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music audio format and downward-only conversion (`plan.md`)

## Approach

Conversion is a new stage between `126`'s `musicTrackDownloaded` and a track reading `DOWNLOADED`.
It is a new `worker` queue, `music-convert`, with one job per `MusicTrackDownload` row. `api`
produces it the moment it records a download. `worker` probes the file, decides `CONVERTED` /
`REMUXED` / `KEPT`, writes the final file beside the original and reports back. `api` then records
the final file and deletes the downloaded one. `music` is untouched.

The state lives on the existing `MusicTrackDownload` row, so no second table is needed. A row with
`status = READY` and `convertedAt = null` is "downloaded, not final". The status projection reads
it as `ENCODING`, and a row with `convertedAt` set reads `DOWNLOADED`. This keeps `126`'s whole
lifecycle (Discard, Delete, Retry, correction, the `TitleStatusService` writer, `/downloads`) working
on the same rows, extended rather than duplicated.

What is reused rather than rebuilt:

- **`api`**
  - `MusicQueueService` (`services/api/src/queue/music-queue.service.ts`) is the template for
    the new producer: enqueue by deterministic `jobId`, `withdraw`, and `publishCancel` on a Redis
    channel.
  - `MusicFilesService` (`src/music-acquisition/music-files.service.ts`) is the only place that
    resolves and deletes a music file inside the downloads root, Article V's guard included.
  - `MusicReportsService`'s idempotent-report pattern (`liveRow`, `gone()`, guarded `updateMany`) is
    reused as is.
  - `ProcessJobsService.reconcileOrphanedEncodes` (`src/process-jobs/`) is the one boot hook the
    worker already calls (`054`). Music reconciliation joins it rather than adding a second boot
    mutation.
  - `LibraryProbeService.onApplicationBootstrap` → `backfill()` (`108`) is the pattern for NFR-1's
    boot pass.
- **`worker`**
  - `getMetadata` (`src/ffmpeg/metadata.ts`) is the probe.
  - `runFfmpegCapture` (`src/ffmpeg/capture.ts`) is the abortable FFmpeg spawn.
  - `deliverReport` (`src/api/deliver-report.ts`) retries a report while `api` is unreachable.
  - `encode/cancellation.ts` is the AbortController registry. It is generalized rather than
    copied (worker plan).
- **`web`**
  - The Settings form (`components/settings/SettingsForm.tsx`, `actions/settings.ts`) already
    saves enum and boolean keys. The Música tab gains a panel inside it.
  - `StatusBadge`/`status-tone` already know `ENCODING`.

**Rejected alternative: converting inside the `music` service.** `126` REQ-5 keeps `ffmpeg` out of
that image on purpose, so a yt-dlp fix never ships a new encoder.

**Rejected alternative: converting during M4's filing.** The user chose the downloads root, so M3
is observable on its own and M4 receives a final file.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | `docs/spec/graphql-contract.md` gains a `127` section. It is the consumers' reference, and the spec is already frozen. |
| 1 | `api` | Owns the migration, the settings keys, the queue producer, the details query and the three report mutations. Nothing downstream has anything to call until this lands. |
| 2 | `worker` | Consumes the queue and the contract. |
| 2 | `web` | Renders `ENCODING`, the Música tab settings and `audioConversion`. |

Steps 2 run **in parallel** once step 1's contract is frozen, which it is as of this approval. They
touch no common files. `worker` and `web` can each be implemented against the spec before `api`
lands, but neither can be verified end to end until it does.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` (0.1.1) is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **Statuses stay `String!`.** `126` deliberately exposes no `MediaStatus` GraphQL enum. Adding
  `ENCODING` is a new value of a string, not an enum change.
- **The queue payload key is `trackDownloadId`.** The spec's amendment 0.1.1 aligns it with `126`'s
  `music` queue, so neither service should "fix" it back to `musicTrackDownloadId`.
- **The worker never deletes the downloaded input file.** This is not in the SDL but is a
  cross-service rule. `api` deletes it inside `musicTrackConverted`, after recording the final file,
  through `MusicFilesService`. If the worker deleted it and then crashed before reporting, a requeue
  would find no input and read `convert_unreadable`, sending the user to a needless re-download.
  With `api` deleting it, every crash window either redoes the conversion or finds it done.
- **The temporary file name is `<input file name>.convert.part`**, in the same folder as the input.
  This is also cross-service: `api` deletes that exact name on requeue (NFR-2), on Discard and on
  Delete, and `worker` writes to it and renames it into place. It must end in `.part` so `126`'s
  `clearScratch` pattern (`MusicFilesService.SCRATCH`) also catches it. `worker` passes `-f` to
  FFmpeg explicitly, because the extension no longer tells it the format.
- **Final file name:** the input's base name with the target's standard extension (`.flac`,
  `.opus`, `.ogg`, `.m4a`, `.mp3`). For `KEPT`, the input path itself is reported and no file is
  written.
- **`retryable` is `true` for all three new keys.** `api`, not the worker, decides whether Retry
  converts again or downloads again, from the key (spec amendment 0.1.1).
- **`musicConvertDetails` does not check `music_enabled`** (REQ-13). Copying `126`'s `details()`
  gate would leave tracks stuck in `ENCODING`.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`worker` and `web`. Never patch it from inside one slice (Constitution, Article VIII).

## Migrations

1. `music_audio_conversion` (`api`): on `music_track_downloads`, add nullable `conversion`
   `VARCHAR(16)`, `convertedAt DATETIME(3)` and `convertStartedAt DATETIME(3)`, and
   `convertOrphanCount INT NOT NULL DEFAULT 0`. This is additive only, with no index needed beyond
   `126`'s `status` index: every boot and reconcile query already filters on `status = 'READY'`
   first.
2. **Backfill: none in SQL.** Rows already `READY` from `126` get `convertedAt = null`, which makes
   them read `ENCODING` at once. NFR-1's boot pass enqueues them. `music_format` and
   `music_conversion_enabled` are seeded with their defaults by the settings seed, the same way
   every catalog key is.

Reversibility: dropping the four columns restores `126`'s schema. A row converted in between keeps
its converted file and `relativePath`, which `126` reads as a plain `DOWNLOADED` file. Nothing breaks.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| An upward or lossy-to-lossy conversion slips through the decision | No error anywhere. The library silently fills with Opus re-encoded from AAC at the wrong target, or with "FLAC" made from Opus | The decision is one pure function in the worker (`src/music/decide-conversion.ts`), with a table-driven test covering every source rank against every target, conversion on and off (spec NFR-6, AC-15) |
| `deriveMusicTrackStatus` keeps mapping `READY` to `DOWNLOADED` somewhere | Album pages, `/downloads` and the sidebar badge disagree. A track reads `DOWNLOADED` while its `.webm` is still waiting | One function takes `convertedAt` into account, and `musicDownloadRowStatus` is changed to take the row rather than the status, so every call site has to pass it. `music-status.spec.ts` gains the `READY`/null case |
| `dropSupersededFiles` still runs on `musicTrackDownloaded` | A correction deletes the previous final file before the replacement is converted. If the conversion then fails, the user has no file and a track that reads `ERROR` (breaks REQ-12) | It moves to `musicTrackConverted`. A unit test covers correction followed by a failed conversion |
| Discard/Delete/correction only cancel rows that are `DOWNLOADING` | A conversion keeps running after its row was discarded and writes a `.opus` into a folder that was just cleaned, which nobody ever deletes | Every stop path (`stopRow`, `unwind`, `setYoutube`) also cancels or withdraws a pending conversion. The worker abandons and deletes its output on `download_gone` (NFR-3) |
| Deleting the input crashes the deliver path | The file is left twice in the folder, the input and the final | `api` deletes the input after recording the final one, and logs a failure rather than throwing (the row is already correct). `clearScratch` does not catch it, so the only cost is disk. AC-2 checks the folder holds one file |
| A conversion queued for a row that is no longer `READY` (retry race) | The worker converts a file for a row that has moved on | `musicConvertDetails` answers `download_gone` unless the row is `READY`, `convertedAt` is null and it is not discarded |
| `libmp3lame` or `libopus` missing from the worker's Alpine ffmpeg | Every conversion fails with `convert_failed`. This one is not silent, but it is only discovered live | Verification runs `ffmpeg -encoders` in the worker image before the manual pass |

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
bin/cli worker sh -c "ffmpeg -hide_banner -encoders | grep -E 'libmp3lame|libopus|flac'"
```

Then the manual pass, in this order, against a dev stack with `music_enabled` on:

1. **AC-11 first**, on a database that still holds `126`'s downloads: restart `api`. Every
   `DOWNLOADED` track goes `ENCODING` → `DOWNLOADED`. `bin/mysql -e "select id, conversion,
   convertedAt from music_track_downloads"` shows each row filled. A second restart enqueues nothing.
2. **AC-1**: conversion off, download an album. Each child goes `DOWNLOADING` → `ENCODING` →
   `DOWNLOADED`. Run `ls` on the album folder (`bin/bash worker`) and `ffprobe` on one `.opus`.
3. **AC-2, AC-3, AC-4**: switch the target and conversion as each criterion says, discard a track and
   download it again, then probe the result. For AC-4, use a correction (paste a link) to a video
   whose best stream is AAC.
4. **AC-9**: change the settings with the album already downloaded, then list the folder again. It
   is unchanged.
5. **Failure paths, AC-5, AC-6, AC-14**: stop the worker (`docker compose stop worker`) so tracks
   wait in `ENCODING`, damage or `chmod` the file as each criterion says, then start the worker.
6. **AC-7, AC-8**: `docker kill` the worker or press Delete while a conversion runs. A long
   FLAC-sourced conversion makes the window easy to hit. Copy a local `.flac` into an album folder
   and point a row at it with `bin/mysql`, inspection-style setup for the test only.
7. **AC-10, AC-13**: call `updateSettings` and `musicTrackConverted` from the GraphQL playground with
   a user token.
8. **AC-12**: start a video encode, then a music conversion. Both progress.
