---
title: Music catalog and registration — Tasks
last_updated: 2026-12-12
status: Done
---

# TASKS: Music catalog and registration (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[infra]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[worker]` task, because music acquires nothing yet. There is no `[infra]` task:
passing `PERCEPTOR_VERSION` into the `api` image is a known follow-up outside this spec
(`api/plan.md` § Decisions 1).

## Tasks

### Group 1 — `api`: schema, settings and the MusicBrainz client

- [x] **T001** `[api]` Schema and migration (`api/plan.md` step 1):
      - add the eight models to `prisma/schema.prisma`: `MusicArtist`, `MusicAlbum`, `MusicTrack`,
        `MusicGenre`, the album↔genre and artist↔genre links, `UserMusicArtist` and
        `UserMusicAlbum`, plus `User` back-relations;
      - use `@@map` names, `VarChar(36) @unique` mbids, `Json` `isrcs`/`secondaryTypes`,
        `VarChar(10)` `firstReleaseDate`, `@@unique([albumId, discNumber, position])`, and the
        cascades of `plan.md` § Migrations;
      - generate `<ts>_music_catalog` through `bin/npm api run prisma:migrate`.

      *Done when:* `git status services/api/prisma/` shows a modified `schema.prisma` and one new
      migration directory, `bin/cli api npx prisma migrate status` reports up to date, and
      `bin/mysql -e "show tables like '%music%'"` lists the eight tables.
- [x] **T002** `[api]` `[P]` Settings and capability (`api/plan.md` step 2):
      - `music_enabled` (boolean) and `musicbrainz_contact` (string) in `settings.catalog.ts`;
      - seed rows `'false'` and `''` in `prisma/seeds/settings.ts`;
      - `musicEnabled` on `MediaCapabilities`, read `=== 'true'` in `MediaCapabilitiesService.read()`;
      - `assertMusicEnabled()` throwing `MEDIA_TYPE_DISABLED` with `{ type: 'music' }`;
      - one added case in `media-capabilities.service.spec.ts`: an absent row reads as off.

      `MEDIA_TYPE` and `enabledTypes()` are untouched.

      *Done when:* after a boot, `mediaCapabilities { musicEnabled }` returns `false`,
      `bin/mysql -e "select \`key\`,value from settings where \`key\` like 'music%'"` shows both
      rows, and `bin/npm api test -- media-capabilities` passes.
- [x] **T003** `[api]` `[P]` Error keys: `MUSIC_CATALOG_UNAVAILABLE`, `MUSIC_NOT_FOUND`,
      `MUSIC_NOT_AVAILABLE` and `MUSIC_EDITION_NOT_IN_ALBUM` (`error.music.*`) in
      `src/i18n/error-keys.ts`, with English messages in `messages.en.ts`.

      *Done when:* `bin/cli api npx --no tsc --noEmit` is clean.
- [x] **T004** `[api]` MusicBrainz client, `src/clients/musicbrainz/` (`api/plan.md` § Decisions
      1–4, step 3):
      - `user-agent.ts`, `errors.ts`, `types.ts`, `mappers.ts`, `client.ts`;
      - the FIFO gate (≥ 1 000 ms between request starts), 503 retry ×3 through
        `boundedRetryAfterMs`, 404 → `not_found`, and the rest → `catalog_unavailable`;
      - the contact read per request from `SettingsService`, version from `PERCEPTOR_VERSION` or
        `dev`;
      - the five calls, all `fmt=json`;
      - specs `client.spec.ts` (gate spacing under concurrency, 503 → never empty, 404) and
        `user-agent.spec.ts`, each with its Article IX header.

      → T002 T003

      *Done when:* `bin/npm api test -- musicbrainz` passes, and the gate case fails when the gate
      is removed (fault injection, noted in the report).

### Group 2 — `api`: search, registration and library

- [x] **T005** `[api]` `[P]` Pure rules (`api/plan.md` step 5):
      - `src/music/edition.ts` `pickEdition`: `Official` first, most tracks, earliest date, lowest
        mbid; no `Official` falls back to all releases;
      - `src/music/release-group-filter.ts` `isMusicReleaseGroup`: excludes `Spokenword`,
        `Interview`, `Audiobook` and `Audio drama`;
      - both with specs.

      *Done when:* `bin/npm api test -- music/edition music/release-group-filter` passes.
