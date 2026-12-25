---
title: Music Loudness Gain — api slice
service: api
last_updated: 2026-12-24
status: Implemented         # Draft | Approved | Implemented
---

# PLAN: Music Loudness Gain — `api` (`api/plan.md`)

## Scope

`api` stores how each filed track's measurement ended, decides when an album is owed its album gain,
starts one run per album while the album is idle, and records the result. It never reads an audio
file, computes a gain or writes a tag: the `worker` does. `web` is not part of this feature.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + one migration | Modified / New | The spec's Data Model Changes |
| `src/music-acquisition/owed-gain.ts` | New | `oweAlbumGain(tx, albumId)` and the eligibility rule it shares with the run |
| `src/music-acquisition/music-album-gain.service.ts` | New | Sweep, creation, claim, start, finish, orphans |
| `src/music-acquisition/music-album-gain.resolver.ts` | New | The query and the two mutations, service only |
| `src/music-acquisition/entities/music-album-gain.entity.ts` | New | The object types and enums |
| `src/music-acquisition/music-acquisition.module.ts` | Modified | Register and export |
| `src/music-acquisition/music-filing.service.ts` | Modified | `filed()` takes `loudness` and owes the album gain |
| `src/music-acquisition/music-service.resolver.ts` | Modified | `musicTrackFiled` gains the argument |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `isRetagging`, `unwindForAlbums`, `adoptHeld` |
| `src/music-clean/music-clean.service.ts` | Modified | Reset `loudness` where it clears `filePath` |
| `src/music/music-album-fold.service.ts` | Modified | An open run makes an album `busy` in `loadRows` |
| `src/queue/types.ts`, `src/queue/music-convert-queue.service.ts` | Modified | The `music-album-gain` job: enqueue and withdraw |
| `src/process-jobs/process-jobs.service.ts` | Modified | Reconcile the runs on worker boot |
| `src/music-acquisition/testing/*` | Modified | The fake Prisma and the harness learn the new model and columns |
| `src/schema.gql` | Generated | Never by hand |

## Existing code to reuse

- `music-owed-retag.service.ts` — the shape of the sweep: every minute and at boot, a `ticking`
  guard, one failure never stopping the next album.
- `music-retag.service.ts` — `busyReason` (call it, do not copy it), and `claim`, `started`,
  `finished`, `reconcileOrphans` and `afterRun` as the pattern for idempotency and for the single
  crash allowance (`ORPHAN_ALLOWANCE`).
- `owed-retag.ts` — the shape of a helper that marks an album inside a caller's transaction.
- `MusicFilingService.notifyAlbum` and `oweDeviceRebuilds` (`src/music-devices/owe-rebuild.ts`) for
  REQ-13.
- `MusicAcquisitionService.lockAlbum`; `MediaRootsService.resolveFromRoot('library', '.')` for
  `outputRoot`.
- `assertService` and `@AllowService()`, as in `music-service.resolver.ts`.
- `MusicAlbumRetagStatus` for the run's `status`; no new status enum.
- `ERROR_KEYS.MUSIC_RETAG_*` and `MUSIC_DOWNLOAD_GONE`. No new key.

## Steps

1. **Schema and migration** `music_loudness_gain`. `MusicAlbumGain` cascades with its album, is
   indexed on `albumId` and maps to `music_album_gains`. No backfill.
2. **`owed-gain.ts`.** An album is eligible when it has at least one track, every track has a
   `filePath`, none is adopted, every `loudness` is `WRITTEN` or `SILENT`, and at least one is
   `WRITTEN`. `oweAlbumGain(tx, albumId)` stamps `gainOwedAt` when it is eligible.
3. **`MusicFilingService.filed`.** Take `loudness`. In the existing transaction, lock the album
   first, store `loudness` beside `filePath` (always null when `adopted`), then call `oweAlbumGain`
   when it was not adopted. A repeated report still returns early and marks nothing.
4. **Resets.** Set `loudness: null` in the same write that clears `filePath` in
   `music-clean.service.ts`, and in the one that adopts a held file in `adoptHeld`. The edition
   switch recreates the tracks, so it needs nothing. The writes that only change a path (the album
   rename, the retag's `renamedTo`) must **not** reset it.
5. **Queue.** `MUSIC_ALBUM_GAIN_JOB = 'music-album-gain'`, payload `{ albumGainId }`, id
   `music-album-gain-<id>`.
6. **`MusicAlbumGainService`.**
   - *Sweep*: for each album with `gainOwedAt`, in one transaction, lock it and ask `busyReason`. If
     busy, leave the mark. If no longer eligible, clear the mark and start nothing. Otherwise create
     the run, clear the mark, enqueue after the commit and log the album.
   - *Claim* (`musicAlbumGain`): every track by disc and position, `silent` from
     `loudness === 'SILENT'`. A deleted or finished run answers `download_gone`.
   - *Started*: `RUNNING` and `startedAt`; idempotent.
   - *Finished*: a guarded write on an open run; a repeat answers `true`. Store `outcome`, `written`
     and `reasonKey` (cut to 100 characters, only when `FAILED`). A failure logs the album and the
     reason, and does not set the mark again (NFR-6). With `written > 0`, call `notifyAlbum` and
     `oweDeviceRebuilds` once.
   - *Orphans*: enqueue a run never started; requeue once one that was; then `FAILED` with
     `MUSIC_RETAG_INTERRUPTED`.
7. **Lock.** `isRetagging` also counts open gain runs. Check that `busyReason`, `assertNotRetagging`
   and the whole-artist download, which skips such an album, need no other change.
8. **Removal and fold.** `unwindForAlbums` withdraws the job of an open run beside
   `withdrawRetags`. `loadRows` reads an open run as busy; do not add it to `hasRetag`.
9. **Boot.** Call `reconcileOrphans` in `process-jobs.service.ts` after the retags, in its own
   `try`/`catch` like its neighbours.
10. **Resolvers**, then regenerate `schema.gql` and compare it with the spec's delta.

## Contract obligations

Expose exactly the delta in `../spec.md`: the two enums, `MusicAlbumGainFile` with `silent`,
`MusicAlbumGainDetails`, `musicAlbumGain`, `musicAlbumGainStarted`, `musicAlbumGainFinished`, and the
nullable `loudness` on `musicTrackFiled`. All three new operations refuse any principal but the
service. The delta is read-only: if it is wrong, stop and report.

## Tests

Every failure here is silent: an album that never gets its gain, or gets a wrong one, still reads
`COMPLETED`.

- `owed-gain.spec.ts` — an album marked with a missing, adopted, unmeasured or failed track, or with
  only silent ones; and a complete one, multi-disc included, left unmarked.
- `music-album-gain.service.spec.ts` — a run started on a busy album; one started after the album
  stopped being eligible; a second report counted twice; a failure tried again by the sweep; no
  notification when a run failed with files written; a second crash requeued for ever; `silent` lost.
- `music-filing.service.spec.ts` (extend) — `loudness` stored for an adopted file; the mark missing
  after the last track, or set by a repeated report.
- `music-clean.service.spec.ts` and `music-acquisition.service.spec.ts` (extend) — `loudness`
  surviving a clean or an adoption; an acquisition, retag or clean accepted while a run is open; an
  open run not withdrawn when the album is removed.
- `music-album-fold.service.spec.ts` (extend) — an album with an open run folded away.

The resolver, the entity and the queue methods need none of their own: they hold no decision, and
`tsc` and the service tests cover them.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit    # 0 errors
bin/npm api test                         # all suites pass
bin/comments api                         # passes
git diff services/api/src/schema.gql     # exactly the spec's delta
```
