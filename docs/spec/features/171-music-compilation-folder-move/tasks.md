---
title: Music compilation switch moves the album folder — Tasks
last_updated: 2026-12-17
status: Done            # Draft | In Progress | Done
---

# TASKS: Music compilation switch moves the album folder (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, the constitution amendment, the manual pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`music` is not touched. A task that finds it needs another service stops and reports. Outside the
dev stack, typecheck and tests run from a throwaway `node:24-alpine` container as uid 1000, with the
service directory bind-mounted.

## Tasks

### Group 0 — the rules first

No code that moves an album folder to another parent is written before the constitution allows it
(spec NFR-1, `plan.md` § Order of Work step 0).

- [x] **T001** `[docs]` Amend `docs/constitution.md` Article XII, exception 7, through
      `/constitution`. A compilation switch may move an album folder from one direct child of the
      music folder to another, with the same last segment, by one directory `rename`, creating a
      missing target parent with one `mkdir` and never removing anything. Bump the version to
      v1.22.0 (MINOR) and add the amendment-log entry.
      *Done when:* `docs/constitution.md` reads `version: 1.22.0`, exception 7 names the
      compilation move, and the sentence "an album never moves to another parent folder" no longer
      stands unqualified.
- [x] **T002** `[docs]` Copy the spec's GraphQL contract delta into
      `docs/spec/graphql-contract.md`. That covers the `MusicAlbumRenameKind` enum,
      `MusicAlbumRename.kind`/`toCompilation`, `MusicAlbumRenameDetails.musicRelative`/`moveParent`,
      `MusicAlbum.compilationLocked` and the `error.music.compilation_locked` key → T001.
      *Done when:* `grep -n "compilationLocked\|MusicAlbumRenameKind\|compilation_locked"
      docs/spec/graphql-contract.md` finds all three.

### Group 1 — `api`: schema, predicate and target

- [x] **T003** `[api]` Add the migration `<ts>_171_music_compilation_folder_move`. It creates the
      enum `MusicAlbumRenameKind` and the columns `MusicAlbumRetag.renameKind` (default `TITLE`)
      and `renameToCompilation Boolean?`. In the same task, add both columns to
      `music-prisma.fake.ts`, the entity fields (`MusicAlbumRename.kind`/`toCompilation`,
      `MusicAlbumRenameDetails.musicRelative`/`moveParent`, `MusicAlbum.compilationLocked`) and
      `ERROR_KEYS.MUSIC_COMPILATION_LOCKED`. Make `music-album-title.service.ts` pass
      `kind: 'TITLE'`. This is `api/plan.md` steps 1, 2 and 11 → T002.
      *Done when:*
      - `bin/cli api npx prisma migrate status` reports nothing pending;
      - `tsc --noEmit` reports 0 errors;
      - `bin/npm api run test` is green with no test changed beyond the fake's row factory.
- [x] **T004** `[api]` Extend `isVariousArtistsArtist` in `src/music/various-artists-artist.ts`
      (`api/plan.md` step 3, spec REQ-14):
      - add the Discogs identity: the row's own `DISCOGS` source with `sourceId` `194` or `name`
        `Various`, or a `DISCOGS` catalog link to `194`;
      - judge `name`, never `nameOverride`;
      - update the selects of the two callers, `music-catalog-link.service.ts` and
        `music-artist-merge.service.ts`.

      Then add the `compilationLocked` `@ResolveField` in `music-album.resolver.ts`, loaded only
      when the field is requested (`api/plan.md` step 4) → T003.
      *Done when:*
      - `various-artists-artist.spec.ts` covers every case in `api/plan.md` § Tests, the
        false-positive cases included;
      - one case fails when the Discogs branch is removed (fault injection, noted in the report);
      - `schema.gql` shows `compilationLocked: Boolean!`.
