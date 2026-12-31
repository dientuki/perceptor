---
title: One cover picture for every track of an album — api slice
service: api
last_updated: 2026-12-31
status: Implemented            # Draft | Approved | Implemented
---

# PLAN: One cover picture for every track of an album — `api` (`api/plan.md`)

## Scope

`api` stores the fingerprint the worker reports, marks an album owed a retag when a filing leaves it mixed, answers
`MusicAlbum.coverMismatch`, and owns the library check's run, items and queue jobs.

It never opens a music file: the worker reads the picture. It adds no retag path and no sweep of its own.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/prisma/schema.prisma` and one migration | Modified / New | As in `../plan.md` § Migrations |
| `services/api/src/music-acquisition/file-cover.ts` | New | Pure: `fileCoverColumns(cover)` and the two comparison functions below |
| `services/api/src/music-acquisition/file-cover.spec.ts` | New | Tests of the above |
| `services/api/src/music-acquisition/dto/music-file-cover.input.ts` | New | `MusicFileCoverInput` |
| `services/api/src/music-acquisition/entities/music-cover-check.entity.ts` | New | `MusicCoverCheck`, its two enums, `MusicCoverCheckItemDetails` |
| `services/api/src/music-acquisition/entities/music-album-cover-mismatch.entity.ts` | New | `MusicAlbumCoverMismatch`, `MusicAlbumCoverMismatchTrack` |
| `services/api/src/music-acquisition/music-cover-check.service.ts` | New | `start`, `latest`, `claim`, `finished`, `reconcileOrphans`, `mismatch(albumId)` |
| `services/api/src/music-acquisition/music-cover-check.service.spec.ts` | New | Tests |
| `services/api/src/music-acquisition/music-cover-check.resolver.ts` | New | The four operations, plus the `coverMismatch` field on `MusicAlbum` |
| `services/api/src/music-acquisition/music-filing.service.ts` | Modified | `filed()` takes the cover, stores it, marks the album |
| `services/api/src/music-acquisition/music-retag.service.ts` | Modified | `finished()` takes the cover and stores or clears it |
| `services/api/src/music-acquisition/music-acquisition.service.ts` | Modified | `adoptHeld()` clears both columns |
| `services/api/src/music-clean/music-clean.service.ts` | Modified | `settle` clears both columns beside `loudness: null` |
| `services/api/src/music-acquisition/music-service.resolver.ts`, `music-retag.resolver.ts` | Modified | The optional `cover` argument |
| `services/api/src/queue/types.ts`, `music-convert-queue.service.ts` | Modified | `MUSIC_COVER_CHECK_JOB`, `enqueueCoverChecks(ids)` |
| `services/api/src/process-jobs/process-jobs.service.ts` | Modified | Reconciles check items at the worker's boot |
| `services/api/src/music-acquisition/music-acquisition.module.ts` | Modified | Registers and exports the service, registers the resolver |
| `services/api/src/i18n/error-keys.ts` | Modified | `MUSIC_COVER_CHECK_RUNNING: 'error.music.cover_check_running'` |
| `services/api/src/music-acquisition/testing/music-prisma.fake.ts` | Modified | The two models and the two columns |
| `services/api/src/schema.gql` | Regenerated | Must match the spec's delta |

## Existing code to reuse

- `oweRetag(tx, [albumId])` (`owed-retag.ts`). With no user id it already picks the earliest owner, skips an album with no filed,
  non-adopted track and never overwrites an existing mark. Call it as it is.
- `lockMusicAlbum` and the transaction in `MusicFilingService.filed()`, which already holds the album's lock for `oweAlbumGain`.
- `MusicRetagService` as the model for claim, idempotent `finished`, `settle`, guarded completion and the orphan allowance of one.
- `MusicCoverReworkService.start()` for the shape of an administrator's start: `assertMusicEnabled`, the in-process flag around the
  "count open, else conflict" check, and `latest()` as the answer.
- `MediaRootsService.resolveFromRoot('library', '.')` for `outputRoot`.
- `gone()` with `ERROR_KEYS.MUSIC_DOWNLOAD_GONE`, `AdminGuard`, `@AllowService()` with `requireService`.

## Steps

1. **Schema and migration**, through `bin/cli api npx prisma migrate dev`.
2. **`file-cover.ts`**, no I/O:
   - `fileCoverColumns(cover)` answers `{ coverSha256, coverReadAt }` for a valid input, and both null for null, undefined or a
     malformed hash. The caller logs the last case.
   - `filedCoversDiffer(tracks)`: true when filed, non-adopted, read tracks hold at least two values. "No picture" is a value. A track with
     a null `filePath` or a null `coverReadAt` does not count.
   - `coverMismatch(tracks)`: null unless read tracks, adopted included, hold at least two values. Otherwise `{ trackIds, fixable }`, with
     `fixable` = `filedCoversDiffer`. The album picture is the most frequent value among the filed, non-adopted, read tracks, or among the
     adopted ones when there is none of the former. On a tie it is the value of the first track, by disc and position, that holds one of
     the tied values. Every read track with another value is listed, in that order.
3. **Filing.** `filed(id, relativePath, adopted, loudness, cover)` writes the columns in its existing `musicTrack.update`. When not
   adopted, and in the same transaction, it loads the album's tracks and calls `oweRetag` if `filedCoversDiffer`. The early return for an
   already filed row stays first, so a repeated report marks nothing.
4. **Retag.** `finished(…, cover)` passes to `settle` what to write, following `../plan.md` § Rules for the stored fingerprint, in the
   transaction that sets the outcome. The orphan path in `reconcileOrphans` settles as `FAILED` with `retag_interrupted`, so it clears.
   Nothing here calls `oweRetag` (REQ-2).
5. **Clear on adoption and clean**: `adoptHeld()` and the clean's `settle`, in the write that already changes `filePath`.
6. **Queue.** `MUSIC_COVER_CHECK_JOB = 'music-cover-check'`, payload `{ checkItemId: number }`, job id `music-cover-check-<id>`.
   `enqueueCoverChecks(ids)` uses `addBulk` in chunks of 500, with `priority: 10`, `removeOnComplete` and `removeOnFail`, and answers
   false on an error, logged, as `add` does. Do not route it through `add`: that one makes three round trips per job. An id still in the
   queue is ignored by BullMQ, which is what makes enqueuing again safe. No other job gets a priority.
7. **`MusicCoverCheckService`.**
   - `start(userId)`: `assertMusicEnabled`; conflict `MUSIC_COVER_CHECK_RUNNING` when a check is open; then, in one transaction, delete the
     finished checks (their items cascade, and only the latest is ever shown), create the row with `total`, and create the items with
     `createMany` in chunks for every track with a `filePath`, ordered by id. With no track, create it `COMPLETED` with `finishedAt`. Enqueue
     after the commit.
   - `latest()`: the newest row, with `processed`, `missing` and `failed` counted from its items by outcome.
   - `claim(id)`: `gone()` for an unknown or finished item. When the track is gone or has no `filePath`, settle as `MISSING` and answer
     `gone()`. When the library root cannot be resolved, settle as `FAILED`, log and answer `gone()`. Otherwise set `startedAt` if null, move
     the check from `QUEUED` to `RUNNING` and answer the details. A second claim answers the same.
   - `finished(id, outcome, cover)`: true at once for an item with an outcome. `READ` with a null or malformed `cover` is stored as `FAILED`
     and logged. The outcome, the track's columns and the completion go in one transaction. The track write is an `updateMany` guarded by
     `filePath: { not: null }`. Complete the check with a guarded `updateMany` when no item without an outcome is left (`findFirst`, not a
     count).
   - `reconcileOrphans()`: for the open check, enqueue again the items never started; a started one goes back once and then settles as
     `FAILED`; then complete the check if nothing is left.
   - `onApplicationBootstrap()`: enqueue again only the items with no outcome and no `startedAt`. A started item may be running right now
     in a worker that did not restart. Log and swallow an error, as `MusicFilingService` does.
   - `mismatch(albumId)`: null while `retagOwedAt` is set or a `MusicAlbumRetag` is `QUEUED` or `RUNNING`. Query those two directly:
     `isRetagging` also counts album gains, which do not touch the picture. Otherwise load the tracks and map `coverMismatch`, with
     `title` = `titleOverride ?? title`.
8. **Boot hook** in `process-jobs.service.ts`, in its own `try`, after the clean's.
9. **Resolver.** `musicCoverCheck` and `startMusicCoverCheck` behind `AdminGuard`. The two worker operations with `@AllowService()` and
   `requireService`. `coverMismatch` as a `@ResolveField` on `MusicAlbum`, like `lastRetag`.
10. **Regenerate `schema.gql`** and compare it with the spec's delta.

## Contract obligations

Exactly the SDL and the error table in `../spec.md` § GraphQL Contract Delta, with `../plan.md` § Contract Freeze. It is read-only: if it is
wrong, stop and report.

## Tests

Owed under Article IX, since each failure shows no error:

- `file-cover.spec.ts`: majority, tie, "no picture" as a value, never read, adopted only, adopted among filed, `fixable` false when only
  adopted files differ, a malformed hash.
- `music-filing.service.spec.ts`: a differing filing marks the album for its earliest owner; an equal one, an adopted one, one with no
  cover, one whose siblings were never read, and a repeated report do not.
- `music-retag.service.spec.ts`: one case per retag row of the rules table, and a finished retag with a failed item leaves `retagOwedAt`
  null (REQ-2).
- `music-cover-check.service.spec.ts`: refusal while open; total 0; claim twice; a removed track counts as missing; `READ` with a null
  picture; idempotent report; orphan once then `FAILED`; completion on the last item; a check never marks an album; `mismatch` is null while
  owed or open, and not while only an album gain is open.
- `music-clean.service.spec.ts` and `music-acquisition.service.spec.ts`: the columns are cleared.

Not owed: the resolvers, which only delegate, except one case that `startMusicCoverCheck` carries `AdminGuard`, as
`music-cover-rework.resolver.spec.ts` does.

## Done when

```bash
bin/cli api npx prisma migrate status
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

The migration is applied, `tsc` has 0 errors, every suite passes, and `git diff services/api/src/schema.gql` shows only the spec's delta.
