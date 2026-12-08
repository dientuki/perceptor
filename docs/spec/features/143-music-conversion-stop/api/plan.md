---
title: Stop and resume a music conversion from the album — api slice
service: api
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Stop and resume a music conversion from the album — `api` (`api/plan.md`)

## Scope

`api` makes the existing album-level `downloadStop`/`downloadStart` act on the conversion stage of a
music source (REQ-2, REQ-5, REQ-6, REQ-7, REQ-8, NFR-1, NFR-3, NFR-4, NFR-5). All of it lives in
`music-acquisition/`; `downloads/` already delegates music sources to `MusicAcquisitionService.stop`/
`start` and is not touched. No schema change, no migration, no SDL change, no new error key.

Not this slice: the worker (it already abandons on `music-convert:cancel` and on
`error.music.download_gone`), the `web` buttons, the contract document.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/src/music-acquisition/music-acquisition.service.ts` | Modified | `stop` and `start` reach the conversion stage; the YouTube resume excludes rows holding a file |
| `services/api/src/music-acquisition/music-acquisition.service.spec.ts` | Modified | cases below |
| `services/api/src/music-acquisition/music-conversion.service.spec.ts` | Modified | late reports and boot passes against a `PAUSED` row with a file |
| `services/api/src/music-acquisition/music-torrent-controls.spec.ts` | Modified | torrent album Stop/Play after completion |

## Existing code to reuse

- `pendingConversion(row)` and `CONVERSION_SELECT` (`music-acquisition.service.ts`) — the one
  definition of "queued or running conversion". Select rows with `CONVERSION_SELECT` before writing.
- `stopConversion(row)` — cancel or withdraw plus scratch delete, logging a failure instead of
  throwing (NFR-3). Call it with the row as it was **before** the `PAUSED` write; with the updated
  row `pendingConversion` is false and it does nothing.
- `retryConversion`'s write (`status: READY`, `errorKey: null`, `retryable: false`, `convertedAt:
  null`, `convertStartedAt: null`, `convertOrphanCount: 0`) and its enqueue-then-warn shape.
  Extract the shared part into one private helper used by both rather than copying it.
- `lockAlbum(tx, albumId)` around every write, as `stop`/`start` already do.
- `titleStatus.recomputeMusicAlbum(albumId)` once at the end, as `stop`/`start` already do.
- `ACTIVE_ROW_WHERE` (`music-source-activity.ts`) already counts `PAUSED` as active, so
  `MusicTorrentCleanupService.finishIfDone` keeps the torrent and folder; no change there.
- `MusicConversionService.backfill`/`reconcileOrphans` select `PENDING_CONVERSION` (`status: READY`),
  so a `PAUSED` row is never requeued at boot (NFR-1); no change there, only a test.

## Steps

1. **Pause conversions.** Add a private `pauseConversions(sourceId, albumId)`: inside a transaction
   with `lockAlbum`, select the source's rows with `discardedAt: null`, `status: READY`,
   `convertedAt: null`, `relativePath: { not: null }` (`CONVERSION_SELECT`); `updateMany` them,
   guarded on the same `where`, to `status: PAUSED, progress: 0, errorKey: null, convertStartedAt: null`;
   return the selected rows. After the transaction, `stopConversion(row)` for each. A row converted
   between select and update is left alone by the guard (filing excluded, NFR-5).
2. **Stop.** In `stop()`: for a torrent source, keep `stopTorrent(torrent, userId)` but do not return
   from it before also calling `pauseConversions(source.id, source.musicAlbumId)`; for a YouTube
   source, call it after the existing download pause. Recompute the album once, return the
   `Download` of the pressed source.
3. **Resume conversions.** Add a private `resumeConversions(sourceId, albumId)`: inside a
   transaction with `lockAlbum`, select `status: PAUSED`, `discardedAt: null`, `relativePath: { not:
   null }`, `convertedAt: null`; apply the reset shared with `retryConversion` guarded on `status: PAUSED`; after the
   transaction enqueue each (`convertQueue.enqueue`, warn on false like `retryConversion`).
4. **Start.** In `start()`, after the existing `musicEnabled` gate (NFR-4): for a torrent source run
   `startTorrent` and then `resumeConversions`; for a YouTube source add `relativePath: null` to the
   `paused` `findMany` so the download resume never touches a row holding a file, and call
   `resumeConversions`. The `torrent.status === 'ERROR'` branch (`retryTorrentSource`) is unchanged
   and runs before the gate, as today.
5. **`startTorrent` defence.** Add `relativePath: null` to its `musicTrackDownload.updateMany`
   `where`, so a paused conversion of a held sharing source is never turned into `QUEUED`.

## Contract obligations

None in the SDL. Behaviour owed to `web` and the worker:

- After Stop, every affected track reads `PAUSED`, `lastError: null`, and the album reads `PAUSED`
  when nothing else is in flight. After Play, they read `ENCODING`.
- A conversion report about a `PAUSED` row is answered `error.music.download_gone` (already true:
  `awaitingConversion` and `converted()`'s `status !== 'READY'` check). Do not add a new key.
- Stop/Play with nothing to act on returns the `Download` unchanged, never an error.

## Tests

All owed under Article IX: every failure below is silent. Write each by fault injection (the case
must fail when the rule is removed).

- `music-acquisition.service.spec.ts`
  - Stop on a YouTube source with one row converting (`convertStartedAt` set) and one queued for
    conversion: both read `PAUSED`, `publishCancel` is called for the first and `withdraw` for the
    second, the input file in the harness root still exists, the scratch is gone.
  - Stop does not touch a row already converted and waiting to be filed (NFR-5).
  - Play resumes a paused conversion: row `READY`, `convertedAt`/`convertStartedAt` null, enqueued
    on `music-convert`, **no** `music` queue enqueue (fails if the `relativePath: null` exclusion is dropped).
  - Play with download-paused rows and conversion-paused rows in the same source: the first go
    `QUEUED` on the `music` queue, the second `READY` on `music-convert`.
  - Play while `music_enabled` is off leaves the paused conversions `PAUSED`.
  - A failing `publishCancel` is logged and the row still reads `PAUSED` (NFR-3).
- `music-conversion.service.spec.ts`
  - `started`, `converted` and `failed` for a `PAUSED` row with `relativePath` throw `download_gone`
    and write nothing (REQ-8).
  - `backfill` and `reconcileOrphans` do not enqueue a `PAUSED` row with `relativePath` (NFR-1).
- `music-torrent-controls.spec.ts`
  - Stop/Play on a `SCANNED` torrent source with converting rows: conversions pause and resume, the
    fake qBittorrent receives no `stop`/`start`.
  - Shared torrent: Stop on album A pauses A's conversions only; B's stay `READY`.
  - `finishIfDone` after another row is discarded keeps the folder while a paused conversion exists.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/comments api
git status --short services/api/prisma   # empty
git diff services/api/src/schema.gql     # empty
```
