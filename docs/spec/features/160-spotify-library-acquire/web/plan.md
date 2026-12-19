---
title: Spotify library acquire — web slice
service: web
last_updated: 2026-12-12
status: Approved
---

# PLAN: Spotify library acquire — `web` (`web/plan.md`)

## Scope

`web` does three things:

- shows YouTube's terms notice before Vincular Spotify (REQ-7);
- renders a refused acquisition as its own kind of row in `/downloads`' Spotify group, with
  Reintentar and Ver álbum (REQ-5);
- shows `REFUSED` items on `/music/spotify` like unmatched ones.

It decides nothing about what is downloaded. That is all `api`.

**Prerequisite:** `158`'s and `159`'s `web` slices are merged. This slice edits
`SpotifyLinkFlow.tsx`, `SpotifyFailureGroup.tsx` and `SpotifyUnmatchedList.tsx`, which they
create. If they do not exist yet, stop and report.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/spotify-account.ts` | Modified | `SpotifyLibraryItemOutcome` gains `"REFUSED"`; `SpotifyMatchFailure` gains `albumId: number \| null`, `albumTitle: string \| null` |
| `src/actions/spotify-account.ts` | Modified | `getSpotifyMatchFailures` selects `albumId albumTitle`. New `retrySpotifyPlaylistEntry(playlistId, position)`, returning `{ ok } \| { error }` like the other actions. |
| `src/components/music/spotify/SpotifyLinkFlow.tsx` (`158`) | Modified | Vincular opens `YoutubeNoticeModal` first when `hasAcceptedYoutubeNotice()` is false, then proceeds |
| `src/components/downloads/SpotifyFailureGroup.tsx` (`159`) | Modified | A row with `albumId` renders the refused variant: error line, Reintentar (`retrySpotifyItem` for `SAVED_ALBUM`, `retrySpotifyPlaylistEntry` for `PLAYLIST_ENTRY`), and a Ver álbum link to `/music/albums/<albumId>`. No Buscar, Descartar or Corregir. |
| `src/components/music/spotify/SpotifyUnmatchedList.tsx` (`159`) | Modified | Lists `REFUSED` items too, with Ver álbum instead of Buscar |
| `messages/es.json`, `messages/en.json` | Modified | `downloads.spotify.refused` (row label, for example "No se pudo bajar"), `downloads.spotify.viewAlbum` ("Ver álbum") |

## Existing code to reuse

- `src/components/music/YoutubeNoticeModal.tsx` and `src/lib/youtube-notice.ts`
  (`hasAcceptedYoutubeNotice`, `YOUTUBE_NOTICE_COOKIE`). Follow `AcquireAlbumButton.tsx`'s
  pattern exactly: check, open the modal, run the action on accept. The modal writes the cookie
  itself. No second cookie and no new modal.
- `DownloadErrorLine` (`159`'s rows already use it) renders the refusal key with no new error
  key, since every key `acquireAlbum` throws is already in the catalogs.
- `159`'s Reintentar button and its pending/inline-error handling in `SpotifyFailureGroup`.
  Reuse that button with a different action, not a copy.
- `router.refresh()` after a successful retry, as `159`'s rows do. The row then disappears
  through `api`'s read-time clearing.

## Steps

1. Types and actions (`albumId`, `albumTitle`, `REFUSED`, `retrySpotifyPlaylistEntry`).
2. `SpotifyFailureGroup`: branch on `albumId !== null` before `kind`.
3. `SpotifyUnmatchedList`: include `REFUSED`, with the Ver álbum link.
4. `SpotifyLinkFlow`: the notice gate.
5. Catalog keys in both locales. `bin/comments web`, typecheck, lint.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta:

- `SpotifyMatchFailure.albumId`/`albumTitle`: nullable. Null means a `159` row, rendered exactly
  as before.
- `SpotifyLibraryItemOutcome.REFUSED`. Any switch over the enum must handle it, never fall
  through to `DONE`.
- `retrySpotifyPlaylistEntry(playlistId: Int!, position: Int!): MusicPlaylist!`.
- Errors from both retries, shown inline under the row's button. The row stays visible on
  error:
  - the busy keys `error.music.album_source_busy`, `album_torrent_active`, `retag_running` and
    `clean_running`;
  - any other `126`/`131` acquisition key, through `DownloadErrorLine`;
  - `error.music.not_available`, when the row is stale, followed by `router.refresh()`;
  - `error.media.type_disabled`.

## Tests

`web` has no component test harness for these files, and nothing here can fail silently that the
typecheck does not catch. The one silent risk is an enum switch that ignores `REFUSED`, which a
`never` exhaustiveness check in the switch turns into a compile error. The manual pass in
`../plan.md` (AC-12, AC-13) covers the rest.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All clean.
