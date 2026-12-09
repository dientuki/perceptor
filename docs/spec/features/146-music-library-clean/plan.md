---
title: Music Library Clean — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Music Library Clean (`plan.md`)

## Approach

The clean is `144`'s retag with a different write: a run per album, one item per covered track,
claimed, started and finished by the `worker` on the existing `music-convert` queue. Almost every
piece is reused rather than rebuilt.

- **Run/item lifecycle.** `services/api/src/music-acquisition/music-retag.service.ts` is the model:
  `start` (ownership, `lockAlbum`, busy checks, items for filed non-adopted tracks only, zero-item
  short-circuit), `claim`, `started`, guarded `settle` (`updateMany` on `outcome: null`), `complete`,
  `afterRun`, `reconcileOrphans`. The clean copies the pattern into its own service and tables. It
  does not generalise the retag service into a shared "album job" abstraction: the two runs settle
  different things (tags vs. track rows) and the shared part is about forty lines. A shared base
  would be a second refactor of a feature that shipped today (Article X weighs both ways; the copy
  is the smaller change).
- **Mutual exclusion** with acquisition and retag. `MusicAcquisitionService.assertNotRetagging` is
  called after `lockAlbum` in every acquisition entry point and in the edition switch. A sibling
  `assertNotCleaning(tx, albumId)` goes in exactly the same places, plus `MusicRetagService.start`.
  The clean's own `start` calls `assertNotRetagging` and repeats the retag's busy check
  (`ACTIVE_ROW_WHERE` count plus `BUSY_TRACK` statuses). Stop, Play, Discard, Delete and the torrent
  ticks are not guarded, exactly as for the retag.
- **What "cleaned" means in rows.** A track's status is derived (`pipeline-status/music-status.ts`
  `deriveMusicTrackStatus`), and a filed `MusicTrackDownload` row (`READY`/`SCANNED`, `filedAt` set,
  not discarded) derives to `COMPLETED` even with `filePath` null. A discarded row that still holds
  a `relativePath` derives to `DOWNLOADED`. To land on `MISSING` (REQ-5), `api` does three things
  in one transaction when an item settles `DELETED`/`MISSING`:
  - clears `MusicTrack.filePath` and sets `fileAdopted: false`;
  - discards every live download row of the track (`discardedAt`);
  - nulls their file facts (`relativePath`, `audioContainer`, `audioCodec`, `audioBitrateKbps`,
    `conversion`, cue frames), the same field set `music-superseded-files.ts` already nulls.

  It then calls `TitleStatusService.recomputeMusicTrack`. YouTube candidates, `youtubeVideoId` and
  `youtubeChosenByUser` are untouched. The derivation itself does not change.
- **The deletion.** A new `music-clean` job in the `worker` is the only code that removes a path
  under the destinations root (Article XII exception 5, `docs/constitution.md` v1.13.0). `api`
  sends `outputRoot`, the track's `filePath` and the album's `MusicAlbum.libraryFolder`, all
  relative to the root, as `musicRetagItem` already does. The `worker` resolves real paths before
  trusting them (see Risks) and `unlink`s one file.
- **Media server notify** reuses `MusicFilingService.notifyAlbum` from the retag's `afterRun`, and
  `dropCoverIfIdle` the same way.
- **Remove-after (REQ-11)** is a flag on the run. When the run completes with `failed: 0`, `api`
  calls `MusicLibraryService.removeAlbum(albumId, requestedById)` unchanged, so `067`/`125`'s
  removal rules (other owners, followed artist, `markRemovedForCaller`) apply without a copy.
  Module direction decides where the clean service lives: `MusicModule` imports
  `MusicAcquisitionModule`, so a service inside `music-acquisition/` cannot inject
  `MusicLibraryService`. The clean therefore lives in a new `src/music-clean/` module that imports
  both. The acquisition-side guard (`assertNotCleaning`) is only a `prisma` count and stays in
  `MusicAcquisitionService`, as `isRetagging` does.

