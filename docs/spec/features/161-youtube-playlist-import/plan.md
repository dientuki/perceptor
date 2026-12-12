---
title: YouTube playlist import — Implementation Plan
spec_version: 0.4.0
last_updated: 2026-12-12
status: Implemented
---

# PLAN: YouTube playlist import (`plan.md`)

## Approach

Three new entry points share one read path: the `/music` bar (`importYoutubeLink`, a playlist or an
album link) and the album page's disc input (`setMusicAlbumDiscYoutubePlaylist`). `api` writes a
`YoutubePlaylistRead` row, adds a `music-youtube-playlist` job to the existing `music` queue, and
`music` reads the playlist with the `youtubei.js` client it already holds for searches
(`services/music/src/match/search.ts`), under the same `youtubePacer`, and reports back through
two service-only mutations. Everything after the report is `api`'s and reuses what exists:

- **Playlist link** — the report fills a `UserMusicPlaylist` exactly as `MusicPlaylistsService.syncOwned`
  fills one from Spotify's embed page today (same transactional replace of entries, same carried
  entry keys), then hands it to the existing in-process `PlaylistRunService` under its Redis claim.
  The run and `SpotifyTrackResolver` are generalized over an **entry key** (`spotify` id or
  `youtube` video id) rather than copied: one walk, one resolver, two shared-match tables
  (`SpotifyTrackMatch`, `YoutubeVideoMatch`), two removal-mark tables. Article X picks the
  generalization; `088` is the precedent for parameterizing a shared body per target.
- **Album link** — the matching inside `SpotifyAlbumRegistrar` (`findRegistered`, `findOnApple`,
  `findOnMusicBrainz`, all fed by a name, an artist line and the durations) is lifted into a
  source-agnostic matcher that both registrars call. A YouTube album never becomes a catalog
  source: a match registers through `MusicRegistrationService.registerAppleCollection` or
  `addAlbum(mbid)` (or reuses a registered row, `150`), and no match is `youtube_album_no_match`.
- **The playlist's video (REQ-11)** — set on `MusicTrack` with the new `youtubeFromPlaylist` flag.
  This was not in the first draft of the spec and was added at planning (0.4.0): today
  `MusicAcquisitionService.acquire` clears every automatic `youtubeVideoId` before queueing, so a
  video stored as a plain automatic choice would be thrown away by the very acquisition it was
  meant to speed up. `acquire` keeps a video when `youtubeChosenByUser || youtubeFromPlaylist`.
