---
title: Music catalog and registration — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-11-25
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
