---
title: Music Filing Awaits Enrichment — Tasks
last_updated: 2026-12-11
status: In Progress
---

# TASKS: Music Filing Awaits Enrichment (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There are no `[worker]`, `[music]` or `[infra]` tasks. The `music-file` job and its payload do not
change, so neither consumer learns about the hold.

File ownership inside `api`. This is what makes the `[P]` marks safe:

- `src/music-acquisition/filing-hold.ts` belongs to T003.
- `src/music-acquisition/music-filing-hold.service.ts` and `music-acquisition.module.ts` belong
  to T004.
- `music-conversion.service.ts` and `music-filing.service.ts` belong to T005.
- `src/music-acquisition/music-acquisition.service.ts` is touched by T005, then T007, then T009,
  in that order, never in parallel.
- `src/music/music-enrichment.service.ts`, `src/music/music.module.ts` and
  `src/music-acquisition/enrichment-priority.ts` belong to T006.
- `src/music/music-library.service.ts` belongs to T008.
- `music-torrent.service.ts` and `music-upload.service.ts` belong to T007.
- `music-download.projection.ts` and `entities/music-track-download.entity.ts` belong to T009.

## Tasks

### Group 0 — contract docs

- [x] **T001** `[docs]` Append a `## 157 — Music filing awaits enrichment` section to
      `docs/spec/graphql-contract.md`. It holds:
      - the SDL line `MusicTrackDownload.filingHeldUntil: DateTime` (nullable) with its
        description;
      - a note that no error or error key is added;
      - the rule that the field is non-null only while the row is held and its album still holds,
        valued at the album's deadline;
      - the rule that a held track's status stays `DOWNLOADED`.

      *Done when:* `grep -n "157" docs/spec/graphql-contract.md` shows the section, and its SDL
      matches `spec.md` § GraphQL Contract Delta.

### Group 1 — `api`: schema, hold, release, priority, field

- [x] **T002** `[api]` Add `MusicAlbum.filingHoldSince DateTime?` and
      `MusicTrackDownload.filingHeldAt DateTime?` to `prisma/schema.prisma`, and generate the
      migration `<ts>_music_filing_awaits_enrichment` through `bin/npm api run prisma:migrate`.
      No backfill.

      *Done when:* `git status services/api/prisma/` shows the schema and one new migration
      directory. `bin/mysql -e "show columns from music_albums like 'filingHoldSince'; show
      columns from music_track_downloads like 'filingHeldAt'"` lists both columns as nullable.

- [x] **T003** `[api]` Create `src/music-acquisition/filing-hold.ts`, a pure module (`api/plan.md`
      step 2). It exports:
      - `FILING_HOLD_MS` (10 minutes);
      - `awaitsEnrichment(album)`: `ITUNES`/`SPOTIFY`, `editionSource` not `MUSICBRAINZ`, and
        `enrichmentCheckedAt` null;
      - `holdDeadline(album)`;
      - `isHolding(album, now)`, where a null `filingHoldSince` counts as holding.

      Write `filing-hold.spec.ts` covering every case in `api/plan.md` § Tests: the source
      exclusions, a settled album, a null start, the exclusive 10-minute edge, and an expired hold
      staying expired. → T002

      *Done when:* `bin/npm api test -- filing-hold` passes. Flipping the `<` of the deadline
      comparison to `<=` makes the edge case fail.

- [x] **T004** `[api]` Create `src/music-acquisition/music-filing-hold.service.ts`
      (`MusicFilingHoldService`) and register it in `music-acquisition.module.ts`:
      - `enqueueOrHold(rowId, albumId)` (`api/plan.md` step 3): it stamps `filingHoldSince`
        first-writer-wins, marks `filingHeldAt` with a guarded `updateMany`, and calls
        `MusicConvertQueueService.enqueueFiling` only when not holding.
      - `release()` (step 5): it runs on `@Cron(EVERY_MINUTE)` plus `onApplicationBootstrap`
        with a `ticking` guard, copied from `music-owed-retag.service.ts`. It skips a holding
        album and one with `hasOpenClean`. It clears each row with a guarded `updateMany` and
        queues only when the clear counted 1, and logs the NFR-4 line once per album released at
        its deadline.
      - Export `MusicFilingService`'s `PENDING_FILING` rather than retyping it.

      Write `music-filing-hold.service.spec.ts` with the cases in `api/plan.md` § Tests. → T003

      *Done when:* `bin/npm api test -- music-filing-hold` passes. Removing the guard on the
      clearing `updateMany` makes the "two sweeps never queue twice" case fail.