- [x] **T006** `[api]` Music module and search (`api/plan.md` step 4):
      - `src/music/music.module.ts`, registered in `app.module.ts`;
      - the entities for every contract type plus the two enums;
      - export `normalizeQuery` from `indexer/indexer.service.ts`;
      - `music-search.service.ts`: `music:search:<normalized>`, 600 s, raw rows cached, enrichment
        after;
      - the `searchMusic` resolver, gated by `assertMusicEnabled()`, where an empty query returns
        empty lists with no request;
      - `music-search.service.spec.ts` with two users over one cached search.

      → T001 T004

      *Done when:* the spec passes and fails when enrichment is moved before the cache write.
      `searchMusic(query: "The Black Mages")` from the playground returns artists and albums with
      `coverUrl` set.
- [x] **T007** `[api]` Registration and discography fetch, `music-registration.service.ts`
      (`api/plan.md` § Decisions 5–7, steps 6–7):
      - `addMusicAlbum`: three reads, then one write transaction;
      - `addMusicArtist`: upsert, follow, link existing music albums, detached fetch when not
        synced;
      - the fetch: claim `music:discography:<mbid>` refreshed per album, filter, link every
        follower, skip and log a failing group, stamp `discographySyncedAt` only on full success;
      - `P2002` re-read on concurrent create;
      - the two mutations in the resolver, gated;
      - `music-registration.service.spec.ts`: `P2002` join, followers linked, partial failure leaves
        it unsynced, a held claim starts no fetch.

      → T005 T006

      *Done when:* the spec passes. In the playground, `addMusicArtist` on The Black Mages returns
      immediately with `discographyPending: true`, and a later `musicArtist(id)` shows every
      release group but the non-music ones, with `discographyPending: false`.
- [x] **T008** `[api]` Library, detail, editions and removal, `music-library.service.ts`
      (`api/plan.md` step 8):
      - `musicLibraryPage`: three views, `sort`/`genre` only on `ALBUMS`, page clamps from
        `media/library-page.ts`, `id` tie-breaks;
      - `musicArtist`/`musicAlbum`: scoped, `null` when unowned, resume on a followed, unsynced
        artist;
      - `musicAlbumEditions` with `selected`;
      - `setMusicAlbumEdition`: fetch first, then one transaction; `edition_not_in_album` for a
        foreign release;
      - `removeMusicArtist`/`removeMusicAlbum`: REQ-16 rules, `TitleRemoval`, not gated by
        `music_enabled`;
      - field resolvers: `followed`, `albums`, `discographyPending`, `inLibrary`, `artist`, `tracks`,
        `genres`;
      - `music-library.service.spec.ts`: unfollow on last album, artist kept while an album is
        owned, last owner deletes all, unowned → `null`, foreign edition refused with tracks
        untouched.

      → T007

      *Done when:* the spec passes. After boot, `git diff services/api/src/schema.gql` matches
      `spec.md` § GraphQL Contract Delta exactly (Article VIII); any difference goes to § Blocked.
- [x] **T009** `[api]` Slice gate.

      → T008

      *Done when:* `bin/cli api npx --no tsc --noEmit` reports 0 errors, `bin/npm api test` is
      green, and `bin/comments api` reports PASS.

### Group 3 — `web`: consumers

Everything here consumes the frozen contract and depends on T009.

- [x] **T010** `[web]` Contract types and plumbing (`web/plan.md` steps 1–2):
      - `src/types/music.ts`; `musicEnabled` in `src/types/media.ts` and the `mediaCapabilities`
        query string;
      - `src/actions/music.ts`: all eleven actions with the error mapping of `web/plan.md` §
        Contract obligations;
      - `src/lib/music-params.ts`, `src/lib/music-cover.ts`;
      - the "Mi música" sidebar entry, gated;
      - `messages/{en,es}.json` keys for everything in this task.

      → T009

      *Done when:* `bin/cli web npx --no tsc --noEmit` is clean,
      `bin/cli web node scripts/check-messages.mjs` reports OK, and with music on the sidebar shows
      "Mi música" (absent with it off).
- [x] **T011** `[web]` `[P]` Search sections (`web/plan.md` § Decisions 5, step 3):
      - parallel `searchMusicForPage` in `search/page.tsx`, each half in its own `try`/`catch`;
      - `MusicSearchSections`, `ArtistCard`, `AlbumCard`, `MusicResultAction`;
      - cover `remotePatterns` and the placeholder fallback.

      → T010

      *Done when:* `/search?q=The Black Mages` shows "Artistas" and "Álbumes" below films/series,
      and adding from a card turns it into an "Ir" link. With MusicBrainz blocked, the films/series
      still render and the music sections show the catalog error. With music off, no music section
      and no error.
