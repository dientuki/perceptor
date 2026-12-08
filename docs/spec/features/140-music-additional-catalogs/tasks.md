---
title: Discogs and Apple Music (iTunes) as music catalogs — Tasks
last_updated: 2026-12-07
status: Done
---

# TASKS: Additional music catalogs (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, the contract write-up and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[music]` or `[infra]` task. YouTube matching reads titles, positions and durations,
never an MBID. No container, env var or compose file changes: the Discogs token is a Setting
(Article XIII).

Cross-service rules the SDL does not state live in `plan.md` § Contract Freeze:

- `mbid` stays on every type, nullable, and is never removed;
- `addMusicArtist`/`addMusicAlbum` keep their names. `source: MUSICBRAINZ, sourceId: <mbid>` is
  equivalent to `mbid: <mbid>`;
- `sourceId` is opaque. `web` never parses it and only renders `sourceUrl`;
- `unavailableSources` is non-null, and `[]` on a clean search is not a failure;
- `MusicFileTags.artistMbids` is `[]` when unknown, never `null` or `[null]`.

Dev files into the production library (`/mnt/perceptor`). The live pass acquires one album only.

## Tasks

### Group 1 — schema, settings and the neutral writer (`api`)

- [x] **T001** `[api]` Migration and settings (`api/plan.md` step 1):
      - **Schema:** in `prisma/schema.prisma`, the enums `MusicCatalogSource` and
        `MusicCatalogLinkReason`; nullable `MusicArtist.mbid`, `MusicAlbum.mbid`/`editionMbid` and
        `MusicTrack.recordingMbid`; `MusicArtist.source`/`catalogLinksCheckedAt`; the new
        `MusicArtistCatalogLink`; `MusicAlbum.source`/`sourceId`/`sourceUrl`/`enrichedFrom`/
        `enrichmentCheckedAt`/`coverOriginalUrl`; the uniques.
      - **Migration:** `music_additional_catalogs`, with the backfill SQL in the order of
        `plan.md` § Migrations (`sourceId` filled before it becomes `NOT NULL` and unique).
      - **Settings:** `discogs_token` (secret), `music_catalog_discogs_enabled` and
        `music_catalog_itunes_enabled` (`true`) in `settings.catalog.ts` and
        `prisma/seeds/settings.ts`.
      - **Code:** fix every compile error the nullable MBIDs raise with a real branch, never a
        cast.
      *Done when:*
      - `bin/cli api npx prisma migrate status` is up to date;
      - both backfill counts in `plan.md` § Migrations return 0;
      - `bin/cli api npx --no tsc --noEmit` and `bin/npm api test` pass.
- [x] **T002** `[api]` Catalog-neutral registration (`api/plan.md` step 2):
      - Add `src/music/catalog/types.ts` and map MusicBrainz into it.
      - `createAlbum`/`ensureArtist`/`trackData` take the neutral shape and look rows up by
        `(source, sourceId)`, artists through their link.
      - `ensureArtist` writes the `REGISTRATION` link in the same transaction as the artist.
      - The discography claim is keyed by artist id, keeping the same prefix.
      - `resumeIfPending` takes the artist id.
      → T001
      *Done when:*
      - `bin/npm api test` passes with the existing registration, playlist and Spotify-link specs
        changed only in fixture fields;
      - a concurrent create of the same `(source, sourceId)` re-reads the row (new case in
        `music-registration.service.spec.ts`).
- [x] **T003** `[api] [P]` Pure album matcher `src/music/catalog/album-match.ts` (REQ-5,
      `api/plan.md` step 3) with `album-match.spec.ts`:
      - Beckett MusicBrainz/iTunes title pairs captured once into the fixture;
      - edition markers;
      - barcode with leading zeros;
      - the in-artist reissue year relaxation;
      - two MusicBrainz albums of the same title never merged.
      → T001
      *Done when:* `bin/npm api test -- album-match` passes.
- [x] **T004** `[api] [P]` Shared `src/clients/request-gate.ts` (N starts per window, `pause(ms)`)
      with `request-gate.spec.ts` (`api/plan.md` step 4). → T001
      *Done when:* `bin/npm api test -- request-gate` passes.

### Group 2 — catalog clients (`api`)

