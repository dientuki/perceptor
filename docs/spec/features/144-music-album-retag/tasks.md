---
title: Music Album Genre Edit and Retag — Tasks
last_updated: 2026-12-12
status: Done                # T001..T030 Done
---

# TASKS: Music Album Genre Edit and Retag (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

No `[music]` or `[infra]` task: the `music` container is not involved, and the retag runs on the
worker's existing `music-convert` queue with the image's existing Python and mutagen.

The `api` tasks share `music-filing.service.ts` and `music-acquisition.service.ts` and are chained.
The `worker` tasks only need the frozen contract to be written and unit-tested, but they cannot be
run end to end before T008.

## Tasks

### Group 0 — constitution and contract docs

- [x] **T001** `[docs]` Amend `docs/constitution.md` Article XII through `/constitution`: add
      exception 4 (a music file Perceptor filed may have its tags and embedded cover rewritten in
      place, only through the album retag an owner asks for; audio never touched; nothing copied,
      renamed or deleted; adopted files never touched; non-atomic risk accepted as for exception 3;
      pre-check and post-check audio comparison; a mismatch is reported, never re-written), and its
      **Check** lines naming `retagMusicAlbum` as the only `api` operation creating retag items and
      `services/worker/src/jobs/music-retag.job.ts` as the only in-place music writer. Bump the
      constitution version.
      *Done when:* `grep -n "144" docs/constitution.md` shows the exception and its check, and the
      version line changed.
- [x] **T002** `[docs]` Append a `## 144 — Music album genre edit and retag` section to
      `docs/spec/graphql-contract.md`: the SDL from `spec.md`, the cross-service rules (null resets,
      provenance always from the file, no cancel message, `retag_running` reused on acquisition entry
      points, `total` includes adopted) and the error table. → T001
      *Done when:* the section exists and its SDL matches `spec.md` § GraphQL Contract Delta line for line.

### Group 1 — schema and contract (`api`)

- [x] **T003** `[api]` Prisma schema and migration `<ts>_music_album_retag`:
      `MusicAlbumGenreOverride`, `MusicTrack.fileAdopted`, `MusicAlbumRetag`,
      `MusicAlbumRetagItem`, enums `MusicAlbumRetagStatus`/`MusicRetagOutcome`; hand-add the
      `fileAdopted` backfill `UPDATE` (true only for a track with `filePath` and no
      `music_track_downloads` row with `filedAt` not null). → T001
      *Done when:* `bin/cli api npx prisma migrate status` reports up to date, and
      `bin/mysql -e "select fileAdopted, count(*) from music_tracks where filePath is not null group by 1"`
      shows the adopted tracks as `1` on a dev database with an adopted album.
- [x] **T004** `[api]` Record adoption: `adoptHeld` sets `fileAdopted: true` with `filePath`;
      `MusicFilingService.filed()` sets `fileAdopted: adopted`. → T003
      *Done when:* new cases in `music-acquisition.service.spec.ts` and `music-filing.service.spec.ts`
      (both adoption paths true, a real filing false) pass with `bin/npm api run test`.
- [x] **T005** `[api]` Extract the tag builder from `MusicFilingService.tags()`/`genres()` into
      `src/music-acquisition/music-file-tags.ts`, taking provenance as optional input, with the
      filing genres = hand list by `position`, else today's album-then-artist rule, cut at
      `music_genres_max`. `details()` uses it unchanged. Extract `settleAlbum`'s notify body into a
      reusable method. → T004
      *Done when:* every existing `music-filing.service.spec.ts` case passes untouched, and the new
      `music-file-tags.spec.ts` (hand list order, catalog fallback, artist fallback, cut, null
      provenance) passes.
- [x] **T006** `[api]` Display genres and library view: `GENRE_INCLUDE`/`toMusicAlbum` in
      `src/music/rows.ts` return the hand list when present plus `genresEdited`;
      `MusicLibraryService.page`'s `GENRES` count and `genre` filter use one effective-genre
      where-builder. → T005
      *Done when:* `rows.spec.ts` and `music-library.service.spec.ts` show an album with an override
      listed and counted under its hand genre and not under its catalog genre.
