---
title: Music Library Clean — api slice
service: api
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Music Library Clean — `api` (`api/plan.md`)

## Scope

`api` owns the schema, both guards, the clean run and item lifecycle, the settle that returns a
track to `MISSING`, the service-only operations the `worker` calls, the job enqueue, the
media-server notify and the removal after a clean. It does **not** delete or `stat` any library
file: the destinations root is mounted read-only here and Article XII's check says
`services/api/src` holds no removal under it. The `worker`'s `music-clean` job is the delete. It
renders nothing: `web` owns the album page.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MusicAlbumClean`, `MusicAlbumCleanItem`, enums `MusicAlbumCleanStatus`, `MusicCleanOutcome`; back-relations on `MusicAlbum` and `MusicTrack` |
| `prisma/migrations/<ts>_music_album_clean/migration.sql` | New | the two tables (`../plan.md` § Migrations) |
| `src/music-clean/music-clean.module.ts` | New | imports `MusicAcquisitionModule`, `MusicModule`, `QueueModule`, `TitleStatusModule`, `MediaCapabilitiesModule`, `MediaRootsModule`; exports `MusicCleanService` |
| `src/music-clean/music-clean.service.ts` | New | `latest`, `cleanableCount`, `start`, `claim`, `started`, `finished`, `reconcileOrphans`, private `settle`/`complete`/`afterRun` |
| `src/music-clean/music-clean.resolver.ts` | New | `cleanMusicAlbum`, `musicCleanItem`, `musicCleanItemStarted`, `musicCleanItemFinished`, `MusicAlbum.lastClean` / `cleanableTrackCount` resolve fields |
| `src/music/rows.ts`, `src/music/entities/music-track.entity.ts` | Modified | `MusicTrack.cleanable` |
| `src/music-clean/entities/music-album-clean.entity.ts` | New | `MusicAlbumClean`, `MusicAlbumCleanFailure`, `MusicCleanItemDetails`, both enums registered |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `assertNotCleaning(tx, albumId)` beside `assertNotRetagging`, called at each of its call sites |
| `src/music-acquisition/music-fallback.service.ts`, `music-torrent.service.ts` | Modified | `assertNotCleaning` beside each `assertNotRetagging` |
| `src/music/music-library.service.ts` | Modified | `assertNotCleaning` beside the edition switch's `assertNotRetagging` (line ~500) |
| `src/music-acquisition/music-retag.service.ts` | Modified | `start` calls `assertNotCleaning` after `assertNotRetagging` |
| `src/queue/types.ts`, `src/queue/music-convert-queue.service.ts` | Modified | `MUSIC_CLEAN_JOB = 'music-clean'`, `MusicCleanJob = { cleanItemId: number }`, enqueue with job id `music-clean-<itemId>` |
| `src/process-jobs/process-jobs.service.ts` | Modified | call `musicClean.reconcileOrphans()` beside `musicRetag.reconcileOrphans()` (line ~715) |
| `src/app.module.ts` | Modified | register `MusicCleanModule` |
| `src/i18n/error-keys.ts` (+ English messages) | Modified | `MUSIC_CLEAN_TRACK_INVALID`, `MUSIC_CLEAN_NOTHING`, `MUSIC_CLEAN_RUNNING`, `MUSIC_CLEAN_BUSY`, `MUSIC_CLEAN_REFUSED`, `MUSIC_CLEAN_FAILED`, `MUSIC_CLEAN_INTERRUPTED` |
| `src/schema.gql` | Generated | never hand-edited (Article IV) |

If `process-jobs` cannot import `MusicCleanModule` without a cycle (it already imports the retag
service from `music-acquisition`), report it rather than moving the service: the fallback is that
`MusicCleanModule` registers its own reconcile on `encodeWorkerStarted` through whatever hook
`process-jobs` exposes.

## Existing code to reuse

- `src/music-acquisition/music-retag.service.ts`: the whole lifecycle. Copy the structure method by
  method: `start` (ownership via `ownedAlbumWhere`, `lockAlbum`, `ACTIVE_ROW_WHERE` +
  `BUSY_TRACK` busy check, `createMany` items, zero-item short-circuit, enqueue after commit),
  `claim`/`openItem`/`gone()`, `started`, `settle` guarded on `outcome: null`, `complete`,
  `afterRun`, `reconcileOrphans` with `orphanCount`. The counters update and `failures` mapping
  follow the same shape.
- `src/music-acquisition/music-retag.resolver.ts`: `@AllowService()` plus `requireService`, and the
  user-only guard on the user mutation; the `MusicAlbum` resolve-field pattern of `lastRetag`.
- `src/music-acquisition/music-acquisition.service.ts`: `lockAlbum`, `assertNotRetagging` /
  `isRetagging`. Write `assertNotCleaning` / `isCleaning` the same way.
- `src/music-acquisition/music-source-activity.ts`: `ACTIVE_ROW_WHERE`.
- `src/music-acquisition/music-superseded-files.ts`: the exact set of file-fact columns to null on
  a download row. Use the same field list; extract it to a shared constant if that is cleaner than
  copying, and if so, use it in both places.
- `src/title-status/title-status.service.ts`: `recomputeMusicTrack(trackId)` after each settle.
  `deriveMusicTrackStatus` in `src/pipeline-status/music-status.ts` does **not** change.
- `src/music-acquisition/music-filing.service.ts`: `notifyAlbum(albumId)` and
  `dropCoverIfIdle(albumId)`, as the retag's `afterRun` calls them.
- `src/music/music-library.service.ts`: `removeAlbum(id, userId)` for `removeAfter`, called
  unchanged with the run's `requestedById`.
- `src/music/ownership.ts` (`ownedAlbumWhere`), `src/media/media-capabilities.service.ts`
  (`assertMusicEnabled`), `src/media-roots/` (`resolveFromRoot(LIBRARY, '.')` for `outputRoot`, as
  `MusicRetagService.claim` does), `src/i18n` (`i18nError`).

## Steps

1. Schema, migration and generate (`bin/cli api npx prisma migrate dev --name music_album_clean`).
2. `assertNotCleaning` / `isCleaning` in `MusicAcquisitionService` (count of runs `QUEUED`/`RUNNING`
   for the album → `clean_running`). Add a call beside every existing `assertNotRetagging`: 11 sites
   in `music-acquisition.service.ts`, 2 in `music-fallback.service.ts`, 2 in
   `music-torrent.service.ts`, 1 in `music-library.service.ts`, plus `MusicRetagService.start`. Not
   in Stop, Play, Discard, Delete or tick paths.
3. `MusicCleanService.start(albumId, trackIds | null, removeAfter, userId)`:
   - `assertMusicEnabled`; the album is owned by the caller, else `not_available`;
   - when `trackIds` is given, every id must belong to the album, else `clean_track_invalid`;
     de-duplicate;
   - in a transaction with `lockAlbum`: `assertNotCleaning` → `clean_running`;
     `assertNotRetagging` → `retag_running`; the retag's busy check → `clean_busy`;
   - covered = chosen (or all) tracks with `filePath`; wanted = covered with `fileAdopted: false`;
     wanted empty → `clean_nothing` (a refusal, unlike the retag's zero-item `COMPLETED`);
   - create the run (`total` = covered, `skippedAdopted` = covered − wanted, `processed` starts at
     `skippedAdopted`, `removeAfter`, `requestedById`), and one item per wanted track with
     `relativePath` = its `filePath`;
   - after commit, enqueue each item; return `latest(albumId)`.
4. `claim(id)` → `MusicCleanItemDetails`:
   - item or album gone → `download_gone`;
   - track gone → `download_gone`;
   - track `fileAdopted` now true, or `filePath` ≠ the item's snapshot → settle
     `REFUSED`/`clean_refused`, then `download_gone`, so the `worker` deletes nothing;
   - `filePath` null → settle `MISSING` (and clear the track, step 6), then `download_gone`;
   - otherwise `{ id, outputRoot, relativePath, albumFolder: album.libraryFolder }`. A null
     `libraryFolder` (never filed through `128`) settles `REFUSED`/`clean_refused`.
5. `started(id)`: stamp `startedAt`, mark the run `RUNNING`.
6. `finished(id, outcome, reasonKey)`: guarded settle, idempotent (a duplicate returns `true` and
   changes nothing). `REFUSED`/`FAILED` without a `reasonKey` store `clean_refused`/`clean_failed`.
   On `DELETED`/`MISSING`, in the same transaction as the item settle, do the following, then call
   `recomputeMusicTrack`:
   - `musicTrack.updateMany({ where: { id, filePath: snapshot }, data: { filePath: null,
     fileAdopted: false } })`;
   - on every download row of the track with `discardedAt: null`: set `discardedAt` and null the
     file facts.

   Bump the run counters and `complete`.
7. `afterRun(cleanId)`: `dropCoverIfIdle`; `notifyAlbum` once when `deleted > 0`; when `removeAfter`
   and `failed === 0`, call `removeAlbum(albumId, requestedById)`, set `removed: true`, and log. A
   `removeAlbum` error (for example, the requester no longer owns the album) is logged, and `removed`
   stays false.
8. `reconcileOrphans()`: started items with no outcome are requeued once (`orphanCount + 1`); the
   second time they settle `FAILED`/`clean_interrupted` with no track change. Never-started items of
   an open run are re-enqueued. Wire it into `ProcessJobsService.reconcileOrphanedEncodes`.
9. `cleanableTrackCount`: tracks of the album with `filePath` not null and `fileAdopted` false.
   `MusicTrack.cleanable` (spec 0.1.1): the same rule per track, a plain field mapped in the track
   row (`src/music/rows.ts`), not a resolver query per track.
10. Resolvers and error keys. Album removal needs no change beyond cascades: a queued job's `claim`
    answers `download_gone`.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta: `cleanMusicAlbum(albumId, trackIds,
removeAfter)`, `MusicAlbum.lastClean` and `cleanableTrackCount`, `MusicTrack.cleanable`, the `MusicAlbumClean*` types and
both enums, and the three service-only operations, with the error table's keys and exception
classes.

- `musicCleanItem*` reject a user principal, and `cleanMusicAlbum` rejects the service principal.
- `musicCleanItemFinished` is idempotent.
- The job `{ cleanItemId: number }` named `music-clean` on `MUSIC_CONVERT_QUEUE` is the `worker`'s
  contract too. Record it in `queue/types.ts` beside `MusicRetagJob`.

## Tests

Every one of these defends a silent failure. Article IX requires them.

- `src/music-clean/music-clean.service.spec.ts`:
  - `start`: not owner → `not_available`; foreign track id → `clean_track_invalid`; all adopted or
    all missing → `clean_nothing`; open clean → `clean_running`; open retag → `retag_running`;
    active download row → `clean_busy`;
  - no item is ever created for an adopted track (NFR-4, Article XII exception 5's check);
  - the settle: a track filed through a real download row (`READY`/`SCANNED`, `filedAt` set) derives
    to `MISSING` afterwards, not `COMPLETED` or `DOWNLOADED`; candidates and `youtubeVideoId` are
    unchanged;
  - `claim` with a changed `filePath` or a newly adopted track → `REFUSED`, nothing sent to the
    `worker`;
  - a duplicate `finished` changes nothing;
  - orphaned once → requeued; orphaned twice → `clean_interrupted`, track untouched;
  - `notifyAlbum` only when `deleted > 0`;
  - `removeAfter` with `failed: 0` removes, with `failed: 1` does not, with `missing > 0` and
    `failed: 0` still removes.
- `src/music-acquisition/music-acquisition.service.spec.ts`: `clean_running` from an acquisition
  entry point and from the edition switch, and **not** from Stop.
- `src/music-acquisition/music-retag.service.spec.ts`: `retagMusicAlbum` during a clean →
  `clean_running`.

## Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/cli api npx prisma migrate status
bin/comments api
```

All pass, `schema.gql` is regenerated, its diff matches the spec delta, and no other SDL changed.