- [x] **T005** `[api]` Route the four fresh-row filing call sites through
      `MusicFilingHoldService.enqueueOrHold`, keeping each `hasOpenClean` check where it is:
      - `MusicConversionService.converted()`;
      - `MusicAcquisitionService.retryFiling()`;
      - `MusicFilingService.backfill()`;
      - `MusicFilingService.enqueuePendingForAlbum()`.

      `reconcileOrphans()` is unchanged. Add one fault-injection case per site to
      `music-conversion.service.spec.ts`, `music-filing.service.spec.ts` (two) and the
      acquisition spec that covers `retryFiling`: an unsettled `ITUNES` album marks the row held
      and never calls `enqueueFiling`. → T004

      *Done when:* `bin/npm api test -- music-conversion music-filing music-acquisition` passes,
      and `grep -rn "enqueueFiling(" services/api/src --include=*.ts | grep -v spec` lists only
      `music-filing-hold.service.ts`, `reconcileOrphans` in `music-filing.service.ts`, and the
      queue service itself.

- [x] **T006** `[api] [P]` Replace `MusicEnrichmentService`'s promise chain with a two-lane serial
      queue keyed by album id (`api/plan.md` step 6):
      - `enrich`/`adoptMusicBrainz` keep their signatures and still return a promise callers
        can await;
      - a duplicate `enrich` for a queued album shares the queued entry;
      - add `prioritize(albumId)`, which never throws.

      Create `src/music-acquisition/enrichment-priority.ts` (`MUSIC_ENRICHMENT_PRIORITY`,
      `EnrichmentPriority`) and provide it in `src/music/music.module.ts` with
      `useExisting: MusicEnrichmentService`. Add the four queue cases in `api/plan.md` § Tests to
      `music-enrichment.service.spec.ts`. `reenrich` is untouched. → T003

      *Done when:* `bin/npm api test -- music-enrichment` passes, including the existing cases,
      and `MusicCatalogBackfillService`'s spec still passes unchanged.

- [x] **T007** `[api]` Call `MUSIC_ENRICHMENT_PRIORITY.prioritize(albumId)` after commit from the
      three acquisition starts (`api/plan.md` step 7):
      - `MusicAcquisitionService.acquire()`, when rows were created;
      - `MusicTorrentService.attach()`, for each album it created or joined a source for;
      - `MusicUploadService.start()`, when the session was created.

      Resolve the token lazily with `ModuleRef.get(…, { strict: false })` in one helper on
      `MusicAcquisitionService`, reused by the other two, in a `try/catch` that logs. Add one case
      per site to the existing specs: the token's `prioritize` is called with the album id, and a
      throwing token does not fail the acquisition. → T005, T006

      *Done when:* `bin/npm api test -- music-acquisition music-torrent music-upload` passes.

- [x] **T008** `[api] [P]` In `src/music/music-library.service.ts`, the write that applies an
      edition-switch target carrying `enrichmentCheckedAt: null` also writes
      `filingHoldSince: null`. `EditionSwitchAlbum`/`ALBUM_SHAPE` in `edition-switch-target.ts`
      are **not** changed. Add the assertion to the edition-switch spec. → T002

      *Done when:* `bin/npm api test -- music-library` passes. The new assertion fails when the
      `filingHoldSince: null` write is removed.

