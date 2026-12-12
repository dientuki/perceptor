---
title: Music Album Genre Edit and Retag — api slice
service: api
last_updated: 2026-12-12
status: Implemented         # 0.1.1 and 0.2.0 Implemented 2026-12-12
---

# PLAN: Music Album Genre Edit and Retag — `api` (`api/plan.md`)

## Scope

`api` owns the schema, the backfill, the effective-genre rule, both user mutations, the retag run
and item lifecycle, the worker-facing queries/mutations, the job enqueue, the acquisition refusal
and the media-server notify. It does **not** write any file (the library is mounted read-only in
`api`), parse tags or talk to mutagen: that is the worker's `music-retag` job. It does not render
anything: `web` owns the album page.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MusicAlbumGenreOverride`, `MusicTrack.fileAdopted`, `MusicAlbumRetag`, `MusicAlbumRetagItem` (+ enums `MusicAlbumRetagStatus`, `MusicRetagOutcome`) |
| `prisma/migrations/<ts>_music_album_retag/migration.sql` | New | tables, column, `fileAdopted` backfill |
| `src/music/rows.ts` | Modified | include overrides; `genreNames` returns the hand list when present; `genresEdited` |
| `src/music/music-library.service.ts` | Modified | effective genre in the `GENRES` count and the `genre` filter |
| `src/music/music-album-genres.service.ts` | New | `setMusicAlbumGenres` (validate, ensure genres, replace/delete overrides) |
| `src/music-acquisition/music-file-tags.ts` (or service) | New | tag builder extracted from `MusicFilingService.tags()`/`genres()` |
| `src/music-acquisition/music-filing.service.ts` | Modified | uses the builder; `filed()` writes `fileAdopted`; notify extracted |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `adoptHeld` sets `fileAdopted: true`; `assertNotRetagging` in acquisition entry points |
| `src/music-acquisition/music-retag.service.ts` | New | start, latest, claim, started, finished, reconcile orphans |
| `src/music-acquisition/music-retag.resolver.ts` | New | `retagMusicAlbum`, `musicRetagItem`, `musicRetagItemStarted`, `musicRetagItemFinished` |
| `src/music/entities/music-album.entity.ts` | Modified | `genresEdited`, `lastRetag` (resolve field) |
| `src/music-acquisition/entities/music-album-retag.entity.ts` | New | `MusicAlbumRetag`, `MusicAlbumRetagFailure`, `MusicRetagItemDetails`, enums |
| `src/queue/types.ts`, `src/queue/music-convert-queue.service.ts` | Modified | `MUSIC_RETAG_JOB = 'music-retag'`, `{ retagItemId }`, `enqueueRetag`/`withdrawRetag` |
| `src/process-jobs/process-jobs.service.ts` | Modified | call `musicRetag.reconcileOrphans()` beside the other music reconciles |
| `src/i18n/error-keys.ts` | Modified | `MUSIC_GENRES_INVALID`, `MUSIC_RETAG_RUNNING`, `MUSIC_RETAG_BUSY`, `MUSIC_RETAG_UNWRITABLE`, `MUSIC_RETAG_AUDIO_CHANGED`, `MUSIC_RETAG_FAILED`, `MUSIC_RETAG_INTERRUPTED` |
| `src/schema.gql` | Generated | never hand-edited (Article IV) |

## Existing code to reuse

- `src/music-acquisition/music-filing.service.ts` — `tags()`, `genres()`, `topGenres`, `intSetting`,
  `DEFAULT_MUSIC_COVER_SIZE`/`DEFAULT_MUSIC_GENRES_MAX`, `ORPHAN_ALLOWANCE`, and the notify body of
  `settleAlbum`. Extract, do not copy: the filing must call the same builder and the same notify.
- `src/music-acquisition/music-cover.service.ts` — `stage(album, size)` for `coverPath` (null on
  failure is exactly REQ-7's signal) and `drop(albumId)` once the run settles and nothing is in flight.
- `src/library-tags/library-tags.service.ts` — the run/item shape: `claim`, guarded `settle`
  (`updateMany` with `outcome: null` so a duplicate report changes nothing), `requeueAfterWorkerBoot`,
  counters derived from item outcomes, failures list. Copy the pattern, not the module.
- `src/library-tags/library-tags.resolver.ts` — `requireService(principal)` for service-only
  operations and `@AllowService()`.
- `src/media/media-capabilities.service.ts` — `assertMusicEnabled()`.
- `src/music/ownership.ts` — `ownedAlbumWhere(userId)`; an unowned or unknown album throws
  `error.music.not_available` exactly as the existing album operations do.
- `src/music/music-registration.service.ts` — `ensureGenres` to turn names into `MusicGenre` ids
  (MariaDB's case-insensitive collation already makes `Rock`/`rock` one row: reuse it, REQ-1).
- `src/music-acquisition/music-acquisition.service.ts` — `lockAlbum(tx, albumId)` (row lock) and the
  `IN_FLIGHT` notion used by `settleAlbum` for REQ-12's busy check.
- `src/queue/music-convert-queue.service.ts` — `add`/`remove` with a deterministic job id
  (`music-retag-<itemId>`).
- `src/i18n` — `i18nError.conflict/badRequest`.

## Steps

1. Schema + migration + `fileAdopted` backfill (`../plan.md` § Migrations). `bin/cli api npx prisma
   migrate dev --name music_album_retag`; hand-add the backfill `UPDATE` to the generated SQL.
2. `fileAdopted` writes: `adoptHeld` sets `true` with `filePath`; `MusicFilingService.filed()` sets
   `fileAdopted: adopted` with `filePath` (a real filing after an earlier adoption sets `false`).
3. Extract the tag builder: `buildMusicFileTags(track, album, genresMax, provenance | null)` plus
   `effectiveFilingGenres(albumId, artistId, max)` = override by `position`, else today's rule.
   `MusicFilingService.details()` passes provenance; behaviour unchanged (existing tests must pass
   untouched).
4. Display genres: `GENRE_INCLUDE` also selects overrides (`position`, `genre.name`); `toMusicAlbum`
   returns override names by position when any, else `genreNames`; `genresEdited`. Artist rows
   unchanged.
5. `MusicLibraryService.page`: an `effectiveGenreWhere(name)` =
   `OR[ overrides.some(name), AND[ overrides.none, genres.some(name) ] ]`, used by the album filter;
   the `GENRES` view counts albums the same way (count over `MusicGenre` with
   `OR[albumOverrides.some(album started), albums.some(album started AND overrides.none)]`).
6. `setMusicAlbumGenres`: user only, `assertMusicEnabled`, ownership, validate (trim, 1–191 chars,
   dedupe ignoring case keeping first occurrence, 1–10 after dedupe, else `genres_invalid`), then in
   one transaction delete the album's overrides and create them with positions 0…n-1; `null` deletes
   only. Returns the album row. Allowed during a retag (it changes data, not files).
7. `MusicRetagService.start(albumId, userId)`: assertions as above; in a transaction with
   `lockAlbum`: refuse `retag_running` when a run is `QUEUED`/`RUNNING`; refuse `retag_busy` when any
   track's status is in flight or any `MusicTrackDownload` of the album has a conversion/filing
   pending; create the run (`total` = tracks with `filePath`, `skippedAdopted` = those with
   `fileAdopted`, `processed` starts at `skippedAdopted`) and one item per filed, non-adopted track.
   After commit enqueue each item; zero items → `COMPLETED` at once, no notify.
8. Worker side: `claim(id)` → `MusicRetagItemDetails` (`outputRoot` from `roots.resolveFromRoot
   (LIBRARY, '.')`, `relativePath` = track `filePath`, `coverPath` from `cover.stage`, `coverSize`,
   tags with provenance null); album or item gone → `error.music.download_gone`. `started(id)` sets
   `startedAt`, marks the run `RUNNING`. `finished(id, outcome, reasonKey)` guarded settle; `FAILED`
   without `reasonKey` stores `error.music.retag_failed`. When the last item settles: run
   `COMPLETED`, `finishedAt`, `cover.drop` if nothing in flight, notify once if `retagged > 0`.
9. `reconcileOrphans()`: items with `startedAt` and no outcome → requeue once (`orphanCount + 1`),
   second time settle `FAILED`/`retag_interrupted`; items never started of a `QUEUED`/`RUNNING` run
   → re-enqueue. Wire into `ProcessJobsService.reconcileOrphanedEncodes`.
10. REQ-12 acquisition refusal: `assertNotRetagging(tx, albumId)` after `lockAlbum` in `acquire`
    (album/track/artist YouTube paths), `setYoutube`, `retry`, the fallback service's two
    acquisition points, the torrent/magnet adds in `music-torrent.service.ts` (single and checklist),
    and `lockEdition`. Not in stop/start/discard/delete/tick paths.
11. REQ-13: album removal needs no change beyond cascades; `claim` of a cascaded item answers
    `download_gone`. Withdraw queued retag jobs in the removal path if it already withdraws filing jobs.
12. Error keys + English messages, resolvers, `MusicAlbum.lastRetag` resolve field (latest run by id).

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta: `setMusicAlbumGenres`, `retagMusicAlbum`,
`MusicAlbum.genresEdited`/`lastRetag`, `MusicAlbumRetag*` types and enums, and the three
service-only operations, with the error table's keys and exception classes. `musicRetagItem*` reject
a user principal; the user mutations reject the service principal. `musicRetagItemFinished` is
idempotent and returns `true` for a duplicate. The job payload `{ retagItemId: number }` under name
`music-retag` on `MUSIC_CONVERT_QUEUE` is the worker's contract too: record it in `queue/types.ts`
next to `MusicFileJob`.

## Tests

- `src/music-acquisition/music-file-tags.spec.ts` — same output as before the extraction for a
  filing; hand list order, catalog fallback, artist fallback, cut at max; provenance null for retag.
- `src/music/music-album-genres.service.spec.ts` — validation (0, 11, blank, 192 chars,
  case-duplicates), replace and reset, not-owner → `not_available`.
- `src/music/rows.spec.ts`, `music-library.service.spec.ts` — page shows the hand list; genre view
  counts and filter follow it, and an album with an override is not counted under its catalog genre.
- `src/music/music-enrichment.service.spec.ts`, `music-metadata-backfill.service.spec.ts` — an
  enrichment pass leaves overrides untouched (REQ-3, silent).
- `src/music-acquisition/music-retag.service.spec.ts` — busy/running refusals; adopted tracks never
  get items; zero-item run completes; duplicate finish; orphan once then `retag_interrupted`; notify
  only when `retagged > 0`; removed album → `download_gone`.
- `src/music-acquisition/music-filing.service.spec.ts`, `music-acquisition.service.spec.ts` —
  `fileAdopted` set on both adoption paths and cleared on a real filing; `retag_running` from an
  acquisition entry point and **not** from Stop.
- Migration backfill: verified by the `bin/mysql` count in `../plan.md`, not a unit test.

## Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/cli api npx prisma migrate status
bin/comments api
```

