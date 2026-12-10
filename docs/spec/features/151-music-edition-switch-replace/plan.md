---
title: Music Edition Switch Replaces the Album — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Edition Switch Replaces the Album (`plan.md`)

## Approach

An accepted edition switch becomes a `146` clean with one more "after" action. `146` already has
"clean, then remove" (`removeAfter`), and `147` already has a clean that covers adopted files. This
feature adds "clean, then switch" beside them, and reuses both.

- **Read first, then act (REQ-4).** `MusicLibraryService.setEdition` and its two private paths
  (`setAppleEdition`, `setSpotifyEdition`) read the target tracklist and then call `switchEdition`
  in the same step. They are split in two. First, one resolver per path returns a **switch target**
  without writing anything: the `CatalogTrack[]` and the album fields to write. It also returns
  `null` when the choice is the current edition (`148` REQ-5). Second, one apply writes it. Every
  catalog error and every `edition_*` refusal therefore fires before anything is cancelled.
- **The gate is `147`'s.** After the target is read, `MusicReplaceService.counts` decides whether a
  warning is owed (`files > 0 || inFlight`). The check is the same as `MusicReplaceService.assertAccepted`,
  with the existing `error.music.album_replace_required` `{ files, inFlight }`. Retag and clean
  refusals keep the order they have today (`assertNotRetagging`, `assertNotCleaning`).
- **Three outcomes once accepted:**
  1. *No file and nothing in flight:* switch at once, exactly as today, with no clean run.
  2. *Work in flight, no file:* unwind (`unwindForAlbums`), then switch at once. No clean run, as
     `147`'s `createCleanRun` returns `null` when nothing is filed.
  3. *At least one file:* unwind, then create a clean run in one transaction under `lockAlbum`,
     covering every track with a `filePath`, adopted ones included and marked `allowAdopted`. The run
     carries `switchAfter: true` and the target, stored as JSON on the run. Its items are enqueued
     as `147` does. The mutation returns the album still on its old edition.
- **The switch runs from `afterRun`.** `MusicCleanService.afterRun` already handles `removeAfter`
  and already depends on `MusicLibraryService`. It gains one branch: when `switchAfter` is set and
  `failed === 0`, it calls a new public `MusicLibraryService.applyPendingSwitch(cleanId)`. That
  method claims the target with a guarded `updateMany` (`switched: false`, target not null → set
  `switched: true`, target `null`), then runs the existing `switchEdition` write under
  `lockEdition`. The claim makes it exactly-once (NFR-2). An `edition_locked` (NFR-3) is caught: the
  claim is rolled back to `switched: false`, the target is cleared, and the outcome is logged. With
  `failed > 0`, the target is cleared and nothing is switched (REQ-3). The switch runs **before**
  `afterRun`'s `enqueuePendingForAlbum`, so no filing of an old track is enqueued against rows that
  are about to be replaced.
- **Crash recovery.** `complete()` flips a run to `COMPLETED` only once, so an `api` death between
  `complete` and the switch would leave the target pending forever. `MusicCleanService.reconcileOrphans`,
  which already runs at worker boot (`process-jobs.service.ts`), also applies every `COMPLETED` run
  whose `switchAfter` is set, whose `switched` is false and whose target is not null. With
  `failed > 0` it clears the target instead.
- **`createCleanRun` gets a mode, not a second writer.** Today "includes adopted" is inferred from
  `replaceSourceId !== null`. It becomes explicit. The switch passes `includeAdopted: true`,
  `replaceSourceId: null`, `switchAfter: true` and the target. `146`'s `start` passes
  `includeAdopted: false`. `settle`'s `spare` logic stays keyed on `replaceSourceId`, which is right
  for a switch: no new source exists, and every row of the old edition was already unwound.
- **`web` reuses `147`'s warning.** `EditionModal` gets `libraryFileCount`, `acquisitionInFlight`
  and `otherOwners`, and renders `AlbumReplaceWarning` when either count calls for it, or when the
  call answers `album_replace_required`. Accepting repeats the call with `force: true`.
  `AlbumCleanStatus` gets the `switchAfter`/`switched` pair, modelled line for line on its
  `removeAfter`/`removed` handling, polling included.

**Alternative rejected:** running the switch's deletes inside `MusicLibraryService` without a clean
run. That would be a second deleter beside `music-clean.job.ts`, which is what NFR-1 and the
Article XII Check forbid. The other way round was also rejected: having `music-clean/` own the
whole switch would need `MusicLibraryService` to import `music-clean/`, which already imports it.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[orch]` | Ratify the Article XII amendment in `spec.md` § Constitution Amendment through `/constitution` (v1.15.0). Without it, step 1 deletes adopted files the constitution forbids. |
| 1 | `api` | Owns the migration, the `force` argument and the two `MusicAlbumClean` fields `web` reads. |
| 2 | `web` | Consumes `force`, `switchAfter`, `switched`. Cannot be tested live before step 1. |
| 3 | `[docs]` | `docs/spec/graphql-contract.md` gains the `force` argument and the two fields; root `CLAUDE.md` pipeline table gains `151` in "Register title in DB". |

Steps 1 and 2 may run **in parallel** once this plan is approved: the contract delta in `spec.md` is
complete, and `web` handles every key it lists. Step 3 runs after both.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Implemented`.

