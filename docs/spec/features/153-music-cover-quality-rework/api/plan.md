---
title: Music Cover Quality and Library Cover Rework — api slice
service: api
last_updated: 2026-12-31
status: Implemented              # Draft | Approved | Implemented
---

# PLAN: Music Cover Quality and Library Cover Rework — `api` (`api/plan.md`)

## Scope

`api` owns:

- the `music_cover_quality` setting, its validation and its seed;
- the migration (the `MusicCoverRework` table, three new columns on `MusicAlbumRetag`, the
  `NO_COVER` outcome);
- the admin operations `startMusicCoverRework` and `musicCoverRework`;
- the worker-only `stageMusicRetagCover`;
- the new fields on `MusicFileDetails`, `MusicRetagItemDetails` and `MusicAlbumRetag`.

It creates one cover-only `144` retag per album and decides which albums are busy. It derives the
rework's progress and completion.

It does **not**:

- read or write any picture;
- decide which picture source wins (REQ-7's order is the worker's, since only the worker can read
  the embedded picture);
- touch any file under the library root.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/prisma/schema.prisma` | Modified | `MusicCoverRework` model plus `MusicCoverReworkStatus` enum; `MusicAlbumRetag.coverOnly`/`noCover`/`coverReworkId`; `MusicRetagOutcome.NO_COVER` |
| `services/api/prisma/migrations/<ts>_153_music_cover_rework/migration.sql` | New | See `../plan.md` § Migrations |
| `services/api/prisma/seeds/settings.ts` | Modified | `{ key: 'music_cover_quality', value: '75' }` |
| `services/api/src/settings/settings.catalog.ts` | Modified | `music_cover_quality: { kind: 'int', min: 1, max: 100 }` |
| `services/api/src/music-acquisition/music-file-tags.ts` | Modified | `musicTagSettings()` also returns `coverQuality` (default 75) |
| `services/api/src/music-acquisition/entities/music-file-details.entity.ts` | Modified | `coverQuality: Int!` |
| `services/api/src/music-acquisition/music-filing.service.ts` | Modified | Its claim fills `coverQuality` |
| `services/api/src/music-acquisition/entities/music-album-retag.entity.ts` | Modified | `MusicAlbumRetag.coverOnly`/`noCover`; `MusicRetagItemDetails.coverQuality`/`coverOnly` |
| `services/api/src/music-acquisition/music-retag.service.ts` | Modified | Per-album creation split out of `start()`; cover-only claim; `stageCover(id)`; `NO_COVER` counter; `afterRun` completes the linked rework |
| `services/api/src/music-acquisition/music-retag.resolver.ts` | Modified | `stageMusicRetagCover` (`@AllowService`, `requireService`) |
| `services/api/src/music-acquisition/entities/music-cover-rework.entity.ts` | New | `MusicCoverRework` object type plus its status enum |
| `services/api/src/music-acquisition/music-cover-rework.service.ts` | New | `start(userId)`, `latest()`, `completeIfDone(id)` |
| `services/api/src/music-acquisition/music-cover-rework.resolver.ts` | New | `startMusicCoverRework`, `musicCoverRework`, both `@UseGuards(AdminGuard)` |
| `services/api/src/music-acquisition/music-acquisition.module.ts` | Modified | Register the new service and resolver |
| `services/api/src/i18n/error-keys.ts` | Modified | `MUSIC_COVER_REWORK_RUNNING: 'error.music.cover_rework_running'` |
| `services/api/src/schema.gql` | Regenerated | Must match `../spec.md` § GraphQL Contract Delta |

## Existing code to reuse

- `MusicRetagService` (`music-retag.service.ts`). A cover-only item is a `144` item, with the same
  claim, `started`, `finished`, `settle`, `complete`, `reconcileOrphans`, `afterRun` and the same
  orphan allowance. Do not write a second retag service.
- `MusicAcquisitionService.lockAlbum`, `assertNotRetagging` and `assertNotCleaning`, plus
  `ACTIVE_ROW_WHERE` (`music-source-activity.ts`) and `start()`'s `BUSY_TRACK` list. They are the
  busy test for both paths. Move the test into one private helper that answers "busy" instead of
  throwing; the owner path keeps throwing `MUSIC_RETAG_BUSY`.
- `MusicCoverService.stage(album, n)` (`music-cover.service.ts`). It already picks `138`'s tier,
  reuses one staged on disk and remembers a missed tier. `stageMusicRetagCover` calls it exactly as
  `claim()` does today and returns the path or `null`.
- `MusicFilingService.dropCoverIfIdle` and `notifyAlbum`, through the existing `afterRun`. A
  cover-only retag with `retagged > 0` notifies once (REQ-12); the `noCover` items alone notify
  nothing.
- `MediaCapabilitiesService.assertMusicEnabled`, for start only.
- `AdminGuard`, as used in `settings.resolver.ts` and `library-tags.resolver.ts`.
- The "count running, else conflict" start of `LibraryTagsService.start()`
  (`library-tags/library-tags.service.ts`). It is the precedent for REQ-11, the same accepted
  check-then-insert.
- `intSetting()` in `music-file-tags.ts`, for the 75 default.

## Steps

1. **Schema and migration** as in `../plan.md` § Migrations. Run `prisma migrate dev` through
   `bin/cli api`.
2. **Setting.** Add the catalog entry and the seed row. Extend `musicTagSettings()` with
   `coverQuality`. Add `coverQuality` to `MusicFileDetails` and fill it in the filing claim.
3. **Retag split.** Extract from `start()` a private `createRetag(tx, albumId, { requestedById,
   coverOnly, coverReworkId })`. It:
   - takes `lockAlbum` and runs the shared busy test;
   - returns `{ busy: true }` or the item ids;
   - writes `coverOnly`/`coverReworkId` on the retag row;
   - counts `skippedAdopted` as today.

   `start()` calls it and throws on busy, so its behaviour is unchanged.
4. **Cover-only claim.** When the retag is `coverOnly`, `claim()`:
   - stages nothing and returns `coverPath: null`;
   - returns `coverOnly: true` and `coverQuality`;
   - still builds `tags`, because the field is non-null. Return what `buildMusicFileTags` gives;
     the worker ignores it, and skipping the build would put a second shape on the contract.

   A full retag returns `coverOnly: false` and `coverQuality`.
5. **`stageCover(id)`**. Via `openItem`, a deleted or settled item throws `gone()`. Load the
   track's album and call `cover.stage(…, coverSize)`. Catch everything else, log it, return `null`.
6. **`NO_COVER`**. Add `NO_COVER: 'noCover'` to `COUNTER`. `finished()` stores no `reasonKey` for
   it. `latest()` returns `coverOnly` and `noCover`.
7. **Rework service.**
   - `start(userId)`:
     - `assertMusicEnabled`;
     - conflict `MUSIC_COVER_REWORK_RUNNING` if any rework is `QUEUED`/`RUNNING`;
     - create the row;
     - list the album ids with at least one track where `filePath` is not null and `fileAdopted` is
       false (REQ-5);
     - write `albumsTotal`;
     - for each album, run `createRetag` in its own transaction; a busy album increments
       `albumsSkippedBusy`;
     - when no retag was created, write `COMPLETED`;
     - only then enqueue every item id (spec NFR-3: everything at once, no priority), and return
       `latest()`.
   - `latest()`: return the newest row with these values derived from its linked retags:
     - `reworked` = Σ `retagged`;
     - `skippedAdopted`, `missing`, `failed` and `noCover` = the Σ of each;
     - `albumsProcessed` = `albumsTotal − open linked retags`.

     It calls `completeIfDone` first.
   - `completeIfDone(id)`: one guarded `updateMany` from `QUEUED`/`RUNNING` to `COMPLETED` when
     no linked retag is open. The rework's `RUNNING` is written the first time any linked item
     starts (in `started()`, after the retag's own `QUEUED → RUNNING`).
8. **Hook completion.** `afterRun(retagId)` calls `completeIfDone(coverReworkId)` when the retag is
   linked. Inject the rework service through a narrow method, or put `completeIfDone` on
   `MusicRetagService` itself; keep it free of any dependency cycle.
9. **Resolvers.**
   - `MusicCoverReworkResolver`: both operations behind `AdminGuard`.
   - `stageMusicRetagCover` on the retag resolver, with `@AllowService()` and `requireService`,
     mirroring `musicRetagItem`.
   - Regenerate `schema.gql` and diff it against the spec's SDL.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta:

- `MusicRetagOutcome.NO_COVER`;
- `MusicCoverReworkStatus`;
- `MusicCoverRework` with the twelve fields;
- `MusicAlbumRetag.coverOnly`/`noCover`;
- `MusicFileDetails.coverQuality`;
- `MusicRetagItemDetails.coverQuality`/`coverOnly`;
- `Query.musicCoverRework`;
- `Mutation.startMusicCoverRework`;
- `Mutation.stageMusicRetagCover(id: Int!): String`.

Errors:

- `music_cover_quality` outside 1–100 or not an integer: the existing
  `error.setting.out_of_range` / `expected_int`, from the catalog entry, with no new code.
- `startMusicCoverRework`:
  - by a non-admin: the `AdminGuard` refusal;
  - with music off: `error.media.type_disabled`;
  - while a rework is open: `ConflictException` with `error.music.cover_rework_running`.
- An acquisition, edition switch or `retagMusicAlbum` on an album with an open cover-only retag:
  the existing `error.music.retag_running`, already raised by `assertNotRetagging`. Verify it,
  don't add it.
- `stageMusicRetagCover` on a deleted or settled item: `error.music.download_gone`. On any fetch
  failure it returns `null`, never an error.

The delta is read-only. If it is wrong, stop and report.

## Tests

Owed under Article IX, in `services/api/src/music-acquisition/`:

- `music-retag.service.spec.ts` (extend):
  - a cover-only claim returns `coverPath: null`, `coverOnly: true` and the setting's quality,
    and never calls `cover.stage`;
  - `stageCover` returns `null` when `stage` throws;
  - `stageCover` on a settled item throws `download_gone`;
  - `NO_COVER` increments `noCover`, not `failed`, and stores no `reasonKey`;
  - the owner path still throws `MUSIC_RETAG_BUSY` on a busy album.

  Each of these failures is silent: a wrong `coverPath` makes AC-4 fetch, and a wrong counter is
  never noticed.
- `music-cover-rework.service.spec.ts` (new):
  - an album with only adopted tracks is not a candidate;
  - a busy album is counted and gets no retag row;
  - no candidates gives `COMPLETED` immediately with zero counts;
  - a second start while one is open conflicts;
  - the derived counters sum the linked retags;
  - a rework whose linked retags were all deleted (album removed) reads `COMPLETED` on the next
    `latest()` (NFR-5);
  - items are enqueued only after every album's transaction.
- `music-cover-rework.resolver.spec.ts` (new): both operations carry `AdminGuard` (AC-9, AC-12).
  A missing guard compiles and runs.
- `music-file-tags.spec.ts` (extend): `coverQuality` is read, out of range gives 75.

Not owed: the entity files and the module registration (a typecheck covers them).

## Done when

```bash
bin/cli api npx prisma migrate status
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/comments api
```

All green, and the `schema.gql` diff contains exactly the spec's delta and nothing else.

## Amendments 0.2.0

### Scope

This slice adds `coverCopyFrom` and `coverCandidates` to `MusicRetagItemDetails` (spec § Amendments 0.2.0) and fills them for cover-only
items. It does not open, measure or copy any picture: the worker does. No migration, no new operation, no change to a full retag. Writes are confined to `services/api/` and
this directory.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music-acquisition/entities/music-album-retag.entity.ts` | Modified | `coverCopyFrom: string \| null` and `coverCandidates: string[]` on `MusicRetagItemDetails`, with the spec's descriptions |
| `src/music-acquisition/music-retag.service.ts` | Modified | `claim()` fills both through private methods |
| `src/music-acquisition/music-retag.service.spec.ts` | Modified | Cases below |
| `src/schema.gql` | Regenerated | Only the two new fields |

