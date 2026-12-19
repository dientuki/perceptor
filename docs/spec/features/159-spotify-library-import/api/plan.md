---
title: Spotify library import — api slice
service: api
last_updated: 2026-12-12
status: Approved
---

# PLAN: Spotify library import — `api` (`api/plan.md`)

## Scope

`api` owns all of the following:

- the migration;
- the `sync_spotify` task;
- the per-user sync (REQ-1 to REQ-8);
- the seen memory;
- the unmatched items and their retry and dismiss;
- the kept-playlist feed through the Web API;
- the `acquire` option on `129`'s resolver;
- the Liked Songs refusal on `syncMusicPlaylist`;
- the unlink hook (REQ-10);
- the GraphQL surface of `../spec.md` § GraphQL Contract Delta.

It does **not** download anything: no `acquireAlbum` call and no "Descargar automáticamente".
That is `160`. It also does not change `129`/`142`'s matching rules, and it renders no copy.

**Prerequisite:** `158`'s api slice is merged. This slice extends its `SpotifyWebApiClient` and
injects its exported `SpotifyTokenService`. If either is missing, stop and report.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | Three columns on `SpotifyAccountLink`; `SpotifyLibraryItem`, `SpotifyAccountPlaylist` and their enums; four columns on `UserMusicPlaylist`; back-relations on `User`, `MusicAlbum`, `MusicArtist` |
| `prisma/migrations/<ts>_spotify_library_import/` | New | See `../plan.md` § Migrations |
| `prisma/seeds/settings.ts` | Modified | `schedule_sync_spotify_enabled` (`false`) and `schedule_sync_spotify_cron` (`*/30 * * * *`) |
| `src/clients/spotify-web-api/client.ts`, `types.ts` | Modified | `savedAlbums(token, offset)`, `followedArtists(token, after)`, `myPlaylists(token, offset)`, `playlistItems(token, id, offset)`, `likedTracks(token, offset)`. Pages of 50, `background` gate priority, `158`'s error mapping unchanged |
| `src/clients/musicbrainz/client.ts` | Modified | `artistMbidsByUrl(url)`: `GET /url?resource=<url>&inc=artist-rels`, one request through the existing gate. A 404 gives `[]`. |
| `src/spotify-library/spotify-library.module.ts` | New | Imports Prisma, Redis, Media, `SpotifyAccountModule`, `MusicModule`, `MusicPlaylistsModule`. Exports `SpotifySyncService` for the task. |
| `src/spotify-library/seen-diff.ts` | New | Pure REQ-3: `(previous, readIds, complete) → { newIds, markPresent, markAbsent }` |
| `src/spotify-library/library-reader.ts` | New | Reads each kind page by page, with REQ-3's early stop for saved albums and REQ-8's for Liked Songs. Returns `{ items, complete }` or a typed failure. Acts on nothing. |
| `src/spotify-library/spotify-sync.service.ts` | New | `syncAll()` for the task, `requestSync(userId)` for the mutation, `syncUser(userId)`, the per-user Redis claim and its boot release, the link stamps |
| `src/spotify-library/saved-album.step.ts` | New | REQ-5: one item → `SpotifyAlbumRegistrar.register` → outcome |
| `src/spotify-library/followed-artist.step.ts` | New | REQ-6: reuse, search, disambiguation, follow or refresh → outcome |
| `src/spotify-library/artist-choice.ts` | New | Pure: the search's artist rows plus the Spotify name plus the MBIDs from the URL lookup → the chosen row, or unmatched |
| `src/spotify-library/kept-playlists.service.ts` | New | REQ-7/REQ-8: the owned list, adoption, the snapshot check, the feed into the shared entry replacement, the re-walk rule, ownership loss, `goneFromSpotify`, Liked Songs |
| `src/spotify-library/spotify-library.service.ts` | New | `account(userId)` field resolution, `retry`, `dismiss`, `matchFailures(userId)` |
| `src/spotify-library/spotify-library.resolver.ts` | New | `spotifyMatchFailures`, `syncSpotifyAccount`, `retrySpotifyItem`, `dismissSpotifyItem`, plus `@ResolveField`s on `SpotifyAccountLink` |
| `src/spotify-library/entities/*.ts` | New | `SpotifyLibraryItem`, `SpotifyAccountPlaylist`, `SpotifyMatchFailure` and the three registered enums |
| `src/spotify-account/spotify-account.service.ts` (`158`) | Modified | `unlink` also sets `autoSynced = false` on the user's playlists (REQ-10) and deletes the sync claim. `complete` starts the first sync in the background (REQ-2). |
| `src/music-playlists/spotify-track-resolver.ts` | Modified | `resolve(userId, track, { acquire = true } = {})` |
| `src/music-playlists/playlist-run.service.ts` | Modified | Reads `autoSynced` in `walk`/`matchEntry` and passes `acquire: !autoSynced` |
| `src/music-playlists/music-playlists.service.ts` | Modified | Extract `replaceEntries(playlistId, header, entries)` from `syncOwned`. `setEntryTrack` skips `acquireTrack` for `autoSynced`. `sync()` refuses Liked Songs and delegates an `autoSynced` row to the kept feed. `toView`/the entity map the three flags. |
| `src/music-playlists/entities/music-playlist.entity.ts` | Modified | `autoSynced`, `goneFromSpotify`, `likedSongs`. `spotifyUrl` is `https://open.spotify.com/collection/tracks` for Liked Songs. |
| `src/music/music-registration.service.ts` | Modified | `follow` becomes public as `followArtist(artistId, userId)`, behaviour unchanged |
| `src/scheduler/tasks/sync-spotify.task.ts`, `scheduler.registry.ts`, `scheduler.module.ts` | New / Modified | `{ id: 'sync_spotify', defaultCron: '*/30 * * * *', requiresMusic: true }` |
| `src/media/media-capabilities.service.ts`, entity | Modified | `spotifySyncEnabled: map['schedule_sync_spotify_enabled'] === 'true'` |
| `src/i18n/error-keys.ts`, `messages.en.ts` | Modified | `error.music.spotify_artist_no_match`, `error.music.playlist_liked_songs_no_sync` |
| `src/app.module.ts` | Modified | Register `SpotifyLibraryModule` |

