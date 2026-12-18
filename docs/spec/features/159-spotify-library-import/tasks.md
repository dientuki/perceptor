---
title: Spotify library import — Tasks
last_updated: 2026-12-12
status: Draft
---

# TASKS: Spotify library import (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[worker]`, `[music]` or `[infra]` task. No container, queue or environment variable
changes.

**Prerequisite for every `[api]` and `[web]` task: `158` is implemented.** Its migration,
`src/clients/spotify-web-api/`, `SpotifyTokenService`, `src/spotify-account/`, the
`/music/spotify` page and `src/actions/spotify-account.ts` must exist. If they do not, the first
agent stops and lands the task in **Blocked**. It must not build `158`'s pieces itself.

File ownership inside a service, which is what makes the `[P]` marks safe:

- `api`:
  - T002 owns `prisma/`, `src/i18n/error-keys.ts` and `messages.en.ts`. It adds both new keys at
    once.
  - T003 owns `src/clients/spotify-web-api/` and `src/clients/musicbrainz/`.
  - T004 owns `src/music-playlists/`.
  - T005, T006, T007 and T008 own `src/spotify-library/` and run in sequence.
  - T006 alone touches `src/music/music-registration.service.ts`.
  - T008 alone touches `src/spotify-account/`, `src/scheduler/`, `src/media/` and
    `src/app.module.ts`. It also adds the `autoSynced` delegation hook to
    `src/music-playlists/music-playlists.service.ts` after T004 has finished there.
- `web`:
  - T009 owns `messages/{en,es}.json`, `src/types/` and `src/actions/`, and writes every string
    and key the slice needs.
  - T010 touches only `src/app/(dashboard)/music/spotify/` and `src/components/music/spotify/`.
  - T011 touches only `src/app/(dashboard)/downloads/` and `src/components/downloads/`.
  - T012 touches only `src/app/(dashboard)/music/playlists/` and the `Playlist*` components in
    `src/components/music/`.

## Tasks

### Group 0 — contract docs

- [ ] **T001** `[docs]` Append a `## 159 — Spotify library import` section to
      `docs/spec/graphql-contract.md`, copied from `spec.md` § GraphQL Contract Delta. It covers:
      - the three enums;
      - `SpotifyLibraryItem`, `SpotifyAccountPlaylist`, `SpotifyMatchFailure`;
      - the new `SpotifyAccountLink` fields and `MediaCapabilities.spotifySyncEnabled`;
      - the three `MusicPlaylist` fields and the `spotifyId: ""` rule for Liked Songs;
      - `Query.spotifyMatchFailures` and the three mutations;
      - the error table, with the new `error.music.spotify_artist_no_match` and
        `error.music.playlist_liked_songs_no_sync`.

      → none

      *Done when:* `grep -c "spotifyMatchFailures\|syncSpotifyAccount\|spotify_artist_no_match\|playlist_liked_songs_no_sync" docs/spec/graphql-contract.md`
      is at least 4, and the section's SDL matches the spec's delta.

### Group 1 — `api`

T003 and T004 are independent of each other and run beside T002's migration once it lands.

- [ ] **T002** `[api]` Schema, migration, seed and error keys, per `api/plan.md` step 1 and
      `../plan.md` § Migrations:
      - `prisma/schema.prisma`:
        - three columns on `SpotifyAccountLink`;
        - `SpotifyLibraryItemKind`, `SpotifyLibraryItemOutcome`;
        - `SpotifyLibraryItem` with unique (`userId`, `kind`, `spotifyId`) and an index on
          (`kind`, `spotifyId`);
        - `SpotifyAccountPlaylist`;
        - four columns on `UserMusicPlaylist`, with `spotifyId` still `NOT NULL`;
        - back-relations on `User`, `MusicAlbum` and `MusicArtist`.
      - The migration `spotify_library_import`.
      - The seed pair `schedule_sync_spotify_enabled = 'false'`,
        `schedule_sync_spotify_cron = '*/30 * * * *'`.
      - `src/i18n/error-keys.ts` + `messages.en.ts`: `MUSIC_SPOTIFY_ARTIST_NO_MATCH`,
        `MUSIC_PLAYLIST_LIKED_SONGS_NO_SYNC`.

      → none (beyond the `158` prerequisite)

      *Done when:* `bin/cli api npx prisma migrate status` reports up to date;
      `bin/mysql -e "show columns from user_music_playlists"` lists `autoSynced`, `snapshotId`,
      `goneFromSpotify` and `likedSongs`, with `spotifyId` `NO` under Null; `bin/mysql -e "select count(*) from user_music_playlists where autoSynced"`
      answers 0; and `bin/cli api npx --no tsc --noEmit` is clean.

