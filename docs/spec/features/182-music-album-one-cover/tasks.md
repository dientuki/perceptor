---
title: One cover picture for every track of an album — Tasks
last_updated: 2026-12-31
status: In Progress      # Draft | In Progress | Done
---

# TASKS: One cover picture for every track of an album (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with tasks of the other service in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[music]` or `[infra]` task: the `music` container is not involved, and no image, compose file or variable changes.

The `api` tasks are chained: they share the Prisma fake, the error keys and `music-retag.service.ts`. The `worker` tasks are chained because
the jobs use T009's reader. The `worker` chain and the `web` chain share nothing.

## Tasks

### Group 0 — constitution and contract docs

- [x] **T001** `[docs]` Amend Article XII's fourth exception through `/constitution`, with the text of `plan.md` § Step 0: a tenth case, the new
      mark in the Check, and a changelog row (spec NFR-1). MINOR version.
      *Done when:* `docs/constitution.md` reads version 1.27.0 and "in ten cases only", and `grep -n "182" docs/constitution.md` shows the case,
      the Check line and the changelog row.
- [x] **T002** `[docs]` Add the `182` section to `docs/spec/graphql-contract.md`: the spec's SDL and error table, the `music-cover-check` job
      with payload `{ checkItemId: Int }`, and `plan.md` § Contract Freeze.
      *Done when:* the section exists and its SDL block is identical to `spec.md`'s.

### Group 1 — `api`: schema, rules and contract

- [x] **T003** `[api]` Prisma schema and migration `182_music_file_cover`: the two `MusicTrack` columns, the two enums, `MusicCoverCheck` and
      `MusicCoverCheckItem`; the same models and columns in `testing/music-prisma.fake.ts`. → T001
      *Done when:* `bin/cli api npx prisma migrate status` reports the database up to date, and
      `bin/mysql -e 'select count(*) from music_tracks where coverReadAt is not null'` answers 0 (NFR-2).
- [x] **T004** `[api]` `file-cover.ts` with `fileCoverColumns`, `filedCoversDiffer` and `coverMismatch`, and `file-cover.spec.ts` with every case
      in `api/plan.md` § Tests (REQ-4 to REQ-6, NFR-7). → T003
      *Done when:* `bin/npm api run test -- file-cover` passes, and it fails when "no picture" is made to count as "never read".
- [x] **T005** `[api]` Filing: `MusicFileCoverInput`, the optional `cover` argument of `musicTrackFiled`, the columns written in `filed()`, and
      `oweRetag` in the same transaction when `filedCoversDiffer` (REQ-1, REQ-3). → T004
      *Done when:* `bin/npm api run test -- music-filing.service` passes with the marking case and the five non-marking cases of `api/plan.md`.
- [x] **T006** `[api]` The other paths that change a track's file: the optional `cover` argument of `musicRetagItemFinished`, stored or cleared
      as in `plan.md` § Rules for the stored fingerprint; both columns cleared in `adoptHeld()` and in the clean's `settle` (REQ-2, REQ-3,
      NFR-3). → T005
      *Done when:* `bin/npm api run test -- music-retag.service music-clean.service music-acquisition.service` passes, with one case per retag
      row of the table and one asserting that a finished retag with a failed item leaves `retagOwedAt` null.
- [x] **T007** `[api]` The check's service and queue: `MUSIC_COVER_CHECK_JOB`, `enqueueCoverChecks` with `priority: 10`,
      `MusicCoverCheckService` without `mismatch`, `MUSIC_COVER_CHECK_RUNNING`, the module registration, and the reconciliation at both boots
      (REQ-7, REQ-8, NFR-4, NFR-5). → T006
      *Done when:* `bin/npm api run test -- music-cover-check.service process-jobs.service` passes with the check cases of `api/plan.md`
      § Tests.
- [x] **T008** `[api]` The GraphQL surface: the check's entities, `mismatch(albumId)`, the resolver with its four operations and
      `MusicAlbum.coverMismatch`, the resolver spec for `AdminGuard`, and the regenerated `schema.gql`. → T007
      *Done when:* `tsc` has 0 errors, `bin/npm api test` passes in full, `bin/comments api` passes, and `git diff services/api/src/schema.gql`
      shows the spec's delta and nothing else.