- [x] **T005** `[api] [P]` iTunes client `src/clients/itunes/` (`api/plan.md` step 5):
      - search, artist albums, album tracks and UPC lookup;
      - `country=US`, gate of 20 per 60 s;
      - Single/EP mapping, `Various Artists` → `Compilation`;
      - artwork rewrite to `250x250bb`/`3000x3000bb`;
      - `resultCount: 0` → not found.
      → T004
      *Done when:* `bin/npm api test -- itunes` passes with the cases in `api/plan.md` § Tests.
- [x] **T006** `[api] [P]` Discogs client `src/clients/discogs/` (`api/plan.md` steps 6–7):
      - token header, gate of 60 per 60 s;
      - search, artist, artist releases (`role: Main`), master, release;
      - `master:`/`release:` ids, the ` (n)` suffix moved to `disambiguation`;
      - format/genre → type mapping, image URLs;
      - 401 → `unauthorized`, and no call without a token;
      - `positions.ts` and `positions.spec.ts` over real tracklists (vinyl sides, `CD2-4`, `2.05`,
        headings, sub-tracks, a collision);
      - a test that the token never appears in a logged message.
      → T004
      *Done when:* `bin/npm api test -- discogs` passes.
- [x] **T007** `[api] [P]` MusicBrainz URL relationships (`api/plan.md` step 8):
      `artistUrlRelations`, `releaseGroupUrlRelations` (`inc=url-rels`), and `parseCatalogUrl` for
      every Discogs and Apple Music/iTunes URL form, with `mappers.spec.ts` cases. → T001
      *Done when:* `bin/npm api test -- musicbrainz` passes.
- [x] **T008** `[api]` `src/music/catalog/catalog-sources.service.ts` (`api/plan.md` step 9).
      - The enabled-source matrix (settings, Discogs needs a token).
      - Adapters from each client to the neutral shape, mapping each source's classification onto
        the vocabulary `isMusicReleaseGroup` reads.
      - A small spec for the enable/disable matrix.
      → T002, T005, T006
      *Done when:* `bin/npm api test -- catalog-sources` passes.

### Group 3 — behaviour (`api`)

- [x] **T009** `[api]` Search fan-out (REQ-4–6, NFR-2, `api/plan.md` step 10):
      - **Fetch:** one fetch per enabled source with an 8 s timeout and the
        `music:search:v2:<source>:<q>` cache. Only an in-time result is cached.
      - **Merge:** in `src/music/catalog/merge-search.ts` (pure, with `merge-search.spec.ts`).
      - **Failures:** `unavailableSources`, and `catalog_unavailable` only when every source
        failed.
      - **Registered rows:** looked up by `(source, sourceId)`, artists through links. Artist
        images only for rows with an MBID.
      - **Contract:** new search-result fields in the entities.
      → T003, T007, T008
      *Done when:* `bin/npm api test -- music-search merge-search` passes with the cases in
      `api/plan.md` § Tests, and `schema.gql` shows `unavailableSources: [MusicCatalogSource!]!`.
- [x] **T010** `[api]` Registration by reference (REQ-7, REQ-8, REQ-10, `api/plan.md` step 11):
      - Resolver arguments: optional `mbid`/`source`/`sourceId`, with `invalid_catalog_reference`
        and `catalog_source_disabled`.
      - Error mapping: `not_found`, `catalog_source_unavailable` with `{source}`,
        `discogs_unauthorized`.
      - `addAlbum`/`addArtist` from Discogs or iTunes through the neutral writer; an album attaches
        to the artist holding the link.
      - Contract: `source`/`sourceId`/`sourceUrl` on `MusicAlbum` and `source`/`catalogLinks` on
        `MusicArtist`.
      - The five new error keys and the two changed English texts in `error-keys.ts`/
        `messages.en.ts`.
      → T008
      *Done when:*
      - `bin/npm api test -- music-registration music.resolver` passes, including
        `source: MUSICBRAINZ` ≡ `mbid` and each reference error;
      - `schema.gql` matches the spec's mutation signatures.
