---
title: Stop and resume a music conversion from the album — web slice
service: web
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Stop and resume a music conversion from the album — `web` (`web/plan.md`)

## Scope

`web` shows the downloads panel on the music album page (REQ-1) and offers the album row's Stop
while a track converts (REQ-3). It calls the existing `downloadStop`/`downloadStart` actions; what
they do to the conversion is `api`'s job. No new action, no new GraphQL field, no new copy.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/web/src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | **already done in the working tree**: renders `DownloadsPanel` with the album's downloads when `album.inLibrary`; add the `// Spec 143, REQ-1` locator to the component's existing locator line |
| `services/web/src/components/downloads/DownloadRow.tsx` | Modified | Stop while a track is `ENCODING`; shared-torrent modal only when the torrent is reached |

## Existing code to reuse

- `components/downloads/DownloadsPanel.tsx` — the panel films and series use, unchanged.
- `actions/downloads.ts`'s `getDownloads()` — the page already called it for `awaitingSelection`;
  the same result is filtered by `musicAlbumId`, so no second request.
- `DownloadRow.tsx`'s `MUSIC_STOPPABLE`, `canStop`, `canStart`, `requestStop`/`requestStart` and the
  `musicSharedModal` copy.

## Steps

1. Album page: keep the change already made (`albumDownloads` filtered by `musicAlbumId`,
   `awaitingSelection` found in it, `<DownloadsPanel downloads={albumDownloads} />` between the header
   grid and the track list when `album.inLibrary`). Add `Spec 143, REQ-1` to the page's locator.
2. `DownloadRow.tsx`: add `"ENCODING"` to `MUSIC_STOPPABLE` (`// Spec 143, REQ-3`). `canStart` needs
   no change: it already offers Play when any track reads `PAUSED`.
3. `DownloadRow.tsx`: the shared-torrent confirmation (`isSharedTorrent`) currently opens on every
   Stop/Play. Open it on Stop only when some track reads `QUEUED` or `DOWNLOADING` (the torrent is
   still transferring); open it on Play only when `download.torrentState` is a stopped-download state
   (`stoppedDL` or `pausedDL`, qBittorrent's raw states the row already carries). Otherwise call
   `handleStop`/`handleStart` directly. The pressed album's conversions are its own, so no warning
   about other albums applies.

## Contract obligations

Consumes, unchanged: `downloadStop`/`downloadStart` (`mediaSourceId: Int!`) returning `Download`,
and `Download.musicTracks[].status`. After Stop, converting tracks read `PAUSED`; after Play,
`ENCODING`. Both mutations' existing error handling (`stopErrorDefault`/`startErrorDefault`,
`REFRESH_ON_KEYS`) is unchanged; no new key reaches `web`.

## Tests

None owed. Nothing here fails silently: a wrong `MUSIC_STOPPABLE` or modal condition is visible on
the row at once, and the panel either renders or does not. Covered by the manual pass in `../plan.md`.

## Done when

```bash
bin/npm web exec tsc -- --noEmit -p .
bin/npm web run lint
bin/comments web
```
