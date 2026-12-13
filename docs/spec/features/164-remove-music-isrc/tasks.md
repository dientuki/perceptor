---
title: Remove ISRC From Music — Tasks
last_updated: 2026-12-13
status: Done
---

# TASKS: Remove ISRC From Music (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

This feature only **removes** contract fields, so the usual order is reversed (`plan.md` § Order of
Work): the consumers stop selecting the fields first, while `api` still serves them, and `api`
removes them last. A consumer task never depends on an `api` task here; the `api` task that drops
the fields depends on every consumer.

## Tasks

### Group 1 — consumers stop asking

The contract is frozen (`spec.md` Approved) and the fields still exist on `api`, so the three run in
parallel.

- [x] **T001** `[web] [P]` Remove `isrcs` from `TRACK_FIELDS` in `services/web/src/actions/music.ts`
      and from the `MusicTrack` interface in `services/web/src/types/music.ts` (`web/plan.md`).
      *Done when:* `bin/cli web npx --no -- tsc --noEmit`, `bin/npm web run lint` and
      `bin/comments web` pass, and `grep -rni isrc services/web/src` prints nothing.
- [x] **T002** `[music] [P]` Remove `isrcs` from the `MusicTrackDownloadDetails` type and query in
      `services/music/src/api/music-reports.ts`, and from the `music-track.job.spec.ts` fixture
      (`music/plan.md`).
      *Done when:* `bin/cli music npm test`, `bin/cli music npx --no -- tsc --noEmit -p
      tsconfig.build.json` and `bin/comments music` pass, and `grep -rni isrc services/music/src`
      prints nothing.
- [x] **T003** `[worker] [P]` Remove `isrc` from the `MusicFileTags` selections in
      `src/api/music-file-reports.ts` and `src/api/music-retag-reports.ts` and from the
      `MusicFileTags` interface in `src/music/write-tags.ts`; remove the three writers in
      `python/music_tag.py` (Vorbis `ISRC`, ID3 `TSRC`, MP4 freeform `ISRC`) and the `TSRC` import
      if it becomes unused; update the `music-file.job.spec.ts` fixture (`worker/plan.md`).
      *Done when:* `bin/cli worker npx --no -- tsc --noEmit -p tsconfig.build.json` passes and
      `grep -rni isrc services/worker/src/api services/worker/src/music/write-tags.ts
      services/worker/python` prints nothing.
- [x] **T004** `[worker]` In `src/music/write-tags.spec.ts`, drop `isrc` from `FULL`, turn the
      assertions that the tag is written into assertions that `isrc`/`tsrc` are absent for every
      format, and add a case where a file already carrying an `ISRC` (written with mutagen first)
      comes out with none after `writeMusicTags`, for Opus, FLAC, MP3 and M4A (REQ-1, AC-2).
      → T003
      *Done when:* `bin/npm worker test` passes, including the new case for the four formats, and
      `bin/comments worker` passes.

### Group 2 — `api` removes the fields, the column and the read

Depends on every consumer: once these land, a selection of a removed field fails validation.

- [x] **T005** `[api]` Drop `MusicTrack.isrcs` from `prisma/schema.prisma` and create the migration
      `remove_music_track_isrcs` with `bin/cli api npx prisma migrate dev --name
      remove_music_track_isrcs` (REQ-3, NFR-2). Take the `music_tracks` row count before.
      → T001, T002, T003
      *Done when:* the generated `migration.sql` is the single `ALTER TABLE music_tracks DROP COLUMN
      isrcs`, `bin/cli api npx prisma migrate status` reports nothing pending,
      `bin/mysql -e 'show columns from music_tracks'` lists no `isrcs`, and the row count is unchanged.