- [ ] **T003** `[api] [P]` Client reads, per `api/plan.md` steps 2–3:
      - `SpotifyWebApiClient` gains `savedAlbums`, `followedArtists`, `myPlaylists`,
        `playlistItems` and `likedTracks`, with pages of 50, `background` gate priority, and
        `158`'s error mapping unchanged. They return the neutral shapes in `types.ts`.
      - Keep an anonymised fixture of one live response of each, so `items[].item` versus
        `items[].track` is settled against Spotify.
      - `MusicBrainzClient.artistMbidsByUrl(url)`, in one request through the existing gate. A
        404 returns `[]`.
      - Extend `client.spec.ts`: pagination follows `next` and the cursor, the `background`
        priority is used, and local files and null items are skipped.

      → none (beyond the `158` prerequisite)

      *Done when:* `bin/npm api test -- spotify-web-api musicbrainz` is green, and no log line in
      those specs contains the stub token.

- [ ] **T004** `[api] [P]` The `129` changes in `src/music-playlists/`, per `api/plan.md` step 10.
      The `autoSynced` delegation in `sync()` is **not** part of this task; T008 adds it.
      - `SpotifyTrackResolver.resolve(userId, track, { acquire = true } = {})`.
      - `PlaylistRunService`: `walk` and `matchEntry` read the row's `autoSynced` and pass
        `acquire: !autoSynced`.
      - `MusicPlaylistsService`:
        - `syncOwned`'s transaction is extracted into a public
          `replaceEntries(playlistId, header, entries)`, behaviour unchanged;
        - `setEntryTrack` skips `acquireTrack` for `autoSynced`;
        - `sync()` refuses a `likedSongs` row with `playlist_liked_songs_no_sync`.
      - The `MusicPlaylist` entity and `toView` gain `autoSynced`, `goneFromSpotify` and
        `likedSongs`. `spotifyUrl` is `https://open.spotify.com/collection/tracks` for Liked
        Songs.
      - Tests in `playlist-run.service.spec.ts` and `music-playlists.service.spec.ts`:
        - a kept walk calls `acquireTrack` zero times;
        - a non-kept walk still calls it;
        - Liked Songs `sync` throws the key;
        - a kept `setEntryTrack` does not acquire.

      → T002

      *Done when:* `bin/npm api test -- music-playlists` is green, including the new cases, each
      shown to fail with its rule removed. The existing `129` suites pass unchanged.

- [ ] **T005** `[api]` Pure pieces of `src/spotify-library/`, per `api/plan.md` steps 4–6:
      - `seen-diff.ts`;
      - `library-reader.ts`, which takes the T003 client and a token getter;
      - `artist-choice.ts`, which uses `normalizeArtistName`.

      Each has its spec: `seen-diff.spec.ts`, `library-reader.spec.ts` and
      `artist-choice.spec.ts`, with the cases listed in `api/plan.md` § Tests.

      → T003

      *Done when:* `bin/npm api test -- spotify-library` is green. Removing the
      `complete`-guard from `seen-diff.ts` makes "a partial read marks nothing absent" fail.