- [x] **T012** `[web]` `[P]` `/music` library page (`web/plan.md` § Decisions 2–3, step 4):
      - normalize and redirect to canonical, `notFound()` when music is off;
      - `MusicLibraryToolbar` (view switch, album sort), `GenreCard`, `LibraryPager`;
      - the `perceptor_music_display` cookie action.

      → T010

      *Done when:* the three views render the caller's library, a genre card opens
      `/music?view=ALBUMS&genre=<name>` with only those albums, `sort=YEAR` orders by year,
      `?view=BOGUS` redirects to the canonical URL, and `/music` is a 404 with music off.
- [x] **T013** `[web]` `[P]` Artist and album pages (`web/plan.md` steps 5–6):
      - `/music/artists/[id]` and `/music/albums/[id]`, each with a param check, fixed metadata and
        a segment `not-found.tsx`;
      - the artist page: groups by primary type, owned/add buttons, a pending notice with no
        polling;
      - the album page: 500 cover, `TrackList` by disc, `EditionButton`/`EditionModal`;
      - `RemoveMusicButton` on both pages.

      → T010

      *Done when:* opening another user's album shows `Recurso no disponible para este usuario` as
      a 404, the edition switch replaces the track list, and a foreign edition error keeps the
      modal open. Removing as a co-owner keeps the title for the other user.
- [x] **T014** `[web]` `[P]` Settings fields (`web/plan.md` § Decisions 1, step 7): the
      `music_enabled` switch in `MediaManagerPanel.tsx`, the `musicbrainz_contact` field with its
      hint in `GeneralPanel.tsx`, `actions/settings.ts` if it enumerates keys, and copy in both
      catalogs.

      → T010

      *Done when:* toggling and saving persists both values (checked with `bin/mysql`), and saving
      an unrelated setting leaves them unchanged.
- [x] **T015** `[web]` Slice gate.

      → T011 T012 T013 T014

      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors,
      `bin/cli web node scripts/check-messages.mjs` reports OK,
      `bin/cli web npx --no biome check` on every touched file reports no new errors, and
      `bin/comments web` reports PASS.

### Group 4 — verification and docs

- [x] **T016** `[docs]` Live pass over `plan.md` § Verification steps 1–11, covering AC-1…AC-17.
      Each failure is reported against its task, not patched here.

      → T009 T015

      *Done when:* each AC has an observed result written in this file's § Blocked or ticked in
      T018.
- [x] **T017** `[docs]` Update the docs:
      - root `CLAUDE.md`: the "Search catalog" and "Register title in DB" rows gain music, MusicBrainz
        and `125`; Environment notes `musicbrainz_contact` and the `dev` User-Agent version;
      - `services/api/CLAUDE.md` module map: `music/` and `clients/musicbrainz/`, with the in-process
        gate and claim key;
      - `services/web/CLAUDE.md`: `/music`, the sibling cookie, why music has no `MediaCard`;
      - `docs/spec/graphql-contract.md`: a `125` section;
      - `docs/spec/history.md`: a new entry, re-measured.

      → T016

      *Done when:* `bin/comments api` and `bin/comments web` still PASS, and each file names `125`.
