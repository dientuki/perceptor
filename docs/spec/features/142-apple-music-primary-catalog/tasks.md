---
title: Apple Music as the primary music catalog — Tasks
last_updated: 2026-12-07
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

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