Rejected alternative: deleting in `api`. `api` mounts the destinations root read-only
(`docker-compose.yaml`), and Article XII's check says `services/api/src` holds no removal under it.
Moving the delete there would mean a writable mount and a second constitutional site.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | Article XII exception 5 is already in `docs/constitution.md` (v1.13.0, 2026-12-08). Add the `146` section to `docs/spec/graphql-contract.md` from `spec.md`'s delta before any slice starts. |
| 1 | `api` | Owns the migration, both guards, every operation and the job enqueue. The `worker`'s queries do not exist until it ships. |
| 2a | `worker` | Consumes `musicCleanItem`/`Started`/`Finished` and the `music-clean` job. |
| 2b | `web` | Consumes `cleanMusicAlbum`, `MusicAlbum.lastClean`/`cleanableTrackCount`. |
| 3 | `[docs]` | Root `CLAUDE.md` pipeline rows ("Register", "Transcode", "Notify media server"), `services/api/CLAUDE.md`, `services/worker/CLAUDE.md` job table. |
| 4 | `[verify]` | Manual pass, AC-1…AC-13, on a throwaway `path_music`. |

2a and 2b run in parallel once step 1's schema is generated; neither reads the other. The `worker`
can be written and unit-tested against the frozen contract before step 1 lands, but not run.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`removeMusicAlbum` is unchanged.** The spec's REQ-11 reads like a `deleteFiles` argument on
  it. The frozen contract instead puts `removeAfter` on `cleanMusicAlbum`, because the removal is
  asynchronous and conditional, and `TitleRemoval` cannot report "pending".
- **`failed` counts `REFUSED` + `FAILED`.** `REFUSED` is a separate outcome for the item and its
  `reasonKey`, not a separate counter.
- **`MISSING` is success.** A file already gone counts towards cleaning (REQ-6) and does not block
  `removeAfter`. Do not fold it into `failed`.
- **`total` counts adopted tracks** and `skippedAdopted` is part of `processed` from the start,
  exactly as in `144`.
- **The `worker` never sends `clean_interrupted`.** It is `api`'s, from orphan reconciliation.
- **No cancel message.** Removing the album only makes the next `musicCleanItem` answer
  `download_gone`. An `unlink` in progress is never aborted.
- **`clean_running` is the one key** for acquisition entry points, the edition switch and the
  retag during a clean. Do not reuse `retag_running` there, and do not invent an
  `album_cleaning` key.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief every
service listed in `services:` (Article VIII).

## Migrations

1. `<timestamp>_music_album_clean` (`api`):
   - create enums `MusicAlbumCleanStatus` (`QUEUED`, `RUNNING`, `COMPLETED`) and
     `MusicCleanOutcome` (`DELETED`, `MISSING`, `REFUSED`, `FAILED`);
   - create `music_album_cleans`: `albumId` FK cascade, `status`, `total`, `processed`, `deleted`,
     `skippedAdopted`, `missing`, `failed`, `removeAfter`, `removed`, `requestedById`, `startedAt`,
     `finishedAt`, index on `albumId`;
   - create `music_album_clean_items`: `cleanId` FK cascade, `trackId` FK cascade, `relativePath`
     snapshot `VARCHAR(1000)`, `outcome`, `reasonKey`, `startedAt`, `orphanCount`, indexes on
     `cleanId` and `trackId`.
2. Backfill: none. No existing row gains a column.