All pass, `schema.gql` regenerated and its diff matches the spec delta, no other SDL changed.

---

# 0.2.0 — hand album title and folder rename (REQ-16..REQ-22, NFR-8, NFR-9)

## Scope

The hand title column and its one reader, `setMusicAlbumTitle`, the rename step of the retag
(claim, report, path rewrite), the parent-folder notify, and the migration. Not in scope: the
filesystem rename itself (worker) and the dialog (web). Read `../spec.md` § 0.2.0 delta and
`../plan.md` § 0.2.0 first; the contract is frozen there.

## Files

- `prisma/schema.prisma` + `prisma/migrations/<ts>_music_album_title_override/` — `../plan.md`
  § Migrations (0.2.0).
- `src/music/album-title.ts` (new) — `effectiveAlbumTitle({ title, titleOverride })` and
  `validHandTitle(raw)` (trim, 1–512 code points, else `error.music.title_invalid`).
- `src/music/rows.ts` — `toMusicAlbum`: `title` = effective, new `catalogTitle`, `titleEdited`.
- `src/music/entities/music-album.entity.ts` — `catalogTitle: String!`, `titleEdited: Boolean!`.
- `src/calendar/calendar.service.ts`, `src/music-acquisition/music-download.projection.ts`
  (and the select that feeds its `albumTitle`, `music-acquisition.service.ts:1483`),
  `src/music/music-library.service.ts` (`:484` row title; the `search` term also matches
  `titleOverride`), `src/music/music-new-releases.service.ts` (only if it does not already map
  through `toMusicAlbum`) — read the effective title.
