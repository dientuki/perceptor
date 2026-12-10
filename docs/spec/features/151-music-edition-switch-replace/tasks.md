---
title: Music Edition Switch Replaces the Album — Tasks
last_updated: 2026-12-10
status: Done
---

# TASKS: Music Edition Switch Replaces the Album (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There are no `[worker]`, `[music]` or `[infra]` tasks. A switch's clean items are ordinary
`music-clean` items, and `api` already refuses an adopted item not marked `allowAdopted` before the
worker sees it.

The `api` tasks are chained. They share `music-library.service.ts`, `music-clean.service.ts` and
their specs, and two agents editing those at once would collide. The `web` tasks share
`EditionModal.tsx`, `AlbumCleanStatus.tsx` and `messages/{en,es}.json`, so they are chained too.
The two chains run beside each other once T003 has produced the schema.

## Tasks

### Group 0 — constitution and contract docs

- [x] **T001** `[docs]` Ratify the Article XII amendment written in `spec.md` § Constitution
      Amendment through `/constitution`, as v1.15.0 (MINOR). It changes three things:
      - exception 5 names the edition switch beside `147`'s replace;
      - the rationale gains the edition-switch sentence;
      - the fifth exception's first two Check bullets name an accepted `setMusicAlbumEdition` as a
        creator of clean items, and of `allowAdopted` items with `force: true`.

      Add a Changelog row.
      *Done when:* `docs/constitution.md` frontmatter reads `1.15.0`, and `grep -n "151-music-edition-switch-replace" docs/constitution.md`
      finds the exception text, the Check bullets and the Changelog row.
- [x] **T002** `[docs]` Append a `## 151 — Music edition switch replaces the album` section to
      `docs/spec/graphql-contract.md`. It holds:
      - the SDL from `spec.md` § GraphQL Contract Delta: `force` on `setMusicAlbumEdition`, and
        `MusicAlbumClean.switchAfter`/`switched`;
      - the error table;
      - the rules from `plan.md` § Contract Freeze: the old edition is returned while the clean
        runs, there is no "abandoned" state beyond `switched: false`, and the target is never
        exposed.

      *Done when:* the section exists, and its SDL matches `spec.md` line for line.

### Group 1 — `api`

- [x] **T003** `[api]` Migration and contract surface, per `api/plan.md` steps 1, 10, 11 and 12:
      - the `music_clean_switch_after` migration (`switchAfter`, `switched`, `switchTarget Json?`);
      - `MusicAlbumClean` entity fields and `view` mapping;
      - the `force` argument on `setMusicAlbumEdition`, forwarded to `setEdition` but not yet acted
        on;
      - `schema.gql` regenerated.

      → T001
      *Done when:* `bin/cli api npx prisma migrate status` reports no pending migration, and
      `git diff services/api/src/schema.gql` shows exactly the spec's delta. Typecheck and the
      existing tests stay green.
- [x] **T004** `[api]` `createCleanRun` mode, per `api/plan.md` step 2. Add `includeAdopted`,
      `switchAfter` and `switchTarget` to `CleanRunInput`, and update `MusicCleanService.start`
      (`includeAdopted: false`) and `MusicReplaceService.replace` (`true`). Add tests:
      `includeAdopted: false` never creates an `allowAdopted` item, and `true` covers and marks
      adopted tracks.
      → T003
      *Done when:* `bin/npm api test -- clean-run music-clean music-replace` passes, including the
      new tests, and `147`'s existing replace tests are unchanged and green.
- [x] **T005** `[api]` Switch target and read-before-write, per `api/plan.md` steps 3, 4 and 7:
      - `edition-switch-target.ts`, with a `parse` that rejects a bad shape;
      - the three `resolve…Target` paths, which no longer write;
      - `switchEdition` stripped of its own asserts and unwind.

      `setEdition` still switches at once after resolving, so behaviour is unchanged at this step.
      Add tests: a catalog failure on each path writes and unwinds nothing, and the current edition
      resolves to `null`.
      → T004
      *Done when:* `bin/npm api test -- music-library` passes, including the new tests, and the
      existing `125`/`142`/`148` edition tests stay green.
