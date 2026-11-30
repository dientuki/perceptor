---
title: Spotify playlist import — web slice
service: web
last_updated: 2026-11-30
status: Implemented
---

# PLAN: Spotify playlist import — `web` (`web/plan.md`)

## Scope

`web` renders and drives `129`:

- the paste bar on `/music`;
- the `/music/playlists` list;
- the `/music/playlists/[id]` page, with its Sync and Remove buttons, entry rows, correction dialog
  and Volver a agregar;
- the copy in both catalogs.

It calls only the operations in `../spec.md` § GraphQL Contract Delta plus `125`'s existing
`searchMusic`/`addMusicAlbum`/`musicAlbum` for the correction dialog. All matching, registering
and acquiring happens in `api`. `web` never reads Spotify or MusicBrainz itself, and it starts no
download of its own: the import is the acquisition trigger.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `MusicPlaylist`, `MusicPlaylistEntry`, `MusicPlaylistSyncState`, `MusicPlaylistEntryMatch`, hand-typed from the SDL |
| `src/actions/music-playlists.ts` | New | `getMusicPlaylists`, `getMusicPlaylist` (render-time, `redirectToClearSession`); `importMusicPlaylistAction`, `syncMusicPlaylistAction`, `removeMusicPlaylistAction`, `setMusicPlaylistEntryTrackAction`, `restoreMusicPlaylistEntryAction` (client-called, `redirectIfUnauthenticated`, result union) |
| `src/components/music/PlaylistImportBar.tsx` | New | Paste input + Import button, the REQ-14 hint text, inline errors, YouTube notice first |
| `src/components/music/PlaylistCard.tsx` | New | Cover, name, owner, counts, sync-state badge, link |
| `src/components/music/PlaylistEntryRow.tsx` | New | One entry: position, title, artist line, duration, then matched album + track status, or the reason; correction and restore buttons |
| `src/components/music/PlaylistEntryCorrectionModal.tsx` | New | Search (prefilled), add album, pick a track, submit |
| `src/components/music/PlaylistSyncButton.tsx`, `RemovePlaylistButton.tsx` | New | Sync with inline errors; Remove with its own confirmation |
| `src/components/music/PlaylistSyncingNotice.tsx` | New, or generalize `DiscographyPendingNotice` | "Sincronizando…" + Actualizar (`router.refresh()`) |
| `src/app/(dashboard)/music/page.tsx` | Modified | Import bar above `MusicLibrary`; a "Playlists" link beside the view switch |
| `src/app/(dashboard)/music/playlists/page.tsx` | New | The caller's playlists as cards |
| `src/app/(dashboard)/music/playlists/[id]/page.tsx` + `not-found.tsx` | New | The playlist page |
| `messages/en.json`, `messages/es.json` | Modified | `music.playlists.*` copy and the six new `error.music.playlist_*` keys |
| `CLAUDE.md` | Modified | A "Spotify playlists (`129`)" section |

## Existing code to reuse

- `src/actions/music.ts` is the pattern and the home of `searchMusicForPage`, `addMusicAlbumAction`
  and `getMusicAlbum`, which the correction dialog calls. Do not write second copies of them in
  the new actions file.
- `YoutubeNoticeModal` + `src/lib/youtube-notice.ts` (`hasAcceptedYoutubeNotice`,
  `acceptYoutubeNotice`) are REQ-14's notice. They are the same modal and the same
  `perceptor_youtube_notice` cookie that `AcquireAlbumButton` uses, wired the same way: notice
  first, then the action.
- `DiscographyPendingNotice` is the exact UX for "background work running, press to refresh". Either
  generalize it to take its text, or copy it. Generalizing is preferred (Article X) if its one other
  caller keeps its copy.
- `DownloadErrorLine` (`src/components/downloads/`) renders a `DownloadError` key. Use it for
  `MusicPlaylist.lastError` and each entry's `lastError`.
- `StatusBadge` renders the matched track's `status` string unchanged, as `TrackList` does.
- `MusicCover` for playlist and album covers, with its placeholder on failure. The playlist cover is
  on `image-cdn-*.spotifycdn.com`, so add that host pattern to `next.config.ts`
  `images.remotePatterns`, or render it with a plain `<img>` as other external thumbnails do. Pick
  the one `MusicCover` already supports.
- `AlbumCard`'s flat props for the matched album thumbnail and link. Drop the link when
  `removedFromLibrary` (the contract notes).
- `RemoveMusicButton`'s confirmation pattern for `RemovePlaylistButton`, with different copy: the
  albums and downloads stay.