## Existing code to reuse

- `SpotifyTokenService.accessToken(userId)` (`158`): single-flight, rotation, and
  `invalid_grant` → `EXPIRED`. Never refresh tokens anywhere else.
- `SpotifyWebApiClient` (`158`): its gate, `Retry-After`, quota and `SpotifyApiError.kind`. The
  new read methods reuse its private request helper. Log `method path status` only.
- `SpotifyAlbumRegistrar.register(spotifyId, userId)`: REQ-5 in full. It returns the album id and
  links the owner. Do not call `SpotifyLinkService.import`, which asserts music on every call and
  builds a view nobody needs.
- `MusicSearchService.search(query, userId)` and its result shape (`MusicArtistSearchResult`:
  `source`, `sourceId`, `mbid`, `alsoIn`, `name`). A thrown `catalog_unavailable` is transient
  (NFR-2).
- `normalizeArtistName` (`src/music/catalog/album-match.ts`) for REQ-6's "normalized name
  equals". Do not write another normalizer.
- `MusicRegistrationService`:
  - `addArtistByReference({ mbid, source, sourceId }, userId)` follows a search row;
  - `findArtistId(SPOTIFY, id)` is REQ-6's first reuse check;
  - `followArtist` (made public) follows an artist already registered;
  - `refreshArtist(artistId, userId)` re-reads an artist already followed. Swallow
    `music_discography_refresh_in_progress`, and skip the call when `discographySyncedAt` is
    within 24 h.
- `PlaylistRunService.claim/runClaimed/isRunning` and `PLAYLIST_CLAIM_TTL_SECONDS`: the kept
  feed claims a playlist exactly as `syncOwned` does, so a manual and an automatic sync never
  overlap.
- `errorKeyOf(error)` (`playlist-run.service.ts`) classifies thrown keyed errors.
- `isUniqueViolation` (`src/music/rows.ts`) handles the Liked Songs upsert race and the item
  upsert race.
- `oweDeviceRebuilds` is already called by `PlaylistRunService.finish`. Do not call it again.
- `MediaCapabilitiesService.assertMusicEnabled()` and `SettingsService.getMap()` (for the Client
  ID check in REQ-13).
- `music-devices.resolver.ts`'s `userId(principal)` guard, or the copy `158` made of it.
- `DownloadError` mapping as `158` builds it: `{ stage: 'spotify', key, params, message }`.
- `ImportListsTask` (`109`) is the task-handler shape: throw to mark the run failed, otherwise
  return `itemsProcessed`.

## Steps

1. **Schema, migration and seed** (`bin/npm api run prisma:migrate`, name
   `spotify_library_import`).
