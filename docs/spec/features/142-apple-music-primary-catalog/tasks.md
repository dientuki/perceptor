---
title: Apple Music as the primary music catalog — Tasks
last_updated: 2026-12-09
status: Done
---

# TASKS: Apple Music as the primary music catalog (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation or verification owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

Standing constraint for every `[api]` task: `services/api/src/music/rows.ts` holds the user's
uncommitted `GENRE_INCLUDE`/`genreNames` change. Edit it in place only; never reset, revert or
check it out.

## Tasks

### Group 1 — schema, contract and priority

- [x] **T001** `[api]` Add `SPOTIFY` to `MusicCatalogSource`, `MusicAlbum.editionSourceId`, model
      `MusicAlbumEdition` and `MusicTrack.sourceTrackId` in `prisma/schema.prisma`; create migration
      `music_apple_primary_catalog` (`../plan.md` § Migrations); regenerate the client.
      *Done when:* `bin/cli api npx prisma migrate status` reports the database up to date, and
      `bin/cli api npx --no tsc --noEmit` reports 0 errors.
- [x] **T002** `[api]` Contract: `MusicEdition` (`mbid` nullable, `source`, `sourceId`,
      `storefront`), `MusicAlbum.editionSourceId`, `setMusicAlbumEdition(albumId, editionMbid?,
      editionSourceId?)` in `src/music/music.resolver.ts` with the `invalid_catalog_reference`
      check (both, neither, or the argument that does not fit the album's source); new English text
      for `edition_unsupported`. → T001
      *Done when:* `git diff services/api/src/schema.gql` shows exactly `spec.md`'s delta, and a
      resolver spec case answers `error.music.invalid_catalog_reference` for both arguments.
- [x] **T003** `[api]` Flip `CATALOG_SOURCE_PRIORITY` to `ITUNES`, `MUSICBRAINZ`, `DISCOGS` and add
      `SPOTIFY` to `CATALOG_SOURCE_NAMES` (`src/music/catalog/types.ts`); update the existing merge
      and registration specs whose expectations encoded MusicBrainz-first, naming REQ-1 in each.
      Add a case proving MusicBrainz identity with iTunes switched off (REQ-2, AC-12). → T001
      *Done when:* `bin/npm api test` is green, and `merge-search.spec.ts` has a case where a
      row known to iTunes and MusicBrainz comes back with `ITUNES` identity and `alsoIn`
      `[MUSICBRAINZ]`.

### Group 2 — Apple-first registration

- [x] **T004** `[api] [P]` `ItunesClient`: a `storefront` argument on every public method (default
      `US`), `searchSongs(term, storefront?, priority?)` (`entity=song`), and each track's Apple
      `trackId` mapped to `sourceTrackId`; pass storefront and `searchSongs` through
      `CatalogSourcesService`. → T001
      *Done when:* `client.spec.ts` asserts `country` follows the argument and defaults to `US`,
      and a `searchSongs` case maps `collectionId` and `trackId`; tests green.
- [x] **T005** `[api] [P]` Pure `src/music/catalog/editions.ts` (`groupEditions`,
      `defaultEdition`) and Apple edition markers plus `hasEditionMarker` in `album-match.ts`, with
      `editions.spec.ts` on real titles (`Ghostlights` + `(Deluxe Edition)` grouped;
      `Ghostlights - Single` not; `Greatest Hits` vs `Greatest Hits, Vol. 2` not; default order).
      → T001
      *Done when:* `editions.spec.ts` is green, and each grouping guard was seen failing its case
      when removed (noted in the report).
- [x] **T006** `[api]` `MusicRegistrationService`: Apple-first discography in priority order, with
      the MusicBrainz artist's `country` as a second storefront (REQ-4, REQ-5); grouping into one
      album plus `MusicAlbumEdition` rows, `sourceId` = default edition, `editionSourceId`, track
      `sourceTrackId`; a collection already in an edition row never creates an album, and a new one
      that groups with an existing album becomes an edition of it; an album known to MusicBrainz
      and absent from the artist's storefronts is looked up in its MusicBrainz release's country
      before MusicBrainz registration; public `registerAppleCollection(collectionId, storefront,
      userId, opts)`. → T003, T004, T005
      *Done when:* `music-registration.service.spec.ts` covers Apple identity winning, a later
      deluxe joining as an edition, a second storefront de-duplicated by id, and the
      release-country lookup; tests green.
- [x] **T007** `[api]` `MusicCatalogLinkService`: link an `ITUNES` artist with no MBID to
      MusicBrainz from Apple's side (MusicBrainz artist search by name, URL relation pointing at
      the Apple id, else `140`'s overlap rule) (REQ-3). → T006
      *Done when:* `music-catalog-link.service.spec.ts` has a URL-relation case, an overlap case
      and a namesake case linking nothing; tests green.

### Group 3 — MusicBrainz enrichment and editions

- [x] **T008** `[api] [P]` Pure `src/music/catalog/musicbrainz-release-match.ts` (REQ-8: barcode
      round-trip, else same normalized title, equal track count and every duration within
      `max(3 s, 2 %)`; two candidates mean none; per-track match by disc and position with duration
      in window), with its spec. → T001
      *Done when:* the spec is green and covers one duration out of window, two candidates, and a
      track skipped for its duration; each guard seen failing when removed.
- [x] **T009** `[api]` `MusicEnrichmentService`: a MusicBrainz step for `ITUNES`/`SPOTIFY` albums
      after registration (REQ-8) that fills album MBIDs and barcode and per-track recording MBID,
      ISRCs, artist credit, artist MBIDs and disambiguation, and replaces Apple's genre with
      MusicBrainz genres. It never writes a title, duration, order, date or cover. Discogs fill
      (REQ-9) and the cover rule (REQ-10) follow `140`. A `mbid` unique violation leaves the album
      unenriched and logged (NFR-4). → T006, T008
      *Done when:* `music-enrichment.service.spec.ts` covers the fill, the never-overwrite rule and
      the unique violation not throwing; tests green.
- [x] **T010** `[api]` `MusicLibraryService`: `editions()` lists `MusicAlbumEdition` rows for an
      `ITUNES` album; `setEdition` accepts `{ editionMbid } | { editionSourceId }`;
      `switchEdition` takes a catalog track list, keeps `lockEdition`/`unwindForAlbums`, reads the
      edition in its stored storefront, and re-runs T009's enrichment; `SPOTIFY`/`DISCOGS` keep
      `edition_unsupported`; Apple failures answer `catalog_source_unavailable` (REQ-13). → T002,
      T006, T009
      *Done when:* `music-library.service.spec.ts` covers an Apple switch replacing tracks,
      `edition_locked`, `edition_not_in_album` and `edition_unsupported` on `SPOTIFY`; tests green.

### Group 4 — Spotify

- [x] **T011** `[api]` Spotify album link (REQ-11): `parseEmbedAlbum` also returns release date,
      cover and the album artist's Spotify id; `spotify-link.service.ts` registers a `SPOTIFY`
      album with the embed's titles, order and durations, takes the disc split from an Apple or
      MusicBrainz match under REQ-8's rule (else disc 1), attaches the artist per REQ-11, reuses a
      registered album only under that rule, then enriches and acquires; no release-group search.
      → T006, T009
      *Done when:* `spotify-link.service.spec.ts` covers registration with the embed's titles,
      reuse of a matching album, no reuse of a deluxe twin, and registration with Apple down;
      tests green.
- [x] **T012** `[api]` Apple step for Spotify tracks and playlist entries (REQ-12): pure
      `src/music-playlists/apple-track-match.ts`, an injected Apple step in
      `SpotifyTrackResolver.resolve` before the MusicBrainz search (register through
      `registerAppleCollection`, select the edition holding the track when new, else match within
      the selected edition by Apple track id or title and duration), MusicBrainz fallback
      unchanged; `recording-match.corpus.spec.ts` stubs the Apple step as no match. → T006
      *Done when:* `apple-track-match.spec.ts` is green, the corpus spec passes with unchanged
      expectations, and a resolver case falls back to MusicBrainz when Apple is down.

### Group 5 — web

Depends on T002: the contract must exist before `web` consumes it.

- [x] **T013** `[web] [P]` Types and actions: `MusicCatalogSource` gains `SPOTIFY`;
      `MusicEdition` (`mbid` nullable, `source`, `sourceId`, `storefront`); album
      `editionSourceId`; `MUSIC_ALBUM_EDITIONS_QUERY`/`MUSIC_ALBUM_QUERY` fields;
      `setMusicAlbumEditionAction(albumId, edition)` sends `editionMbid` for `MUSICBRAINZ` and
      `editionSourceId` otherwise; error keys mapped per `web/plan.md`. → T002
      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors.
- [x] **T014** `[web]` `EditionModal.tsx` keys on `sourceId` and shows the storefront;
      the album page shows `EditionButton` for `ITUNES` too; `music.sources.SPOTIFY`,
      `music.edition.empty` and `error.music.edition_unsupported` in `messages/es.json` and
      `en.json`. → T013
      *Done when:* typecheck 0 errors and `bin/comments web` PASS; `grep -rn "\.mbid"
      services/web/src/components/music` shows no unguarded edition read.

### Group 6 — verification and docs

- [x] **T015** `[docs]` Gates: `bin/cli api npx --no tsc --noEmit`, `bin/npm api test`,
      `bin/cli api npx prisma migrate status`, `bin/comments api`, `bin/cli web npx --no tsc
      --noEmit`, `bin/comments web`, and `git diff services/api/src/schema.gql` against `spec.md`.
      → T002–T014
      *Done when:* every command passes and the `schema.gql` diff equals the delta; real numbers
      recorded for `history.md`.
- [x] **T016** `[docs]` Live pass on the dev stack, `../plan.md` § Verification steps 1–7, covering
      AC-1 to AC-14. **Dev writes the production library (`/mnt/perceptor`)**: ask the user before
      any download, and stop at registration otherwise. → T015
      *Done when:* each AC is recorded in an Amendments "Live pass" table as holds, not met (with
      what was seen) or not verified (with the blocker).
- [x] **T017** `[docs]` Update the root `CLAUDE.md` (Search catalog and Register title rows: Apple
      Music primary, MusicBrainz enrichment, Spotify album link as source, storefront from
      MusicBrainz) and `services/api/CLAUDE.md` (`music/` and `music-playlists/` entries:
      priority, `MusicAlbumEdition`, the MusicBrainz enrichment step, the Apple step in the
      resolver). → T015
      *Done when:* both files name `142` where the behaviour changed, and nothing in them still
      says MusicBrainz is the authority for a catalog it no longer leads.
- [x] **T018** `[docs]` Walk `spec.md`'s acceptance criteria, ticking only those seen holding in
      T016; append `docs/spec/history.md`'s entry with T015's numbers; run `/pending-acs 142`; set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md`, `web/plan.md` and
      `status: Done` here. → T016, T017
      *Done when:* `bin/pending-acs --check` passes and every unticked AC has a written blocker.

### Group 7 — Amendment 0.6.0: albums a catalog flattens to one disc

`api` only; `web` has no task (`../plan.md` § Amendment 0.6.0).

- [x] **T019** `[api]` In `src/music/catalog/musicbrainz-release-match.ts`, make `matchTracks`
      pair by index over `inPlayingOrder` of both sides when the two sides have a different number
      of distinct `discNumber`s and the same track count, and by disc and position otherwise; the
      duration window still applies per pair (REQ-24). Write nothing to `discNumber`/`position`
      (REQ-25). Extend `musicbrainz-release-match.spec.ts` with the five cases in
      `api/plan.md` § Amendment 0.6.0 (flattened match, AC-17, AC-18, per-index pairing, unequal
      counts still by slot), each verified to fail with the new branch removed or forced on.
      *Done when:* `bin/cli api npx --no tsc --noEmit` reports 0 errors, `bin/npm api test` is
      green with the new cases, `bin/comments api` passes, and
      `git diff services/api/src/schema.gql` is empty.
- [x] **T020** `[docs]` Live pass for AC-16 on the dev stack: register The Who's *The Greatest
      Hits & More [International Version (Edited)]* from Spotify `3DJhm4cXLwOuuV7YopBIrO` if it is
      not already there, then run "Volver a buscar en MusicBrainz". **No download** (dev writes the
      production library). → T019
      *Done when:* `music_albums.mbid` reads `0d1ac15a-0a66-4255-a618-d61db0a2c3bd`, the album's 35
      tracks all carry `recordingMbid` and still read disc 1, positions 1–35, and the edition
      dialog lists that group's releases beside the Spotify edition; or the outcome is recorded as
      not met or not verified, with what was seen.
      *Outcome:* **not met**, see `spec.md` § Live pass for 0.6.0.
- [x] **T021** `[docs]` Root `CLAUDE.md` Register title row: one sentence that since `142` 0.6.0
      an album and a release with different disc counts but equal track counts are compared in
      playing order, leaving the album's own layout alone. → T019
      *Done when:* the row names `142` 0.6.0 and states that rule.
- [x] **T022** `[docs]` Tick AC-16 to AC-18 only as seen in T019/T020; append the
      `docs/spec/history.md` entry with T019's numbers; run `/pending-acs 142`; set
      `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md`, and `status: Done` here.
      → T020, T021
      *Done when:* `bin/pending-acs --check` passes and every unticked AC has a written blocker.

### Group 8 — Amendment 0.7.0: releases titled differently from their release group

`api` only; `web` has no task (`../plan.md` § Amendment 0.7.0).

- [x] **T023** `[api]` Release-title fallback, `api/plan.md` § Amendment 0.7.0 steps 1–5:
      `MusicBrainzClient.searchAlbumReleases` with its raw type and mapper, the pure
      `releaseSearchTitle` (REQ-27), and `findByReleaseTitle` inside
      `MusicEnrichmentService.findMusicBrainz`. It runs only when no release passed through the group
      titles, filters by the release's own title, artist and track count, and ends in the existing
      `preferredReleases`/`chooseRelease`; `matchedArtist` comes from the chosen hit (REQ-26). Add
      the tests listed in that section, each seen failing with its guard removed.
      *Done when:* `bin/cli api npx --no -- tsc --noEmit` reports 0 errors, `bin/npm api test` is
      green with the new cases (AC-20 two groups give none, AC-21 no search when the group title
      matched), `bin/comments api` passes, and `git diff services/api/src/schema.gql` is empty.
- [x] **T024** `[docs]` Live pass for AC-19 on the dev stack: "Volver a buscar en MusicBrainz" on
      album 907 (already registered, no download). → T023
      *Done when:* `music_albums.mbid` for 907 reads `0d1ac15a-0a66-4255-a618-d61db0a2c3bd`, its 35
      tracks all carry `recordingMbid` and still read disc 1, positions 1–35, the edition dialog lists
      the group's releases, and artist 30 is linked to MusicBrainz
      `9fdaa16b-a6c4-4831-b87c-bc9ca8ce7eaa`. If not, the outcome is recorded with what was seen. On
      success, AC-16 is ticked too.
- [x] **T025** `[docs]` Root `CLAUDE.md` Register title row: one sentence that since `142` 0.7.0 a
      release whose own title matches the album is found by a release search when its release
      group's title differs. → T023
      *Done when:* the row names `142` 0.7.0 and states that rule.
- [x] **T026** `[docs]` Tick AC-19 to AC-21 (and AC-16) only as seen in T023/T024; append the
      `docs/spec/history.md` entry with T023's numbers; run `/pending-acs 142`; set
      `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md`, and `status: Done` here.
      → T024, T025
      *Done when:* `bin/pending-acs --check` passes and every unticked AC has a written blocker.

## Acceptance criteria coverage

| AC | Built by | Observed in |
| :-- | :-- | :-- |
| AC-1 Hulshult | T003, T006, T009 | T016 step 1 |
| AC-2 Beckett, AC-3 30 Minutes to Japan | T006, T007 | T016 step 2 |
| AC-4 editions, AC-5 single apart | T005, T006, T010, T014 | T016 step 3 |
| AC-6 storefront | T004, T006 | T016 step 4 |
| AC-7, AC-8 Spotify album | T011 | T016 step 5 |
| AC-9 Spotify track | T012 | T016 step 5 |
| AC-10 no MusicBrainz match | T009 | T016 step 6 |
| AC-11 Apple down | T006, T011, T012 | T016 step 6 |
| AC-12 iTunes off | T003 | T016 step 6 |
| AC-13 edition reference | T002, T010, T014 | T016 step 6 |
| AC-14 existing rows | T006 (no re-identification), `128`'s adoption | T016 step 7 |
| AC-15 artist name prefix (0.5.0) | — (implemented before this plan) | not yet observed |
| AC-16 flattened discs | T019, T023 | T020: not met; T024: met |
| AC-17 flattened, one duration off | T019 | T019 unit test |
| AC-18 same disc count, track moved | T019 | T019 unit test |
| AC-19 release title (= AC-16) | T023 | T024 |
| AC-20 two groups give none | T023 | T023 unit test |
| AC-21 no extra request | T023 | T023 unit test |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
