---
title: Music Library Clean — Tasks
last_updated: 2026-12-09
status: In Progress
---

# TASKS: Music Library Clean (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

No `[music]` or `[infra]` task: the delete runs in `worker` on the existing `music-convert` queue,
and no compose, mount or image changes. Article XII exception 5 is already in
`docs/constitution.md` (v1.13.0).

The `api` tasks T003–T006 all touch `src/music-clean/` or the guard sites and are chained. T007
(the `worker`'s path check) is pure and reads no `api` output, so it runs beside them. The `web`
tasks share `messages/{en,es}.json` and are chained so two agents never edit the catalogs at once.

## Tasks

### Group 0 — contract docs

- [x] **T001** `[docs]` Append a `## 146 — Music library clean` section to
      `docs/spec/graphql-contract.md`. It holds:
      - the SDL from `spec.md` § GraphQL Contract Delta, including `MusicTrack.cleanable`
        (amendment 0.1.1);
      - the error table with the seven new `error.music.clean_*` keys and the reused
        `retag_running`;
      - the cross-service rules from `plan.md` § Contract Freeze: `removeMusicAlbum` is unchanged;
        `failed` counts `REFUSED` + `FAILED`; `MISSING` is success; the `worker` never sends
        `clean_interrupted`; no cancel message;
      - the job payload `{ cleanItemId: number }` named `music-clean` on `music-convert`.

      *Done when:* `grep -n "146" docs/spec/graphql-contract.md` shows the section, and its SDL
      matches `spec.md` line for line.

### Group 1 — `api`: schema, guards, the clean run

- [x] **T002** `[api]` Add `MusicAlbumClean`, `MusicAlbumCleanItem` and the enums
      `MusicAlbumCleanStatus`, `MusicCleanOutcome` to `prisma/schema.prisma`, with back-relations on
      `MusicAlbum` and `MusicTrack`. Create the migration
      `bin/cli api npx prisma migrate dev --name music_album_clean`, following `plan.md`
      § Migrations. → T001

      *Done when:* `bin/cli api npx prisma migrate status` reports the database up to date, the
      migration SQL creates exactly two tables with the listed columns and indexes, and
      `bin/cli api npx tsc --noEmit` reports 0 errors.
- [x] **T003** `[api]` Add `assertNotCleaning(tx, albumId)` / `isCleaning` to
      `MusicAcquisitionService` (→ `clean_running`). Call it beside every `assertNotRetagging`:
      - 11 sites in `music-acquisition.service.ts`;
      - 2 in `music-fallback.service.ts`;
      - 2 in `music-torrent.service.ts`;
      - 1 in `music-library.service.ts` (edition switch);
      - `MusicRetagService.start`.

      Do not add it to Stop, Play, Discard, Delete or the tick paths. Add the
      `MUSIC_CLEAN_RUNNING` key and its English message. Tests:
      - in `music-acquisition.service.spec.ts`, an acquisition entry point and the edition switch
        refuse with `clean_running`, and Stop does not;
      - in `music-retag.service.spec.ts`, a retag during a clean refuses with `clean_running`.

      → T002

      *Done when:* `bin/npm api test -- music` is green, and
      `grep -c "assertNotCleaning" services/api/src/music-acquisition/music-acquisition.service.ts`
      equals the `assertNotRetagging` count there.
- [x] **T004** `[api]` Create `src/music-clean/`: module, entities, resolver, and
      `MusicCleanService.start`, `latest` and `cleanableCount`, following `api/plan.md` steps 3, 9
      and 10.
      - Expose `cleanMusicAlbum` (user only), `MusicAlbum.lastClean`,
        `MusicAlbum.cleanableTrackCount` and `MusicTrack.cleanable`. `cleanable` is mapped in
        `src/music/rows.ts`, not queried per track.
      - Add `MUSIC_CLEAN_JOB` and `MusicCleanJob` to `src/queue/types.ts`, and enqueue on the
        `music-convert` queue with job id `music-clean-<itemId>`.
      - Add the remaining error keys and register the module in `app.module.ts`.
      - Tests in `music-clean.service.spec.ts`: not owner → `not_available`; a foreign track id →
        `clean_track_invalid`; all adopted or all missing → `clean_nothing`; an open clean →
        `clean_running`; an open retag → `retag_running`; an active download row → `clean_busy`.
        No item is ever created for an adopted track, and `total`/`skippedAdopted` count adopted
        tracks.

      → T003

      *Done when:* `bin/npm api test -- music-clean` is green, and the regenerated `src/schema.gql`
      diff shows `cleanMusicAlbum`, `MusicAlbumClean`, `MusicAlbumCleanFailure`, both enums,
      `lastClean`, `cleanableTrackCount` and `cleanable`, matching `spec.md`.
- [x] **T005** `[api]` Implement the item lifecycle, following `api/plan.md` steps 4–6:
      - the `claim`, `started` and `finished` service methods;
      - the service-only `musicCleanItem`, `musicCleanItemStarted` and `musicCleanItemFinished`,
        which reject a user principal.

      On `DELETED`/`MISSING`, the settle does the following in one transaction, then calls
      `recomputeMusicTrack`:
      - clears `filePath` and sets `fileAdopted: false`, guarded on the item's snapshot;
      - discards every live download row of the track and nulls the same file-fact field set as
        `music-superseded-files.ts`, through a shared constant if one is extracted.

      Tests:
      - a track filed through a real `READY`/`SCANNED` download row with `filedAt` set derives to
        `MISSING` after the settle, not `COMPLETED` or `DOWNLOADED`;
      - YouTube candidates and `youtubeVideoId` are unchanged;
      - `claim` with a changed `filePath`, a newly adopted track or a null `libraryFolder` settles
        `REFUSED`/`clean_refused` and answers `download_gone`;
      - `claim` with a null `filePath` settles `MISSING`;
      - a duplicate `finished` changes nothing.

      → T004

      *Done when:* `bin/npm api test -- music-clean` is green, and removing the download-row discard
      from the settle makes the `MISSING` derivation test fail (checked, and stated in the report).
- [x] **T006** `[api]` Implement `afterRun` and `reconcileOrphans`, following `api/plan.md` steps 7
      and 8.
      - `afterRun` calls `dropCoverIfIdle`; it calls `notifyAlbum` once when `deleted > 0`; and it
        calls `MusicLibraryService.removeAlbum(albumId, requestedById)` when `removeAfter` and
        `failed === 0`, setting `removed: true`.
      - `reconcileOrphans`: a started item orphaned once is requeued; twice settles
        `FAILED`/`clean_interrupted` with the track untouched; never-started items of an open run
        are re-enqueued. Wire it into `ProcessJobsService.reconcileOrphanedEncodes` beside the
        retag's. If that import makes a cycle, stop and report under § Blocked.
      - Tests: `notifyAlbum` only when `deleted > 0`; `removeAfter` removes with `failed: 0`, not
        with `failed: 1`, and still with `missing > 0` and `failed: 0`; both orphan outcomes; a
        `removeAlbum` error leaves `removed: false`.

      → T005

      *Done when:* `bin/cli api npx tsc --noEmit` reports 0 errors, `bin/npm api run test` is green,
      `bin/comments api` passes, and
      `grep -rn "musicAlbumCleanItem.create" services/api/src --include=*.ts | grep -v spec` finds
      only `MusicCleanService.start`.

### Group 2 — consumers: `worker` and `web`

`T007` reads only the frozen contract and the file system, so it may start beside Group 1. Every
other task here consumes operations Group 1 produces.

- [x] **T007** `[worker] [P]` Create `src/music/clean-target.ts` with
      `checkCleanTarget(outputRoot, albumFolder, relativePath)` → `ok` (absolute path) | `missing` |
      `refused`, following `worker/plan.md` step 3. It runs a lexical gate first, then the real-path
      containment checks on R, A and P, then an `lstat` regular-file check. Write
      `src/music/clean-target.spec.ts` on a real temp tree with every case in `worker/plan.md`
      § Tests, asserting that links, targets and directories survive. → T001

      *Done when:* `bin/npm worker test -- clean-target` is green. Replacing `realpath` with the
      lexical check alone makes the linked-parent test fail (checked, and stated in the report).
- [x] **T008** `[worker]` Implement the job, following `worker/plan.md` steps 1, 2, 4 and 5:
      - move `sendOrStop` out of `music-retag.job.ts` into a shared module both jobs import;
      - add `src/api/music-clean-reports.ts`, retyped by hand;
      - add `MUSIC_CLEAN_JOB`/`MusicCleanJob` to `src/queue/types.ts` and the dispatch in
        `src/index.ts`'s `musicConvertWorker`;
      - add `src/jobs/music-clean.job.ts` and the two error keys.

      Write `src/jobs/music-clean.job.spec.ts`:
      - `ok` deletes exactly that file, and the siblings, the folder and `cover.jpg` survive;
      - `refused` reports `clean_refused` and deletes nothing;
      - `download_gone` deletes and reports nothing;
      - an `EACCES` on `unlink` reports `clean_failed`;
      - a re-run after the file is gone reports `MISSING`.

      → T006, T007

      *Done when:* `bin/cli worker npx tsc --noEmit` reports 0 errors, `bin/npm worker run test` is
      green with `music-retag.job.spec.ts` unchanged, `bin/comments worker` passes, and
      `grep -rn "unlink\|rm(\|rmSync\|rmdir" services/worker/src/jobs/music-clean.job.ts` finds
      exactly one `unlink`.
- [x] **T009** `[web] [P]` Build the clean on the album page, following `web/plan.md` steps 1–5 and
      7:
      - types and query fields (`cleanable`, `cleanableTrackCount`, `lastClean`);
      - `cleanMusicAlbumAction`;
      - `CleanAlbumButton`, `CleanAlbumModal` (the per-track picker, adopted tracks greyed, the
        `otherOwners` warning) and `AlbumCleanStatus`, mounted beside the retag pair;
      - the `music.clean.*` and seven `error.music.clean_*` keys in both catalogs.

      → T006

      *Done when:* `bin/cli web npx tsc --noEmit` reports 0 errors, `bin/npm web run lint` and
      `bin/comments web` pass, and on an album with filed tracks the dev page shows "Limpiar". Its
      modal lists the cleanable tracks ticked and an adopted one greyed.
- [x] **T010** `[web]` Add the "Borrar también los archivos de la biblioteca" checkbox to
      `RemoveMusicButton` (album only, unchecked by default, shown only when
      `cleanableTrackCount > 0`), following `web/plan.md` step 6.
      - Checked: call `cleanMusicAlbumAction(id, null, true)` and stay on the page.
      - Unchecked: call today's `removeMusicAlbumAction`, unchanged.
      - Add the `music.remove.deleteFiles*` keys, plus the "No se quitó el álbum…" line in
        `AlbumCleanStatus`.

      → T009

      *Done when:* `tsc`, lint and `bin/comments web` pass. On the dev page the album's Remove
      dialog shows the checkbox and the artist's does not.

### Group 3 — verification and docs

- [ ] **T011** `[docs]` Run the manual pass in `plan.md` § Verification, steps 1–11, covering
      AC-1…AC-13. Point dev `path_music` at a throwaway folder first, because dev shares the
      production library. Record any failure under § Blocked. → T008, T010
- [x] **T012** `[docs]` Update the docs:
      - root `CLAUDE.md` pipeline table: "Register title in DB" gets the owner-requested clean and
        the Remove checkbox; "Transcode" gets the `worker`'s `music-clean` job and its path checks;
        "Notify media server" gets one notify after a clean with a deletion;
      - `services/api/CLAUDE.md`: the `music-clean/` module, `assertNotCleaning` beside
        `assertNotRetagging`, the settle that discards download rows;
      - `services/worker/CLAUDE.md`: the job table, `clean-target.ts`, the shared `sendOrStop`,
        Article XII exception 5;
      - `services/web/CLAUDE.md` music section: the clean button, modal and status block.

      → T011

      *Done when:* each file names `146` where the clean is described, and
      `grep -n "exception 5\|music-clean" CLAUDE.md services/*/CLAUDE.md` finds the entries.
- [x] **T013** `[docs]` Walk AC-1…AC-13 in `spec.md` and tick each one verified. An unverified AC
      stays unticked with its blocker named. Set `status: Implemented` on `spec.md`, `plan.md`,
      `api/plan.md`, `worker/plan.md` and `web/plan.md`, and `status: Done` here. Append the
      measurement to `docs/spec/history.md` and run `/pending-acs`. → T012

## Acceptance criteria coverage

| AC | Built by | Verified in |
| :-- | :-- | :-- |
| AC-1 clean whole album | T004, T005, T008, T009 | T011 step 2 |
| AC-2 re-acquire, no adoption | T005 (settle clears `fileAdopted`, discards rows) | T011 step 2 |
| AC-3 chosen tracks | T004 (`trackIds`), T009 (picker) | T011 step 3 |
| AC-4 adopted kept, `clean_nothing` | T004, T005 (`claim` refusal) | T011 step 4 |
| AC-5 symbolic link refused | T007, T008 | T011 step 5 |
| AC-6 busy refusal | T004 (`clean_busy`) | T011 step 6 |
| AC-7 already gone → `MISSING` | T005, T007, T008 | T011 step 7 |
| AC-8 one media-server notify | T006 | T011 step 8 |
| AC-9 Remove with checkbox | T006 (`removeAfter`), T010 | T011 step 9 |
| AC-10 worker killed mid-clean | T006 (`reconcileOrphans`), T008 | T011 step 10 |
| AC-11 partial clean keeps album | T006, T010 | T011 step 9 |
| AC-12 clean blocks torrent and retag | T003 | T011 step 6 |
| AC-13 other owners warned | T009 (`otherOwners`) | T011 step 11 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T011 | `[docs]` | Partial. Every step that needs a signed-in user (the UI, `cleanMusicAlbum`'s refusals, a real YouTube acquisition) was not run. Deletion, settle, notify, remove-after and orphan recovery were observed on seeded throwaway albums. | The user's own session on the dev page (steps 1-4, 6, 9, 11 and a real `kill` for step 10). |

Contract problems always land here (Constitution, Article VIII): an agent that finds the GraphQL
delta wrong stops and reports, it does not amend the delta from inside its slice.
