---
title: Apple and MusicBrainz Album Union — Tasks
last_updated: 2026-12-09
status: Done
---

# TASKS: Apple and MusicBrainz Album Union (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There are no `[worker]`, `[music]` or `[infra]` tasks. The genre cut that reaches the files lives in
`api` (`effectiveFilingGenres`), and the worker writes whatever list it is handed.

**Why the tasks are chained:**
- **`api`.** The tasks share `music-library.service.ts`, `music-enrichment.service.ts` and their
  specs, so they run one after another.
- **`web`.** The tasks share `messages/{en,es}.json` and the album page, so they run one after
  another too.
- **Between the two.** The `web` chain needs only the frozen contract and the error keys. It can run
  beside the `api` chain from T002 onwards. Its manual check waits for the `api` chain.

**Commands.** Every `api` test and typecheck runs in the throwaway container from `plan.md` §
Verification, because the dev stack is not running.

## Tasks

### Group 0 — contract docs

- [x] **T001** `[docs]` Append a `## 148 — Apple and MusicBrainz album union` section to
      `docs/spec/graphql-contract.md`. It holds:
      - the SDL from `spec.md` § GraphQL Contract Delta;
      - the meaning of `MusicEdition.selected` and `editionMbid` (REQ-2);
      - the error table, with what `web` does with each row;
      - the `plan.md` § Contract Freeze rules: no `editionSource` argument or field; `SPOTIFY`
        without a release group stays `edition_unsupported`; "no match" is not an error.

      *Done when:* the section exists, and `grep -n "reenrichMusicAlbum\|enrichment_in_progress"
      docs/spec/graphql-contract.md` finds both.

### Group 1 — `api`: schema, keys and genres

- [x] **T002** `[api]` Migration `music_album_union`, plus the three error keys.
      - Add `MusicAlbum.editionSource MusicCatalogSource?` and `MusicAlbumGenre.fromApple Boolean
        @default(false)` to `prisma/schema.prisma`, with the migration directory and no backfill.
      - Add `MUSIC_ENRICHMENT_UNSUPPORTED`, `MUSIC_ENRICHMENT_NOT_APPLICABLE` and
        `MUSIC_ENRICHMENT_IN_PROGRESS` to `src/i18n/error-keys.ts`, with English messages in
        `src/i18n/messages.en.ts` (`api/plan.md` Steps 1–2).

      *Done when:* `prisma validate` passes; the migration SQL adds exactly the two columns; `tsc`
      reports 0 errors; the existing suite is green.
- [x] **T003** `[api]` Apple genre flag and the genre union (`api/plan.md` Steps 3–5).
      - `createAlbum()` flags an `ITUNES` album's genres with `fromApple`.
      - `writeMusicBrainz()` and `inheritArtistGenres()` replace only unflagged rows.
      - `effectiveFilingGenres()` reserves one place for the flagged genre.

      Write the tests listed for these units in `api/plan.md` § Tests (enrichment genre cases,
      filing-cut cases), each checked by fault injection.

      *Done when:* the new cases pass and fail with the `fromApple` filter removed; a test with 4
      MusicBrainz genres plus Apple's at max 3 keeps Apple's; the full suite is green. → T002

### Group 2 — `api`: editions

- [x] **T004** `[api]` Extract `SpotifyAlbumRegistrar.tracksOf(spotifyId)` from `register()`, and
      expose it through the `SPOTIFY_ALBUM_TRACKS` token (`src/music/spotify-album-tracks.ts`,
      `useExisting` in `music-playlists.module.ts`) (`api/plan.md` Step 9).
      *Done when:* the existing `spotify-album-registrar` specs pass unchanged; a new case covers a
      2-disc layout from `tracksOf`; `tsc` reports 0 errors. → T002
- [x] **T005** `[api]` Union of editions and both switches in `music-library.service.ts`
      (`api/plan.md` Steps 6–8 and 10).
      - `editions()` lists the own editions plus the MusicBrainz tail. The tail fails soft, and
        exactly one row is selected.
      - `setEdition()` accepts `editionMbid` for `ITUNES`/`SPOTIFY` with `mbid`, writing
        `editionSource: MUSICBRAINZ`.
      - The Apple and Spotify switches back clear `editionSource`. The Spotify one goes through the
        T004 port.
      - `MusicEnrichmentService.run()` skips an album with `editionSource = MUSICBRAINZ`.

      Write the `music-library.service.spec.ts` cases from `api/plan.md` § Tests, except the
      held-claim case, which belongs to T006.

      *Done when:* those cases pass and each fails with its rule removed (selection, tail fallback,
      release-before-unwind, no-op rules); the full suite is green. → T003, T004

### Group 3 — `api`: search again