- [x] **T007** `[api]` `setMusicAlbumGenres` (new `src/music/music-album-genres.service.ts` +
      resolver field): user only, `assertMusicEnabled`, ownership → `not_available`, validation →
      `error.music.genres_invalid`, replace or (`null`) delete overrides in one transaction, reusing
      `ensureGenres`; `MusicAlbum.genresEdited`. Enrichment/backfill tests asserting the override
      survives a pass. → T006
      *Done when:* `music-album-genres.service.spec.ts` (0, 11, blank, 192 chars, case-duplicates,
      replace, reset, non-owner) and the enrichment/backfill override cases pass; `schema.gql`
      shows `setMusicAlbumGenres` and `genresEdited` exactly as in `spec.md`.
- [x] **T008** `[api]` Retag run and items: `MusicRetagService` + `music-retag.resolver.ts`
      (`retagMusicAlbum`, `musicRetagItem`, `musicRetagItemStarted`, `musicRetagItemFinished`,
      `MusicAlbum.lastRetag`), `MUSIC_RETAG_JOB`/`MusicRetagJob` in `queue/types.ts`,
      `enqueueRetag`/`withdrawRetag`, the seven error keys, cover staging/drop and the single notify
      when `retagged > 0`, as `api/plan.md` Steps 7–8 and 11–12. → T007
      *Done when:* `music-retag.service.spec.ts` covers `retag_running`, `retag_busy`, adopted tracks
      never itemised, zero-item run completed, duplicate finish idempotent, removed album →
      `download_gone`, notify only when `retagged > 0`; `git diff services/api/src/schema.gql` matches
      the spec delta and nothing else.
- [x] **T009** `[api]` Orphan reconciliation: `MusicRetagService.reconcileOrphans()` (requeue once,
      then `FAILED`/`error.music.retag_interrupted`; re-enqueue never-started items of an open run)
      wired into `ProcessJobsService.reconcileOrphanedEncodes`. → T008
      *Done when:* spec cases for first and second orphaning pass, and a run with every item
      settled reads `COMPLETED`.
- [x] **T010** `[api]` REQ-12 refusal: `assertNotRetagging(tx, albumId)` after `lockAlbum` in the
      acquisition entry points only (`acquire` paths, `setYoutube`, `retry`, the fallback service's
      two points, torrent/magnet single and checklist adds, `lockEdition`). → T008
      *Done when:* spec cases show `error.music.retag_running` from an album download, a magnet add
      and an edition switch during a retag, and Stop/Play on the same album still succeeding;
      `bin/cli api npx tsc --noEmit` clean, `bin/npm api run test` green, `bin/comments api` clean.

### Group 2 — consumers

Both depend on the contract produced in Group 1.

- [x] **T011** `[worker] [P]` Move `audioPacketMd5` to `src/music/audio-packet-md5.ts`; add
      `keepProvenance` and `keepCoverWhenNone` to `write-tags.ts` and `python/music_tag.py` (all four
      writers; both default off). → T002
      *Done when:* `src/music/write-tags.spec.ts` (real script, mp3/ogg-opus/flac/m4a) shows the
      five `PERCEPTOR_*` kept byte for byte, `VERSION` included, the picture kept with no cover sent,
      and the existing "drops on rewrite" cases still passing; `music-file.job.spec.ts` green.
- [x] **T012** `[worker]` `src/jobs/music-retag.job.ts`, `src/api/music-retag-reports.ts`, the
      `MUSIC_RETAG_JOB` type and its dispatch in `src/index.ts`'s `musicConvertWorker`, and the three
      worker error keys, as `worker/plan.md` Step 6–7. → T011, T008
      *Done when:* `music-retag.job.spec.ts` covers missing → `MISSING` with no write, read-only →
      `retag_unwritable` with bytes unchanged, md5 mismatch → `retag_audio_changed` with one write
      only, `download_gone` → no report, outside-root refused; `bin/cli worker npx tsc --noEmit`,
      `bin/npm worker run test` and `bin/comments worker` clean.
- [x] **T013** `[web] [P]` Types and actions: `MusicAlbum.genresEdited`/`lastRetag` and the retag
      types in `src/types/music.ts`; album query fields; `setMusicAlbumGenresAction`,
      `retagMusicAlbumAction` in `src/actions/music.ts`; `music.retag.*` copy and the seven
      `error.music.*` keys in `messages/es.json` and `messages/en.json`. → T008
      *Done when:* `bin/cli web npx tsc --noEmit` clean and the album page still renders for an album
      with no retag.
