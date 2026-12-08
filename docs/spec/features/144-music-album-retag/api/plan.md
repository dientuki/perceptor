---
title: Music Album Genre Edit and Retag — api slice
service: api
last_updated: 2026-12-08
status: Implemented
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