- [x] **T006** `[api]` `MusicEnrichmentService.reenrich(albumId)` with the `music:enrich:<albumId>`
      claim, plus the claim check in `setEdition()` (`api/plan.md` Steps 11–12).
      - **Find half.** Split `matchMusicBrainz` into a find half shared with the first enrichment.
      - **Write.** The guarded replacing write clears stale track ids, keeps `artistCredit`,
        replaces the unflagged genres and upserts Apple's.
      - **Queue.** The search runs outside `this.queue`.
      - **Refusals.** `enrichment_unsupported`, `enrichment_not_applicable`,
        `enrichment_in_progress`, `catalog_unavailable` and `catalog_source_unavailable { source:
        ITUNES }`.

      Write the `reenrich` and held-claim cases from `api/plan.md` § Tests.

      *Done when:* those cases pass, including the one that fails if `reenrich` waits on a blocked
      queue and the one that fails if the write's `mbid` guard is dropped; the full suite is green.
      → T005
- [x] **T007** `[api]` Resolver `reenrichMusicAlbum(albumId: Int!): MusicAlbum!` (music enabled,
      ownership answering `not_available`, returns the reloaded album), the new
      `setMusicAlbumEdition` description, and the regenerated `src/schema.gql` (`api/plan.md` Steps
      13–14).
      *Done when:* `git diff services/api/src/schema.gql` shows only `reenrichMusicAlbum` and the two
      descriptions; `tsc` reports 0 errors; the full suite and `node tools/comments/check.mjs api`
      pass. → T006

### Group 4 — `web`

Each task needs the contract from T001 and the keys from T002. None needs the `api` code to run
until the manual pass.

- [x] **T008** `[web]` Add `reenrichMusicAlbumAction(albumId)` to `src/actions/music.ts`, shaped
      like `refreshMusicArtistAction`. Add `ReenrichAlbumButton.tsx`, copied from
      `RefreshDiscographyButton.tsx`, with the retag hint. Mount it in the album page's owner
      column for `ITUNES`/`SPOTIFY` albums. Add the `music.album.reenrich*` and three
      `errors.music.enrichment_*` entries to both catalogs (`web/plan.md` Steps 1–3, 5).
      *Done when:* `tsc` reports 0 errors, `scripts/check-messages.mjs` passes, and Biome is clean on
      the touched files. → T001, T002
- [x] **T009** `[web]` Show `EditionButton` for a `SPOTIFY` album with `mbid` (adding `mbid` to
      `MUSIC_ALBUM_QUERY` if needed), and label each `EditionModal` row with its catalog
      (`music.edition.source.*`, reusing `CatalogSourceBadge`'s naming) (`web/plan.md` Steps 3–5).
      *Done when:* `tsc` reports 0 errors, the catalogs match, and Biome is clean on the touched
      files. → T008

### Group 5 — verification and docs

- [x] **T010** `[docs]` Manual pass from `plan.md` § Verification on a stack running images built
      from this branch:
      - AC-1, AC-2 and AC-3: *Moonglow*;
      - AC-4 and AC-6: ZZ Top, album 1156;
      - AC-5: an Apple album whose genre MusicBrainz lacks, then "Actualizar etiquetas";
      - AC-7: a download in flight;
      - AC-8: a foreign MBID sent with `curl`;
      - AC-9: MusicBrainz blocked from `api`;
      - AC-10: a search again with the 2-CD selected, and on a MusicBrainz album;
      - AC-11: an unmatched Apple album.

      Record each result next to its AC in `spec.md`. An AC that cannot be reached is named here
      with its blocker, never ticked.

      *Done when:* every AC is ticked or listed with a blocker. → T007, T009
- [x] **T011** `[docs]` Update the affected docs:
      - **Root `CLAUDE.md`.** Add a `Since 148` sentence to the "Register title in DB" row, and add
        `148` to that row's spec list.
      - **`services/api/CLAUDE.md`.** In `music/`, cover `editionSource`, the edition union,
        `fromApple`, `reenrich` and the claim. Also mention `SPOTIFY_ALBUM_TRACKS`.
      - **`services/web/CLAUDE.md`.** Add a short `148` section on `ReenrichAlbumButton` and the
        labelled edition rows.
      - **`docs/spec/history.md`.** Append an entry with the measured test, typecheck and migration
        counts.

      *Done when:* each file names `148`, and `bin/comments` (or the throwaway-container equivalent)
      passes. → T007, T009
- [x] **T012** `[docs]` Walk the acceptance criteria in `spec.md` with T010's results, tick each
      verified box, and set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and
      `web/plan.md`. Set this file to `status: Done`. Run `/pending-acs`.
      *Done when:* the statuses read as above, and `docs/spec/pending-acs.md` lists any AC left
      open with its blocker. → T010, T011

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
