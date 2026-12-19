---
title: Spotify library import — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-12
status: Approved
---

# PLAN: Spotify library import (`plan.md`)

## Approach

This builds on `158`, which is approved but not implemented yet. `159`'s `api` slice depends on
`158`'s `src/clients/spotify-web-api/` client, its `SpotifyTokenService.accessToken(userId)` and
its `spotify_account_links` table. **`158` must be implemented and merged first.** All three
specs ship together (spec Context), so this costs nothing at release time.

`api` gains one new module, `src/spotify-library/`, beside `158`'s `src/spotify-account/`. It
owns the per-user sync, the seen memory (REQ-3), the artist rule (REQ-6), the kept playlists'
feed (REQ-7, REQ-8), the unmatched items and the GraphQL surface. It **orchestrates existing
code**. Nothing about registering, following or matching is rewritten:

| Spec rule | Reused as is |
| :-- | :-- |
| REQ-5 saved album | `SpotifyAlbumRegistrar.register(spotifyId, userId)` (`src/music-playlists/spotify-album-registrar.ts`). It is exactly what `importSpotifyLink` runs for an album (`129` REQ-15, `142`, `150`, `152`), and it never acquires. |
| REQ-6 the search | `MusicSearchService.search(name, userId)` (`src/music/music-search.service.ts`), with its merged catalogs, priority and Redis caches. |
| REQ-6 the follow | `MusicRegistrationService.addArtistByReference(...)`, the body of `addMusicArtist`. For an artist already registered, it uses the same private `follow()`, which this spec makes public. |
| REQ-6 already followed | `MusicRegistrationService.refreshArtist(artistId, userId)` (`145`). |
| REQ-7, REQ-8 matching | `PlaylistRunService` (`129`). It provides the claim, the walk, the shared match, removal marks and device rebuilds (`156`). |
| REQ-7 entry replacement | `MusicPlaylistsService.syncOwned`'s transaction. It replaces the entries, carries `errorKey` by `spotifyTrackId` and drops vanished entries (`129` REQ-10). That transaction is extracted into a method the embed feed and the Web API feed both call. |
| Scheduling | `035`'s registry. `requiresMusic` is `145`'s flag, and `listImportEnabled` (`109`) is the precedent for `spotifySyncEnabled`. |
| `/downloads` | `DownloadsPanel`'s Error bucket (`064`) and `DownloadErrorLine`. |

**The one change to `129`'s behaviour.** `SpotifyTrackResolver.resolve()` ends with
`acquisition.acquireTrack(...)` unconditionally. A kept playlist must not acquire (REQ-7,
NFR-5), so `resolve()` gains an `{ acquire: boolean }` option, defaulting to `true`.
`PlaylistRunService` passes `acquire: !playlist.autoSynced`, and so do `setEntryTrack` (hand
correction) and `restoreEntry`. A non-kept playlist, a pasted track link and a playlist entry
keep acquiring exactly as today. `160` later turns the kept path into whole-album acquisition.

**Alternatives rejected:**

- **A second matching path for Web API items.** The Web API item and the embed entry carry the
  same four facts (`spotifyTrackId`, title, artist line, duration), so the embed's entry shape is
  the feed's input.
- **Recording the Spotify artist id as a `MusicArtistCatalogLink` (`SPOTIFY`).** The table has
  `@@unique([artistId, source])`, and `152` already writes `SPOTIFY` links for artists it
  registered from an embed page. A second Spotify id for one artist would collide. Writing it
  could also pull a `SPOTIFY` source into `140`'s discography union. Instead, REQ-6's reuse step
  looks up `findArtistId(SPOTIFY, id)` first, then any user's `DONE` `SpotifyLibraryItem` row for
  that Spotify id with an `artistId`.
- **Per-item rows in Redis.** The seen memory must outlive `api` restarts and unlinks (REQ-10).
  It belongs in MariaDB.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | — | `158` implemented (its migration, client, token service) |
| 1 | `api` | Owns the migration, the sync, the `129` acquire option and the whole GraphQL surface |
| 2 | `web` | Renders `spotifyAccount`'s new fields, `spotifyMatchFailures`, the new `MusicPlaylist` flags and calls the three mutations |
| 3 | `[docs]` | `docs/spec/graphql-contract.md` gains the delta. The root `CLAUDE.md` "Register title in DB" row gains `159`'s scheduled entry point, and `services/api/CLAUDE.md` gains a `spotify-library/` section. |

`web` can run in parallel with `api` once this plan is approved, because the contract is frozen.
It can only be checked live after step 1.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen. Implementers will be tempted to change
these and must not:

- **`MusicPlaylist.spotifyId` stays `String!` and is `""` for Liked Songs**, stored as `""`, not
  null. The existing unique key (`userId`, `spotifyId`) is what keeps one Liked Songs list per
  user (REQ-8, REQ-10). Making it nullable would let MariaDB accept two.
- **`syncSpotifyAccount` never throws for a sync already running.** It returns the link with
  `syncing: true`. Throwing a conflict would look more natural, but REQ-9 says pressing again
  starts nothing, silently.
- **`spotifyMatchFailures` never throws `type_disabled`.** It answers `[]`, because `/downloads`
  reads it on every render and must not break.
- **`retrySpotifyItem` is not refused for an `EXPIRED` link.** REQ-5 and REQ-6 need no Spotify
  token: the registrar reads the public embed page and the search reads the catalogs. Only "no
  link at all" refuses it, per the table.
- **Kept-playlist entries are not `SpotifyLibraryItem`s.** They stay `UserMusicPlaylistEntry`
  rows with their `129` keys. `spotifyMatchFailures` projects both kinds into
  `SpotifyMatchFailure`; nothing copies entries into the items table.
- **`SpotifyAccountLink.savedAlbumCount`/`followedArtistCount` count `DONE` items**, meaning the
  items brought in, not everything Spotify lists.
- **`/downloads`' failure rows are per user and never enter `activeDownloadCount`.** `downloads`
  stays installation-wide and unchanged. The failures come from a separate query.

If the contract has to change: stop, amend `spec.md`, re-approve, re-brief `api` and `web`
(Article VIII).

## Migrations

One migration, `spotify_library_import`, after `158`'s `spotify_account_link`:

1. `spotify_account_links` + `lastSyncedAt`, `lastFullAlbumReadAt`, `lastFullLikedReadAt`, all
   nullable `DATETIME(3)`.
2. New enums `SpotifyLibraryItemKind` (`SAVED_ALBUM`, `FOLLOWED_ARTIST`) and
   `SpotifyLibraryItemOutcome` (`PENDING`, `DONE`, `UNMATCHED`, `DISMISSED`).
3. New table `spotify_library_items`, per spec § Data Model:
   - FK `userId` → `User` `ON DELETE CASCADE`;
   - `albumId` → `MusicAlbum` and `artistId` → `MusicArtist`, both `ON DELETE SET NULL`;
   - unique (`userId`, `kind`, `spotifyId`);
   - an index on (`kind`, `spotifyId`) for REQ-6's cross-user reuse.
4. New table `spotify_account_playlists`: FK `userId` cascade, `playlistId` →
   `user_music_playlists` `SET NULL`, unique (`userId`, `spotifyId`).
5. `user_music_playlists` + `autoSynced BOOLEAN NOT NULL DEFAULT false`,
   `snapshotId VARCHAR(100) NULL`, `goneFromSpotify BOOLEAN NOT NULL DEFAULT false`,
   `likedSongs BOOLEAN NOT NULL DEFAULT false`. `spotifyId` keeps `VARCHAR(22) NOT NULL`.
6. Seed (create-only, like every `schedule_*` pair): `schedule_sync_spotify_enabled = 'false'`,
   `schedule_sync_spotify_cron = '*/30 * * * *'`.

There is no backfill. The two new tables start empty. Every existing playlist reads
`autoSynced = false` and keeps `129`'s manual sync and acquisition (NFR-4).