- [x] **T011** `[api]` Linking `src/music/music-catalog-link.service.ts` (REQ-11, `api/plan.md`
      step 12):
      - URL relationships first, then up to 5 equal-name candidates; exactly one with ≥ 2 album
        matches links;
      - ambiguity links nothing, and an already-linked candidate is skipped;
      - every decision logged; `catalogLinksCheckedAt` stamped only when every enabled source was
        attempted without a transport error.
      → T003, T007, T010
      *Done when:* `bin/npm api test -- music-catalog-link` passes with the four cases in
      `api/plan.md` § Tests.
- [x] **T012** `[api]` Enrichment `src/music/music-enrichment.service.ts` (REQ-13, `api/plan.md`
      step 14):
      - match by barcode → URL relationships → matcher;
      - guarded per-field writes;
      - cover only after an explicit Cover Art Archive 404;
      - genre votes n…1;
      - `enrichedFrom` and `enrichmentCheckedAt`.
      Called detached after a MusicBrainz album is created. → T003, T007, T008
      *Done when:* `bin/npm api test -- music-enrichment` passes (never overwrites, 404-only cover,
      network error leaves the marker null).
- [x] **T013** `[api]` Merged discography in `syncDiscography` (REQ-12, `api/plan.md` step 13):
      - linking first, then MusicBrainz → Discogs → iTunes, filtered by `isMusicReleaseGroup`;
      - a match links followers and enriches, a non-match is created with its own identity;
      - a failing source leaves `discographySyncedAt` null.
      → T011, T012
      *Done when:* `bin/npm api test -- music-registration` passes with the union, priority and
      AC-9 cases.
- [x] **T014** `[api]` Boot pass `src/music/music-catalog-backfill.service.ts` (REQ-14,
      `api/plan.md` step 15), shaped like `music-disambiguation-backfill.service.ts`, registered in
      `music.module.ts`. → T013
      *Done when:* `bin/npm api test -- music-catalog-backfill` passes (once only, stops after five
      failures, skips stamped rows).
- [x] **T015** `[api]` MBID-dependent paths (`api/plan.md` steps 16–17):
      - `edition_unsupported` on `musicAlbumEditions`/`setMusicAlbumEdition` for an album with no
        MBID;
      - `ArtistImagesService` and `refresh_artist_images` skip artists with no MBID;
      - the `128`/`139` backfills skip albums with no MBID;
      - `MusicCoverService.stage` falls back to `coverOriginalUrl` and never asks the Cover Art
        Archive without MBIDs;
      - the filing details are nullable, with `artistMbids: []`.
      → T010
      *Done when:* `bin/npm api test -- music-cover music-filing music-library` passes with the new
      cases, and `schema.gql`'s `MusicFileTags` shows the four nullable MBIDs.
- [x] **T016** `[api]` Close the slice: regenerate `schema.gql` and diff it against `spec.md` §
      GraphQL Contract Delta field by field. → T009, T014, T015
      *Done when:* `bin/cli api npx --no tsc --noEmit`, `bin/npm api test` and `bin/comments api`
      all exit 0, and the diff shows no field outside the delta.

### Group 4 — consumers

Everything here depends on `api` serving the frozen contract.

- [x] **T017** `[worker] [P]` Nullable MBIDs (`worker/plan.md`): `MusicFileTags` in
      `src/music/write-tags.ts` and the response type in `src/api/music-file-reports.ts`. Add a
      `write-tags.spec.ts` case:
      - real mutagen over Opus/MP3/FLAC/M4A, with the four MBIDs null and `artistMbids: []`;
      - no MusicBrainz tag in any container (Vorbis, `TXXX`, `UFID`, MP4 freeform);
      - every other tag, the provenance and the cover present.
      Fix `python/music_tag.py` only if a container fails. → T016
      *Done when:* `bin/cli worker npx --no tsc --noEmit`, `bin/npm worker test` and
      `bin/comments worker` exit 0.
- [x] **T018** `[web] [P]` Types, actions and search (`web/plan.md` steps 1–3):
      - **Types and actions:** nullable MBIDs and the new fields in `types/music.ts`/
        `actions/music.ts`; add actions take `{ source, sourceId }`.
      - **Badge:** `CatalogSourceBadge` on search cards.
      - **`MusicSearchSections`:** keyed by `source:sourceId`, with the `unavailableSources`
        notice. The add button is hidden after `catalog_source_disabled`.
      - **Wiring:** `search/page.tsx` passes the list through.
      - **Catalog entries:** the five new error keys, the two changed texts,
        `music.search.sources_unavailable` and the source labels, in `en`/`es`.
      → T016
      *Done when:* `bin/cli web npx --no tsc --noEmit` and `bin/npm web run lint` exit 0, and
      `/search` in the dev stack shows the source badges.