- [x] **T006** `[api]` The gate and the deferred switch, per `api/plan.md` steps 5 and 6:
      - `setEdition(…, force)` calls `counts`, then refuses with `album_replace_required`, or
        unwinds and creates the run with `switchAfter` and the target, or switches at once when the
        run is `null`;
      - `applyPendingSwitch(cleanId)`, with the guarded claim and the `edition_locked` abandon.

      Add tests:
      - without `force` on an album with files: refused, nothing unwound, no run created, no track
        deleted;
      - in flight with no file: unwound and switched at once;
      - two concurrent `applyPendingSwitch` calls replace the tracklist once;
      - `edition_locked` keeps the old tracks with `switched: false`;
      - a malformed target is abandoned.

      → T005
      *Done when:* `bin/npm api test -- music-library` passes, including the new tests.
- [x] **T007** `[api]` Wire the switch into the clean, per `api/plan.md` steps 8 and 9:
      - the `afterRun` branch runs before `enqueuePendingForAlbum`;
      - with `failed > 0`, the target is cleared;
      - `reconcileOrphans` recovers pending targets;
      - the same recovery runs once at `api` boot.

      Add tests:
      - it switches only with `failed === 0`;
      - a `REFUSED` item keeps the old edition;
      - the switch runs before filing is re-enqueued;
      - a `COMPLETED` run with a pending target is applied exactly once by `reconcileOrphans`.

      → T006
      *Done when:* `bin/cli api npx --no tsc --noEmit` is clean, and `bin/npm api test` and
      `bin/comments api` pass.

### Group 2 — `web`

Starts once T003 has produced the schema; it may run beside T004–T007.

- [x] **T008** `[web] [P]` Action, types and wiring, per `web/plan.md` steps 1 and 2:
      - `$force` on `SET_MUSIC_ALBUM_EDITION_MUTATION`, and the `force` parameter on
        `setMusicAlbumEditionAction`;
      - `switchAfter`/`switched` in the `lastClean` fragment and in `MusicAlbumClean`;
      - `page.tsx` → `EditionButton` → `EditionModal` pass `libraryFileCount`/`acquisitionInFlight`.

      → T003
      *Done when:* `bin/cli web npx --no tsc --noEmit` is clean.
- [x] **T009** `[web]` `EditionModal` warning step, per `web/plan.md` steps 3 and 4:
      - `AlbumReplaceWarning` shows before confirming a different edition when either count calls
        for it, or after `album_replace_required` (as `importMagnetModal.tsx` handles that key);
      - confirm repeats the call with `force: true`, and that is the only place `force: true` is
        sent;
      - the current edition never shows the warning;
      - `music.edition.download` is rewritten in `es` and `en`.

      → T008
      *Done when:* typecheck, `bin/npm web run lint` and `bin/comments web` pass, and
      `grep -n "force: true" services/web/src/components/music/EditionModal.tsx` finds only the
      warning's confirm handler.
- [x] **T010** `[web]` `AlbumCleanStatus` switch lines, per `web/plan.md` step 5:
      - `switchPending` while the clean runs;
      - `switching`, with bounded polling after `COMPLETED`, then `edition_locked`'s message;
      - `switchFailedFiles` when `failed > 0`;
      - the new keys in `messages/{es,en}.json`.

      → T009
      *Done when:* typecheck, lint and `bin/comments web` pass, and both locale files carry the
      three new keys.

### Group 3 — verification and docs

- [x] **T011** `[docs]` Live pass on the dev stack, per `plan.md` § Verification steps 1–7,
      covering AC-1 to AC-10. Use a throwaway album: dev shares the production library. AC-6 may
      rest on T005's mocked-503 test if MusicBrainz cannot be blocked live; say so in the AC.
      → T007, T010
      *Done when:* each AC has a recorded outcome (ticked, or left open with its blocker named).
- [x] **T012** `[docs]` Update the root `CLAUDE.md` pipeline table: add a `151` sentence to
      "Register title in DB", and add `151` to that row's spec list. Update
      `services/api/CLAUDE.md`'s `music-clean/`/`music/` notes (`switchAfter`, `applyPendingSwitch`,
      boot recovery). Update `services/web/CLAUDE.md` if it lists `EditionModal`'s behaviour.
      Append a `docs/spec/history.md` entry.
      → T011
      *Done when:* `grep -n "151" CLAUDE.md services/api/CLAUDE.md docs/spec/history.md` finds
      each.
- [x] **T013** `[docs]` Walk the acceptance criteria in `spec.md` and tick each verified box. Set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md`, and
      `status: Done` here. Run `/pending-acs`.
      → T012
      *Done when:* every AC is ticked or named in `docs/spec/pending-acs.md` with its blocker, and
      `bin/pending-acs --check` exits 0.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