- [x] **T018** `[docs]` Tick every acceptance criterion in `spec.md` that T016 observed, set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md`, set this file
      to `Done`, and run `/pending-acs` for any criterion left open.

      → T017

      *Done when:* `bin/pending-acs --check` exits 0.

### 0.2.0 — downloaded-only library, artist accordions

The `0.1` tasks above are done and stay ticked. These implement `spec.md` 0.2.0 (REQ-12, REQ-13,
AC-12, AC-18 to AC-23) as planned in `plan.md` § 0.2.0 and each `<svc>/plan.md` § 0.2.0. There is
no SDL change, so `T019` and `T020` are independent from the start; only the live pass needs both.

- [x] **T019** `[api]` [P] `downloadedAlbumWhere(userId)` in `src/music/ownership.ts` (composes
      `ownedAlbumWhere` with `status: 'COMPLETED'`), used by all four filters of
      `MusicLibraryService.page()` (artists `where`, genres `where` and `_count`, albums `where` with
      the genre clause kept). Update the existing library-page test and add cases asserting the
      artists and genres filters carry `status: 'COMPLETED'` under the caller's ownership. Update
      `services/api/CLAUDE.md`'s music section (`api/plan.md` § 0.2.0).

      *Done when:* `bin/cli api npx --no tsc --noEmit` reports 0 errors, `bin/npm api test --
      music-library` is green with the new cases, `bin/comments api` reports PASS, and
      `git diff services/api/src/schema.gql` is empty.
- [x] **T020** `[web]` [P] Artist page accordions and copy (`web/plan.md` § 0.2.0): `status` in
      `ALBUM_SUMMARY_FIELDS` and `MusicAlbumSummary`; `src/lib/music-artist-groups.ts`
      (`isDownloadedAlbum`, the moved `groupOf`/`groupAlbums`); `ArtistAlbumGroup` client accordion
      with the `N de M bajados` count and the **Bajado**/**Todo** `fieldset`, starting open on
      **Bajado** when the group has a downloaded album and closed on **Todo** with **Bajado**
      disabled otherwise; the artist page rendering one per group; the new keys and the reworded
      `music.library.empty.*`/`emptyGenre` in both catalogs; `services/web/CLAUDE.md`'s music
      section.

      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors,
      `bin/cli web node scripts/check-messages.mjs` reports OK, `bin/cli web npx --no biome check`
      on every touched file reports no new errors, and `bin/comments web` reports PASS.
- [x] **T021** `[docs]` Live pass over `plan.md` § 0.2.0 § Verification steps 1–5, covering AC-12
      and AC-18…AC-23. Each failure is reported against its task, not patched here.

      → T019 T020

      *Done when:* each of those ACs has an observed result, ticked in T023 or written in § Blocked.
- [x] **T022** `[docs]` Update the docs: `docs/spec/graphql-contract.md` § 125 (what
      `musicLibraryPage` returns now: the caller's downloaded albums, and the artists and genre
      counts derived from them; no SDL change); the root `CLAUDE.md` rows that describe "Mi música"
      (`/music` lists only downloaded albums since `125` 0.2.0; the artist page's type groups are
      accordions with a Bajado/Todo filter); `docs/spec/history.md`, a new entry, re-measured.

      → T021

      *Done when:* each file names `125` 0.2.0, and `bin/comments api` and `bin/comments web` still
      PASS.
- [x] **T023** `[docs]` Tick every acceptance criterion T021 observed, set `status: Implemented`
      on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md`, set this file to `Done`, and run
      `/pending-acs`.

      → T022

      *Done when:* `bin/pending-acs --check` exits 0.

### 0.6.0 — artist page order, genres, grid or list

The tasks above are done and stay ticked. These implement `spec.md` 0.6.0 (REQ-13's four new
bullets, AC-26 to AC-30) as planned in `plan.md` § 0.6.0 and `web/plan.md` § 0.6.0. There is no
`api` task: `MusicArtist.albums` and `appearsOn` already return `genres` and `firstReleaseDate`, and
`git diff services/api` must stay empty. `T024` and `T025` both edit the artist page, so they run in
order. Do not run them alongside `130-music-artist-images` 0.3.0's `web` task, which edits the same
page.

- [x] **T024** `[web]` Order and card content (`web/plan.md` § 0.6.0 steps 1 and 3, the card half):
      - `genres` and `firstReleaseDate` on the artist query's `albums` and `appearsOn { album }`
        only, never in `ALBUM_SUMMARY_FIELDS`; the `MusicArtistAlbum` type;
      - `compareNewestFirst` in `src/lib/music-artist-groups.ts` (partial date padded to
        `YYYY-MM-DD`, else year, else last; then title by `localeCompare` base; then `id`), used by
        `groupAlbums` and applied to `appearsOn` in the page;
      - `MusicGenreChips` `size="sm"` (`px-2 py-0.5 text-xs`, `gap-1`);
      - `AlbumCard`: nullable `artistName`, optional `genres` rendered after `action` only when
        non-empty; own-album cards pass `artistName={null}`, `Aparece en` cards keep the name; both
        pass `genres`.

      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors, `bin/cli web npx --no
      biome check` on every touched file reports no new errors, `bin/comments web` reports PASS,
      `git diff services/web/src/actions/music.ts` shows `ALBUM_SUMMARY_FIELDS` unchanged, and an
      artist page in the dev stack shows albums newest first with genre chips and no artist name on
      own-album cards.
