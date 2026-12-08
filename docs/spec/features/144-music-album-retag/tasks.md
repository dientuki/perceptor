---
title: Music Album Genre Edit and Retag — Tasks
last_updated: 2026-12-08
status: Done            # Draft | In Progress | Done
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

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