- [x] **T019** `[web]` Artist and album pages, playlist modal (`web/plan.md` steps 4–6):
      - follow and add-album by reference;
      - the "Catálogos" line from `catalogLinks` with `linkedBy` labels;
      - the album page guards its MusicBrainz link and edition button;
      - the playlist correction modal shows only rows with an `mbid`.
      → T018
      *Done when:* typecheck and lint exit 0, an iTunes album page in the dev stack has no edition
      button and its source link opens Apple Music.
- [x] **T020** `[web] [P]` Settings → Música (`web/plan.md` step 7):
      - the Discogs token as a write-only secret field with a link to Discogs' token page;
      - the Discogs and iTunes switches;
      - wired through `actions/settings.ts`/`SettingsForm.tsx` like `fanart_client_key`;
      - `en`/`es` labels.
      → T016
      *Done when:* typecheck and lint exit 0. Saving a token shows "stored" without ever showing
      the value, and turning iTunes off makes the next `/search` show no iTunes badge.

### Group 5 — verification and docs

- [x] **T021** `[docs]` Write `docs/spec/graphql-contract.md` § 140 covering:
      - the enums;
      - the nullable MBIDs;
      - the search-result and album/artist fields;
      - the mutation arguments and their equivalence rule;
      - `unavailableSources`;
      - the error table with each consumer's handling.
      → T016
      *Done when:* the section exists and matches `spec.md`'s delta.
- [x] **T022** `[docs]` Live pass, `plan.md` § Verification steps 1–8, in the dev stack with a real
      Discogs token. Record the outcome of each AC and the Beckett album list (before and after)
      in `spec.md` § Amendments, and capture the Beckett title pairs used by T003 if they differed
      from the fixture. → T017, T019, T020
      *Done when:* AC-1 to AC-14 each have an observed result written down, or a named blocker.
- [x] **T023** `[docs]` Update the `CLAUDE.md` files:
      - **Root pipeline table:** the "Search catalog" row (the three music catalogs, parallel
        search, `unavailableSources`, Discogs token in Settings → Música); the "Register title in
        DB" row (registration from Discogs/iTunes, artist links, merged discography, enrichment,
        boot pass); the "Transcode" row (no MusicBrainz tag when the id is missing, the
        `coverOriginalUrl` fallback).
      - **Root Environment:** `discogs_token` in the Article XIII list.
      - **`services/api/CLAUDE.md`:** the music section and the limitation that turning a source
        on later re-runs nothing.
      - **`services/web/CLAUDE.md`** and **`services/worker/CLAUDE.md`:** where their conventions
        changed.
      - **`docs/spec/history.md`:** a new entry.
      → T022
      *Done when:* `bin/comments` exits 0 and each listed file names spec `140`.
- [x] **T024** `[docs]` Walk AC-1 to AC-14 in `spec.md`, tick each verified box, set
      `status: Implemented` on `spec.md`, `plan.md` and the three `<svc>/plan.md`, set this file to
      `Done`, and run `/pending-acs`. → T023
      *Done when:* `bin/pending-acs --check` exits 0.

## Acceptance criteria coverage

| AC | Built by | Verified by |
| :-- | :-- | :-- |
| AC-1, AC-2 (Beckett) | T011, T013, T014, T019 | T022 step 2 |
| AC-3, AC-4, AC-6 (search) | T009, T018 | T022 step 3 |
| AC-5 (register, file, no MusicBrainz tag) | T010, T015, T017 | T022 step 4 |
| AC-7 (namesake) | T011 | T022 step 6 |
| AC-8, AC-10, AC-11 (failures) | T006, T009, T010, T018 | T022 step 5 |
| AC-9 (source down during fetch) | T013 | T022 step 5 |
| AC-12 (enrichment cover) | T012, T015 | T022 step 7 |
| AC-13 (upgrade) | T001, T002 | T022 step 1 |
| AC-14 (iTunes album page) | T015, T019 | T022 step 8 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
