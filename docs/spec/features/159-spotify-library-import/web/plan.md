---
title: Spotify library import — web slice
service: web
last_updated: 2026-12-12
status: Approved
---

# PLAN: Spotify library import — `web` (`web/plan.md`)

## Scope

`web` renders four things:

- the sync section of `158`'s `/music/spotify` page (REQ-9);
- the per-user "Spotify" error group in `/downloads` (REQ-11);
- the kept, Liked Songs and gone-from-Spotify states on the playlist pages (REQ-7, REQ-8);
- the copy for the two new keys.

It decides nothing: which items are unmatched, counts, `syncing`, and whether a playlist is kept
all come from `api`. It never polls; refresh is manual (`router.refresh()`).

**Prerequisite:** `158`'s web slice is merged (`/music/spotify`, `src/actions/spotify-account.ts`,
`src/types/spotify-account.ts`). If missing, stop and report.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/spotify-account.ts` | Modified | `SpotifyAccountLink` + `lastSyncedAt`, `syncing`, `savedAlbumCount`, `followedArtistCount`, `playlists`, `unmatched`; new `SpotifyLibraryItem`, `SpotifyAccountPlaylist`, `SpotifyMatchFailure`, and the three enums as string unions |
| `src/actions/spotify-account.ts` | Modified | The `spotifyAccount` selection gains the new fields. New `syncSpotifyAccount`, `retrySpotifyItem`, `dismissSpotifyItem`, `getSpotifyMatchFailures` |
| `src/types/media.ts`, `src/actions/media.ts` | Modified | `MediaCapabilities.spotifySyncEnabled` |
| `src/types/music.ts`, `src/actions/music-playlists.ts` | Modified | `MusicPlaylistSummary` + `autoSynced`, `goneFromSpotify`, `likedSongs` in every playlist selection |
| `src/components/music/spotify/SpotifySyncCard.tsx` | New | Client component: Sincronizar ahora, last sync, the "sincronizando" notice, the two counts, the disabled-task hint |
| `src/components/music/spotify/SpotifyKeptPlaylists.tsx` | New | The kept playlists, each linking to `/music/playlists/<id>` once `playlist` is non-null |
| `src/components/music/spotify/SpotifyUnmatchedList.tsx` | New | Client component: rows with image, name, artist line, error, Buscar link, Reintentar, Descartar |
| `src/components/music/spotify/spotify-search-href.ts` | New | `/search?q=<artist> <name>` (`encodeURIComponent`), shared by both lists |
| `src/app/(dashboard)/music/spotify/page.tsx` (`158`) | Modified | Render the three components while linked |
| `src/components/downloads/SpotifyFailureGroup.tsx` | New | The "Spotify" group: one row per `SpotifyMatchFailure`, with Buscar/Reintentar/Descartar, or Corregir for `PLAYLIST_ENTRY` |
| `src/components/downloads/DownloadsPanel.tsx` | Modified | Optional `spotifyFailures` prop: added to the Error count and rendered above the groups when the filter is Error or none. Only `/downloads` passes it. |
| `src/app/(dashboard)/downloads/page.tsx` | Modified | Fetch `getSpotifyMatchFailures()` beside `getDownloads()` and pass it |
| `src/app/(dashboard)/music/playlists/[id]/page.tsx` | Modified | Hide `PlaylistSyncButton` when `likedSongs`. Show a "Sigue a Spotify" badge when `autoSynced` and the gone notice when `goneFromSpotify`. Read `?correct=<position>` and open that entry's correction. |
| `src/components/music/PlaylistEntryRow.tsx` or the page's entry list | Modified | Accept an "open correction initially" flag for the `?correct` position |
| `src/components/music/PlaylistCard.tsx` | Modified | The same badge and gone marker on `/music/playlists` |
| `messages/es.json`, `messages/en.json` | Modified | `music.spotify.sync.*`, `downloads.spotify.*`, `music.playlists.autoSynced/likedSongs/gone*`, `error.music.spotify_artist_no_match`, `error.music.playlist_liked_songs_no_sync` |

## Existing code to reuse

- `158`'s `/music/spotify` page and `SpotifyAccountCard`: the new components sit under that card
  and follow its card styling. Do not restructure the page.
- `src/components/downloads/DownloadErrorLine.tsx`: renders a `DownloadError` (key, message).
  Use it for each failure row's error. `translateErrorKey` (`src/lib/graphql-error.ts`) is the
  fallback.
- `DownloadGroupHeader.tsx` for the "Spotify" group header, so it looks like the title groups.
- `PlaylistEntryCorrectionModal.tsx` (`129` REQ-8b): Corregir only navigates to
  `/music/playlists/<playlistId>?correct=<position>`. The playlist page opens this existing modal.
  No second correction UI.
- `MusicCover.tsx` for the item image, with its placeholder when `imageUrl` is null (every
  playlist entry has a null image).
- `PlaylistSyncStateBadge.tsx`'s badge styling for the "Sigue a Spotify" badge.
- `formatDateTime` (`src/lib/format.ts`) with `dateMonthFirst` (`096`) for `lastSyncedAt` and
  `lastTriedAt`.
- `translateGraphQLError` for the thrown errors of the three mutations, shown inline next to the
  button that caused them.
- `getMediaCapabilities()` for `spotifySyncEnabled`.
- `Button`, `Badge` and `useTransition` + `router.refresh()`, the pattern `DownloadsPanel`
  already uses.

## Steps

1. Types and actions: the new fields, the four calls, and the three playlist flags in every
   playlist selection (list and detail).
2. `spotify-search-href.ts`.
3. `SpotifySyncCard`: the button calls `syncSpotifyAccount` and then `router.refresh()`. When
   `syncing` is true, show the notice and disable the button. When `spotifySyncEnabled` is false,
   show the hint.
4. `SpotifyKeptPlaylists` and `SpotifyUnmatchedList`, wired into `/music/spotify` under the
   account card, only while a link exists.
5. `SpotifyFailureGroup` and the `DownloadsPanel` prop. The failures add to `counts.error` and
   render above the paginated groups. They are not paginated and not part of `groupByTitle`.
6. `/downloads` page fetch. A failed `getSpotifyMatchFailures` degrades to `[]` and never breaks
   the page.
7. Playlist pages: the badge, the gone notice, no Sync for Liked Songs, and `?correct=<position>`
   opening the modal for that entry when it exists. An unknown position opens nothing.
8. Copy in `es` (Rioplatense, as the rest of `music.*`) and `en`. `bin/comments web`, typecheck,
   lint.

## Contract obligations

Consumes `../spec.md` § GraphQL Contract Delta as written. Every error condition is handled:

- `syncSpotifyAccount`: `error.media.type_disabled` and `error.music.spotify_not_linked`, inline
  on the sync card. A sync already running is **not** an error; it returns `syncing: true`.
- `retrySpotifyItem`: `type_disabled`, `spotify_not_linked` and `music_not_available`, inline on
  the row. The returned item may still be `UNMATCHED` with a new `lastError`. Refresh and show it.
- `dismissSpotifyItem`: `spotify_not_linked` and `music_not_available`, inline on the row.
- `syncMusicPlaylist` on Liked Songs: `error.music.playlist_liked_songs_no_sync`. The button is
  hidden, but if the call happens (a stale page), `PlaylistSyncButton` shows the key.
- Stored keys render through `DownloadErrorLine`:
  - on an item: `spotify_album_no_match`, `spotify_artist_no_match`, `catalog_unavailable`,
    `playlist_unavailable`;
  - on an entry: `playlist_no_match`, `playlist_track_not_in_album`;
  - on the link: `158`'s keys.
- `spotifyMatchFailures` never throws `type_disabled`, but `web` still treats any failure as `[]`.
- `MusicPlaylist.spotifyId === ""` means Liked Songs. Never build an `open.spotify.com/playlist/`
  link from it; use `spotifyUrl`.

The delta is read-only. If it is wrong, stop and report.

## Tests

`web` has no component test harness for these pages, and nothing here fails silently in a way a
unit test would catch better than the manual pass. Every value shown comes straight from `api`.
The one derived value is `spotify-search-href.ts`. If `web` has a unit runner, it gets a test
(the query is encoded, and the artist comes before the name); if not, the manual pass covers it.
The `?correct` handling is covered by AC-11 in the manual pass.

## Done when

```bash
bin/cli web npx --no tsc --noEmit   # 0 errors
bin/npm web run lint                 # clean
bin/comments web                     # clean
```

Then AC-7, AC-9, AC-11, AC-12 and AC-16 through the browser, against the `api` slice. Never run
`bin/npm web run build` while the dev stack is up.