- [x] **T014** `[web]` `RetagAlbumButton`, `RetagAlbumModal` (ordered genre editor, reset, save,
      "Actualizar etiquetas") and `AlbumRetagStatus` (progress, counts, failures; `router.refresh()`
      every 4 s only while `QUEUED`/`RUNNING`), mounted on the album page, as `web/plan.md`. → T013
      *Done when:* typecheck, `bin/npm web run lint` and `bin/comments web` clean; on the dev stack an
      owner sees the button, edits genres and sees the hand list on reload, and the network tab is
      quiet once a run finishes.

### Group 3 — verification and docs

- [x] **T015** `[docs]` Manual pass AC-1…AC-13 per `plan.md` § Verification, on a dev stack with
      `path_music` pointed at a throwaway folder first (dev shares the production library). Record
      results; anything unreachable goes to `docs/spec/pending-acs.md` with its blocker. → T009,
      T010, T012, T014
      *Done when:* each AC is ticked or listed with a named blocker.
- [x] **T016** `[docs]` Update the root `CLAUDE.md` pipeline table (Register title in DB: hand
      genres; Transcode: the `music-retag` job; Notify media server: one notify per retag),
      `services/api/CLAUDE.md` (genre override, retag module), `services/worker/CLAUDE.md`
      (`music-retag` job, the two `music_tag.py` flags) and `services/web/CLAUDE.md` (album retag
      button/modal); append the measurement entry to `docs/spec/history.md`. → T015
      *Done when:* `grep -n "144" CLAUDE.md services/*/CLAUDE.md docs/spec/history.md` hits each file.
- [x] **T017** `[docs]` Walk the acceptance criteria in `spec.md`, tick each box, set
      `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`, `status: Done` here,
      and run `/pending-acs`. → T016
      *Done when:* `grep -n "^status" docs/spec/features/144-*/*.md docs/spec/features/144-*/*/plan.md`
      shows `Implemented`/`Done`, and `bin/pending-acs --check` exits 0.

## AC coverage

| AC | Built by | Proven in |
| :-- | :-- | :-- |
| AC-1 | T006, T007, T014 | T015 |
| AC-2, AC-3 | T005, T008, T011, T012 | T015 |
| AC-4 | T007 | T007 tests, T015 |
| AC-5 | T003, T004, T008 | T015 |
| AC-6, AC-7 | T012 | T012 tests, T015 |
| AC-8 | T008, T010 | T015 |
| AC-9 | T007 | T007 tests, T015 |
| AC-10 | T005, T008 | T015 |
| AC-11 | T009 | T009 tests, T015 |
| AC-12 | T008, T011 | T015 |
| AC-13 | T001, T012 | T015 |

---

# 0.2.0 — hand album title and folder rename

Still no `[music]` or `[infra]` task: the rename runs on the worker's existing `music-convert`
queue with nothing new in the image. The `api` tasks share `music-retag.service.ts`,
`music-library-paths.service.ts` and `rows.ts` and are chained. `worker` and `web` start only
after the `api` operation each one calls exists.

### Group 4 — constitution and contract docs

- [x] **T018** `[docs]` Article XII exception 7 and the fifth case of exception 4, through
      `/constitution` (NFR-7).
      *Done when:* `docs/constitution.md` reads `version: 1.19.0` and holds "A seventh, the only
      rename of a library folder" and its three checks. **Done 2026-12-12.**
- [x] **T019** `[docs]` Add a `### 0.2.0 — hand album title` subsection to
      `docs/spec/graphql-contract.md` § 144: the 0.2.0 SDL from `spec.md`, the cross-service rules
      (null resets; the title changes only in `musicAlbumRenamed`'s transaction; items exist only
      after the rename; `api` settles `UNCHANGED` itself; the job `music-album-rename` with payload
      `{ retagId: number }` on `music-convert`; `musicAlbumRenamed` idempotent), and the five new
      error rows.
      *Done when:* `grep -n "setMusicAlbumTitle\|music-album-rename" docs/spec/graphql-contract.md`
      hits that subsection.