- [x] **T005** `[api]` Add `MusicLibraryPathsService.movedFolder(albumId, compilation)`
      (`api/plan.md` step 5, spec REQ-2, REQ-3):
      - return `{ from, to, musicRelative }`, or `null` when there is no `libraryFolder`;
      - `musicRelative` is the grandparent of `libraryFolder`;
      - the parent segment goes through `albumFolder()`'s first segment rule and `reuseExisting`;
      - a folder with fewer than three segments returns `to === from` and logs a warning.

      → T003.
      *Done when:* `music-library-paths.service.spec.ts` covers:
      - both directions;
      - the last segment kept under `perceptor`, `album_year` and `disc_folders`;
      - case-insensitive reuse of the artist folder (AC-3);
      - a missing artist folder;
      - `musicRelative` as the grandparent after `path_music` changed;
      - `null` when there is no `libraryFolder`.

### Group 2 — `api`: the move and the switch

- [x] **T006** `[api]` Make `MusicRetagService` move-aware (`api/plan.md` steps 6–9):
      - `RENAME_COLUMNS` writes `renameKind`/`renameToCompilation`;
      - `claimRename` returns `moveParent` and `musicRelative`;
      - for a `COMPILATION` row, `renamed` writes `compilation` instead of `titleOverride`, in the
        same transaction as `moveStoredPaths`, then calls the listener registered with
        `onCompilationMoved` (a listener that throws is logged and never fails the report);
      - `afterRun` notifies both parents of a `COMPILATION` `RENAMED`;
      - the `rename` view returns `kind`/`toCompilation`.

      → T005.
      *Done when:* `music-retag.service.spec.ts` covers:
      - `RENAMED` of a `COMPILATION` row writes `compilation`, moves every path and leaves
        `titleOverride` untouched;
      - `FAILED` writes nothing (AC-5);
      - `afterRun` calls `notifyFolder` for both parents (AC-9);
      - an adopted-only album completes `UNCHANGED` with no tag item after the move (AC-6);
      - a worker restart after the rename settles through the existing `done` path (AC-10);
      - every existing `TITLE` case passes unchanged.
- [x] **T007** `[api]` Rewrite `MusicCompilationService.set` in the order of `api/plan.md` step 10
      (spec REQ-6, REQ-7, REQ-9, REQ-13, REQ-14):
      - `targetTaken` runs before the transaction, and `busyReason` runs again inside it;
      - `enqueueAlbumRename` runs after commit;
      - `onModuleInit` registers `trackArtists.link` as the `onCompilationMoved` listener.

      → T004, T006.
      *Done when:* `music-compilation.service.spec.ts` covers:
      - a locked album asked `false` → `compilation_locked`, nothing written (AC-12);
      - the equal value is a no-op even when locked;
      - an occupied target → `rename_target_exists`, nothing written (AC-4);
      - a filed album keeps its flag until `renamed` (REQ-7);
      - an unfiled album stores the flag at once (AC-7);
      - the same folder settles `UNCHANGED` and stores the flag (REQ-13);
      - a locked album at `false` can be marked `true` (AC-14).
- [x] **T008** `[api]` Gate the slice (`api/plan.md` § Done when) → T007.
      *Done when:*
      - `tsc --noEmit` reports 0 errors;
      - `bin/npm api run test` is green;
      - `bin/comments api` is clean;
      - `git diff services/api/src/schema.gql` equals the spec's delta exactly.

### Group 3 — consumers

Both consume the contract T008 produced and touch disjoint files.

- [x] **T009** `[worker] [P]` Implement the move mode (`worker/plan.md` steps 1–4):
      - add `musicRelative`/`moveParent` to `MusicAlbumRenameDetails` and its query;
      - add the move branch of `checkRenameTarget` in `src/music/rename-target.ts`;
      - in `music-album-rename.job.ts`, create the parent with one non-recursive `mkdir`, re-check
        it with `lstat` + `realpath`, then do one `rename`, never removing anything (REQ-4, REQ-5);
      - add the check kind to the log line.

      → T008.
      *Done when:*
      - `bin/npm worker run test` is green with every case in `worker/plan.md` § Tests running
        against a real `mkdtemp` tree (AC-11), the planted symbolic-link parent included;
      - every existing `moveParent: false` test passes unchanged;
      - `tsc --noEmit` and `bin/comments worker` are clean.