- [x] **T009** `[api]` Expose `MusicTrackDownload.filingHeldUntil` (`api/plan.md` step 9):
      - In `MusicAcquisitionService`'s view loader, select `filingHeldAt` on the rows, and
        `source`, `editionSource`, `enrichmentCheckedAt` and `filingHoldSince` on the album.
      - Extend `MusicDownloadRow` and `MusicSourceView.album` in `music-download.projection.ts`.
      - `toMusicTrackDownload` returns `holdDeadline(album)` only for a held row of a holding
        album.
      - Add the nullable `GraphQLISODateTime` field to the entity, with the spec's description,
        and regenerate `src/schema.gql` by booting `api`.

      Add the three projection cases to `music-download.projection.spec.ts`. → T003, T007

      *Done when:* `bin/cli api npx --no -- tsc --noEmit` is clean and
      `bin/npm api test -- music-download.projection` passes. `git diff services/api/src/schema.gql`
      shows only `filingHeldUntil: DateTime` (with its description) on `MusicTrackDownload`.

- [x] **T010** `[api]` Full `api` gate after the slice: `bin/cli api npx --no -- tsc --noEmit`,
      `bin/npm api test` and `bin/comments api`. → T004, T005, T006, T007, T008, T009

      *Done when:* all three are green. Report the suite count against the last
      `docs/spec/history.md` entry.

### Group 2 — `web`: show the wait

Depends on T009: the field must exist in the schema before `web` requests it.

- [x] **T011** `[web]` Read and render `filingHeldUntil` (`web/plan.md`):
      - add it to `musicTracks { … }` in `src/lib/download-fields.ts` and to the
        `MusicTrackDownload` type in `src/types/downloads.ts`;
      - add `formatTime(iso)` (local 24-hour `HH:MM`) to `src/lib/format.ts`;
      - in `MusicTrackDownloadRow.tsx`, render `t("filingHeld", { time })` under the track label
        when the field is non-null;
      - add `downloads.music.filingHeld` to `messages/es.json` and `messages/en.json` with the
        two strings in `web/plan.md`. → T009

      *Done when:* `bin/cli web npx --no -- tsc --noEmit`, `bin/npm web run lint` and
      `bin/comments web` are green. With the dev stack up, the `/downloads` page loads without a
      GraphQL error.

### Group 3 — verification and docs

- [x] **T012** `[docs]` Update the docs:
      - Add a `## Music filing awaits enrichment (157-music-filing-awaits-enrichment)` section to
        `services/api/CLAUDE.md`, covering the gate and its four sites, the release sweep, the
        two columns, the two-lane enrichment queue with `prioritize` and its token, and the
        edition-switch clear.
      - Add a line to the `128` "Boot passes" bullet saying the backfill now applies the hold.
      - Mention `filingHeldUntil` and the `filingHeld` line under the downloads section of
        `services/web/CLAUDE.md`.
      - In the root `CLAUDE.md` pipeline table, add a "Since `157`" sentence to the
        "Transcode" stage (an Apple or Spotify album's tracks are filed only once MusicBrainz
        enrichment settles or 10 minutes pass) and to the "Register title in DB" stage (an
        album being acquired is enriched first), and add `157` to both spec-ref cells.
      - Append a `157` entry to `docs/spec/history.md`.
      → T010, T011

      *Done when:* `grep -n "157" CLAUDE.md services/api/CLAUDE.md services/web/CLAUDE.md
      docs/spec/history.md` shows each addition.

- [ ] **T013** `[docs]` Run the manual pass in `plan.md` § Verification steps 1–7 on the dev stack,
      walk AC-1 to AC-9 in `spec.md` and tick each one verified. Name the blocker of any left
      unticked instead of ticking it. Then set `status: Implemented` on `spec.md`, `plan.md`,
      `api/plan.md` and `web/plan.md`, set this file to `status: Done`, and run `bin/pending-acs`.
      → T012

      *Done when:* every `status:` line under `docs/spec/features/157-*` reads
      `Implemented`/`Done`, and `bin/pending-acs --check` exits 0.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T013 | docs | The live pass ran partly on the dev stack (2026-12-11): AC-3 and AC-4 observed and ticked. Not observed: AC-1 (the two test albums had no matching MusicBrainz release, so no MusicBrainz ids to check), AC-2, AC-5 (single-track albums), AC-6 (restart came 21 s into the hold, indistinguishable from "10 min after restart"; `filingHoldSince` did survive it), AC-7, AC-8, AC-9. | A session to run the remaining steps of `plan.md` § Verification on an album MusicBrainz matches, with a 2+ track album, then tick the rest |
