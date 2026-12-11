---
title: Music Filing Awaits Enrichment — api slice
service: api
last_updated: 2026-12-11
status: Implemented
---

# PLAN: Music Filing Awaits Enrichment — `api` (`api/plan.md`)

## Scope

`api` owns the whole behaviour:

- the migration;
- the gate that holds a filing instead of queueing it;
- the one-minute release sweep and its boot pass;
- the two-lane enrichment queue with `prioritize`;
- the calls to it from the three acquisition starts;
- clearing the hold on an edition switch;
- the new `MusicTrackDownload.filingHeldUntil` field.

It does **not** change the `music-file` job, its payload or `MusicFilingService.details()`: the
worker never learns about the hold. It does not change any track or album status derivation,
and it adds no Setting. `web` renders the field. Writes stay inside `services/api/` and this
directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_filing_awaits_enrichment/` | Modified / New | `MusicAlbum.filingHoldSince DateTime?`, `MusicTrackDownload.filingHeldAt DateTime?` |
| `src/music-acquisition/filing-hold.ts` | New | Pure decision: `FILING_HOLD_MS = 10 * 60_000`, `awaitsEnrichment(album)`, `holdDeadline(album)`, `isHolding(album, now)` |
| `src/music-acquisition/music-filing-hold.service.ts` | New | `MusicFilingHoldService`: `enqueueOrHold(rowId, albumId)` (the gate), `release()` (the sweep, `@Cron(EVERY_MINUTE)` + boot) |
| `src/music-acquisition/music-conversion.service.ts` | Modified | `converted()` calls `enqueueOrHold` instead of `enqueueFiling` |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `retryFiling()` calls `enqueueOrHold`; `acquire()` calls the priority token after commit |
| `src/music-acquisition/music-filing.service.ts` | Modified | `backfill()` and `enqueuePendingForAlbum()` call `enqueueOrHold`; `reconcileOrphans()` unchanged |
| `src/music-acquisition/music-torrent.service.ts` | Modified | `attach()` calls the priority token for each album it created a source for, after commit |
| `src/music-acquisition/music-upload.service.ts` | Modified | `start()` calls the priority token when it opened a new session |
| `src/music-acquisition/enrichment-priority.ts` | New | `MUSIC_ENRICHMENT_PRIORITY` token + `EnrichmentPriority { prioritize(albumId): void }` |
| `src/music/music-enrichment.service.ts` | Modified | Serial promise chain → two-lane serial queue keyed by album id; `prioritize(albumId)` |
| `src/music/music.module.ts` | Modified | `{ provide: MUSIC_ENRICHMENT_PRIORITY, useExisting: MusicEnrichmentService }` |
| `src/music/music-library.service.ts` | Modified | The edition-switch write that applies a target with `enrichmentCheckedAt: null` also writes `filingHoldSince: null` |
| `src/music-acquisition/entities/music-track-download.entity.ts` | Modified | `filingHeldUntil: Date \| null` (`GraphQLISODateTime`, nullable, description from the spec) |
| `src/music-acquisition/music-download.projection.ts` | Modified | `MusicDownloadRow.filingHeldAt`, album hold fields on `MusicSourceView.album`, `toMusicTrackDownload` computes `filingHeldUntil` |
| `src/music-acquisition/music-acquisition.module.ts` | Modified | Registers `MusicFilingHoldService` |
| `src/schema.gql` | Regenerated | Never hand-edited (Article IV) |
| `docs/spec/graphql-contract.md` | Modified (orch) | One line for the new field under the music section |

## Existing code to reuse

- `music-acquisition/clean-run.ts` `hasOpenClean`: the precedent for "this filing must wait".
  The new gate sits next to it at each call site and does not replace it. A release still goes
  through `hasOpenClean`, because it calls the same `enqueueOrHold`, and `enqueueOrHold` keeps
  the clean check, or its callers keep theirs.
- `music-acquisition/music-owed-retag.service.ts`: the cron-plus-boot sweep shape (`ticking`
  guard, `onApplicationBootstrap`, `@Cron(CronExpression.EVERY_MINUTE)`, a logged failure, never
  thrown). Copy it for `release()`.
- `MusicFilingService`'s `PENDING_FILING` guard
  (`status: 'READY', convertedAt: { not: null }, filedAt: null, discardedAt: null`): the release
  query and the clearing `updateMany` use it plus `fileStartedAt: null` and
  `filingHeldAt: { not: null }`. Export it rather than retyping it.
- `MusicConvertQueueService.enqueueFiling`: still the only producer of `music-file`. On failure,
  log the same "the next api boot retries it" line the other sites use. `backfill()` picks the row
  up again, since it is converted, unfiled and no longer marked.
- `music/spotify-album-tracks.ts` + `ModuleRef.get(TOKEN, { strict: false })` in
  `music/music-library.service.ts`: the pattern for reaching a `MusicModule` provider from
  `MusicAcquisitionModule` without an import cycle.
- `music-acquisition/music-download.projection.ts` `toMusicTrackDownload` and the view loader in
  `MusicAcquisitionService` (the `musicAlbum.findMany` select around the `toMusicDownload` call):
  extend these two selects. Add no second loader.

## Steps

1. Migration and schema: the two nullable columns, no backfill.
2. `filing-hold.ts`, a pure module:
   - `awaitsEnrichment(album)` is true when `source ∈ {ITUNES, SPOTIFY}`,
     `editionSource !== MUSICBRAINZ` and `enrichmentCheckedAt === null`.
   - `holdDeadline(album)` is `filingHoldSince + FILING_HOLD_MS`, or null.
   - `isHolding(album, now)` is `awaitsEnrichment(album)` and (`filingHoldSince === null` or
     `now < deadline`).
   - A null `filingHoldSince` counts as holding: the first held row starts the clock.
3. `MusicFilingHoldService.enqueueOrHold(rowId, albumId)` reads the album's four fields.
   - If `isHolding` is false, it calls `enqueueFiling` and returns.
   - If it is true, it stamps `filingHoldSince` with
     `updateMany({ where: { id, filingHoldSince: null }, data: { filingHoldSince: now } })` and
     sets the row's `filingHeldAt` with a guarded `updateMany` (`PENDING_FILING`,
     `fileStartedAt: null`).
   - It never queues a held row.
4. Route the four call sites through it: `converted()`, `retryFiling()`, `backfill()` and
   `enqueuePendingForAlbum()`. Each keeps its existing `hasOpenClean` check ahead of it. A held
   row needs no special case in the clean path: `enqueuePendingForAlbum` at the clean's end
   either queues it or keeps it held.
5. `release()`, cron every minute and boot:
   - Select the rows with `filingHeldAt: { not: null }` plus `PENDING_FILING` and
     `fileStartedAt: null`, with their album's hold fields. Group them by album.
   - Skip an album that `isHolding`, and one with an open clean (its `afterRun` re-enqueues).
   - For each remaining row, clear `filingHeldAt` with a guarded `updateMany`, then
     `enqueueFiling` if the clear counted 1.
   - When the album's deadline passed without enrichment, log once per album:
     `music filing hold of album <id> ended at its deadline without settled enrichment` (NFR-4).
   - A discarded or deleted row simply drops out of the query.
6. Enrichment queue (`music-enrichment.service.ts`):
   - Replace `private queue: Promise<unknown>` with two arrays of `{ albumId, run, resolve,
     reject }` (front, normal), a `running` album id and one drain loop.
   - `enrich(albumId, known)` and `adoptMusicBrainz(albumId)` push to the normal lane and return
     the entry's promise, so callers such as `MusicCatalogBackfillService.each` keep awaiting it.
   - An `enrich` for an album already queued returns the queued entry's promise instead of adding
     a second one.
   - `prioritize(albumId)`: if the album is running, do nothing. If it is queued in the normal
     lane, move it to the front lane. Otherwise load the album, and if `awaitsEnrichment` holds,
     push a fresh `run(albumId, [])` to the front lane. Never throw (log).
   - `reenrich` stays outside the queue, under its Redis claim, unchanged.
7. Token: add `enrichment-priority.ts` and provide it in `MusicModule` with `useExisting`.
   A small helper in `MusicAcquisitionService` resolves it lazily with `ModuleRef` and calls it
   in `try/catch`, logging. That helper is reused by the torrent and upload services, which
   already depend on `MusicAcquisitionService`. Call it after commit:
   - `acquire()`: when rows were created;
   - torrent `attach()`: for every album it created or joined a source for;
   - upload `start()`: when `opened.created`.
8. Edition switch: wherever `music-library.service.ts` writes a target's `album` fields to
   `musicAlbum` and the target carries `enrichmentCheckedAt: null`, write `filingHoldSince: null`
   in the same update. Do **not** add the key to `EditionSwitchAlbum`/`ALBUM_SHAPE`
   (`edition-switch-target.ts`). That JSON is persisted on clean runs, and old rows would fail
   its shape check.
9. Projection and field:
   - Select `filingHeldAt` on the rows, and `source`, `editionSource`, `enrichmentCheckedAt` and
     `filingHoldSince` on the album, in the view loader.
   - `toMusicTrackDownload` takes the album's hold fields and returns `filingHeldUntil =
     holdDeadline(album)` when `row.filingHeldAt !== null` and `isHolding(album, now)`, else null.
   - Expose the field on the entity.
   - Regenerate `schema.gql` by booting `api`.
10. Update `services/api/CLAUDE.md` with a short `157` section. Append to `docs/spec/history.md`
    under orchestration, not in this slice.

## Contract obligations

Expose exactly `MusicTrackDownload.filingHeldUntil: DateTime` (nullable), with the description in
`../spec.md`. It is non-null only while the row is held and its album still holds, and its value
is the album's deadline. No new error and no new error key. Every existing query and mutation that
returns a `Download` carries it through `toMusicDownload`, with no change to their shapes.

## Tests

Each of these is a silent failure: a mis-tagged or never-filed track raises no error anywhere.

- `src/music-acquisition/filing-hold.spec.ts` covers the pure rule:
  - `MUSICBRAINZ`, `DISCOGS` and an album with `editionSource: MUSICBRAINZ` never hold;
  - a settled album never holds;
  - a null `filingHoldSince` holds;
  - the deadline is exclusive at exactly 10 minutes;
  - an expired hold stays expired for a later call (REQ-6).
- `src/music-acquisition/music-filing-hold.service.spec.ts`:
  - `enqueueOrHold` marks the row and stamps the album once (two calls, one stamp), and never
    queues a held row;
  - `release` queues a row once when enrichment settles, and once when the deadline passes,
    with the log line;
  - two consecutive sweeps never queue a row twice, because the guarded clear counts 0 the
    second time;
  - an album with an open clean is skipped.
- `src/music-acquisition/music-conversion.service.spec.ts`, `music-filing.service.spec.ts`
  (`backfill`, `enqueuePendingForAlbum`) and the `retryFiling` case in the acquisition spec each
  gain one fault-injection case: an unsettled `ITUNES` album marks the row held instead of
  calling `enqueueFiling`. Removing the gate call must fail it.
- `src/music/music-enrichment.service.spec.ts`:
  - a `prioritize`d album runs before earlier normal-lane albums;
  - prioritizing a running album does not run it twice;
  - an `enrich` for an already-queued album does not add a second run;
  - `prioritize` of a settled album adds nothing.
- `src/music-acquisition/music-download.projection.spec.ts`: `filingHeldUntil` is the deadline for
  a held row of a holding album, and null for an unheld row of the same album and for a held row
  whose album settled.
- The edition-switch test in `src/music/` gains one assertion: an accepted switch to an Apple or
  Spotify edition clears `filingHoldSince`.

Not owed: the token wiring in the module (exercised by the manual pass; a missing provider is a
logged no-op by design) and the migration (two nullable columns).

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

All three are green, and `src/schema.gql` shows `filingHeldUntil: DateTime` on
`MusicTrackDownload` and no other diff.