### Group 2 — consumers

Both chains wait for T008: from there `api` serves the whole contract. They may run at the same time.

- [x] **T009** `[worker] [P]` `fingerprint` in `python/music_cover.py`, `readCoverFingerprint` in `cover.ts`, and the four-container cases in
      `cover.spec.ts` (NFR-7). → T008
      *Done when:* `bin/npm worker run test -- cover.spec` passes in the worker container with no test skipped for a missing tool, and one
      picture gives the same hash in MP3, Opus, FLAC and M4A.
- [x] **T010** `[worker]` Filing and retag report `cover`: `music-file-reports.ts`, `music-retag-reports.ts`, the three `reportFiled` calls and
      `retag()` (REQ-3, NFR-3). → T009
      *Done when:* `bin/npm worker run test -- music-file.job music-retag.job` passes, including a failed read that still reports `filed` and
      `RETAGGED` with `cover: null`, and an adopted file that reports its fingerprint.
- [x] **T011** `[worker]` The `music-cover-check` job: its queue type, reports file, `music-cover-check.job.ts`, its spec and the dispatch in
      `index.ts` (REQ-7, NFR-5). → T010
      *Done when:* `tsc` has 0 errors, `bin/npm worker test` passes in full, `bin/comments worker` passes, and the job's spec asserts that the
      file's bytes and modification time do not change.
- [ ] **T012** `[web] [P]` The album page's warning: types, the album query, `AlbumCoverMismatch.tsx`, its place on the page and its copy in
      `es` and `en` (REQ-4 to REQ-6). → T008
      *Done when:* `tsc` has 0 errors, `bin/cli web node scripts/check-messages.mjs` passes, and an album page with no mismatch renders as
      before with no error in the console.
- [ ] **T013** `[web]` The check in Settings → Música: types, `music-cover-check.ts`, `MusicCoverCheckBlock.tsx`, `SettingsForm.tsx`,
      `settings/page.tsx`, and its copy and error key in `es` and `en` (REQ-7, REQ-8). → T012
      *Done when:* `tsc` has 0 errors, `check-messages.mjs` and `bin/comments web` pass, and the Música tab shows the block with its button for
      an administrator who never ran a check.

### Group 3 — verification and docs

- [ ] **T014** `[docs]` Live pass, following `plan.md` § Verification, in `Music-dev` only and on an album downloaded for it. `153`'s library
      rework is not run. AC-1 and AC-2 change a setting and rewrite that album's files, so confirm with the user before starting, and restore
      `music_cover_size` and the file mode afterwards. → T011, T013
      *Done when:* each of AC-1 to AC-7 has a recorded observation (hashes, row counts, page text) or the reason it was not run.
- [x] **T015** `[docs]` Update the root `CLAUDE.md` (Register, Transcode and Browse rows) and the `CLAUDE.md` of `api`, `worker` and `web`: the
      fingerprint rules table, the new job and its priority, and the two pieces of UI. → T011, T013
      *Done when:* `grep -ln "182" CLAUDE.md services/{api,worker,web}/CLAUDE.md` lists the four files.
- [x] **T016** `[docs]` Walk the acceptance criteria in `spec.md`, tick only those T014 saw hold, set `status: Implemented` on `spec.md`,
      `plan.md` and the three service plans, add the `docs/spec/history.md` entry, and run `/pending-acs 182`. → T014, T015
      *Done when:* `bin/pending-acs --check` and `bin/comments` pass, and every unticked criterion has its blocker written.

## Acceptance criteria coverage

| Criterion | Built by | Observed in |
| :-- | :-- | :-- |
| AC-1 | T005, T010 | T014 |
| AC-2 | T005, T006, T008, T010, T012 | T014 |
| AC-3 | T004, T007, T008, T011, T012 | T014 |
| AC-4 | T003, T007, T008, T011, T012, T013 | T014 |
| AC-5 | T007, T008, T013 | T014 |
| AC-6 | T007, T011 | T014 |
| AC-7 | T004, T008, T009, T011, T012 | T014 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T012, T013 | web | Code and static gates pass; the pages were not seen (login required, not done) | A signed-in browser |
| T014 | docs | Not run: the user chose to close without the live pass (2026-12-31) | A signed-in administrator and a test album in `Music-dev` |
