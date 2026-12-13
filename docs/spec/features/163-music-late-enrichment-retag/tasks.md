---
title: Music Late Enrichment Retag — Tasks
last_updated: 2026-12-13
status: Done
---

# TASKS: Music Late Enrichment Retag (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There are no `[web]`, `[worker]`, `[music]` or `[infra]` tasks: the GraphQL contract delta is
"None", and the `music-file` and `music-retag` jobs do not change.

File ownership inside `api`. This is what makes the `[P]` marks safe:

- `prisma/schema.prisma`, the migration and `src/music-acquisition/testing/music-prisma.fake.ts`
  belong to T002. Later tasks do not edit the fake; if one needs more from it, it stops and
  reports.
- `music-filing.service.ts` and `music-filing.service.spec.ts` belong to T003.
- `music-retag.service.ts` and `music-retag.service.spec.ts` belong to T004.
- `music-owed-retag.service.ts` and `music-owed-retag.service.spec.ts` belong to T005.

## Tasks

### Group 1 — constitution and schema

- [x] **T001** `[docs]` Amend `docs/constitution.md` through `/constitution` to v1.20.0: Article
      XII's fourth exception gains a sixth case, an automatic album retag started by `api` once an
      album that had a track filed without its MusicBrainz identity (`163`) holds a release; its
      checks name the owed-retag sweep as acting on albums marked by `music_compilations_album_artist`
      **or** by `MusicAlbum.filedWithoutIdentityAt`. Same bounds as `144`: audio and adopted files
      never touched, checks before and after. Add the version row.
      *Done when:* `grep -n "163" docs/constitution.md` shows the case in the fourth exception, in
      its checks and in a `1.20.0` row of the amendment table.
- [x] **T002** `[api] [P]` Add `MusicAlbum.filedWithoutIdentityAt DateTime?` (`// Spec 163, REQ-1`)
      to `services/api/prisma/schema.prisma` beside `retagOwedAt`, create migration
      `music_late_enrichment_retag` (one nullable `ADD COLUMN`, no backfill), apply it, and teach
      `src/music-acquisition/testing/music-prisma.fake.ts` the column and the guarded
      `updateMany` filters T003–T005 need (`editionMbid: null` / `{ not: null }`,
      `filedWithoutIdentityAt: { not: null }`, `retagOwedAt: null`).
      *Done when:* `bin/cli api npx prisma migrate status` reports the schema up to date, the
      migration SQL is a single nullable `ADD COLUMN`, and `bin/npm api test` still passes.

### Group 2 — api behaviour

Everything here depends on T002. T005 also waits for T001, since it is the code that makes the
automatic library write the amendment permits.

- [x] **T003** `[api] [P]` Mark at tag time (REQ-1) in `MusicFilingService.details()`
      (`music-filing.service.ts`): after the `awaitingFiling`/`hasOpenClean` checks and the album
      read, when `album.editionMbid` is null run a guarded `updateMany` (`editionMbid: null`)
      setting `filedWithoutIdentityAt`; if it matches no row, re-read the album and build the tags
      from it. Tests in `music-filing.service.spec.ts`: marks with no release; writes nothing with
      a release; release arriving between read and write → returned tags carry it; refused
      `details()` marks nothing. → T002
      *Done when:* the four tests exist and pass under `bin/npm api test`.
- [x] **T004** `[api] [P]` Clear on a full retag (REQ-4) in `MusicRetagService.createItems()`
      (`music-retag.service.ts`), inside the existing `!origin.coverOnly` branch beside the `154`
      clear: clear `filedWithoutIdentityAt` only when the album's `editionMbid` is not null. Tests
      in `music-retag.service.spec.ts`: full retag with a release clears; cover-only retag does
      not; full retag with no release does not. → T002
      *Done when:* the three tests exist and pass under `bin/npm api test`.
- [x] **T005** `[api] [P]` Promote in `MusicOwedRetagService.sweep()`
      (`music-owed-retag.service.ts`, REQ-2, REQ-3, REQ-5, REQ-7), before the owed `findMany`:
      for each album with the mark and an `editionMbid`, find its earliest `UserMusicAlbum` owner
      (`createdAt` asc, `userId` asc); none → skip silently; not yet owed → one guarded
      `updateMany` setting `retagOwedAt`, `retagOwedById` and clearing the mark; already owed →
      clear the mark only, never write `retagOwedAt: null`; log the album id on a matched write.
      Tests in `music-owed-retag.service.spec.ts`: promoted and started when idle; no release →
      untouched (AC-2); no owner → untouched, no warning (AC-7); already owed → only the mark
      cleared; busy → owed, started on a later tick (AC-6); `editionMbid` set with no enrichment
      (dedup fold) → promoted (AC-3). → T001, T002
      *Done when:* the six tests exist and pass under `bin/npm api test`.

### Group 3 — gate, docs and verification

- [x] **T006** `[api]` Run the full gate for the slice. → T003, T004, T005
      *Done when:* `bin/cli api npx --no -- tsc --noEmit`, `bin/npm api test`, `bin/comments api`
      and `bin/cli api npx prisma migrate status` all pass; `git diff --stat
      services/api/src/schema.gql` is empty; `grep -rn "writeMusicTags" services/worker/src
      --include=*.ts` lists callers only in `music-file.job.ts` and `music-retag.job.ts` outside
      tests (AC-9).
- [x] **T007** `[docs]` Update the docs. → T006
      - Root `CLAUDE.md`, Transcode stage: since `163`, an album that had a track filed without
        its MusicBrainz identity (`157`'s deadline passed, or `150`'s fold gave it a release later)
        is retagged once automatically, through `154`'s owed-retag sweep, when the release exists;
        add `163` to the stage's spec list.
      - `services/api/CLAUDE.md`: the `music-acquisition/` notes on `MusicOwedRetagService` (two
        inputs now) and `filedWithoutIdentityAt`.
      - `docs/spec/history.md`: a new entry with the gate's counts.
      *Done when:* each file names `163` in the places listed.
- [x] **T008** `[docs]` Walk the acceptance criteria in `spec.md` with `plan.md`'s manual pass on
      the dev stack (AC-1, AC-2, AC-5, AC-6 live; AC-3, AC-4, AC-7, AC-8 through T003–T005's tests;
      AC-9 through T006), tick each box that passed, record any that could not be reached and
      why, and set `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md` and
      `status: Done` here. → T007
      *Done when:* every AC is ticked or carries a stated blocker, and the four status lines read
      as above.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