- **`force` defaults to `false`, and with no file and nothing in flight it is irrelevant.** An
  implementer will want to make `web` always send `force: true` after the warning was shown "just in
  case". It must send it only after the user accepted the warning, the one producer `087` allows.
- **The mutation returns the album on its *old* edition when a clean starts.** It is tempting to
  return the new tracklist "optimistically". Doing so would show tracks that do not exist yet, and
  break REQ-3 when the clean fails.
- **`switched` stays false when the switch was abandoned.** No third "abandoned" state or reason
  field is added. `web` tells pending from abandoned the way it already does for `removed`: by
  polling for a bounded time after `COMPLETED`, then showing the failure (`failures` non-empty) or
  `edition_locked`'s message (empty).
- **The stored target is not exposed over GraphQL.** It is an `api`-internal snapshot.

## Migrations

1. `<timestamp>_music_clean_switch_after`: `music_album_cleans` gains `switchAfter BOOLEAN NOT NULL
   DEFAULT false`, `switched BOOLEAN NOT NULL DEFAULT false` and `switchTarget JSON NULL`.

Existing rows get `false`/`false`/`NULL`. That is their true state: no earlier clean was a switch.
No backfill.

Reversibility: dropping the three columns is safe once no run has `switchTarget` non-null. A
rollback with a switch pending loses that switch. The album stays on its old edition with its files
already deleted, which is REQ-3's failure state, so nothing is corrupted.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Target applied twice (boot pass and `afterRun` race, or a retried `finished`) | Silent: tracks deleted and recreated twice, `MusicTrack` ids change under a running acquisition | Guarded claim (`updateMany` on `switched: false` and target not null), test on two concurrent calls |
| Target never applied after an `api` crash between `complete` and the switch | Silent: the clean shows "finished", the album sits on its old edition with every track `MISSING` | Boot pass in `reconcileOrphans`, test it; AC-9 live |
| Unwind done, then the clean-run transaction refuses (a clean or retag started in between) | The user's downloads are cancelled with no switch and no clean | Same window `147`'s `replace` accepts. The refusal is a visible error, and nothing in the library was touched. Re-assert inside the transaction, as `147` does |
| The `allowAdopted` widening reaches `146`'s own clean | Silent library loss: `cleanMusicAlbum` deletes adopted files | `includeAdopted` explicit in `createCleanRun`, and a test that `start` never creates an `allowAdopted` item (NFR-4, Article XII Check) |
| Enrichment (`148`) writes to tracks during the apply | Its writes target deleted track ids and are lost, no error | `setEdition` already refuses while enrichment is claimed. The Apple/Spotify paths start enrichment **after** the apply, as today, carried in the target (`enrichAfter`). Accepted residual: a `reenrichMusicAlbum` pressed while the clean runs |
| `web` reads a `COMPLETED` run with the switch not yet applied as "abandoned" | The user sees `edition_locked` for a switch that lands a second later | Bounded polling after `COMPLETED`, copied from `removeAfter`'s `REMOVAL_POLLS` |
| Stored target is stale by the time the clean finishes | The album gets the tracklist as read at accept time, not now | That is REQ-4's rule ("no second catalog call"), not a bug |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/npm web run lint
bin/cli web npx --no tsc --noEmit
bin/comments api
bin/comments web
```

Manual pass on the dev stack, with an album whose artist is not followed by anyone else. The dev
stack shares the production library (see memory), so use a throwaway album:

1. AC-4 / AC-10: on an album with nothing acquired, switch edition: no warning. Re-open and choose
   the selected edition: nothing changes.
2. AC-3: start a YouTube download, open the edition dialog: the warning shows 0 files and the
   in-flight line. Accept: the download disappears from `/downloads` and the tracklist changes.
3. AC-1 / AC-2: with tracks filed (and one adopted by copying a file into the album folder under a
   matching prefix before acquiring), switch and accept. `AlbumCleanStatus` shows the pending
   switch, the files disappear from disk, the folder stays, and the new tracklist reads `MISSING`.
   Download again: `bin/mysql -e 'select fileAdopted from music_tracks where albumId=<id>'` shows
   only `0`.
4. AC-5: replace one filed track with a symlink and switch: the old edition stays, the failure line
   reads `El archivo no está donde Perceptor lo dejó; no se borró.`
5. AC-6: point the target at a release with MusicBrainz blocked (or use a mocked 503 in the test
   suite). The error shows in the modal, and every file is still on disk.
6. AC-7: start "Actualizar etiquetas" and switch at once: `Ya se están actualizando las etiquetas de
   este álbum.`
7. AC-8 / AC-9: `bin/cli redis redis-cli` and pause the `music-convert` queue, then accept a switch.
   Restart `api`, resume the queue, and confirm the tracklist changes once and `switched` is true.