Reversibility: drop the two tables, the enums, the four columns and the three link columns. A
rolled-back install loses the seen memory, so a later re-apply would treat the next sync as a
first sync (REQ-4). That is acceptable for the closed alpha. Nothing outside `spotify-library/`
reads the new tables. `129` reads the four playlist columns with safe defaults.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A partial read flips `present` to false | An album the user still saves reads absent. When the next complete read sees it, it counts as *new* and is re-owned **after the user removed it in Perceptor**. No error anywhere. | The seen-diff is a pure function (`seen-diff.ts`) that only sets `present = false` when called with `complete: true`. Only a read that reached the last page with no error passes `complete`. Unit test (NFR-5, first bullet). |
| A kept playlist acquires | `resolve()` downloads every matched entry of a 250-song playlist, which is `160`'s job done wrong and with the wrong scope (one track, not the album). | The `acquire` option, driven by `autoSynced` and read from the row at run time, not from the caller. Tests: a kept walk calls `acquireTrack` zero times, and a non-kept walk still calls it (NFR-5, last two bullets). |
| An unchanged `snapshot_id` hides transient entry failures | An entry left at `catalog_unavailable` is never retried, because the playlist is never re-read. It sits as an error in `/downloads` forever. | Separate re-reading from re-walking. A kept playlist whose snapshot did not change is not re-read, but it is **re-walked** (no Spotify call) when any entry carries a transient key (`catalog_unavailable`, `playlist_unavailable`) or its last run ended `FAILED`. The walk is DB-only for entries with a shared match. |
| A manual Sync on a kept playlist goes through the embed page | The embed caps at 100 entries. Replacing the entries with that truncated page silently drops entries 101–250 of a kept playlist. | `MusicPlaylistsService.sync()` on an `autoSynced` row reads that playlist through the Web API feed (snapshot ignored) instead of the embed. On a Liked Songs row it refuses with `playlist_liked_songs_no_sync`. |
| Two refreshes race (the sync, Comprobar, a second sync) | Spotify rotates the refresh token, the loser gets `invalid_grant`, and the user is silently unlinked. | Every Spotify call goes through `158`'s single-flight `accessToken(userId)`. The per-user sync claim also prevents two syncs of one user. |
| An `api` restart mid-sync | The user's claim is left in Redis, `syncing` reads true forever, and Sincronizar ahora starts nothing. | The claim has a TTL refreshed per item (the `PlaylistRunService` pattern), and `onApplicationBootstrap` deletes every `perceptor:spotify:sync:*` key, as `releaseClaims()` does for playlists. |
| An interrupted item registers twice (NFR-3) | Two albums for one Spotify id, or a double follow | Each step is idempotent through code that already is: `register()` reuses a `SPOTIFY` alias, `follow()` uses `createMany skipDuplicates`, and an item turns `DONE` only after its step returned. A redone item is a no-op. AC-17 is checked live. |
| Liked Songs duplicated on re-link | Two "Tus me gusta" lists | The unique (`userId`, `""`) row, plus an upsert by (`userId`, `spotifyId: ""`). Test (NFR-5). |
| One user's `QUOTA_EXCEEDED` hammered by the others | The run continues with the next user and burns the shared quota further | `quota_exceeded` stops the run (REQ-2). The task throws, so the run reads failed (AC-15), and every remaining link is stamped with the key. |
| A first sync of a large account | 2,000 followed artists run 2,000 searches and discography syncs, holding the task for hours | Accepted by user decision (REQ-4: no cap). The scheduler never overlaps a run with itself. Per-item work passes `125`'s MusicBrainz gate and `140`'s caches, and every Spotify call uses the gate's `background` priority, so Comprobar and the link flow stay responsive. |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments
git diff services/api/src/schema.gql
```

`git diff services/api/src/schema.gql` must show exactly spec § GraphQL Contract Delta: three
enums, four new types, the new `SpotifyAccountLink` fields, `MediaCapabilities.spotifySyncEnabled`,
three `MusicPlaylist` fields, one query and three mutations.

The manual pass needs `158`'s Personal-tier app and a Spotify account under the operator's
control. It is best run on a fresh `bin/dbreset` database (spec Context).

1. **AC-1:** with 5 followed artists and 2 saved albums, link, wait for the first sync, then
   check `/music` → Artistas, Álbumes and `/downloads`.
2. **AC-2:** on the AC-1 database, re-own one album in another edition by hand, unlink, then
   `bin/mysql -e "delete from spotify_library_items"` to force a first sync. Link again and check
   the edition and files.
3. **AC-3, AC-4:** enable `sync_spotify`. Save an album on the phone and wait for the next
   `*/30` run. Unsave it and run Sincronizar ahora. Remove it in Perceptor and run Sincronizar
   ahora. Then set `lastFullAlbumReadAt` to null, save it again, and sync twice.
4. **AC-5, AC-6:** follow an unambiguous artist, then an ambiguous one (two bands with the same
   name and no MusicBrainz Spotify relationship).
5. **AC-7, AC-11:** check `/downloads` → Error as the owner and as a second user. Use Reintentar,
   Descartar and Corregir.
6. **AC-8 to AC-10:** use one owned 10-song playlist, one followed playlist and one owned
   250-song playlist. Check the log with
   `docker compose logs api | grep "spotify GET /playlists"`.
7. **AC-12:** like and unlike a song. Force the complete read with
   `update spotify_account_links set lastFullLikedReadAt = null`, and grep the log for
   `/me/tracks`.
8. **AC-13:** import an owned playlist by link before linking, then
   `bin/mysql -e "select id, autoSynced from user_music_playlists where spotifyId = '<id>'"`.
9. **AC-14:** use `158`'s `/etc/hosts` trick on `api.spotify.com`.
10. **AC-15** is a unit test with a stubbed client.
11. **AC-16 to AC-19:** unlink and link again, restart `api` (`docker compose restart api`)
    during a first sync, check user B's `retrySpotifyItem`, and turn `music_enabled` off.