- [ ] **T006** `[api]` Item steps, per `api/plan.md` step 7:
      - `saved-album.step.ts`, through `SpotifyAlbumRegistrar.register`;
      - `followed-artist.step.ts`: reuse, then `MusicSearchService.search`, then `artist-choice`,
        the URL lookup only on ties, then follow, or `refreshArtist` with the 24 h skip;
      - `MusicRegistrationService.follow` becomes public as `followArtist`, with its behaviour
        unchanged.
      - `saved-album.step.spec.ts` and `followed-artist.step.spec.ts`, with the cases in
        `api/plan.md` § Tests.

      → T002, T005

      *Done when:* `bin/npm api test -- spotify-library music-registration` is green.

- [ ] **T007** `[api]` `kept-playlists.service.ts`, per `api/plan.md` step 8:
      - upsert the owned list;
      - adopt a `129` row, or create one;
      - the snapshot check, and `replaceEntries` + `runClaimed` on a change;
      - the re-walk rule for an unchanged snapshot with transient entries;
      - ownership loss and `goneFromSpotify`, only on a complete owned-list read;
      - Liked Songs as the (`userId`, `''`) row: prepend on an incremental read, replace on a
        complete read;
      - `syncOne(playlistId)`.
      - `kept-playlists.service.spec.ts`, with the five cases in `api/plan.md` § Tests.

      → T004, T005

      *Done when:* `bin/npm api test -- kept-playlists` is green. "Unchanged `snapshot_id` reads
      no items" and "re-link reuses the Liked Songs row" are each shown to fail with their rule
      removed.

- [ ] **T008** `[api]` Sync, surface and wiring, per `api/plan.md` steps 9, 11 and 12:
      - `spotify-sync.service.ts`: `syncAll`, `syncUser`, `requestSync`, the Redis claim and its
        boot release, the link stamps, the quota stop and the 7-day retry of unmatched items;
      - `spotify-library.service.ts` and `spotify-library.resolver.ts`: the `SpotifyAccountLink`
        resolve-fields, `spotifyMatchFailures`, `syncSpotifyAccount`, `retrySpotifyItem` and
        `dismissSpotifyItem`, through the `userId(principal)` guard;
      - the entities and the module;
      - `src/spotify-account/spotify-account.service.ts`: `unlink` turns `autoSynced` off and
        drops the claim, and `complete` starts the first sync in the background;
      - `MusicPlaylistsService.sync()` delegates an `autoSynced` row to `syncOne`, never the
        embed;
      - the `sync_spotify` task and its registry entry (`requiresMusic`);
      - `MediaCapabilities.spotifySyncEnabled`;
      - `app.module.ts`.
      - Tests: `spotify-sync.service.spec.ts`, `spotify-library.resolver.spec.ts`, and the extra
        `music-playlists.service.spec.ts` case "an `autoSynced` `sync` never calls the embed
        client".

      → T006, T007

      *Done when:* all of these pass:
      - `bin/cli api npx --no tsc --noEmit` is clean;
      - `bin/npm api test` is fully green;
      - `bin/comments api` is clean;
      - `git diff services/api/src/schema.gql` shows exactly the spec's delta (three enums, four
        types, the `SpotifyAccountLink` fields, `spotifySyncEnabled`, three `MusicPlaylist`
        fields, one query, three mutations);
      - `sync_spotify` is listed, disabled, by the scheduler's task query.

### Group 2 — `web`

Everything here depends on T008: the resolvers `web` calls must exist and the schema must match.

- [ ] **T009** `[web]` Types, actions and copy, per `web/plan.md` step 1 and § Files:
      - `src/types/spotify-account.ts`, `media.ts` and `music.ts`;
      - `src/actions/spotify-account.ts` (the new `spotifyAccount` fields, `syncSpotifyAccount`,
        `retrySpotifyItem`, `dismissSpotifyItem`, `getSpotifyMatchFailures`), plus
        `actions/media.ts` (`spotifySyncEnabled`) and `actions/music-playlists.ts` (the three
        flags in every playlist selection);
      - `messages/{es,en}.json`: every string T010–T012 use, plus
        `error.music.spotify_artist_no_match` and `error.music.playlist_liked_songs_no_sync`.

      → T008

      *Done when:* `bin/cli web npx --no tsc --noEmit` is clean, and both catalogs carry the same
      new key set (a `jq` key diff is empty).