### Group 5 — schema and contract (`api`)

- [x] **T020** `[api]` Migration `<ts>_music_album_title_override` (`titleOverride`, the six
      rename columns on `music_album_retags`, enum `MusicAlbumRenameOutcome`); new
      `src/music/album-title.ts` (`effectiveAlbumTitle`, `validHandTitle`); `toMusicAlbum` returns
      the effective `title`, `catalogTitle`, `titleEdited`; entity fields. Tests: `album-title.spec.ts`,
      `rows.spec.ts`. → T019
      *Done when:* `bin/cli api npx prisma migrate status` is up to date, both specs pass, and
      `schema.gql` shows `catalogTitle: String!` and `titleEdited: Boolean!` on `MusicAlbum`.
- [x] **T021** `[api]` Switch every display reader and the library writer to
      `effectiveAlbumTitle`: `calendar.service.ts`, `music-download.projection.ts` (and the select
      at `music-acquisition.service.ts:1483`), `music-library.service.ts` (row title; `search`
      also matches `titleOverride`), `music-new-releases.service.ts` if it does not map through
      `toMusicAlbum`, and `music-file-tags.ts`'s `album`. Leave every catalog reader alone and prove
      it: `music-enrichment.service.spec.ts` (with a hand title, `findMusicBrainz` gets the catalog
      title and enrichment never writes `titleOverride`) and `music-reports.service.spec.ts`
      (`MusicTrackDownloadDetails.albumTitle` is the catalog title). → T020
      *Done when:* `bin/npm api run test` passes, and
      `grep -rln "titleOverride\|effectiveAlbumTitle" services/api/src --include=*.ts` lists no file
      under `music/catalog/` nor `music-enrichment`, `music-album-dedup`, `music-catalog-link`,
      `torrent-assign`, `music-reports`, `music-fallback`.
- [x] **T022** `[api]` `MusicLibraryPathsService`: `folderFor` uses the effective title;
      `renamedFolder(albumId, title)` (parent = `dirname(libraryFolder)`, last segment of
      `albumFolder()`, `null` when unchanged); `targetTaken(to, from)` (same `dev`+`ino` is free).
      Tests per `api/plan.md` § Tests (three layouts, year suffix, compilation parent, unchanged,
      unfiled album, same inode). → T021
      *Done when:* `music-library-paths.service.spec.ts` passes with those cases.
- [x] **T023** `[api]` The rename step of the retag in `MusicRetagService`: extract
      `createItems`; `startRename`; `claimRename` (moves the run to `RUNNING`); `renamed`
      (one transaction: `libraryFolder`, `filePath` prefix with trailing `/` and escaped `LIKE`,
      `titleOverride`, rename columns; then items); `FAILED` completes with nothing changed;
      `afterRun` notifies the parent via the new `MusicFilingService.notifyFolder` when renamed;
      `reconcileOrphans` re-enqueues a pending rename; `latest()` maps `rename`. Queue:
      `MUSIC_ALBUM_RENAME_JOB`, `musicAlbumRenameJobId`, `enqueueAlbumRename`. Resolver:
      `musicAlbumRename`, `musicAlbumRenamed` (service only). Error keys `MUSIC_RENAME_REFUSED`,
      `MUSIC_RENAME_FAILED`. Tests per `api/plan.md` § Tests (`music-retag.service.spec.ts`).
      → T022
      *Done when:* `music-retag.service.spec.ts` passes the rename cases (sibling `Album 2` not
      rewritten; adopted and `Disc 2/` paths rewritten; duplicate report; notify once with 0
      retagged; removed album → `download_gone`) and `schema.gql` holds both service operations and
      `MusicAlbumRetag.rename`.
- [x] **T024** `[api]` `setMusicAlbumTitle`: new `MusicAlbumTitleService` and its resolver, every
      branch of `api/plan.md` § Steps 5 (reset, equal, unfiled, same segment, target taken, busy,
      rename), error keys `MUSIC_TITLE_INVALID`, `MUSIC_RENAME_TARGET_EXISTS`. Tests:
      `music-album-title.service.spec.ts`. → T023
      *Done when:* the spec passes, `bin/cli api npx tsc --noEmit` and `bin/comments api` are clean,
      and the `schema.gql` diff since T019 equals the spec's 0.2.0 delta and nothing else.