- **Disc playlist (REQ-17)** — a replacement built from the two that exist: `147`'s gate
  (`MusicReplaceService.assertAccepted`, scoped to the disc's tracks) and `151`'s deferred write
  (`applyPendingSwitch`). After a good read: discard the disc's live rows exactly as
  `MusicAcquisitionService.setYoutube` does per track (`stopRow`/`stopConversion`/`stopFiling`),
  then either write the hand choices and acquire at once (no file on the disc) or create a clean run
  through `clean-run.ts` (`trackIds` = the disc's tracks with a file, `includeAdopted: true`,
  `discReplaceReadId` set) and let `MusicCleanService.afterRun` apply it only when nothing was
  refused or failed. This added `MusicAlbumClean.discReplaceReadId` at planning (0.4.0); a
  `switchAfter`-style JSON target was rejected because the target is already a row (the read).

Alternatives rejected: `api` reading YouTube directly (spec NFR-1, the user's decision); a BullMQ
queue of its own for reads (a second consumer would break `music`'s one-request-at-a-time pacing;
`lifo: true` on the shared queue meets REQ-4 with no new consumer); storing YouTube entries in the
Spotify columns with a prefix (silent collisions in `@@unique([userId, spotifyId])`).

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` — migration, queue payload, link classifier, service-only operations | `music` retypes the job payload and the two report mutations; nothing can be tested end to end without them |
| 2a | `music` — playlist read job | needs only step 1's frozen payload and SDL |
| 2b | `api` — playlist and album paths, REQ-11 pin, run/resolver generalization | independent of `music`'s code once the report shape is frozen |
| 2c | `web` — bar routing, import rows, playlist source badge, entry correction | consumes the frozen SDL; can run against a schema without behaviour |
| 3 | `api` — disc replacement (REQ-16 to REQ-18) | builds on 2b's pin/acquire change and the clean deferral |
| 4 | `web` — disc input and its confirmation | needs step 3 to exercise `album_replace_required` for real |
| 5 | verify | the manual pass needs all three |

2a, 2b and 2c run in parallel once step 1 is merged; the contract is frozen from `status: Approved`.

## Contract Freeze

The `## GraphQL Contract Delta` of `spec.md` (0.4.0) is frozen. Things an implementer will want to
change and must not:

- **`spotifyId`/`spotifyUrl`/`spotifyTrackId` stay `String!` and read `""` for YouTube rows** while
  the columns become nullable. Making them nullable in GraphQL would break `web`'s Spotify paths at
  runtime with no compile error. `159` already returns `""` for Liked Songs.
- **`setMusicPlaylistEntryTrack`/`restoreMusicPlaylistEntry` keep their names** and only widen
  (`spotifyTrackId` optional, `youtubeVideoId` added). A separate YouTube mutation pair looks
  cleaner from `api` and doubles `web`'s dialog.
- **`importYoutubeLink` is its own mutation**; `importSpotifyLink` does not learn YouTube.
- **`youtubePlaylistReadFailed` takes the key as a string**, mapped by `api`. `music` must not send
  `youtube_blocked_with_cookies` for a read: reads never carry cookies (REQ-3).
- **`YoutubePlaylistReadDetails.kind` is `DISC` for a disc read**; `music` reads it as a playlist (or
  an album for an `OLAK5uy_`/`MPREb_` reference). Pairing is `api`'s, never `music`'s.
- **The queue job** `music-youtube-playlist`, payload `{ youtubePlaylistReadId: number }`, `jobId`
  `music-youtube-playlist-<id>`, is in both `queue/types.ts` copies verbatim.

If any of this must change mid-flight: stop, amend `spec.md`, re-approve, re-brief `api`, `music`
and `web` (Article VIII).

## Migrations

One migration, `api`'s: `<timestamp>_youtube_playlist_import`.

1. Enum `MusicPlaylistSource { SPOTIFY YOUTUBE }`, `YoutubePlaylistReadKind { PLAYLIST ALBUM DISC }`,
   `YoutubeAlbumImportState { READING DONE FAILED }`.
2. `user_music_playlists`: + `source` default `SPOTIFY`, + `youtubePlaylistId VARCHAR(64) NULL`,
   `spotifyId` → nullable, + unique (`userId`, `youtubePlaylistId`). Existing rows read `SPOTIFY`.
3. `user_music_playlist_entries`: + `youtubeVideoId VARCHAR(16) NULL` (indexed), `spotifyTrackId` →
   nullable.
4. `music_tracks`: + `youtubeFromPlaylist BOOLEAN NOT NULL DEFAULT false`.
5. New `youtube_video_matches`, `user_music_playlist_youtube_removals`, `youtube_playlist_reads`.
6. `music_album_cleans`: + `discReplaceReadId INT NULL` (FK `SetNull`).

No backfill: every existing row is Spotify and every existing video is a search result or a hand
choice (NFR-3). Reversible by dropping the additions, provided no YouTube playlist exists (a
nullable `spotifyId` with `NULL`s cannot go back to `NOT NULL`). Order relative to `158`–`160`:
whichever lands second rebases its migration; `159`'s `likedSongs`/`""` rule and this spec's
nullable `spotifyId` do not conflict (a YouTube row is `NULL`, Liked Songs is `""`).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A disc playlist paired off by one (a hidden/deleted video skipped by YouTube, a reordered list) | every file of the disc is deleted and re-downloaded from the wrong videos; no error anywhere | positions are numbered by `music` over the entries it reports, deleted/unavailable items included as entries (never silently dropped); count check before any cancel or clean; `music`'s mapper test and `api`'s pairing test |
| Clean before a good read | library files deleted for a read that then fails | the read is the first step; nothing is cancelled, cleaned or written until `youtubePlaylistRead` succeeded and counts match; Article IX test on the order (NFR-5) |
| `acquire` clears the playlist video | the pin is written and immediately discarded; downloads search as before, looking like success | `youtubeFromPlaylist` kept by `acquire`; test in `music-acquisition.service.spec.ts`; AC-2 checks `music`'s log for no search |
| An `OLAK5uy_` link classified as a playlist | a whole album acquired that the user wanted only registered | pure classifier with Article IX tests in `api` (and the same prefix rule in `web` only for the notice) |
| A read added while the YouTube hold is active | no job exists, the read stays `READING` forever | the read enqueue goes through `MusicQueueService`'s hold gate and the release sweep (`music-hold-release.service.ts`) and `musicServiceStarted` both re-enqueue `READING` reads with no job |
| A read misclassified on a bot check | the queue is not held and `music` keeps hitting YouTube | `music` classifies with the existing `isBlockedRequestError`; test in the read job |
| Removal mark keyed only by Spotify id | a YouTube album the user removed comes back on the next Sync | `markRemovedForCaller` writes both kinds in the same transaction; test |
| `159` and this spec both touch `UserMusicPlaylist` | a rebase drops one side's column | migration ordering note above; `api` brief names both |

## Verification

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/cli music npx tsc --noEmit
bin/npm music test
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments api
bin/comments music
bin/comments web
bin/cli api npx prisma migrate status
```

Manual pass (dev stack, music enabled, `bin/dev -d`; restart `music` with
`docker compose restart music` after its changes):

1. AC-1/AC-2: paste a `music.youtube.com/playlist?list=OLAK5uy_…` link; refresh the import row;
   album page opens; `bin/mysql -e 'select discNumber, position, youtubeVideoId, youtubeFromPlaylist,
   youtubeChosenByUser from music_tracks where albumId = <id>'`; press Descargar and read
   `docker compose logs music` for no search.
2. AC-3/AC-4/AC-5/AC-10: paste a public `PL…` list with a music video in it; refresh; check pins,
   a track with a hand choice, Sync after removing an album.
3. AC-6/AC-7/AC-8/AC-11: refused links, a private list, an album in no catalog, remove mid-read.
4. AC-9: queue a 10+ track album download, paste a list, watch the read run next in the log.
5. AC-12/AC-13: the three Spotify link kinds, a device rule on the YouTube list.
6. AC-14: `docker compose logs api | grep -i youtube` shows no outgoing request.
7. AC-15 to AC-21: the disc input on a single-disc and a two-disc album, with a 12-entry list on a
   10-track disc, with filed/adopted/in-flight tracks (confirm and cancel), with a private list
   after accepting, and with a torrent active.