- [ ] **T010** `[web] [P]` `/music/spotify` sync section: `SpotifySyncCard`,
      `SpotifyKeptPlaylists`, `SpotifyUnmatchedList` and `spotify-search-href.ts`, wired into
      `158`'s page under the account card while linked. The mutation errors are shown inline.

      → T009

      *Done when:* typecheck and lint are clean. In the browser, Sincronizar ahora shows
      "sincronizando", and pressing it again sends a request but starts nothing. An unmatched row
      offers Buscar (to `/search?q=…`), Reintentar and Descartar. With `sync_spotify` disabled,
      the hint shows.

- [ ] **T011** `[web] [P]` `/downloads` Spotify group: `SpotifyFailureGroup` and the
      `spotifyFailures` prop on `DownloadsPanel`, which adds to the Error count and renders above
      the groups. Only `downloads/page.tsx` passes the prop, and a failed fetch degrades to `[]`.

      → T009

      *Done when:* typecheck and lint are clean. In the browser, an unmatched artist appears
      under Error as a "Spotify" row with Buscar, Reintentar and Descartar, and a playlist entry
      row offers Corregir. The sidebar badge is unchanged, and the detail pages' panels show no
      Spotify group.

- [ ] **T012** `[web] [P]` Playlist pages:
      - the "Sigue a Spotify" badge for `autoSynced` (page and `PlaylistCard`);
      - the `goneFromSpotify` notice;
      - no `PlaylistSyncButton` for `likedSongs`;
      - `?correct=<position>` opens `PlaylistEntryCorrectionModal` for that entry, and an unknown
        position opens nothing.

      → T009

      *Done when:* typecheck and lint are clean. In the browser, "Tus me gusta" has no Sync
      button, and `/music/playlists/<id>?correct=3` opens entry 3's correction.

### Group 3 — verification and docs

- [ ] **T013** `[docs]` Update the docs:
      - Root `CLAUDE.md`, "Register title in DB" row: add `159`'s scheduled music entry point.
        It covers saved albums registered and owned, followed artists followed as from
        `/search`, own playlists and Liked Songs kept as `129` playlists with no acquisition,
        unmatched items in `/downloads`, and nothing ever removed. Add `159` to that row's specs.
      - `services/api/CLAUDE.md`: a `spotify-library/` section, and the `129` note on the
        `acquire` option and `autoSynced`.
      - `services/web/CLAUDE.md`, if it keeps a page map: the `/downloads` Spotify group and the
        playlist states.

      → T008, T012

      *Done when:* `grep -n "159" CLAUDE.md services/api/CLAUDE.md` shows the new entries.

- [ ] **T014** `[docs]` Walk the acceptance criteria with `../plan.md` § Verification, on a fresh
      `bin/dbreset` database with `158`'s Personal-tier app. Tick each box in `spec.md`,
      recording any criterion that cannot be reached and why. Set `status: Implemented` on
      `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md`, and `status: Done` here.

      Where each criterion is reached:

      | AC | Reached by |
      | :-- | :-- |
      | 1, 2, 3, 4, 5, 6 | T006, T008 (live) |
      | 7, 11 | T011 (live) |
      | 8, 9, 10, 12, 13 | T007, T012 (live) |
      | 14 | T008 (live, `/etc/hosts`) |
      | 15 | T008 (unit) |
      | 16 | T007, T008, T012 (live) |
      | 17 | T008 (live, restart) |
      | 18, 19 | T008 (unit + live) |

      → T010, T011, T012, T013

      *Done when:* every AC in `spec.md` is ticked or carries a named blocker, and the four
      files read `Implemented`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