- `src/music-acquisition/music-file-tags.ts` — `album: effectiveAlbumTitle(album)` (`:221`).
- `src/music-acquisition/music-library-paths.service.ts` — `folderFor` computes a first folder
  from the effective title; new `renamedFolder(albumId, title)` returns `{ from, to }` or `null`
  when unchanged; new `targetTaken(to, from)` (`lstat` through `MediaRootsService`, same `dev`+`ino`
  as the source counts as free).
- `src/music-acquisition/music-album-title.service.ts` (new) + `music-album-title.resolver.ts`
  (new, or the mutation added to `music-retag.resolver.ts`) — `setMusicAlbumTitle`.
- `src/music-acquisition/music-retag.service.ts` — rename columns on the run, `claimRename`,
  `renamed`, extracted `createItems`, `afterRun` notify, `reconcileOrphans` for a pending rename,
  `latest()` maps `rename`.
- `src/music-acquisition/entities/music-album-retag.entity.ts` — `MusicAlbumRename`,
  `MusicAlbumRenameOutcome`, `MusicAlbumRenameDetails`.
- `src/music-acquisition/music-filing.service.ts` — `notifyFolder(relative)` extracted from
  `notifyAlbum`, which calls it.
- `src/queue/types.ts`, `src/queue/music-convert-queue.service.ts` — `MUSIC_ALBUM_RENAME_JOB =
  'music-album-rename'`, payload `{ retagId: number }`, `musicAlbumRenameJobId(retagId)`,
  `enqueueAlbumRename`/`withdrawAlbumRename`.