- `src/components/lists/` (`109`) is the precedent for a per-user list area: section, rows and a
  segment `not-found.tsx` like `/lists/[id]`.
- The music gate: every new route calls `getMediaCapabilities()` and `notFound()` when
  `musicEnabled` is false, like `/music/page.tsx`.

## Steps

1. **Types and actions** (`src/types/music.ts`, `src/actions/music-playlists.ts`). Map every key in
   the error table to the result union: `playlist_url_invalid`, `playlist_not_found`,
   `playlist_unavailable`, `not_available`, `playlist_entry_not_found` and `type_disabled`.
2. **Import bar** on `/music`.
   - Run the YouTube notice check first (REQ-14), then `importMusicPlaylistAction`.
   - On success, navigate to `/music/playlists/<id>`.
   - On error, show the message inline under the bar and keep the input value.
   - Show the hint text: public embed page, public playlists only, first 100 tracks.
3. **Playlists list** at `/music/playlists`, with cards from `musicPlaylists`. It does not read
   `entries`.
4. **Playlist page** at `/music/playlists/[id]`.
   - It validates `id` like `/lists/[id]`, and `null` → `notFound()`.
   - The header holds the cover, the name, the owner, a "Ver en Spotify" link (`spotifyUrl`), the
     counts, the state badge and `lastError`.
   - It shows the truncation notice when `possiblyTruncated`, and the syncing notice while
     `SYNCING`.
   - Sync and Remove sit in the header. Remove navigates to `/music/playlists`.
   - Entries are listed in `position` order.
5. **Entry row**, by state:
   - **`MATCHED`:** the album cover and title, linked unless `removedFromLibrary`, plus the track's
     `StatusBadge`. "Elegido a mano" shows when `matchChosenByUser`.
   - **`UNMATCHED`:** `DownloadErrorLine`. For `playlist_no_match` it adds a link to
     `/search?q=<artistLine> <title>` (URL-encoded) (REQ-7).
   - **`PENDING`:** a muted "Pendiente" plus `lastError` when present (`catalog_unavailable`).
   - **`removedFromLibrary`:** "Lo sacaste de tu biblioteca" plus **Volver a agregar**, which shows
     the YouTube notice first because it acquires.
   - Every row gets a "No es este" button that opens the correction dialog.
6. **Correction dialog.**
   1. A search box prefilled `<artistLine> <title>` runs `searchMusicForPage` and shows the album
      results.
   2. Picking an album that is not in the library calls `addMusicAlbumAction` first.
   3. `getMusicAlbum(albumId)` lists the tracks by disc, and the user picks one.
   4. Submit calls `setMusicPlaylistEntryTrackAction(playlistId, position, spotifyTrackId, trackId)`.
      The `spotifyTrackId` is the row's own, never re-read.
   5. `not_available` and `playlist_entry_not_found` render inside the dialog, which stays open.
      The latter also offers Sync.
   6. Success closes the dialog and calls `router.refresh()`.

   The YouTube notice shows before submit, because the correction acquires.
7. **Copy**: `es` in the existing Rioplatense register, `en` equivalent, and every new
   `error.music.playlist_*` key in both catalogs.
8. **`CLAUDE.md`** section.

## Contract obligations

`web` consumes exactly `../spec.md` § GraphQL Contract Delta:

- the two queries and five mutations;
- `MusicPlaylistEntry.matchChosenByUser` and `removedFromLibrary`;
- `spotifyTrackId` on both entry mutations, always sent from the entry the user clicked;
- every error condition in the table, handled as `spec.md`'s "Consumers" list says.

`Int!` ids are sent as `Number(...)`. `musicPlaylists` gives `entries: []`, so never read entries
from it. A `null` `track`/`album` on a `MATCHED` entry, which can happen in a race with a removal,
renders as `PENDING`, never as a crash. The delta is read-only. If it is wrong, stop and report.

## Tests

`web` has no unit-test convention for components, and none of this slice computes anything that
fails silently: every state comes from `api` already derived. Two small pure pieces are worth a
check if they land in `src/lib/`:

- the `/search` prefill link builder must URL-encode, or an `&` in a title breaks the query;
- the entry-state → row-variant mapping, if it is pulled out of the component.

Each gets a case in an existing `src/lib/*.test.ts`-style file only if the repo already runs one
for `src/lib`. Otherwise the manual pass in `../plan.md` covers it. No component tests.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All of these pass, and the manual pass in `../plan.md` § Verification reaches every page state:
syncing, ready, failed, truncated, matched, unmatched, pending, removed and chosen by hand. Never
run `bin/npm web run build` while the dev stack is up.