2. **Client reads.** Map the Web API pages into small neutral shapes in `types.ts`:
   - `SavedAlbum { id, name, artistLine, imageUrl, addedAt }`;
   - `FollowedArtist { id, name, imageUrl }`;
   - `OwnedPlaylist { id, name, imageUrl, ownerId, snapshotId }`;
   - `PlaylistTrack { spotifyTrackId, title, artistLine, durationMs }`. Skip local files,
     episodes and null items.

   The artist line joins artist names with `", "`, as the embed parser does. Check the field
   names (`items[].item` vs `items[].track` after February 2026's rename) against one live
   response and keep that response, stripped of personal data, as a fixture under
   `src/clients/spotify-web-api/testing/`.
3. **MusicBrainz `artistMbidsByUrl`.**
4. **`seen-diff.ts`**, pure, with tests first:
   - `newIds` are ids never seen, plus ids whose previous `present` is false and that are read now;
   - `markPresent` are all read ids;
   - `markAbsent` are the previously present ids not read, and only when `complete`.
5. **`library-reader.ts`.**
   - Saved albums: newest first. Stop early only when not forced complete and a whole page is
     seen-and-present.
   - Followed artists: always complete, by cursor.
   - Own playlists: complete, keeping those where `owner.id === link.spotifyUserId`.
   - Liked Songs: stop at the first id already in the list unless complete.

   A thrown `SpotifyApiError` mid-read returns `{ failed: kind }` and no items.
6. **`artist-choice.ts`** with tests: exactly one equal normalized name gives that row. Several
   give the row whose `mbid` (or, for a row whose `alsoIn` has `MUSICBRAINZ`, the MusicBrainz
   identity resolved through the search's own merge) is in the URL lookup's MBIDs. If none or
   more than one row qualifies, the item is unmatched. Never pick by catalog priority alone.
7. **Steps.**
   - `saved-album.step.ts`:
     - success sets `DONE` + `albumId`;
     - `catalog_unavailable`, `playlist_unavailable` or an unkeyed error leaves the item
       `PENDING` with `lastTriedAt` (NFR-2);
     - any other keyed error sets `UNMATCHED` + `spotify_album_no_match`.
   - `followed-artist.step.ts`:
     1. Reuse, in order: `findArtistId(SPOTIFY, id)`, then any `DONE` item of that Spotify id
        with an `artistId`.
     2. Otherwise run `search(name)`, then `artist-choice`. The URL lookup is called only when
        more than one row qualifies.
     3. Follow, or refresh if already followed. Success sets `DONE` + `artistId`.

     No match gives `UNMATCHED` + `spotify_artist_no_match`. Transient errors leave the item
     `PENDING`.
8. **`kept-playlists.service.ts`.**
   1. Upsert `SpotifyAccountPlaylist` rows from the owned list.
   2. For each owned playlist, find the `UserMusicPlaylist` by (`userId`, `spotifyId`): adopt it,
      or create it the way `import` does. Set `autoSynced = true` and `goneFromSpotify = false`.
   3. If `snapshotId` changed (or is null): claim, read the items, call
      `MusicPlaylistsService.replaceEntries(..., possiblyTruncated: false)`, store `snapshotId`,
      and `runClaimed` in the background.
   4. Otherwise, re-walk when any entry has a transient key or `syncState = FAILED`.
   5. Previously kept rows of this user missing from a **complete** owned-list read get
      `autoSynced = false`. A row absent from `/me/playlists` altogether also gets
      `goneFromSpotify = true`.
   6. Liked Songs: upsert (`userId`, `spotifyId: ''`, `likedSongs: true`, `autoSynced: true`,
      name `Tus me gusta`). On an incremental read, prepend the new tracks to the existing
      entries. On a complete read, replace them all. Stamp `lastFullLikedReadAt`.
   7. Export `syncOne(playlistId)` for `MusicPlaylistsService.sync()`'s `autoSynced` branch.
9. **`spotify-sync.service.ts`.**
   - `syncAll()` returns early when music is off or the Client ID is empty. It walks enabled
     users with a `LINKED`/`FAILED` link, one at a time, and skips a user who is already claimed.
     On `quota_exceeded` it stamps every remaining link and rethrows.
   - `syncUser(userId)`:
     1. Claim `perceptor:spotify:sync:<userId>` (`SET NX EX 600`, refreshed per item).
     2. Get a token.
     3. Read and diff each kind, then act on the new and the `PENDING` items, plus `UNMATCHED`
        items whose `lastTriedAt` is older than 7 days.
     4. Run the kept playlists.
     5. Stamp `lastSyncedAt`, and `state`/`lastErrorKey` (`LINKED`/null, or `FAILED` + the first
        failing kind's key).

     `invalid_grant` is left to the token service. `user_not_allowed` stops the user.
   - `requestSync(userId)` asserts music and the link, then starts `syncUser` with `void`, and
     returns.
   - `onApplicationBootstrap` deletes the leftover claims.
10. **`129` changes:** the resolver option, the run, `setEntryTrack`, `replaceEntries`, `sync()`,
    and the entity flags.
11. **`spotify-library.service.ts` and the resolver.**
    - `@ResolveField`s on `158`'s `SpotifyAccountLink` provide `lastSyncedAt`, `syncing` (claim
      exists), the counts of `DONE` items, the playlists (own playlists, then a synthesized Liked
      Songs entry with `spotifyId: ""` when that row exists) and `unmatched`.
    - `matchFailures(userId)` returns `[]` with music off. Otherwise it returns `UNMATCHED` items,
      plus entries of the user's `autoSynced` playlists with `playlist_no_match` or
      `playlist_track_not_in_album`, newest first. An entry's `lastTriedAt` is its playlist's
      `lastSyncedAt`, and its `imageUrl` is null.
    - `retry` runs the step synchronously and returns the item.
    - `dismiss` sets `DISMISSED`.
    - Both refuse ids the caller has no row for (`music_not_available`).
12. **Task, capability, error keys, module wiring.** `bin/comments api`, typecheck, tests, schema
    diff.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta, with every error condition of its table:

- `type_disabled` on `syncSpotifyAccount` and `retrySpotifyItem`;
- `spotify_not_linked` on `syncSpotifyAccount` (also for an `EXPIRED` link), and on
  `retrySpotifyItem`/`dismissSpotifyItem` with no link;
- `music_not_available` for an unseen id;
- `playlist_liked_songs_no_sync` on `syncMusicPlaylist`.

Item and link keys are stored, not thrown. `lastError` and `error` are `DownloadError` with
`stage: "spotify"`.

`MusicPlaylist.spotifyId` is `""` for Liked Songs. No token is ever a field.

## Tests

Article IX: every case below fails silently if broken. Each must be shown to fail when its rule is
removed.

- `src/spotify-library/seen-diff.spec.ts`:
  - a partial read marks nothing absent (NFR-5);
  - an absent-then-present id is new;
  - a present id is not new;
  - a never-seen id is new.
- `src/spotify-library/library-reader.spec.ts`:
  - saved albums stop at the first all-seen page only when not complete;
  - a mid-read error returns no items and `complete: false`;
  - only owned playlists are kept.
- `src/spotify-library/artist-choice.spec.ts`:
  - one equal name is chosen;
  - two equal names with no URL MBID are unmatched;
  - two equal names with one URL MBID choose that one;
  - a non-equal name never matches.
- `src/spotify-library/followed-artist.step.spec.ts`:
  - reuse through a `DONE` item of another user makes no search;
  - an already followed artist is refreshed once and not within 24 h;
  - `catalog_unavailable` leaves `PENDING`.
- `src/spotify-library/saved-album.step.spec.ts`: no-match gives `UNMATCHED` with
  `spotify_album_no_match`, and a transient error gives `PENDING`.
- `src/spotify-library/spotify-sync.service.spec.ts`:
  - removing an album in Perceptor (its item is `DONE`, `albumId` null) does not make it new
    (NFR-5);
  - an unsave removes nothing (NFR-5);
  - the first sync acts on everything;
  - `quota_exceeded` stops the run and stamps every link (AC-15);
  - a second `requestSync` while claimed starts nothing;
  - music off makes no Spotify call.
- `src/spotify-library/kept-playlists.service.spec.ts`:
  - an unchanged `snapshot_id` reads no items (NFR-5);
  - an unchanged snapshot with a transient entry re-walks;
  - adoption keeps one row;
  - a re-link reuses the Liked Songs row (NFR-5);
  - a lost ownership turns `autoSynced` false and deletes nothing.
- `src/music-playlists/playlist-run.service.spec.ts` (extend): a kept walk never calls
  `acquireTrack`, and a non-kept walk still does (NFR-5).
- `src/music-playlists/music-playlists.service.spec.ts` (extend):
  - `sync` on Liked Songs throws `playlist_liked_songs_no_sync`;
  - `sync` on an `autoSynced` row never calls the embed client;
  - `setEntryTrack` on a kept playlist does not acquire.
- `src/spotify-library/spotify-library.resolver.spec.ts`:
  - user B's retry of user A's id gives `not_available` (AC-18);
  - `spotifyMatchFailures` answers `[]` with music off (AC-19).
- `src/clients/spotify-web-api/client.spec.ts` (extend): pagination follows `next`/the cursor,
  and the `background` priority is used.

Not owed a test: entities, module wiring, the migration and the task shell (covered by
`prisma migrate status`, the schema diff and `scheduler.service.spec.ts`'s registry listing).

## Done when

```bash
bin/cli api npx --no tsc --noEmit        # 0 errors
bin/npm api test                          # green, new suites included
bin/cli api npx prisma migrate status    # up to date
bin/comments api                          # clean
git diff services/api/src/schema.gql     # exactly the spec's delta
```