- `src/i18n/error-keys.ts` — `MUSIC_TITLE_INVALID`, `MUSIC_RENAME_TARGET_EXISTS`,
  `MUSIC_RENAME_REFUSED`, `MUSIC_RENAME_FAILED`.

## Existing code to reuse

- `ownedAlbumWhere`, `assertMusicEnabled` and the `FOR UPDATE` lock pattern of
  `MusicAlbumGenresService.set` — the title service is its twin.
- `MusicRetagService.createRetag` / `busyReason` / `isRetagging` — the refusals of REQ-21 are
  these, unchanged. Split `createRetag` into the run creation and `createItems(tx, runId, albumId)`
  (the filed / adopted / `skippedAdopted` / zero-item-completes logic as it is); a plain retag calls
  both in one transaction exactly as today.
- `albumFolder` / `safeSegment` (`library-path.ts`) — take the last segment of
  `albumFolder({...})`; never re-derive the parent from the artist name (the parent is
  `posix.dirname(libraryFolder)`, which also covers `reuseExisting`'s case-folded folders and
  compilations).
- `MediaRootsService.resolveFromRoot('library', …)` for every path `api` stats.
- `settle`/`complete`/`afterRun` and `oweDeviceRebuilds` — a rename run completes through them.
- `sendOrStop`-style idempotence of `musicRetagItemFinished` for `musicAlbumRenamed`.

## Steps

1. Migration and Prisma client.
2. `album-title.ts`, then switch every display reader and the tag builder (Files list) to it.
   Leave every catalog reader alone (`../plan.md` Risks row 1 lists them).