### Existing code to reuse

- `claim()` already loads the item, with its `retagId`, and the run's `coverOnly`. No second load.
- Item ids follow disc and position (`createItems()`), so the lowest id is the first file.
- `src/music-acquisition/testing/music-prisma.fake.ts` backs the spec. Prefer two plain queries (settled items, then their tracks) over a
  nested relation filter the fake may not support.

### Steps

1. Add the nullable `String` and the non-null `[String!]!` fields to the entity, with a `// Spec 153, REQ-14` locator.
2. Add a private method that takes the `retagId` and returns the `filePath` of the lowest-id item of that run with outcome `RETAGGED`
   whose track still has a `filePath` and is not adopted; else null.
3. Add a second one that takes the `albumId` and returns the `filePath` of every track with a `filePath` that is not adopted, ordered by
   disc and position: the same tracks `createItems()` makes items for.
4. In `claim()`, call both only when `run.coverOnly`; otherwise send null and an empty list.

### Contract obligations

- `schema.gql` gains exactly `coverCopyFrom: String` and `coverCandidates: [String!]!` on `MusicRetagItemDetails`.
- Every path is relative to `outputRoot`, like `relativePath`.
- No new error. The orchestrator updates `docs/spec/graphql-contract.md`; this slice does not.

### Tests

`src/music-acquisition/music-retag.service.spec.ts`, in `describe('cover-only retag')`. Owed: a wrong source gives a mixed album with no
error.

- The first claim of a run gets null.
- After the first item ends `RETAGGED`, the second and the third claim both get the first file's path.
- `FAILED`, `MISSING` and `NO_COVER` items are skipped: the next `RETAGGED` one is the source, or null when there is none.
- A `RETAGGED` item of an earlier run of the same album is not used.
- A full retag gets null and an empty list even after an item ended `RETAGGED`.
- Candidates hold every filed track by disc and position, the claimed one included, and never an adopted one, one with no file or one of
  another album. They are sent also when `coverCopyFrom` is set.

Fault injection: ordering by descending id, dropping the `retagId` filter, or dropping the adopted filter must fail a case.

### Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

All pass, and the `schema.gql` diff shows only the two new fields.