- [x] **T006** `[api]` Stop reading ISRCs: remove `isrcs` from the `inc` parameter in
      `src/clients/musicbrainz/client.ts`, from `MbRawRecording`/`MbTrack` in `types.ts`, from the
      MusicBrainz, iTunes and Discogs mappers and from `CatalogTrack` in
      `src/music/catalog/types.ts`; then from `rows.ts` (`toMusicTrack`, `trackData`),
      `music-enrichment.service.ts` (the clear and `writeTracks`), `spotify-album-registrar.ts`
      and `edition-switch-target.ts` (`TRACK_SHAPE`, `serializeEditionSwitchTarget`) (REQ-2,
      REQ-3). → T005
      *Done when:* `bin/cli api npx --no -- tsc --noEmit` reports no error in those files.
- [x] **T007** `[api]` Remove the three GraphQL fields: `MusicTrack.isrcs`
      (`music/entities/music-track.entity.ts`), `MusicTrackDownloadDetails.isrcs` (its entity and
      its builder in `music-reports.service.ts`) and `MusicFileTags.isrc` (its entity and
      `isrc: strings(track.isrcs)[0]` with `TaggedTrack.isrcs` in `music-file-tags.ts`) (REQ-1,
      REQ-4). → T006
      *Done when:* `bin/cli api npx --no -- tsc --noEmit` passes, and the regenerated
      `src/schema.gql` diff removes exactly those three lines and nothing else.
- [x] **T008** `[api]` Update the tests and fixtures: every `isrcs` in the specs listed in
      `api/plan.md` and in `testing/music-harness.ts` / `testing/music-prisma.fake.ts`;
      `music-filing.service.spec.ts` asserts the built `MusicFileTags` has no `isrc` key;
      `client.spec.ts` asserts `inc` has no `isrcs` and a recording listing ISRCs still maps;
      `music-enrichment.service.spec.ts` asserts a release with ISRCs enriches as before and stores
      none; a new `music/edition-switch-target.spec.ts` parses a snapshot with and without
      `isrcs` and checks a serialized target has none (AC-4, AC-5, plan Risks). → T007
      *Done when:* `bin/npm api test` passes with those cases, `bin/comments api` passes, and
      `grep -rni isrc services/api/src` finds only tests that assert absence.
- [x] **T009** `[api]` Drop the ISRC wording from `services/api/CLAUDE.md` (the enrichment line,
      ~1451). → T007
      *Done when:* `grep -ni isrc services/api/CLAUDE.md` prints nothing.

### Group 3 — verification and docs

- [x] **T010** `[docs]` Edit `docs/spec/graphql-contract.md`: remove `isrc` from `MusicFileTags`
      and any `isrcs` on `MusicTrack`/`MusicTrackDownloadDetails`. → T007
      *Done when:* `grep -ni isrc docs/spec/graphql-contract.md` prints nothing.
- [x] **T011** `[docs]` REQ-6: add an Amendments entry to specs `125`, `128`, `142`, `144` and `148`
      recording that `164` supersedes their ISRC passages; drop the word from the root `CLAUDE.md`
      pipeline table and from `services/worker/CLAUDE.md`, `services/web/CLAUDE.md` and
      `services/music/CLAUDE.md` where it appears. → T008
      *Done when:* each of the five specs has the entry, and `grep -ni isrc CLAUDE.md
      services/*/CLAUDE.md` prints nothing.
- [x] **T012** `[docs]` Run the full verification of `plan.md` § Verification (AC-3's `grep` over the
      four services and `services/worker/python`; the `__type` query for `MusicTrack` and a query
      selecting `isrcs` that must fail validation). → T004, T008, T009, T010, T011
      *Done when:* every command passes and the failing query returns `GRAPHQL_VALIDATION_FAILED`.
- [x] **T013** `[docs]` Walk the acceptance criteria in `spec.md` on the dev stack (AC-1 fresh
      album, AC-2 retag of an album with `ISRC`, AC-5 compared against a copy taken before T005,
      AC-6, AC-7), tick each box that passes, name the blocker for any that cannot be reached, and
      set `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`. Append the
      measurement to `docs/spec/history.md` and run `/pending-acs`. → T012
      *Done when:* every AC is ticked or listed with its blocker in `docs/spec/pending-acs.md`, and
      all six files read `status: Implemented`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
