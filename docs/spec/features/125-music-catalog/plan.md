---
title: Music catalog and registration — Implementation Plan
spec_version: 0.6.0
last_updated: 2026-12-12
status: Implemented
---

# PLAN: Music catalog and registration (`plan.md`)

## Approach

Music is a **sibling** of films and series. It is not a third `MediaType`. Its ids are MusicBrainz
UUIDs, not TMDB integers, its catalog is another service, and the spec gives it its own query and
types (`searchMusic`, `MusicSearchResults`). Pushing it through `MediaDispatchService`/
`MediaTypeService` (`register(tmdbId: number, …)`), `CatalogSearchService` or `MEDIA_TYPE` would
mean widening every one of them for a type that shares none of their inputs. It would also make
`MediaCapabilitiesService.enabledTypes()` and `searchAllMedia`'s TMDB fan-out see a type TMDB has
never heard of. So `api` gets:

- a new MusicBrainz client, `src/clients/musicbrainz/`, beside `clients/tmdb/`;
- a new `src/music/` module that owns search, registration, the background discography fetch,
  the library page, the detail queries and removal.

It **reuses** the patterns those modules already proved, without sharing their code where the
inputs differ:

- **Search cache.** The cache-before-enrich ordering of `media/catalog-search.service.ts` applies:
  cache the catalog rows, then compute `inLibrary`/registered ids per request, never inside the
  cached shape. The 10-minute read-through and the query normalization are `040`'s
  (`indexer/indexer.service.ts`'s `normalizeQuery`, exported and reused rather than copied).
- **Registration.** Upsert-and-link plus the `P2002` re-read on a concurrent create follow
  `shows.service.ts` `register()`/`joinRegisteredShow()` (`109` NFR-4).
- **Background discography.** The fetch follows `ShowsService.hydrate()`: detached and never
  awaited, a Redis `SET … NX` claim, sequential requests, and a `…SyncedAt` column written only
  when everything finished. Resume on the next registration also follows it, extended to the
  artist page per NFR-3.
- **Removal.** It follows `ShowsService.remove()` and returns `067`'s `TitleRemoval`, minus the
  `unwindSourcesForTitle` call, since there is nothing in flight.
- **Gating.** It follows `MediaCapabilitiesService`: one more boolean in `read()` and an
  `assertMusicEnabled()` twin of `assertShortsEnabled()`, throwing the existing
  `error.media.type_disabled` with `{ type: 'music' }`.
- **Paging.** It follows `media/library-page.ts` (`clampPageSize`, `totalPages`, `clampPage`).
- **Errors.** They go through `i18n/i18n-error.ts` with new `error.music.*` keys.

MusicBrainz's one-request-per-second rule (NFR-1) is enforced by **one in-process serial gate** in
the client. Every MusicBrainz call goes through it: search, discography and editions. This is
sound because exactly one `api` container runs. A Redis-based limiter would be the alternative,
and it would be a layer for a second process that does not exist (Article X).

`web` adds a sibling area as well. It gets `src/actions/music.ts`, `/music`,
`/music/artists/[id]` and `/music/albums/[id]`. `/search` gets two more sections, fed by a
parallel `searchMusic` call. The settings get a switch and a text field. It reuses `117`'s
library-params/redirect/pager shape and the detail-page 404 pattern (`not-found.tsx`). `MediaCard`
and `MediaList` are not reused for music: they resolve `href` from a `mediaType` that music does not
have, and the web `CLAUDE.md` forbids forking them for a new type.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the MusicBrainz client and the whole contract. `web` cannot query fields the schema lacks |
| 2 | `web` | Consumes `searchMusic`, `musicLibraryPage`, `musicArtist`, `musicAlbum`, `musicAlbumEditions` and the five mutations |

Inside `api`, the order is client → schema/migration → search → registration and discography →
library/detail/remove → settings and capability. With the contract frozen in `spec.md`, `web` can
start in parallel against the delta: actions, types, pages with empty states, settings. It is
verified against a live `api` only once step 1 lands.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`MusicAlbum.tracks` is a plain list, not paginated.** A long box set looks like it needs
  paging. It does not: one release's tracklist is bounded.
- **`MusicArtist.albums` lists every registered album, owned or not.** `web` needs the unowned
  ones to draw add buttons (REQ-13). Filtering by owner in `api` would remove them.
- **`MusicLibraryPage` carries three lists and fills one.** It looks wasteful, but a GraphQL union
  would cost `web` a hand-written `__typename` switch with no codegen to check it.
- **`MusicAlbum.coverUrl` stays nullable**, although in practice `api` always builds it (see `api`
  plan, decisions). Making it non-null would forbid a later "no cover known" answer.
- **No `status` anywhere** (REQ-17). Do not add one "for M2".
- **`addMusicArtist`/`addMusicAlbum` take a MusicBrainz `mbid`, never a Perceptor id.** The
  `remove…`/`setMusicAlbumEdition` mutations take Perceptor ids. The asymmetry is deliberate: you
  add from the catalog and act on your library.
- **`removeMusicArtist`/`removeMusicAlbum` are not gated by `music_enabled`** (REQ-2).

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api` and
`web`.

## Migrations

1. `music_catalog`: creates `MusicArtist`, `MusicAlbum`, `MusicTrack`, `MusicGenre` and its two
   link tables, `UserMusicArtist` and `UserMusicAlbum`. Cascades:
   - deleting a user removes their ownership rows;
   - deleting an artist removes its albums;
   - deleting an album removes its tracks and genre links.

   Every table is new and starts empty. No existing row changes.
2. No backfill. `music_enabled` (`false`) and `musicbrainz_contact` (`''`) are rows added by the
   create-only settings seed that `production-seed.ts` runs on every boot, so existing installs get
   them on their next start.

Reversibility: dropping the migration drops only music tables. Nothing else references them.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Rate limit exceeded under concurrency | MusicBrainz answers 503s, then may block the installation's IP. Searches return nothing and look like "no results" | One serial gate in the client that every call passes through (test: N concurrent calls are spaced ≥ 1 s). A 503 is retried with backoff, and after retries it is `catalog_unavailable`, never an empty list |
| `inLibrary` leaks across users through the search cache | User B sees user A's library state for 10 minutes. No error | Cache the raw MusicBrainz rows only and enrich after. Test it with two users, as `movies.service.spec.ts` does |
| Discography claim expires mid-fetch | A 300-album artist outlives a 10-minute claim. A second fetch starts in parallel, doubling request rate and racing upserts | The claim is refreshed after each album, and upserts are keyed by `mbid`, so a duplicate fetch is wasteful but never duplicates rows |
| Discography half-done forever | `api` restarts mid-fetch, `discographySyncedAt` stays null, and nothing ever resumes it. The page says "pending" forever | `musicArtist(id)` and `addMusicArtist` both start a resume when the artist is followed and `discographySyncedAt` is null (NFR-3). AC-14 covers it live |
| Wrong edition chosen | Tracklist silently lacks bonus tracks, or comes from a bootleg | Pure, tested picker (`Official` first, most tracks, earliest date, lowest mbid), plus the user's switch |
| Non-music types leak into a discography | Interviews and audiobooks fill an artist page. No error | Pure, tested secondary-type filter applied before any write |
| Followers miss albums that arrive later | A user who followed an artist before the fetch finished does not get the albums written afterwards | Each album written by the fetch is linked to **every** current follower in the same transaction. Test it |
| Removing the last album leaves a stale follow | The user is still following, so a later resume re-adds the whole discography they removed | REQ-16 rule in the remove path, tested |
| "Various Artists" (or a huge label artist) registered | Thousands of release groups mean hours of requests at 1 req/s, starving searches | Searches are not starved, because the gate is FIFO and the fetch yields between albums. No special case is added (Article X). Recorded here so it is a known cost, not a surprise |
| Cover host not allowed by `next/image` | Every cover renders broken. No server error | `web` adds `coverartarchive.org` and `archive.org` hosts to `remotePatterns`, since the Cover Art Archive redirects to archive.org. A load error falls back to the placeholder |
| Version in User-Agent is always `dev` | The `api` image does not receive `PERCEPTOR_VERSION` today (only `worker` does) | Accepted for this spec. See decisions in `api/plan.md`. It is harmless to MusicBrainz, and a later infra change fixes it |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/cli web npx --no tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/cli web npx --no biome check src/actions/music.ts src/components/music src/app/\(dashboard\)/music   # repo-wide lint already fails on untouched files
bin/comments api
bin/comments web
bin/cli api npx prisma migrate status
```

Manual pass:

1. **AC-1, AC-2.** Fresh `bin/dbreset`. `/music` is a 404, there is no sidebar entry, and
   `/search?q=Queen` shows no music sections. `searchMusic` from the playground fails with
   `type_disabled`.
2. **AC-15.** Turn music on in Settings. Set and clear `musicbrainz_contact`, and watch the
   User-Agent the `api` log prints at debug level.
3. **AC-3, AC-5, AC-13.** Search "The Black Mages" and add the artist. Watch the artist page fill,
   and the `api` log's request spacing.
4. **AC-6, AC-7.** As two users, add an album and the whole artist. Check rows with `bin/mysql -e
   'select id, mbid from music_artists'`.
5. **AC-8, AC-9.** Switch an album's edition, and try a foreign release id in the playground.
6. **AC-10, AC-11.** Use the zero UUID, and open another user's album URL.
7. **AC-12.** Use the three views, sort by year, and send a bad `view` param.
8. **AC-14.** `docker compose restart api` mid-discography, then reopen the artist page.
9. **AC-4.** Block MusicBrainz:
   `bin/cli api sh -c 'echo "127.0.0.1 musicbrainz.org" >> /etc/hosts'`. Then search. Restart `api`
   to undo.
10. **AC-16.** Remove albums and artists as the last owner and as a co-owner. Remove with music
    turned off.
11. **AC-17.** Repeat a search, and confirm a single MusicBrainz request in the log.

## 0.2.0 — Downloaded-only library, artist accordions

Everything above is implemented and unchanged. This section is the whole plan for the amendment
(REQ-12, REQ-13, AC-12, AC-18 to AC-23).

### Approach

- **One definition of "downloaded album", owned by `api`.** An album is downloaded for a caller
  when it is in their library (`UserMusicAlbum`) and its stored `MusicAlbum.status` is `COMPLETED`.
  `api` writes that status through `TitleStatusService` (`deriveMusicAlbumStatus`, which already
  refuses `COMPLETED` for an album with no tracks), so the library page reads the column; nothing
  re-derives it from tracks at read time.
- **`/music` is filtered server-side.** `musicLibraryPage` swaps `ownedAlbumWhere` for a new
  `downloadedAlbumWhere` in all three views, so counts, pages and genre counts agree with what is
  listed. The alternative, filtering in `web`, would break pagination (a page of 24 owned albums
  could render 1) and was not considered further.
- **The artist page is filtered client-side.** `MusicArtist.albums` already returns every album
  with `inLibrary`; `web` adds `status` to its album selection and computes "downloaded" as
  `inLibrary && status === "COMPLETED"`, the same rule as `api`'s. An artist's discography is at
  most a few hundred rows and is already fetched whole, so a second query or an argument on
  `albums` buys nothing.
- **Accordion, not a page per group.** The page stays a server component that builds each card;
  a small client component per group holds only open/closed and the filter, receiving the cards
  as nodes tagged downloaded or not. No URL state, nothing stored (REQ-13).

### Order of Work

| Step | Service | Why |
| :-- | :-- | :-- |
| 1 | `api` | The `musicLibraryPage` filter. |
| 2 | `web` | Artist page accordions and empty-state copy. Independent of step 1 (no contract change); can run in parallel. `/music`'s live check waits for step 1. |
| 3 | `[docs]` | `graphql-contract.md` § 125 (the narrowed meaning of `musicLibraryPage`), `services/api/CLAUDE.md`, `services/web/CLAUDE.md`, root `CLAUDE.md` rows that describe "Mi música", `history.md`. |
| 4 | `[verify]` | AC-12 and AC-18 to AC-23 live. |

### Contract Freeze (0.2.0)

- **No SDL change.** `musicLibraryPage`'s arguments, defaults and `MusicLibraryPage` stay exactly
  as they are; `git diff services/api/src/schema.gql` must be empty for this amendment. Do not add a
  `downloadedOnly` argument "for flexibility": `/music` has no "show everything" mode (REQ-12).
- **`MusicArtist.albums` keeps returning every registered album.** Do not filter it in `api`;
  **Todo** needs them all.
- **"Downloaded" is `COMPLETED`, not `DOWNLOADED`.** `DOWNLOADED` (and `ENCODING`) mean the file is
  still in the downloads root, not in the library (`127`, `128`). Do not reuse
  `downloadedTrackCount`'s `['DOWNLOADED', 'COMPLETED']` set.
- **Ownership stays part of the rule.** An album another user completed is not downloaded for the
  caller (AC-23), in `api` and in `web` alike.

### Migrations

None. `MusicAlbum.status` exists since `126` and is kept current by `TitleStatusService`. No index
is added: at this installation's scale (a few users, hundreds of albums) the filter rides on the
existing `user_music_albums` join.

### Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| One view keeps `ownedAlbumWhere` | **Silent.** Artists or Genres still list followed-but-empty artists, or genre counts disagree with the albums the genre opens. | One helper used by all three views; the api test asserts the `where` of each view. |
| `api` and `web` disagree on "downloaded" | **Silent.** An album shows on `/music` but is hidden under **Bajado** on its artist page, or the reverse. | Both rules are written down in this section's Contract Freeze; `web`'s is one function in `src/lib/`, named after `api`'s helper. AC-22 checks the same album in both places. |
| A stale `MusicAlbum.status` | An album whose tracks are all filed but whose status was never recomputed stays off `/music`. | Not new: the album page shows the same stale status. `TitleStatusService` is notified on every filing and adoption (`128`). If found, it is a `128` bug, not a filter bug. |
| Albums followed before `128` and adopted from a hand-kept library | They read `COMPLETED` only if the adoption ran. | Same as above; `128`'s boot pass covers converted tracks not yet filed. |
| Users lose sight of albums in flight | Not a failure: REQ-12 sends them to the artist page, `/downloads` and `/music/playlists`. | The new empty-state copy says nothing is *downloaded* yet, rather than "nothing in your library". |

### Verification

```bash
bin/cli api npx --no -- tsc --noEmit -p tsconfig.json
bin/npm api test -- music-library
bin/cli web npx --no tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments api
bin/comments web
git diff services/api/src/schema.gql   # empty
```

Manual pass (music on, dev stack up):

1. Follow Daft Punk and download only *Discovery* to `COMPLETED`. `/music` Álbumes shows one card,
   Artistas shows Daft Punk, Géneros shows *Discovery*'s genres with count 1 (AC-18, AC-19, AC-12).
2. Leave one track of another album in `ERROR`: the album is absent; retry it to `COMPLETED`: it
   appears (AC-20). Import a playlist track from a new album: that album is absent.
3. A second user who follows an artist and has nothing downloaded: empty states in all three views
   (AC-21).
4. Daft Punk's page: Albums open on **Bajado** with `1 de N`; the other groups closed on **Todo**
   with **Bajado** disabled; toggle, open, reload (AC-22).
5. As the second user, open an artist whose album the first user completed but the second does not
   own: hidden under **Bajado**, add button under **Todo** (AC-23).

## 0.6.0 — Artist page order, genres, grid or list

Everything above is implemented and unchanged. This section is the whole plan for the amendment
(REQ-13's four new bullets, AC-26 to AC-30). It is `web` only; `api` has no task.

### Approach

- **Read what `api` already serves.** `MusicArtist.albums` (`MusicLibraryService.albumsOf`) and
  `appearsOn` (`appearancesOf`) already load every album with `ALBUM_GENRE_INCLUDE` and map it
  through `toMusicAlbum`, so `genres` is already `144`'s effective list (owner override, else
  catalog) and `firstReleaseDate` is the stored partial date (`YYYY`, `YYYY-MM` or `YYYY-MM-DD`).
  `web` adds those two fields to the artist query only. Adding them to the shared
  `ALBUM_SUMMARY_FIELDS` would also ask for them on the search, library and playlist queries that
  never show them.
- **The order is decided in `web`, explicitly.** `api` already orders both lists by
  `firstReleaseDate desc, title asc`, but `web`'s `groupAlbums` re-sorts by year alone and
  `appearsOn` is not sorted in `web` at all. Relying on `api`'s order plus a stable sort would make
  REQ-13's rule an accident of two files. One comparator in `src/lib/music-artist-groups.ts`
  implements the spec's key (partial date padded to the period's first day, else year, else last;
  then title A to Z) and is applied to every group and to `Aparece en`.
