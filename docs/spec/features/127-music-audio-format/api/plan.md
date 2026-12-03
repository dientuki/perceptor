---
title: Music audio format and downward-only conversion — api slice
service: api
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music audio format and downward-only conversion — `api` (`api/plan.md`)

## Scope

`api` owns the following:

- the migration and the two settings keys;
- the meaning of `ENCODING` for a music track;
- the new `music-convert` queue producer and its cancel channel;
- the service-only `musicConvertDetails` query and the three report mutations;
- the moment the downloaded input file is deleted;
- the changes to `126`'s Retry, Discard, Delete, correction and boot reconciliation, so they cover
  a conversion;
- NFR-1's boot pass;
- the admin-only `MusicTrack.audioConversion` field.

`api` does **not** decide CONVERTED/REMUXED/KEPT, probe files or run FFmpeg. That is `worker`'s
job, read from `ffprobe`. It never writes under the destinations root.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + new migration `music_audio_conversion` | Modified / New | four columns on `MusicTrackDownload` (spec § Data Model) |
| `prisma/seeds/settings.ts` | Modified | `music_format = opus`, `music_conversion_enabled = false` |
| `src/settings/settings.catalog.ts` | Modified | `music_format` enum (`flac`/`opus`/`mp3`), `music_conversion_enabled` boolean |
| `src/queue/types.ts` | Modified | `MUSIC_CONVERT_QUEUE`, `MUSIC_CONVERT_JOB`, `MusicConvertJob`, `MUSIC_CONVERT_CANCEL_CHANNEL`, `MusicConvertCancelMessage` |
| `src/queue/music-convert-queue.service.ts` (+ `.spec.ts`) | New | `enqueue` / `withdraw` / `publishCancel`, the shape of `MusicQueueService`, job id `music-convert-<id>` |
| `src/queue/queue.module.ts` | Modified | provide/export it |
| `src/pipeline-status/music-status.ts` (+ spec) | Modified | `READY`/`SCANNED` with `convertedAt === null` → `ENCODING`; `musicDownloadRowStatus` takes the row; album order `DOWNLOADING > ENCODING > QUEUED > PAUSED` |
| `src/music-acquisition/music-conversion.service.ts` (+ `.spec.ts`) | New | details, started, converted, failed, retry-in-place, stop helper, worker-boot reconcile, boot pass |
| `src/music-acquisition/music-service.resolver.ts` | Modified | the four new service-only operations |
| `src/music-acquisition/entities/music-convert-details.entity.ts` | New | `MusicConvertDetails` |
| `src/music-acquisition/music-reports.service.ts` | Modified | `downloaded()` enqueues a conversion and no longer calls `dropSupersededFiles` (moved) |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | Retry, Discard, Delete/unwind, `setYoutube` cover a pending conversion |
| `src/music-acquisition/music-files.service.ts` | Modified | `convertScratchPath(relativePath)` and `resolveInput(relativePath)` helpers |
| `src/music-acquisition/music-download.projection.ts` | Modified | pass rows (with `convertedAt`, `conversion`) to the status function; expose `conversion` in file facts |
| `src/music/music-track.resolver.ts`, `src/music/entities/music-track.entity.ts` | Modified | `audioConversion` field, admin-only |
| `src/process-jobs/process-jobs.service.ts` | Modified | `reconcileOrphanedEncodes` also calls the music conversion reconcile |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_CONVERT_FAILED`, `MUSIC_CONVERT_UNREADABLE`, `MUSIC_CONVERT_INTERRUPTED` |

## Existing code to reuse

- `src/queue/music-queue.service.ts`: copy its shape for the producer. `enqueue` removes a stale
  job with the same id and re-adds it, so enqueueing twice is safe.
- `src/music-acquisition/music-reports.service.ts`: copy `liveRow()`, `gone()` and the guarded
  `updateMany` + "already done?" re-read idiom for every new report. It also holds
  `dropSupersededFiles()`, which **moves** from `downloaded()` to the converted report (REQ-12).
  Move it to a place both services can call; do not copy it.
- `src/music-acquisition/music-files.service.ts`: `resolveInSource()` validates the reported
  `relativePath`, `deleteFile()` deletes inside the downloads root only, and `sourceDir()` resolves
  the container path. All file access goes through it (Article V).
- `src/title-status/title-status.service.ts`: `recomputeMusicTrack(trackId)` after every state
  change. No status literal is written anywhere else (`089`).
- `src/process-jobs/process-jobs.service.ts`'s `reconcileOrphanedEncodes()` is the worker's boot
  hook (`encodeWorkerStarted`, `054`). Add one awaited call to it. **No new boot mutation.**
- `src/library-probe/library-probe.service.ts`'s `onApplicationBootstrap()` → `void backfill()`:
  the shape of NFR-1's boot pass.
- `src/subtitle-embed/subtitle-embed.service.ts`'s `isAdmin()`: a fresh `user.isAdmin` read, the
  pattern for gating `audioConversion` per caller.
- `src/settings/settings.service.ts` `getMap()` is how `musicConvertDetails` reads the two keys when
  the worker asks (REQ-8). The validation in `settings.service.ts` already produces
  `error.setting.expected_enum`/`expected_boolean` from the catalog entries (AC-10). Nothing new is
  needed there.

## Steps

1. **Migration.** Add the four columns (`conversion String? @db.VarChar(16)`, `convertedAt DateTime?`,
   `convertStartedAt DateTime?`, `convertOrphanCount Int @default(0)`). Generate it with
   `bin/npm api run prisma:migrate`. No SQL backfill.
2. **Settings.** Add the two catalog entries and seed rows.
3. **Queue.** Add the types and `MusicConvertQueueService`. Payload `{ trackDownloadId }`, channel
   `music-convert:cancel`.
4. **Status.** In `music-status.ts`:
   - Add `convertedAt` to `MusicTrackDownloadRow`.
   - The row status function becomes `musicDownloadRowStatus(row)`: `READY`/`SCANNED` with
     `convertedAt === null` → `ENCODING`, otherwise as today.
   - `holdsFile` (superseded file) is unchanged: an unconverted file is still a file.
   - The album order gains `ENCODING`.
   - Update every caller: `title-status.service.ts`, the projection, and the `acquire()`
     selects in `music-acquisition.service.ts`. Every `select` feeding the status must include
     `convertedAt`, or TypeScript has to fail.
5. **Producer hook.** In `MusicReportsService.downloaded()`, after the guarded write to `READY`,
   enqueue the conversion, then recompute. Remove the `dropSupersededFiles` call from there.
6. **`MusicConversionService`:**
   - `details(id)` returns `download_gone` unless the row is live, `READY`, has `convertedAt === null`
     and has a `relativePath`. It answers `inputPath` (resolved container path), `targetFormat` and
     `conversionEnabled` from `getMap()`. It does **not** gate on `music_enabled` (REQ-13). An
     unknown stored `music_format` is passed through as stored. The worker handles it.
   - `started(id)` sets `convertStartedAt`. It is idempotent and answers `download_gone` on a dead
     row.
   - `converted(id, …)` does the following:
     - validates `relativePath` with `resolveInSource(source.downloadPath, …)`;
     - in one guarded `updateMany` (`READY`, `convertedAt: null`, not discarded), writes
       `relativePath`, `audioContainer`/`audioCodec`/`audioBitrateKbps`, `durationMs`, `conversion`,
       `convertedAt = now` and `convertStartedAt = null`;
     - then, outside the write, deletes the old input with `files.deleteFile()` when the path
       changed, and logs on failure rather than throwing;
     - then calls `dropSupersededFiles(trackId, id, newPath)` and recomputes the track.

     A repeat with the same `relativePath` on an already converted row answers `true`. An unknown
     `conversion` value is a `BadRequest`.
   - `failed(id, key, retryable)` sets `status = ERROR`, `errorKey`, `retryable` and
     `convertStartedAt = null`, and **keeps** `relativePath` and the file. A repeat answers `true`.
7. **Retry** (`MusicAcquisitionService.retry`), on a row in `ERROR`:
   - With `errorKey` `convert_failed` or `convert_interrupted` and a `relativePath`, retry happens
     **in place**: `status = READY`, `errorKey = null`, `convertedAt = null`,
     `convertStartedAt = null`, `convertOrphanCount = 0`. Then enqueue a conversion, not a download.
     It needs no `music_enabled` check, the same reasoning as REQ-13. Keep the existing check only
     on the download path.
   - With `convert_unreadable`, keep the existing `126` path (discard the row and create a fresh
     `QUEUED` row). `deleteTrackFiles` already removes the discarded row's file.
8. **Stop paths.** Add `stopConversion(row)`: publish cancel when `convertStartedAt` is set,
   otherwise withdraw. Then delete `<relativePath>.convert.part` through `MusicFilesService`. Call it:
   - from `discard()`;
   - from `setYoutube()`, for each superseded row that is `READY` with `convertedAt === null`;
   - from `unwind()`, which must also select those rows. Today it only selects `UNFINISHED`.

   `stop()`/`start()` (Stop/Play) do **not** touch conversions (REQ-11).
9. **Worker boot reconcile.** Add `MusicConversionService.reconcileOrphans()` and call it from
   `reconcileOrphanedEncodes()`. For every live `READY` row with `convertStartedAt` set and
   `convertedAt` null:
   - delete its `.convert.part`;
   - increment `convertOrphanCount`;
   - the second time, write `ERROR` with `convert_interrupted`, `retryable: true`;
   - otherwise clear `convertStartedAt` and enqueue.
10. **Boot pass (NFR-1).** In `onApplicationBootstrap`, call `void backfill()`, which enqueues every
    live `READY` row with `convertedAt` null and `convertStartedAt` null. Enqueueing is idempotent by
    job id, so running it on every boot is correct and also heals a lost enqueue.
11. **`audioConversion`.** Add a field on `MusicTrack`, resolved from the file row's `conversion`
    (the same row `musicTrackFileFacts` picks). It returns `null` unless the caller `isAdmin`.
    Expose `conversion` from `musicTrackFileFacts`, so no second query is needed per track.
12. **Error keys.** Add the three keys and their English messages.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta (0.1.1):

- `musicConvertDetails`, `musicConvertStarted`, `musicTrackConverted` and `musicConvertFailed` are
  `@AllowService()`. Each rejects a user principal with `error.auth.unauthenticated`, like
  `encodeWorkerStarted` (AC-13).
- `download_gone` is raised as `i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE)`, the same helper
  `126` uses, so the worker's existing `download_gone` recognition applies unchanged.
- `MusicTrack.status`, `MusicAlbum.status` and `MusicTrackDownload.status` stay `String!` and may
  now read `ENCODING`.
- Queue payload `{ trackDownloadId }` and cancel message `{ trackDownloadId }`, as frozen.
- The temporary name is `<input>.convert.part`, and `api` deletes the downloaded input itself after
  recording the final file (`../plan.md` § Contract Freeze).

## Tests

- `src/pipeline-status/music-status.spec.ts` (extend): a `READY` row with `convertedAt: null` must
  read `ENCODING`, and the same row converted must read `DOWNLOADED`. It also covers the album order
  with `ENCODING` and a superseded unconverted file still counting as a file. A miss here makes the
  UI say `DOWNLOADED` over a `.webm`, with no error.
- `src/music-acquisition/music-conversion.service.spec.ts` (new, on `testing/music-harness.ts` and
  `music-prisma.fake.ts`). It defends against these silent failures:
  - reports that are not idempotent;
  - a converted report that deletes the input before recording the final file;
  - `dropSupersededFiles` running at download time (correction then failed conversion leaves no
    file, REQ-12);
  - Retry on `convert_failed` re-downloading instead of re-converting;
  - `details` refusing while `music_enabled` is off (REQ-13);
  - the reconcile looping instead of failing on the second orphan.
- `src/queue/music-convert-queue.service.spec.ts`: deterministic job id and withdraw. It mirrors
  `music-queue.service.spec.ts`, because a wrong id means Discard never withdraws, with no error.
- `music-acquisition.service.spec.ts` (extend): Discard, Delete and correction cancel a pending
  conversion and delete its `.convert.part`.
- Not owed: the settings catalog entries, since validation is already tested generically, and the
  resolver wiring.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api run test
bin/cli api npx prisma migrate status
bin/comments api
```

All pass, the migration is applied, and `schema.gql` regenerates with exactly the spec's delta and
nothing else (Article VIII).