### Group 6 — consumers

- [x] **T025** `[worker] [P]` `music-album-rename` job per `worker/plan.md`:
      `src/queue/types.ts`, `src/api/music-album-rename-reports.ts`, `src/music/rename-target.ts`,
      `src/jobs/music-album-rename.job.ts`, the `index.ts` branch, the two error keys. Tests against
      a real `mkdtemp` tree: `rename-target.spec.ts`, `music-album-rename.job.spec.ts`. → T023
      *Done when:* `bin/cli worker npx tsc --noEmit`, `bin/npm worker run test` and
      `bin/comments worker` pass, and `grep -rn "rename(" services/worker/src --include=*.ts`
      shows a directory rename only in `music-album-rename.job.ts`.
- [x] **T026** `[web] [P]` Types and actions: `MUSIC_ALBUM` query adds `catalogTitle`,
      `titleEdited`, `lastRetag.rename`; `setMusicAlbumTitleAction`; the four new `errors.music.*`
      keys in `messages/en.json` and `messages/es.json` (es verbatim from the spec). → T024
      *Done when:* `bin/cli web npx tsc --noEmit` passes and the album page still renders.
- [x] **T027** `[web]` Title input with "Restaurar" in `RetagAlbumModal`, props through
      `RetagAlbumButton` and the album page, the rename line in `AlbumRetagStatus` (no counters
      while `total` is 0), and `AlbumAcquisitionButtons`' `albumTitle` set to `catalogTitle`.
      → T026
      *Done when:* `bin/npm web run lint` and `bin/comments web` pass, and on the dev stack the
      dialog saves a title, shows `title_invalid` inline for a blank title, and the page shows the
      retag status line "Renombrando la carpeta…" then the counters.

### Group 7 — verification and docs

- [x] **T028** `[docs]` Manual pass AC-14…AC-22 per `plan.md` § Verification (0.2.0), with
      `path_music` on a throwaway folder first. Anything unreachable goes to
      `docs/spec/pending-acs.md` with its blocker. → T025, T027
      *Done when:* each of AC-14…AC-22 is ticked or listed with a named blocker.
- [x] **T029** `[docs]` Root `CLAUDE.md`: Register title in DB (hand album title, catalog title
      kept for matching), Transcode (the `music-album-rename` job; "an album's folder never moves"
      gains its exception), Notify media server (parent folder after a rename);
      `services/api/CLAUDE.md` (`titleOverride`/`effectiveAlbumTitle`, `folderFor`/`renamedFolder`,
      the rename step of the retag); `services/worker/CLAUDE.md` (the job, exception 7);
      `services/web/CLAUDE.md` (title in the retag dialog); a measurement entry in
      `docs/spec/history.md`. → T028
      *Done when:* `grep -n "music-album-rename\|titleOverride" CLAUDE.md services/*/CLAUDE.md
      docs/spec/history.md` hits each of those files.
- [x] **T030** `[docs]` Tick REQ-16…REQ-22, NFR-8, NFR-9 and AC-14…AC-22 in `spec.md`; set
      `status: Implemented` on `spec.md`, `plan.md` and each `<svc>/plan.md` (dropping the "0.2.0
      not yet" notes), `status: Done` here; run `/pending-acs`. → T029
      *Done when:* `grep -n "^status" docs/spec/features/144-*/*.md docs/spec/features/144-*/*/plan.md`
      shows `Implemented`/`Done`, and `bin/pending-acs --check` exits 0.

## AC coverage (0.2.0)

| AC | Built by | Proven in |
| :-- | :-- | :-- |
| AC-14 | T020, T021, T023, T024, T025, T027 | T028 |
| AC-15 | T021 | T021 tests, T028 |
| AC-16 | T022, T024, T027 | T028 |
| AC-17 | T022, T024 | T024 tests, T028 |
| AC-18 | T024 (reuses `busyReason`/`isRetagging`) | T024 tests, T028 |
| AC-19 | T023, T025 | T025 tests, T028 |
| AC-20 | T022, T024 | T022 tests, T028 |
| AC-21 | T023 | T023 tests, T028 |
| AC-22 | T018, T025 | T025, T028 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
