---
title: Music Edition Switch Replaces the Album — api slice
service: api
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Edition Switch Replaces the Album — `api` (`api/plan.md`)

## Scope

`api` turns an accepted `setMusicAlbumEdition` into a `146` clean whose completion switches the
edition. It owns:

- the `force` argument;
- the read-before-write split of the three edition paths;
- the clean run's `switchAfter`/`switched`/`switchTarget`;
- the apply step and its crash recovery;
- the migration.

`worker` is unchanged: a switch's items are ordinary `music-clean` items, and `claim` already
honours `allowAdopted`. `web` owns the dialog and the status panel.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MusicAlbumClean.switchAfter`, `switched`, `switchTarget Json?` |
| `prisma/migrations/<ts>_music_clean_switch_after/` | New | the three columns |
| `src/music-acquisition/clean-run.ts` | Modified | `CleanRunInput` gains `includeAdopted`, `switchAfter`, `switchTarget`; `replace` no longer infers adopted coverage |
| `src/music-acquisition/music-replace.service.ts` | Modified | passes `includeAdopted: true` explicitly |
| `src/music-acquisition/music-acquisition.module.ts` | Modified | exports `MusicReplaceService` and `MusicConvertQueueService` if not already reachable from `music/` |
| `src/music/music-library.service.ts` | Modified | `setEdition(…, force)`; target resolvers; `applyPendingSwitch` |
| `src/music/edition-switch-target.ts` | New | the target type and its JSON (de)serialization, validated on read |
| `src/music/music.resolver.ts` | Modified | `force: Boolean = false` on `setMusicAlbumEdition`; description per `spec.md` |
| `src/music-clean/music-clean.service.ts` | Modified | `start` passes `includeAdopted: false`; `afterRun` switch branch; `reconcileOrphans` recovery; `view` maps the two fields |
| `src/music-clean/entities/music-album-clean.entity.ts` | Modified | `switchAfter`, `switched` fields with the spec's descriptions |
| `src/schema.gql` | Regenerated | never hand-edited (Article IV) |

## Existing code to reuse

- `src/music-acquisition/music-replace.service.ts` — `counts(albumId)` gives `{ files, inFlight }`.
  Reuse it for REQ-2. Do not write a second count. Its `assertAccepted` is the shape the switch
  gate follows. It also shows the order to copy: assert, unwind, transaction (lock, re-assert,
  `createCleanRun`), enqueue items, recompute status.
- `src/music-acquisition/clean-run.ts` — `createCleanRun`, the one writer of runs and items. It
  returns `null` when a replace-mode run has nothing filed, which gives outcome 2 of the plan's
  Approach (in flight, no file) for free.
- `MusicAcquisitionService.unwindForAlbums`, `lockAlbum`, `lockEdition`, `assertNotRetagging`,
  `assertNotCleaning` — all already used by `switchEdition`.
- `MusicConvertQueueService.enqueueClean` — enqueue each item. On `false`, log the same warning
  `147` logs (the next worker boot retries).
- `MusicCleanService.afterRun` / `removeAfter` — the model for `switchAfter`: guarded flag write,
  logged failure, nothing thrown.
- `src/music/rows.ts` `trackData` — the existing `CatalogTrack` → row mapping. `switchEdition`
  keeps using it, fed the deserialized target.
- `TitleStatusService.recomputeMusicAlbum` — after the apply, as `147` does after a replace.

## Steps

1. **Migration.** Add the three columns (`switchAfter`/`switched` default `false`, `switchTarget`
   nullable JSON). Run `bin/cli api npx prisma migrate dev --name music_clean_switch_after`.
2. **`clean-run.ts`.** Add `includeAdopted: boolean`, `switchAfter: boolean`, and
   `switchTarget: Prisma.InputJsonValue | null` to `CleanRunInput`. Coverage of adopted files and
   `allowAdopted` follow `includeAdopted`. The `null`-on-empty branch follows `includeAdopted`. The
   `clean_nothing` throw stays for `146` (`includeAdopted: false`). Update the two callers:
   `MusicCleanService.start` passes `false, false, null`, and `MusicReplaceService.replace` passes
   `true, false, null`.
3. **`edition-switch-target.ts`.** Define `EditionSwitchTarget = { tracks: CatalogTrack[]; album:
   {…the scalar fields each path writes today…}; enrichAfter: boolean }`. Add a `parse` that returns
   `null` on any shape mismatch, so a corrupt row is abandoned, never applied half-read. Only JSON-safe
   values are stored: strings, numbers, `null`, and the `enrichedFrom` array. `enrichmentCheckedAt:
   null` stays `null`.
4. **Split the three paths in `music-library.service.ts`.** `setAppleEdition`/`setSpotifyEdition`
   and the MusicBrainz branch of `setEdition` each become `resolve…Target(album, ref)`, returning
   `EditionSwitchTarget | null` (`null` = current edition, `148` REQ-5). They keep every existing
   refusal and catalog error. They also stop calling `switchEdition` and `enrichment.enrich`
   themselves; `enrichAfter` is `true` for the Apple and Spotify paths.
5. **`setEdition(albumId, reference, userId, force)`.** Keep the enrichment-claim check and
   `assertEditable`. Resolve the target, and return the album unchanged on `null`. Then:
   - Call `assertNotRetagging`, `assertNotCleaning`, then `counts`. With `files > 0 || inFlight` and
     no `force`, throw `album_replace_required` `{ files, inFlight: 0|1 }`.
   - Run `unwindForAlbums([albumId])`.
   - In one transaction: `lockAlbum`, re-assert both, `createCleanRun({ includeAdopted: true,
     switchAfter: true, switchTarget, replaceSourceId: null, removeAfter: false, trackIds: null })`.
   - If it returned a run: enqueue its items, recompute album status, return the album (old edition).
   - If it returned `null`: call the existing apply directly (`switchEdition` with the target, then
     `enrichAfter`), as today.
6. **`applyPendingSwitch(cleanId)`** (public, called from `music-clean/`). In a transaction, claim
   with `updateMany({ where: { id, switchAfter: true, switched: false, switchTarget: { not:
   Prisma.DbNull } }, data: { switched: true, switchTarget: Prisma.DbNull } })`. On count 0, return.
   Parse the target read in the same transaction. Run the existing `switchEdition` body (keep its
   `lockEdition`). On `edition_locked`, or a parse failure, write `switched: false` and log `album
   <id>: edition switch abandoned (<reason>)`. Never rethrow. After the commit, start enrichment when
   `enrichAfter` is set, and recompute album status. The apply ignores `music_enabled`: it finishes
   work the user already accepted.
7. **`switchEdition` refactor.** Drop the leading asserts and unwind from it, since `setEdition` now
   does them before the run. Keep the transaction body (`lockEdition`, delete/create tracks, album
   update with `tracksSyncedAt`, `torrentFallbackAt: null`, `disambiguationBackfilledAt`).
8. **`MusicCleanService.afterRun`.** Select `switchAfter`. Before `enqueuePendingForAlbum`: with
   `switchAfter` and `failed === 0`, call `library.applyPendingSwitch(cleanId)`. With `switchAfter`
   and `failed > 0`, clear `switchTarget` (guarded on `switched: false`) and log. Keep the rest of
   `afterRun` as it is.
9. **Recovery in `reconcileOrphans`.** After its existing loop, find `COMPLETED` runs with
   `switchAfter: true`, `switched: false` and `switchTarget` not null, then apply or clear each by
   the rule in step 8. Also call this recovery once at `api` boot, non-blocking, beside the other
   music boot passes, so an `api`-only restart (AC-9) does not wait for a worker boot.
10. **Entity and `view`.** Add `switchAfter` and `switched` to `MusicAlbumClean` with the spec's
    descriptions, and map them in `view`.
11. **Resolver.** Add `@Args('force', { type: () => Boolean, nullable: true, defaultValue: false })`,
    forwarded as `force ?? false`. Use the description from `spec.md`.
12. Regenerate `schema.gql` by booting `api`, and check the diff is exactly the spec's delta.

## Contract obligations

Expose exactly `spec.md`'s delta:

- `setMusicAlbumEdition(albumId, editionMbid, editionSourceId, force: Boolean = false): MusicAlbum!`.
- `MusicAlbumClean.switchAfter: Boolean!` and `switched: Boolean!`.

Every error in the spec's table already exists; no new key, and no new message in
`i18n/messages.en.ts`. `album_replace_required` carries `{ files, inFlight }` with `inFlight` as
`0|1`, as `147` sends it. The order of refusals is: not owned → music disabled → enrichment →
catalog/edition errors → retag → clean → replace required. A catalog failure therefore never yields
`album_replace_required` first.

## Tests

Owed under Article IX, since each of these fails with no error anywhere:

- `src/music/music-library.service.spec.ts` (extend):
  - without `force` on an album with files, the call throws `album_replace_required` and
    `unwindForAlbums`, `createCleanRun` and the track delete are never called (NFR-4);
  - a catalog failure on each of the three paths deletes and unwinds nothing (REQ-4, AC-6);
  - the current edition returns before any count or unwind (AC-10);
  - in flight with no file: it unwinds and switches at once, with no run.
- `src/music/music-library.service.spec.ts` (extend, `applyPendingSwitch`): two concurrent calls
  replace the tracklist once; `edition_locked` leaves the old tracks and `switched: false`; a
  malformed target is abandoned without touching tracks.
- `src/music-clean/music-clean.service.spec.ts` (extend):
  - `afterRun` switches only with `failed === 0`;
  - a `REFUSED` item clears the target and keeps the old edition (REQ-3, AC-5);
  - the switch runs before `enqueuePendingForAlbum`;
  - `reconcileOrphans` applies a `COMPLETED` run with a pending target exactly once (NFR-2, AC-9).
- `src/music-acquisition/clean-run.spec.ts` (new or extend): `includeAdopted: false` never creates
  an `allowAdopted` item; `true` covers and marks adopted tracks (NFR-4, Article XII Check).

Not owed: the entity and resolver plumbing, which typecheck and the schema diff cover.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
bin/cli api npx prisma migrate status
```

All green. `schema.gql`'s diff is the spec's delta and nothing else.