- **The view lives in the browser, not in a server round trip.** A small client provider holds the
  view, initialised from the cookie the server page reads with `cookies()` (so the first paint is
  already the remembered view, AC-28/AC-29), and a switch writes the cookie with `document.cookie`,
  as `search-filter.ts` already does. The alternative, a Server Action like `117`'s
  `setLibraryDisplay`, would re-render the whole artist page on every switch for no benefit: the
  page already has both renderings in hand. Because the switch is pure client state, it cannot
  touch any group's open/filter state (AC-30).
- **Both renderings are built on the server.** Each item handed to `ArtistAlbumGroup` carries a
  `card` and a `row` node; the group renders one of them by the provider's view. Only the visible
  one mounts, so the add button (`ArtistAlbumAction`) exists once per album at any time.

### Order of Work

| Step | Service | Why |
| :-- | :-- | :-- |
| 1 | `web` | The whole change. No contract change, nothing to wait for. |
| 2 | `[docs]` | `services/web/CLAUDE.md` (music section), the root `CLAUDE.md` row that describes the artist page (`since 125 0.2.0 …`), `docs/spec/history.md`. `graphql-contract.md` needs nothing: no shape changed. |
| 3 | `[verify]` | AC-26 to AC-30 live. |

`130-music-artist-images` 0.3.0 (the artist's name beside the logo) edits the same page file
through `ArtistHeader`. Do not dispatch its `web` task in parallel with this one.

### Contract Freeze (0.6.0)

- **No SDL change, no `api` change.** `git diff services/api` must be empty for this amendment. Do
  not add an `orderBy` argument to `MusicArtist.albums` or a sorted field "to help `web`".
- **`genres` is the effective list.** Do not compute it in `web` from anything else, and do not ask
  for `genresEdited` to decide between lists: `api` has already decided (AC-27).
- **The cookie is new and separate.** Not `perceptor_library_display` (`117`), not
  `perceptor_music_display` (`/music`), not a URL parameter. Values `grid` and `list` only.

### Migrations

None.

### Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| `genres`/`firstReleaseDate` added to `ALBUM_SUMMARY_FIELDS` instead of the artist query | **Silent.** Every music query asks for genres it never shows; the library page's 24 albums each load genre links for nothing. | `web/plan.md` names the artist query as the only place; review the diff of `src/actions/music.ts`. |
| The comparator compares raw strings | **Silent.** `"2014"` and `"2014-03"` sort by string length, not by the spec's first-day rule, and a null date sorts first or last depending on the code path. | The comparator pads to `YYYY-MM-DD` before comparing and handles null explicitly; AC-26 checks the three 2014 albums and a dateless one. |
| `Aparece en` left unsorted | **Silent.** It reads in `api`'s order today, which happens to be right, until someone changes the query. | The same comparator is applied to `appearsOn` in the page. |
| View read only on the client | A flash of the grid before the list on every visit (AC-28 forbids it), or a hydration mismatch. | The server page reads the cookie and passes the parsed view to the provider; the provider never reads `document.cookie` on mount. |
| A malformed cookie | An exception, or a third "view" rendered as neither. | One `parseArtistView` returning `grid` for anything but the two values (AC-29). |
| Card genres pushing the title out of a narrow card | Not silent: visible in the manual pass. | Compact chips (`MusicGenreChips` gains a size option) that wrap; no truncation, the spec wants every genre. |

### Verification

```bash
bin/cli web npx --no tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/cli web npx --no biome check src/actions/music.ts src/components/music src/lib "src/app/(dashboard)/music"
bin/comments web
git diff --stat services/api   # empty
```

Never run `bin/npm web run build` while the dev stack is up.

Manual pass (music on, dev stack up):

1. Dance With the Dead's page: Albums starts with *Driven to Madness*, ends with *Out of Body*, the
   2014 albums in date order, under **Bajado** and **Todo** (AC-26). Give one album no date in the
   database: it moves after every dated one. A followed artist with a compilation: `Aparece en` is
   ordered the same way.
2. Own-album cards show no artist name and their genres as chips under the badge or the add
   button; set an album's genres by hand (`144`) and reload: the card shows the hand-set list; an
   album with no genres has no empty row; an `Aparece en` card still names its artist (AC-27).
3. Switch to list: every group shows rows; add an album from a row (AC-28). Open another artist,
   reload, sign out and in: still list. Switch back to grid: remembered. `/movies` and `/shows`
   keep their own view.
4. Delete the cookie, then set it to `foo` in the browser: grid, no error; switch once and check the
   cookie reads `list` (AC-29).
5. Open Singles, set Albums to **Todo**, then switch the view twice: nothing opens, closes or
   refilters, and the `N de M` counts do not change (AC-30).
