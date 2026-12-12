---
title: YouTube playlist import — web slice
service: web
last_updated: 2026-12-12
status: Implemented
---

# PLAN: YouTube playlist import — `web` (`web/plan.md`)

## Scope

`web` routes a YouTube link from the `/music` bar to `importYoutubeLink`, shows album imports under
the bar, marks a playlist's source, sends the right key in the entry correction, and adds the
YouTube-only disc input to the album page with `147`'s replacement confirmation. It never parses a
YouTube playlist beyond the host and the album prefix, never pairs anything and never polls:
every state is refreshed by the user (`router.refresh()` on Actualizar), as `129`'s `SYNCING` is.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/lib/youtube-playlist-link.ts` | New | `isYoutubeLink(value)` (hosts `youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`) and `isYoutubeAlbumLink(value)` (`list=OLAK5uy_…` or `/browse/MPREb_…`) |
| `src/actions/music-playlists.ts` | Modified | `importYoutubeLinkAction`, `getYoutubeAlbumImports`, `getYoutubeAlbumImport`, `dismissYoutubeAlbumImportAction`; entry actions send `youtubeVideoId` or `spotifyTrackId`; playlist queries read `source`, `youtubePlaylistId`, `sourceUrl`, entry `youtubeVideoId` |
| `src/actions/music.ts` | Modified | `getMusicAlbum` reads `discYoutubePlaylists`; `setMusicAlbumDiscYoutubePlaylistAction(albumId, discNumber, url, force)` returning `{ replaceRequired: { files, inFlight } }` on `album_replace_required` |
| `src/types/music.ts` | Modified | the new types, enums and error keys |
| `src/components/music/PlaylistImportBar.tsx` | Modified | route by host; `ALBUM` → `router.refresh()` and clear the input instead of navigating; notice skipped for an album link as for a Spotify album link |
| `src/components/music/YoutubeAlbumImportList.tsx` | New | the rows under the bar: reading (Actualizar), failed (error, `/search` link from `params` for `youtube_album_no_match`, Descartar); a `DONE` row seen on refresh navigates to the album page |
| `src/app/(dashboard)/music/page.tsx` | Modified | fetches `youtubeAlbumImports` and renders the list under the bar |
| `src/components/music/PlaylistCard.tsx`, `src/app/(dashboard)/music/playlists/[id]/page.tsx` | Modified | `YouTube`/`Spotify` label linking to `sourceUrl` |
| `src/components/music/PlaylistEntryCorrectionModal.tsx`, `PlaylistEntryRestoreButton.tsx`, `PlaylistEntryRow.tsx` | Modified | send the entry's own key; `""` Spotify id never sent for a YouTube entry |
| `src/components/music/DiscYoutubePlaylistInput.tsx` | New | the disc input, its state line and the replacement confirmation |
| `src/components/music/TrackList.tsx` | Modified | renders the input under the track list heading (one disc) or each `Disco N` heading, owners only, with that disc's `MusicAlbumDiscYoutubePlaylist` |
| `src/components/import/AlbumReplaceWarning.tsx` | Modified | a `disc` variant with the spec's copy |
| `messages/es.json`, `messages/en.json` | Modified | every string of `../spec.md` (bar placeholder naming both services, import rows, disc input, confirmation, the four new error keys) |

## Existing code to reuse

- `PlaylistImportBar.tsx` — the form, error line, `/search` link (`playlistEntrySearchHref`) and the
  `YoutubeNoticeModal` gate; extend it, do not add a second bar.
- `src/lib/spotify-link.ts` `isSpotifyAlbumLink` — the pattern for a pure link check used only to
  decide the notice.
- `src/lib/youtube-notice.ts` `hasAcceptedYoutubeNotice` + `YoutubeNoticeModal` — shown before a
  YouTube playlist link and before a disc playlist (both download), not before an album link
  (`152`'s rule).
- `AlbumReplaceWarning.tsx` and `ReplaceMusicSourceModal.tsx` — the `147` confirmation: the counts
  come from `album_replace_required`'s params, and the retry sends `force: true`.
- `fetchGraphQL` (`src/lib/graphql-client.ts`) and the existing `{ error, errorKey, params }` action
  result shape of `importSpotifyLinkAction`.
- `PlaylistSyncStateBadge.tsx`, `PlaylistSyncButton.tsx` — unchanged for a YouTube playlist.

## Steps

1. Types, enums, error keys; the GraphQL fields retyped in the actions.
2. `youtube-playlist-link.ts`; bar routing and notice rule.
3. Album import rows on `/music` (list, refresh, dismiss, navigate on `DONE`).
4. Playlist source label; entry correction/restore keys.
5. Disc input in `TrackList.tsx` with the confirmation (`disc` variant) and the state line
   (`READING` reading/replacing, `DONE` `{replaced}`, `FAILED` error; `youtube_disc_track_count_mismatch`
   with `{ entries, tracks }`).
6. Messages in both catalogs; `check-messages.mjs`.

## Contract obligations

Consumes the SDL of `../spec.md` (0.4.0). Every error it can receive and what it does:

| Key | Where | Does |
| :-- | :-- | :-- |
| `error.music.playlist_url_invalid` | bar, disc input | inline, text kept |
| `error.media.type_disabled` | bar, disc input | inline |
| `error.music.playlist_not_found` / `playlist_unavailable` | stored `lastError` on a playlist, an import row, a disc | shown with Sincronizar / Descartar / the input |
| `error.music.youtube_album_no_match` | import row `lastError` | copy + `/search` link from `params { artist, name }`, never from the URL |
| `error.music.not_available` | dismiss, disc mutation | inline; the queries answer `null` |
| `error.music.album_disc_not_found` | disc mutation | inline |
| `error.music.album_replace_required` | disc mutation | confirmation, retry with `force: true` |
| `error.music.album_torrent_active`, retag/clean running keys | disc mutation, or stored on the disc | inline |
| `error.music.youtube_disc_track_count_mismatch` | stored on the disc | copy with `params { entries, tracks }` |
| `error.music.youtube_disc_replace_clean_failed` | stored on the disc | copy |
| `error.music.playlist_entry_not_found` | correction dialog | inside the dialog, offering Sync |

The delta is read-only; if it is wrong, stop and report.

## Tests

`web` has no unit suite for these components, and nothing here fails silently: a wrong route,
label or missing row is visible on the page, and every server outcome comes back as a keyed error.
`youtube-playlist-link.ts` decides only whether the terms notice shows (`api` classifies again), so
a wrong answer shows or skips a notice, visibly. No tests owed.

## Done when

```bash
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

Never `bin/npm web run build` with the dev stack up (it un-hydrates every page). The manual pass in
`../plan.md` § Verification covers the screens.