3. `MusicLibraryPathsService.renamedFolder` / `targetTaken`.
4. `MusicRetagService`:
   - `startRename(tx, albumId, origin, rename)` — run with rename columns, `status: QUEUED`,
     `total: 0`, no items.
   - `claimRename(retagId)` — open run with `renameOutcome: null` and the album still existing,
     else `download_gone`; moves the run `QUEUED` → `RUNNING` (there is no separate
     "started" report for the rename); returns `{ retagId, outputRoot, fromRelative, toRelative }`.
   - `renamed(retagId, outcome, reasonKey)` — idempotent (outcome already set → `true`).
     `RENAMED`: one transaction updating `libraryFolder`, the `filePath` prefix (raw SQL, trailing
     `/` in the `LIKE`, `LIKE` metacharacters escaped), `titleOverride` (null for a reset) and the
     run's rename columns, then `createItems`; enqueue the items after commit. `FAILED`: rename
     columns + `COMPLETED`/`finishedAt`, no items, no `afterRun`.
   - `afterRun`: when the run's `renameOutcome` is `RENAMED`, `notifyFolder(dirname(to))` instead
     of `notifyAlbum` (REQ-22); otherwise as today.
   - `reconcileOrphans`: an open run with rename columns and no outcome is re-enqueued
     (`enqueueAlbumRename`), never failed (the worker's job is idempotent).
5. `MusicAlbumTitleService.set(albumId, title | null, userId)`:
   ownership → validate → resolve the target title (`null` or equal to the catalog title means
   reset) → equal to the current effective title: return the album unchanged → no
   `libraryFolder`: write `titleOverride`, return → `renamedFolder` is `null` (same segment): one
   transaction storing the title and creating a plain retag (`createRetag`), then enqueue items →
   else `targetTaken` → `rename_target_exists`; transaction: lock, `busyReason`
   (`retag_running`/`clean_running`/`retag_busy`), `startRename`; after commit
   `enqueueAlbumRename(runId)`; return the album (old title).
6. Resolver: `setMusicAlbumTitle` (user only), `musicAlbumRename` (service, `@AllowService` +
   `requireService` like `musicRetagItem`), `musicAlbumRenamed` (service).
7. `schema.gql` regenerated; diff equals the 0.2.0 delta.

## Contract obligations

Exactly `../spec.md` § 0.2.0 delta and its error table. The queue payload `{ retagId: number }`
under `music-album-rename` on `MUSIC_CONVERT_QUEUE` is the worker's contract; record it in
`src/queue/types.ts` next to `MusicRetagJob`. `MusicAlbumRetag.rename` is null for every run without
rename columns (0.1.x runs, cover reworks, compilation retags).

## Tests

Owed under Article IX (each failure is silent):

- `src/music/album-title.spec.ts` — effective title, validation (blank, 513 code points, trim).
- `src/music/rows.spec.ts` — `title`/`catalogTitle`/`titleEdited`.
- `src/music-acquisition/music-file-tags.spec.ts` — `ALBUM` is the hand title.
- `src/music-acquisition/music-library-paths.service.spec.ts` — `renamedFolder` for the three
  layouts, year suffix, a compilation parent, an unchanged segment → `null`; `folderFor` of an
  unfiled album uses the hand title (AC-20); `targetTaken` with the same inode → free.
- `src/music-acquisition/music-retag.service.spec.ts` — rename run has no items until `renamed`;
  `RENAMED` rewrites adopted, `Disc 2/` and top-level paths and not a sibling `Album 2`; duplicate
  `renamed`; `FAILED` completes with nothing changed and no notify; `afterRun` notifies the parent
  once on a rename with 0 retagged; orphan re-enqueue of a pending rename; removal → claim
  `download_gone`.
- `src/music-acquisition/music-album-title.service.spec.ts` — every branch of step 5, refusals.
- `src/music/music-enrichment.service.spec.ts` — with a hand title set, `findMusicBrainz` receives
  the catalog title and enrichment leaves `titleOverride` untouched; `music-reports.service.spec.ts`
  — `MusicTrackDownloadDetails.albumTitle` is the catalog title (REQ-17, REQ-18).

Not owed: the resolver wiring (covered by the services and the manual pass).

## Done when (0.2.0)

Same commands as above, plus `grep -rn "titleOverride\|effectiveAlbumTitle" src --include=*.ts`
shows no catalog matcher (`../plan.md` Risks row 1).