Reversibility: dropping the two tables loses clean history only. Files already deleted stay
deleted, which is what the user confirmed.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A cleaned track still reads `COMPLETED` | Silent: the file is gone, the page says it is in the library, nothing to acquire | The settle discards the live download rows and nulls their file facts in the same transaction as `filePath` (Approach). `music-clean.service.spec.ts` asserts `deriveMusicTrackStatus` → `MISSING` on a track that was filed through a real download row, not only on a bare `filePath`. |
| A cleaned track reads `DOWNLOADED` | Silent: the "superseded file" branch sees a discarded row that still holds a `relativePath` | Same settle nulls `relativePath`; same test. |
| A symbolic link escapes the album folder | A file outside the library, or another album's file, is deleted | `isInsideRoot` is lexical. The `worker` `realpath`s the album folder and the file's parent directory, requires the parent to lie inside the real album folder, which itself must lie inside the real `outputRoot`, and `lstat`s the final component, which must be a regular file and not a link. Tests cover `..`, a linked file, a linked parent directory and a sibling album (NFR-4, AC-5). |
| An adopted file is deleted | The user's own file is lost | Items are never created for `fileAdopted: true` (`start`); `claim` re-reads the track and settles `REFUSED` if it became adopted since. Test in both slices. Known accepted gap, carried over from `144` REQ-8: an adoption at filing time before `144` was backfilled by rule, not observed. |
| The track changed between `start` and the delete | A newer filing's file is deleted, or a stale path is | `claim` compares the track's current `filePath` with the item's snapshot. If they differ it settles `REFUSED`/`clean_refused`, and the `worker` deletes nothing. A filing cannot run meanwhile because acquisition is refused (`clean_running`). |
| A worker crash between `unlink` and the report | The track reads `COMPLETED` with no file (NFR-2) | `reconcileOrphans` requeues the started item once. The re-run finds the file gone and reports `MISSING`, which settles the track. A second orphaning settles `FAILED`/`clean_interrupted` and leaves the track as it is (its file may or may not exist; the outcome list says so). |
| Removal after a partial clean | The album disappears with files left behind and no row pointing at them | `removeAfter` runs only when `failed` is 0, inside `afterRun`, after the counters are final. Test in `music-clean.service.spec.ts`. |
| The run stays `RUNNING` forever | The button stays disabled with no error | Orphan rule wired into `ProcessJobsService.reconcileOrphanedEncodes` beside `musicRetag.reconcileOrphans()`. The run completes when no item has a null outcome. |
| An emptied folder is re-pinned | The next filing goes to a stale folder | Not a risk: `MusicAlbum.libraryFolder` stays, the folder stays (REQ-3), and a re-filing lands in the same place. Nothing to do. |

## Verification

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/cli api npx prisma migrate status
bin/cli worker npx tsc --noEmit
bin/npm worker run test
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments
grep -rn "unlink\|rm(\|rmSync\|rmdir" services/worker/src/jobs/music-clean.job.ts
grep -rn "musicAlbumCleanItem.create" services/api/src --include=*.ts | grep -v spec
```

Manual pass. Dev shares the production library at `/mnt/perceptor`, so point `path_music` at a
throwaway folder first.

1. File an album of 4 tracks through YouTube; hand-copy a second album's folder and acquire it so
   it is adopted.
2. AC-1/AC-2: "Limpiar" the first album; `ls` the folder (empty, still present); acquire again and
   `bin/cli api` logs show no `adopted` line for it.
3. AC-3: file it again, clean 2 chosen tracks from the track list.
4. AC-4: clean the adopted album (files unchanged, `sha256sum` before/after); clean one adopted track
   alone and see `clean_nothing`.
5. AC-5: replace a filed track with `ln -s /etc/hostname <file>` and clean; both the link and
   `/etc/hostname` survive.
6. AC-6/AC-12: start a YouTube download and press "Limpiar"; during a clean, add a magnet and press
   "Actualizar etiquetas".
7. AC-7: `rm` one filed file by hand, clean.
8. AC-8: one `notifying the media server` line in `api` logs.
9. AC-9/AC-11: Remove with the checkbox checked on a clean album, and on one with a symbolic link.
10. AC-10: `docker compose kill worker` mid-clean of a 20-track album, restart, check every track
    against `ls`.
11. AC-13: a second user owns the album; the confirmation names them; their page shows `MISSING`.
