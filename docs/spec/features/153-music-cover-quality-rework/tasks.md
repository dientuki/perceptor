---
title: Music Cover Quality and Library Cover Rework — Tasks
last_updated: 2026-12-31
status: Done            # Draft | In Progress | Done
---

# TASKS: Music Cover Quality and Library Cover Rework (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

No `[music]` task: the `music` container is not involved. The one `[infra]` task adds Pillow to
the worker image (`../plan.md` § Approach). The worker's cover tests need that image, so they wait
for it.

The `api` tasks share `music-retag.service.ts` and are chained. The `worker` tasks share
`cover.ts`, `write-tags.ts` and `music-retag.job.ts`, and are chained too.

## Tasks

### Group 0 — constitution and contract docs

- [x] **T001** `[docs]` Amend `docs/constitution.md` Article XII exception 4 through
      `/constitution`. The amendment adds the administrator's library cover rework (cover only,
      `startMusicCoverRework` behind `AdminGuard`) and names it as the second creator of retag
      items in the Check. It bumps the version to 1.16.0 (spec NFR-1).
      *Done when:* `grep -n "153" docs/constitution.md` shows the exception text, the Check line
      and the changelog row, and the version reads 1.16.0. Done on 2026-12-10.
- [x] **T002** `[docs]` Append a `## 153 — Music cover quality and library cover rework` section
      to `docs/spec/graphql-contract.md`. It holds the SDL from `spec.md`, the cross-service rules
      (cover-only `coverPath` always null, `stageMusicRetagCover` returns null on fetch failure,
      `NO_COVER` without `reasonKey`, the worker's 75 default) and the error table.
      *Done when:* the section exists and its SDL block is identical to `spec.md`'s.

### Group 1 — `api`: schema, setting and contract

- [x] **T003** `[api]` Prisma schema and migration `153_music_cover_rework`:
      - the `MusicCoverRework` model and the `MusicCoverReworkStatus` enum;
      - `MusicAlbumRetag.coverOnly`/`noCover`/`coverReworkId`, with `ON DELETE SET NULL` and an
        index;
      - `MusicRetagOutcome.NO_COVER`.

      *Done when:* `bin/cli api npx prisma migrate status` reports the database up to date, and
      `bin/mysql -e 'show columns from music_album_retags'` lists the three new columns.
- [x] **T004** `[api]` Add the setting `music_cover_quality`:
      - the catalog entry (`int`, 1–100) and the seed row `'75'`;
      - `musicTagSettings()` returns `coverQuality` (default 75);
      - `MusicFileDetails.coverQuality: Int!`, filled by the filing claim;
      - a test in `music-file-tags.spec.ts`.

      → T003
      *Done when:* `bin/npm api run test -- music-file-tags` passes. `updateSettings` with 101 or
      `abc` answers `error.setting.out_of_range` / `expected_int`.
- [x] **T005** `[api]` Changes to `music-retag.service.ts`:
      - split a per-album `createRetag(tx, albumId, { requestedById, coverOnly, coverReworkId })`
        out of `start()`, which still throws `MUSIC_RETAG_BUSY`;
      - the cover-only claim returns `coverPath: null`, `coverOnly: true` and `coverQuality`, and
        stages nothing; a full claim returns `coverOnly: false` and `coverQuality`;
      - `NO_COVER` maps to the `noCover` counter with no `reasonKey`;
      - `latest()` returns `coverOnly` and `noCover`;
      - add the entity fields;
      - tests in `music-retag.service.spec.ts`, per `api/plan.md` § Tests.

      → T004
      *Done when:* `bin/npm api run test -- music-retag` passes. The tests include "cover-only
      claim never calls `cover.stage`" and "owner path still throws `retag_busy`".
- [x] **T006** `[api]` Worker-only `stageMusicRetagCover(id: Int!): String` on
      `music-retag.resolver.ts` (`@AllowService`, `requireService`), backed by
      `MusicRetagService.stageCover`:
      - a settled or deleted item answers `download_gone`;
      - a fetch failure returns `null`;
      - add tests.

      → T005
      *Done when:* the tests pass and `schema.gql` shows the mutation exactly as in `spec.md`.
- [x] **T007** `[api]` Add `MusicCoverReworkService`, `MusicCoverReworkResolver` and the entity:
      - `startMusicCoverRework` and `musicCoverRework` behind `AdminGuard`;
      - `start` (`assertMusicEnabled`, `error.music.cover_rework_running`, candidate albums, one
        `createRetag` transaction per album, busy albums counted, everything enqueued only at the
        end, `COMPLETED` at once with no candidates);
      - `latest` with derived counters;
      - `completeIfDone`, called from `afterRun` and from `latest`;
      - the rework's `RUNNING` is written on the first item started;
      - add the error key and register both in the module;
      - tests in `music-cover-rework.service.spec.ts` and `music-cover-rework.resolver.spec.ts`,
        per `api/plan.md` § Tests.

      → T006
      *Done when:* `bin/npm api run test` passes and the full `schema.gql` diff is exactly
      `spec.md`'s delta. That diff lists `startMusicCoverRework`, `musicCoverRework`,
      `MusicCoverRework`, `MusicCoverReworkStatus`, `NO_COVER`, `MusicAlbumRetag.coverOnly`/
      `noCover`, `MusicRetagItemDetails.coverQuality`/`coverOnly`, `MusicFileDetails.coverQuality`
      and `stageMusicRetagCover`, and nothing else.
- [x] **T008** `[api]` Slice gate.
      → T007
      *Done when:* `bin/cli api npx tsc --noEmit`, `bin/npm api run test` and `bin/comments api`
      are all green.

### Group 1b — worker image (parallel with Group 1)

- [x] **T009** `[infra] [P]` Add `py3-pillow` (apk) to `services/worker/Dockerfile`'s `base`
      stage, next to the `py3-numpy`/mutagen lines, with a `# Spec 153` locator comment.
      *Done when:* `bin/build dev worker` succeeds and `bin/cli worker python3 -c "import PIL;
      print(PIL.__version__)"` prints a version (after `bin/dev -d` recreates the worker).

### Group 2 — consumers

Every task here depends on the contract it consumes being produced (T008) or, for the worker's
Python and cover code, on the image (T009).

- [x] **T010** `[worker]` Add `python/music_cover.py`:
      - `prepare`: Pillow, EXIF transpose, centre crop, Lanczos down and never enlarge, JPEG at
        `quality`;
      - `extract`: the front cover only (APIC/FLAC/Ogg picture type 3, MP4 `covr`), answering its
        width and height or "not found".

      `cover.ts` changes:
      - `prepareMusicCover` gains `quality` and always re-encodes;
      - `usableAsIs` and `coverResizeArgs` are removed;
      - add `musicCoverQuality()` and `extractEmbeddedCover()`;
      - share one spawn helper with `writeMusicTags`.

      Rewrite `cover.spec.ts` per `worker/plan.md` § Tests (re-encode of a fitting JPEG,
      quantization tables at 50/75/95, crop, never enlarge, quality default, extraction per
      container, back-cover-only means not found).
      → T009
      *Done when:* `bin/npm worker run test -- cover` passes inside the rebuilt image.
- [x] **T011** `[worker]` Add the `coverOnly` mode of `python/music_tag.py` (replace only the front
      cover(s), keep every other frame, comment or atom) and `WriteMusicTagsInput.coverOnly`. In
      `write-tags.spec.ts`, over the four real containers, assert that every tag except the front
      cover is equal after the write, `PERCEPTOR_*` included, and that a back cover survives.
      → T010
      *Done when:* `bin/npm worker run test -- write-tags` passes.
- [x] **T012** `[worker]` Contract and job changes:
      - `api/music-file-reports.ts` and `api/music-retag-reports.ts` gain `coverQuality`,
        `coverOnly`, `NO_COVER` and `stageMusicRetagCover()`;
      - `music-file.job.ts` passes the quality;
      - `music-retag.job.ts` gets its cover-only branch, which chooses the picture in REQ-7's
        order;
      - `music-retag.job.spec.ts` cases per `worker/plan.md` § Tests.

      → T008, T011
      *Done when:* `bin/npm worker run test -- music-retag` passes. Its cases include "large
      embedded cover never calls `stageMusicRetagCover`", "null falls back to the small embedded
      picture", "nothing anywhere reports `NO_COVER` with the file's sha256 unchanged" and
      "missing file reports `MISSING` before any extraction".
- [x] **T013** `[worker]` Slice gate.
      → T012
      *Done when:* `bin/cli worker npx tsc --noEmit`, `bin/npm worker run test` and
      `bin/comments worker` are all green.
- [x] **T014** `[web] [P]` Add types and actions:
      - in `types/music.ts`, `MusicCoverRework`, its status, `MusicAlbumRetag.coverOnly`/`noCover`
        and `NO_COVER`;
      - a new `actions/music-cover-rework.ts` (`getMusicCoverRework`, `startMusicCoverRework`);
      - the album retag selection in `actions/music.ts` gains `coverOnly noCover`.

      → T008
      *Done when:* `bin/cli web npx tsc --noEmit` passes.
- [x] **T015** `[web]` Settings → Música:
      - the quality input in `MusicTagsPanel.tsx` (1–100, inline setting errors as for the size);
      - a new `MusicCoverReworkBlock.tsx` with a confirmation, the button disabled while open, the
        `cover_rework_running` notice and status plus counts that poll every 4 s only while
        `QUEUED`/`RUNNING`;
      - wire it through `settings/page.tsx` and `SettingsForm.tsx`;
      - en/es copy.

      → T014
      *Done when:* `bin/cli web npx tsc --noEmit` and `bin/cli web node scripts/check-messages.mjs`
      pass. Settings → Música shows "Calidad de la portada" = 75 and the "Rehacer portadas de la
      biblioteca" block.
- [x] **T016** `[web]` Album page: in `AlbumRetagStatus.tsx`, label a `coverOnly` retag
      "Actualizando portada" and show the `noCover` count with "Sin portada disponible; el archivo
      no se tocó.". A full retag renders unchanged. Add en/es copy.
      → T014
      *Done when:* typecheck and `check-messages.mjs` pass.
- [x] **T017** `[web]` Slice gate.
      → T015, T016
      *Done when:* `bin/cli web npx tsc --noEmit`, `bin/npm web run lint`,
      `bin/cli web node scripts/check-messages.mjs` and `bin/comments web` are all green.
      Note 2026-12-10: lint fails with 133 errors and 65 warnings that `HEAD` has too; this
      feature adds none. Everything else is green.

### Group 3 — verification and docs

- [x] **T018** `[docs]` Manual pass on the dev stack (music filed to `Music-dev`, never the shared
      production library), following `plan.md` § Verification steps 1–11:
      - AC-1, AC-2: the setting and the quality of a newly filed cover;
      - AC-3, AC-4: the rework, with tags and audio unchanged, and no external request when the
        embedded cover is large;
      - AC-5, AC-6, AC-7: adopted, no cover, read-only;
      - AC-8, AC-9: busy album and `retag_running`, double start and non-admin;
      - AC-10: worker kill and `api` restart;
      - AC-11: one notify per changed album;
      - AC-12: the grep;
      - AC-13: a new download waits, then files.

      → T013, T017
      *Done when:* each AC has its observed result written next to it in `spec.md` (or the
      blocker, if one cannot be reached).
- [x] **T019** `[docs]` Update the root `CLAUDE.md`:
      - the Transcode row's music filing sentence: `153`'s cover quality and no pass-through;
      - the Notify media server row: the rework's one notify per changed album;
      - the spec refs.

      Update `services/api/CLAUDE.md` (the rework module and `stageMusicRetagCover`) and
      `services/worker/CLAUDE.md` (`music_cover.py`, the cover-only retag mode, Pillow in the
      image), and `services/web/CLAUDE.md` if it maps Settings panels.
      → T018
      *Done when:* `grep -n "153" CLAUDE.md services/*/CLAUDE.md` shows each entry.
- [x] **T020** `[docs]` Walk the acceptance criteria in `spec.md` and tick each one T018 verified.
      Set `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`, and
      `status: Done` here. Append the measurement to `docs/spec/history.md` and run
      `bin/pending-acs`.
      → T019
      *Done when:* `grep -n "^status" docs/spec/features/153-*/{spec,plan}.md
      docs/spec/features/153-*/*/plan.md` shows `Implemented` on all five files, and
      `bin/pending-acs --check` exits 0.

## Amendments 0.2.0 tasks

Spec REQ-14, AC-14, AC-15. Plans: `plan.md`, `api/plan.md` and `worker/plan.md`, each under "Amendments 0.2.0". `web`, `music` and
`infra` have no work. There is no migration and no constitution change.

### Group 4 — contract

- [x] **T021** `[docs]` Update the `153` section of `docs/spec/graphql-contract.md`:
      - add `coverCopyFrom: String` and `coverCandidates: [String!]!` to `MusicRetagItemDetails`, with the spec's descriptions;
      - replace the cross-service rule that describes REQ-7's order with the five steps of spec § Amendments 0.2.0, plus the
        skipped candidate and the missing-field rules;
      - say that `api` must be deployed before, or with, the `worker`.

      *Done when:* the two fields' SDL is identical to the spec's, and the section no longer says that the item's own embedded picture
      decides.

### Group 5 — `api` and `worker`

The contract is frozen, so both slices can be written at the same time. The worker must not **run** against an `api` without T022.

- [x] **T022** `[api] [P]` Add both fields to the `MusicRetagItemDetails` entity and fill them in `MusicRetagService.claim()`, per
      `api/plan.md` § Amendments 0.2.0 Steps. Add that plan's cases to `music-retag.service.spec.ts`.
      → T021
      *Done when:* `bin/cli api npx --no -- tsc --noEmit` reports 0 errors, `bin/npm api test` and `bin/comments api` pass, and the
      `schema.gql` diff shows only the two fields. Ordering by descending id, dropping the `retagId` filter and dropping the adopted filter
      were each tried and made a case fail.
- [x] **T023** `[worker] [P]` Add both fields to `src/api/music-retag-reports.ts` (type and query), and make `chooseCover()` in
      `src/jobs/music-retag.job.ts` copy first and then take the largest candidate, per `worker/plan.md` § Amendments 0.2.0 Steps. Add
      that plan's cases to `music-retag.job.spec.ts`, and update its header comment.
      → T021
      *Done when:* `bin/cli worker npx --no -- tsc --noEmit` reports 0 errors, and `bin/npm worker run test` and `bin/comments worker`
      pass. Passing the copy through `prepareMusicCover()` and keeping the first candidate instead of the largest were each tried and made
      a case fail.
- [x] **T024** `[worker]` Add the byte-equality case to `src/music/cover.spec.ts`, with the real scripts: for MP3, Ogg/Opus, FLAC and M4A,
      a picture extracted from one file, written with `coverOnly` into another that held a different one, and extracted again has the same
      bytes.
      → T023
      *Done when:* `bin/npm worker run test -- cover` passes inside the worker image, with the four cases run and not skipped.

### Group 6 — verification and docs

- [x] **T025** `[docs]` Manual pass on the dev stack, per `plan.md` § Amendments 0.2.0 › Verification, on a throwaway album. The rework
      rewrites every album of the library it runs on, so confirm first that `path_music` is `Music-dev`, and ask the user before pressing
      the button.
      - AC-14: two different artworks, both large enough, end as one `sha256sum`.
      - AC-15: with the catalog hosts blocked, a 300 px first picture loses to a 1000 px one.
      - AC-4 again: no staging request for an album whose largest picture is big enough.
      - AC-5 again: an adopted file keeps its `sha256sum`.
      - AC-13, still open from 0.1.0: only if the user allows a second album to be downloaded while the rework runs.

      → T022, T024
      *Done when:* AC-14 and AC-15 have their observed result, or the named blocker, written under them in `spec.md`; and AC-13 is either
      observed or still marked as not verified.
      *2026-12-31: the user declined the rework on the dev library. AC-14, AC-15 and AC-13 stay marked not verified; AC-4 and AC-5 were not observed again.*
- [x] **T026** `[docs]` Update the docs:
      - `services/api/CLAUDE.md` § Music library cover rework: the two fields and which item is the source;
      - `services/worker/CLAUDE.md`: the cover-only order (copy, largest candidate, staged, largest at any size);
      - root `CLAUDE.md`, the Transcode row's `153` sentence: one picture per album, the largest one, since `153` 0.2.0.

      → T025
      *Done when:* `grep -n "coverCandidates" services/api/CLAUDE.md services/worker/CLAUDE.md` finds both, the root row names `153` 0.2.0,
      and none of the three says that each file keeps its own picture.
- [x] **T027** `[docs]` Close:
      - tick each criterion T025 verified, and only those;
      - set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `worker/plan.md`, and `status: Done` here;
      - append the measurement to the top of `docs/spec/history.md`;
      - run `bin/pending-acs`.

      → T026
      *Done when:* `grep -n "^status"` over the feature's `spec.md` and plan files shows `Implemented` on all five, and
      `bin/pending-acs --check` exits 0.

**Critical path:** T021 → T023 → T024 → T025 → T026 → T027 (T022 runs beside T023 and must be done before T025).

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