- [x] **T025** `[web]` Grid or list (`web/plan.md` § 0.6.0 steps 2, 3 (`AlbumRow`), 4–7):
      - `src/lib/music-artist-view.ts` (`perceptor_music_artist_view`, `parseArtistView` → `grid`
        for anything but `grid`/`list`, `writeArtistViewCookie` through `document.cookie` with
        `search-filter.ts`'s `biome-ignore` justification);
      - `AlbumRow` (small cover, title, artist name and tracks only for `Aparece en`, genres, year,
        then the action; no type label);
      - `ArtistAlbumView` client provider and icon switch, initialised from the cookie the page
        reads with `cookies()`, never reading `document.cookie` itself;
      - `ArtistAlbumGroup` items gain `row` and render rows or cards by the provider's view, with
        open/filter state untouched;
      - the page wraps the groups (not the empty notice) and builds a `row` per item;
      - `music.artist.view.{label,grid,list}` in both catalogs; `services/web/CLAUDE.md`'s music
        section (order rule, card genres, the switch and its cookie).

      → T024

      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors,
      `bin/cli web node scripts/check-messages.mjs` reports OK, `bin/cli web npx --no biome check`
      on every touched file reports no new errors, `bin/comments web` reports PASS, and in the dev
      stack switching to list on one artist and opening another opens in list.
- [x] **T026** `[docs]` Live pass over `plan.md` § 0.6.0 § Verification steps 1–5, covering AC-26
      to AC-30. Each failure is reported against its task, not patched here.

      → T025

      *Done when:* each of those ACs has an observed result, ticked in T028 or written in § Blocked.
- [x] **T027** `[docs]` Update the docs: the root `CLAUDE.md` row that describes the artist page
      (after `since 125 0.2.0 each type group is an accordion with a Bajado/Todo filter`, add that
      since `125` 0.6.0 every group is newest first by `firstReleaseDate`, cards show genres and the
      page has a grid/list switch remembered in its own cookie); `docs/spec/history.md`, a new
      entry, re-measured. `docs/spec/graphql-contract.md` needs nothing (no shape changed).

      → T026

      *Done when:* both files name `125` 0.6.0 and `bin/comments web` still reports PASS.
- [x] **T028** `[docs]` Tick every acceptance criterion T026 observed, set `status: Implemented`
      on `spec.md`, `plan.md` and `web/plan.md` (`api/plan.md` already is), set this file to
      `Done`, and run `/pending-acs`.

      → T027

      *Done when:* `bin/pending-acs --check` exits 0.

## Acceptance criteria coverage

| AC | Produced by | Observed in |
| :-- | :-- | :-- |
| AC-1 | T002, T010, T012 | T016 step 1 |
| AC-2 | T002, T006, T011 | T016 step 1 |
| AC-3 | T006, T011 | T016 step 3 |
| AC-4 | T004, T011 | T016 step 9 |
| AC-5 | T005, T007, T013 | T016 step 3 |
| AC-6 | T007, T013 | T016 step 4 |
| AC-7 | T007 | T016 step 4 |
| AC-8 | T005, T008, T013 | T016 step 5 |
| AC-9 | T008, T013 | T016 step 5 |
| AC-10 | T004, T007 | T016 step 6 |
| AC-11 | T008, T013 | T016 step 6 |
| AC-12 | T008, T012 | T016 step 7 |
| AC-13 | T004 | T016 step 3 (log) |
| AC-14 | T007, T008 | T016 step 8 |
| AC-15 | T002, T004, T014 | T016 step 2 |
| AC-16 | T008 | T016 step 10 (the music-off removal through the playground, since `/music/**` is a 404 then) |
| AC-17 | T006 | T016 step 11 (log) |
| AC-12 (0.2.0 re-check) | T019, T020 | T021 step 1 |
| AC-18, AC-19 | T019 | T019 spec, T021 step 1 |
| AC-20 | T019 | T021 step 2 |
| AC-21 | T019, T020 (empty copy) | T021 step 3 |
| AC-22 | T020 | T021 step 4 |
| AC-23 | T020 | T021 step 5 |
| AC-26 | T024 | T026 step 1 |
| AC-27 | T024 | T026 step 2 |
| AC-28 | T025 | T026 step 3 |
| AC-29 | T025 | T026 step 4 |
| AC-30 | T025 | T026 step 5 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |

Both rows that were here were fixed and re-verified on 2026-11-28:

- AC-14: `api` now releases every `music:discography:*` claim at boot. After a restart mid-fetch, opening the artist page resumed at once, and the fetch ended with all 232 of the artist's 236 release groups that are music, with no duplicate.
- AC-13: the gate is now 1 100 ms, a 503 pauses the whole gate with exponential backoff, and every request is logged at debug level. During a 236-group fetch, the log showed 299 requests with a minimum gap of 1 100 ms. The client absorbed 90 503s from MusicBrainz, and every concurrent search answered.