- [x] **T010** `[web] [P]` Implement the switch and status changes (`web/plan.md` steps 1–5):
      - types and the album query (`compilationLocked`, `rename.kind`/`toCompilation`);
      - `CompilationToggle` with `locked`/`busy` props and no optimistic value, keyed on
        `compilation`, with `folderNote` and `hasLibraryFile` removed and the lock hint added;
      - the album page passes both props;
      - `AlbumRetagStatus` words a `COMPILATION` move;
      - the new `es`/`en` catalog keys.

      → T008.
      *Done when:*
      - `tsc --noEmit`, `bin/npm web run lint` and `bin/comments web` are clean;
      - `grep -rn folderNote services/web` is empty;
      - every key of `web/plan.md` step 5 exists in both `messages/es.json` and `messages/en.json`.

### Group 4 — verification and docs

- [x] **T011** `[docs]` Run the manual pass of `plan.md` § Verification on the dev stack (music lands
      in `Music-dev`), steps 1–7, recording each step's result in the AC walk → T009, T010.
      *Done when:* AC-1 through AC-10 and AC-12 through AC-14 each have an observed result: a
      `ls`/`stat` output, a `bin/mysql` row, a log line or the page state. A criterion blocked by
      the environment (no media server configured for AC-9, for example) is listed with its
      blocker, never ticked.
- [x] **T012** `[docs]` Update the docs:
      - the root `CLAUDE.md` pipeline table: the Register row's `154` sentence ("switchable by an
        owner, … which relinks and retags") gains the folder move, and the Transcode row's "an
        album's folder never moves, except through `144` 0.2.0's title change" sentence names the
        compilation switch, with `171` in both spec lists;
      - `services/api/CLAUDE.md`: `movedFolder`, `renameKind`, the lock and the listener, beside the
        `renamedFolder` paragraph;
      - `services/worker/CLAUDE.md`: the move mode in the `music-album-rename.job.ts` paragraph;
      - `services/web/CLAUDE.md`: the toggle's locked/busy states and the move wording in
        `AlbumRetagStatus`;
      - a new `docs/spec/history.md` entry with the measurements.

      → T011.
      *Done when:* `grep -n "171" CLAUDE.md services/{api,worker,web}/CLAUDE.md docs/spec/history.md`
      finds each file, and none of them still says the compilation switch leaves the folder where it
      is.
- [x] **T013** `[docs]` Walk the acceptance criteria in `spec.md` and tick each box observed in
      T009 or T011. Set `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`,
      then run `/pending-acs` → T012.
      *Done when:*
      - every AC is ticked or carries its blocker;
      - the five files read `status: Implemented`;
      - `bin/pending-acs --check` exits 0.

## Acceptance criteria coverage

| AC | Reached by |
| :-- | :-- |
| AC-1, AC-2, AC-13 | T005, T006, T009; observed in T011 steps 1–2 |
| AC-3 | T005 (test); T011 step 2 |
| AC-4 | T007 (test); T011 step 3 |
| AC-5 | T006, T009 (tests); T011 step 4 |
| AC-6, AC-7 | T006, T007 (tests); T011 step 6 |
| AC-8, AC-14 | T007 (test); T011 step 6 |
| AC-9 | T006 (test); T011 step 7 |
| AC-10 | T006, T009 (`done` path tests); T011 step 7 |
| AC-11 | T009 |
| AC-12 | T004, T007 (tests); T011 step 5 |

## Blocked

Anything an agent stopped on rather than working around. Empty is the normal state; a non-empty
entry is a decision waiting for a human.

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |

Contract problems always land here (Constitution, Article VIII): an agent that finds the GraphQL
delta wrong stops and reports, it does not amend the delta from inside its slice.
