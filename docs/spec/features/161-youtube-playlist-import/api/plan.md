---
title: YouTube playlist import — api slice
service: api
last_updated: 2026-12-21
status: Implemented
---

# PLAN: YouTube playlist import — `api` (`api/plan.md`)

## Scope

`api` owns the migration, the link classifier, the read rows and their queue jobs, the two
service-only report mutations, and everything done with a report: filling a YouTube playlist and
running the existing match run over it, registering an album link, pinning playlist videos
(REQ-11) and the disc replacement (REQ-17). It never sends a request to YouTube (NFR-1): it only
parses links. It does not read playlists (`music`) and renders nothing (`web`).

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + migration `youtube_playlist_import` | Modified / New | the whole Data Model table of `../spec.md` |
| `src/queue/types.ts` | Modified | `MUSIC_YOUTUBE_PLAYLIST_JOB = 'music-youtube-playlist'`, `MusicYoutubePlaylistJob = { youtubePlaylistReadId: number }` |
| `src/queue/music-queue.service.ts` | Modified | `enqueueRead(id)` (same hold gate as `enqueue`, `lifo: true`, `jobId` `music-youtube-playlist-<id>`), `hasReadJob`, `withdrawRead` |
| `src/music-playlists/youtube-playlist-reference.ts` | New | pure classifier: link → `{ reference, kind: PLAYLIST \| ALBUM }` or `playlist_url_invalid` (REQ-1, REQ-2) |
| `src/music-playlists/youtube-playlist-read.service.ts` | New | creates/cancels reads, serves `youtubePlaylistReadDetails`, applies `youtubePlaylistRead`/`…Failed` and dispatches by kind |
| `src/music-playlists/youtube-link.service.ts` | New | `importYoutubeLink`, album-import list/get/dismiss |
| `src/music-playlists/youtube-album-registrar.ts` | New | album link: shared matcher → register/reuse/own → pin per position |
| `src/music-playlists/album-link-match.ts` | New | lifted out of `spotify-album-registrar.ts`: `findRegistered`/`findOnApple`/`findOnMusicBrainz` over `{ name, artistLine, durations }` |
| `src/music-playlists/spotify-album-registrar.ts` | Modified | calls `album-link-match.ts`; behaviour unchanged |
| `src/music-playlists/playlist-entry-key.ts` | New | the entry key (`spotify` \| `youtube`), its Prisma `where`, its shared-match and removal-mark lookups |
| `src/music-playlists/spotify-track-resolver.ts` → `playlist-track-resolver.ts` | Modified (rename) | `resolve` takes an entry key; shared match from the matching table; pin (REQ-11) **before** `acquireTrack` |
| `src/music-playlists/playlist-run.service.ts` | Modified | walk and entry queries through the entry key |
| `src/music-playlists/music-playlists.service.ts` | Modified | YouTube rows: import creates `SYNCING` with no entries and a read; Sync on a YouTube row queues a read instead of the embed call; `applyEntries(playlistId, report)` shares `syncOwned`'s transaction; entry mutations accept either key; views fill `source`/`youtubePlaylistId`/`sourceUrl`/`youtubeVideoId` and `""` for the Spotify fields |
| `src/music-playlists/playlist-video-fit.ts` | New | pure: does a video duration fit a track (`max(8 s, 8 %)` album, `max(3 s, 2 %)` playlist) |
| `src/music-playlists/youtube-entry-cleanup.ts` | New | pure REQ-10 cleanup of a channel entry before matching |
| `src/music-playlists/music-album-disc-playlist.service.ts` | New | REQ-16 to REQ-18: the mutation, its gates, the post-read replacement, `MusicAlbum.discYoutubePlaylists` |
| `src/music-playlists/music-playlists.resolver.ts`, `youtube-link.resolver.ts`, `youtube-playlist-service.resolver.ts` | Modified / New | user operations; service-only operations with `@AllowService()` + the principal check of `music-acquisition/music-service.resolver.ts` |
| `src/music-playlists/entities/*` | Modified / New | the SDL of `../spec.md` |
| `src/music/playlist-removal-marks.ts` | Modified | `markRemovedForCaller` also writes `UserMusicPlaylistYoutubeRemoval` from `YoutubeVideoMatch` |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `acquire` keeps `youtubeFromPlaylist` videos; `retry` and `setYoutube` clear the flag; public `acquireTracks(albumId, trackIds, userId)` (owner check, no `adoptHeld`); `pinPlaylistVideo(trackId, videoId, kind)` under the album lock; a per-track discard helper extracted from `setYoutube` |
| `src/music-acquisition/music-reports.service.ts` | Modified | `matched` (search result) clears `youtubeFromPlaylist`; `serviceStarted` re-enqueues `READING` reads with no job |
| `src/music-acquisition/music-hold-release.service.ts` | Modified | the release sweep also enqueues `READING` reads with no job |
| `src/music-acquisition/music-replace.service.ts` | Modified | `counts`/`assertAccepted` accept an optional track subset (the disc) |
| `src/music-acquisition/clean-run.ts` | Modified | `discReplaceReadId` input |
| `src/music-clean/music-clean.service.ts` | Modified | `afterRun` applies a pending disc replace (before `enqueuePendingForAlbum`, after `applyPendingSwitch`) |
| `src/i18n/error-keys.ts` + `api` English messages | Modified | `youtube_album_no_match`, `youtube_disc_track_count_mismatch`, `youtube_disc_replace_clean_failed`, `album_disc_not_found` |

## Existing code to reuse

- `music-playlists.service.ts` `syncOwned` — the entries replace transaction (`carried` keys,
  `deleteMany` + `createMany`) is the one used for a YouTube report; do not write a second one.
- `playlist-run.service.ts` — `claim`/`runClaimed`/`walk`/`finish` (including `oweDeviceRebuilds`,
  which makes AC-13 free). Generalize the key, never fork the walk.
- `spotify-track-resolver.ts` + `apple-track-step.ts` + `recording-match.ts` — the per-track match
  (Apple first, MusicBrainz second, `matchInEdition`, `recordMatch` `P2002`-tolerant, never over
  `chosenByUser`). `recordMatch` writes into the table of the key.
- `spotify-album-registrar.ts` — `findRegistered`, `findOnApple`, `findOnMusicBrainz`, `layoutOf`;
  `MusicRegistrationService.findAlbumId`/`joinAlbum`/`linkOwners`/`registerAppleCollection`/`addAlbum`
  for register-or-reuse (`150`: every lookup by catalog id goes through `findAlbumId`).
- `music-acquisition.service.ts` `setYoutube` — the per-track discard (`discardedAt`, then
  `stopRow`/`stopConversion`/`stopFiling` after the transaction) for REQ-17's unwind; `acquire` for
  the re-download; `lockAlbum`, `assertNotRetagging`, `assertNotCleaning`, `assertNoActiveTorrent`.
- `music-replace.service.ts` `assertAccepted` and the `album_replace_required { files, inFlight }`
  answer; `clean-run.ts` `createCleanRun(trackIds, includeAdopted: true)` (Article XII exception 5
  already allows adopted items for an accepted replace).
- `music-library.service.ts` `applyPendingSwitch` — the deferred-write pattern (guarded claim,
  one transaction, applies once, `reconcileOrphans`/bootstrap recover a completed run still
  pending). Copy its guarantees for the disc replace.
- `queue/music-queue.service.ts` + `music-youtube-hold.service.ts` — the hold gate; `music-reports.service.ts`
  `blocked()` for a read reported blocked (no track row to hold; arm the same wait).
- `music-acquisition/youtube-link.ts` — host sets for YouTube; the classifier reuses them.
- `media-capabilities` `assertMusicEnabled`; `music/ownership.ts` `ownedAlbumWhere`.

## Steps

1. Schema + migration (`bin/npm api run prisma:migrate`), queue type, `enqueueRead`.
2. `youtube-playlist-reference.ts` + test.
3. Read service: `create(userId, reference, kind, { playlistId | albumId+disc })`, `cancel(id)`
   (deletes the row; `withdrawRead`; a later report answers `download_gone`), details query,
   `youtubePlaylistRead`/`youtubePlaylistReadFailed` (idempotent: a row not `READING` answers
   `true` without re-applying; a missing row answers `download_gone`; the blocked keys arm the
   hold and leave the row `READING` with no job). Wire the release sweep and `serviceStarted`.
4. `playlist-entry-key.ts`; rename/generalize the resolver and the run; removal marks for both
   keys; `projectEntry` derives `match` from the key's table.
5. `music-playlists.service.ts` YouTube branches (import, sync, `applyEntries`, entry mutations,
   views). Importing an id the caller already holds returns it and queues a Sync, as Spotify does.
6. `youtube-entry-cleanup.ts` (applied only when `artistIsMusicArtist` is false) and
   `playlist-video-fit.ts`; `pinPlaylistVideo` + `acquire`/`retry`/`setYoutube`/`matched` flag
   handling; the resolver pins before `acquireTrack`.
7. `album-link-match.ts` lifted out; `SpotifyAlbumRegistrar` switched to it (its spec stays green);
   `youtube-album-registrar.ts`; `youtube-link.service.ts` + resolver; album reads finish `DONE`
   with `albumId` or `FAILED` with the key and `errorParams { artist, name }`.
8. Disc replacement: mutation (owner, music enabled, disc exists → `album_disc_not_found`, link
   classified, torrent active → `album_torrent_active`, retag/clean refusals, `assertAccepted` on
   the disc's tracks), cancel any earlier read of that album+disc, create the read. On report:
   re-run the gates (failing the read with the key), check counts (`youtube_disc_track_count_mismatch`,
   `errorParams { entries, tracks }`), discard the disc's live rows, then write-and-acquire or
   create the clean run with `discReplaceReadId`. `afterRun`: all items `DELETED` → write hand
   choices (`youtubeChosenByUser: true`, `youtubeFromPlaylist: false`), `acquireTracks` in the read's
   user's name, read `DONE` with `replacedCount`; otherwise read `FAILED`
   `youtube_disc_replace_clean_failed`. Recovery at bootstrap as `applyPendingSwitch`.
9. `MusicAlbum.discYoutubePlaylists` field resolver (latest read per disc; older disc reads deleted
   when replaced).
10. Error keys and English messages; `bin/comments api`.

## Contract obligations

Exactly the SDL and error table of `../spec.md` § GraphQL Contract Delta (0.4.0), plus the queue
payload. In particular: `""` for the Spotify fields of a YouTube row; `kind: DISC` in read
details; `extensions.i18n.params` `{ artist, name }` on `youtube_album_no_match` and
`{ entries, tracks }` on `youtube_disc_track_count_mismatch`; `album_replace_required` keeps
`147`'s `{ files, inFlight }` params, counted over the disc. The delta is read-only; if it is wrong,
stop and report.

## Tests

- `youtube-playlist-reference.spec.ts` — an album link read as a playlist acquires an album the
  user only wanted registered; a mix or `LL` read as a playlist imports a per-viewer list (REQ-1/2).
- `playlist-video-fit.spec.ts` + pin cases in `music-acquisition.service.spec.ts` — a playlist
  video over a hand choice or onto a downloaded track replaces the user's source silently; an
  acquisition that clears the flag throws the pin away with no error (REQ-11).
- `music-album-disc-playlist.service.spec.ts` — nothing cancelled or cleaned before a good read
  with matching counts; a clean with a failed item writes no video; positions pair 1:1 per disc and
  never touch another disc (REQ-17, NFR-5).
- `youtube-playlist-read.service.spec.ts` — a read created during a hold is re-enqueued by the
  release sweep (otherwise `READING` forever); a report after cancel answers `download_gone`.
- `playlist-removal-marks` case in the existing spec — a removed YouTube album comes back on Sync.
- `youtube-entry-cleanup.spec.ts` — not silent in the Article IX sense (a bad cleanup shows as
  `playlist_no_match` on the row), but it carries REQ-10's measured cases so the amendment is
  reproducible.
- Not owed: the resolvers' wiring and the views (wrong output is visible on the page).

## Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/comments api
bin/cli api npx prisma migrate status
```

All green, `schema.gql` regenerated and matching `../spec.md`'s delta (Article IV, VIII).

## Amendment 0.9.0

Everything above is built. This is the work to do: `../spec.md` REQ-19 to REQ-21 and `129`'s
REQ-18, with the reasons in `../plan.md` § Amendment 0.9.0. No migration, no queue change, no new
error key.

### Files

| File (`src/music-playlists/`) | What changes |
| :-- | :-- |
| `playlist-track-resolver.ts` | `resolve` no longer calls `acquireTrack`; the pin stays |
| `spotify-link.service.ts` | `importTrack` calls `acquireTrack` after `resolve`; inject `MusicAcquisitionService` |
| `playlist-run.service.ts` | checks music is enabled before each entry; a disabled answer takes the existing `MusicDisabledError` path |
| `music-playlists.service.ts` | `setEntryTrack` pins but does not acquire; new `download(id, userId)` |
| `music-playlists.resolver.ts` | `downloadMusicPlaylist`; `asAlbum` on `importYoutubeLink`; descriptions that say "matches/acquires" corrected |
| `youtube-link.service.ts` | `import(url, userId, asAlbum)`; `applyAlbum` derives title and artist for a non-album reference |
| `youtube-playlist-reference.ts` | exports the album-reference check, so the prefixes live in one place |
| `youtube-list-as-album.ts` (new) | pure: title and artist of the list, search terms, `pairListWithTracks`, `fitOfList` |
| `youtube-album-registrar.ts` | `registerList`: Apple, then MusicBrainz, chosen by track coverage; pins by title |

### Existing code to reuse

- `MusicAcquisitionService.acquireTrack`: idempotent, adopts files already held, does every refusal.
- `cleanChannelEntry`: applied to entries with `artistIsMusicArtist` false, as `applyEntries` does.
- `errorKeyOf` and the entry update in `setEntryTrack`: how a refusal reaches an entry.
- `context()`/`projectEntry`: already know each entry's match and whether the caller owns its album.
- `primaryArtist`, `normalizeArtistName`: for "all entries share one artist".

### Steps

1. Resolver, track link, run guard and `setEntryTrack`, in one change: apart, the tree either
   downloads twice or not at all. In the run, inject `MediaCapabilitiesService`.
2. `download(id, userId)`: assert music enabled; the playlist must be the caller's, else
   `not_available`. Take the matched entries whose album the caller owns, one per distinct track, in
   position order. Call `acquireTrack` for each, one at a time. On a keyed error write the key to
   every entry of that track and go on; on success clear their key. `error.media.type_disabled`
   and an unkeyed error propagate. Answer the playlist with its entries.
3. `asAlbum`: a `PLAYLIST` reference with it goes to `importAlbum`. A single video stays refused.
4. `youtube-list-as-album.ts`: title = the list's title, trimmed. Artist = the shared primary
   artist, only when YouTube names it as an official artist, else `Various Artists`. Ignore entries with no video id
   when comparing artists; they still count as tracks.
5. `registerList`, used only for a declared record, instead of `album-link-match.ts` (the count-only
   mode planned first found none of the real lists; spec § Amendments 0.9.0). The Spotify and
   `OLAK5uy_` paths do not change.
6. `youtube_album_no_match` params carry the derived artist and title.

### Tests

- `music-playlists.service.spec.ts`: an import, a Sync, a correction and a restore each leave no
  download row (they would download silently). `download` acquires only matched tracks of owned
  albums, skips a removed one, keeps going after a refusal and stores its key.
- The existing "music is turned off mid-run" test stays, with a shared match as its entry: that is
  the case that stops being noticed.
- `spotify-link.service.spec.ts`: the track link tests stay as they are and pass.
- `youtube-album-registrar.spec.ts`: a `PL…` link with `asAlbum` registers one album, stores no
  playlist and queues nothing; without it, a playlist. A record with video-length durations matches;
  an `OLAK5uy_` one with the same durations still does not.
- `youtube-list-as-album.spec.ts`: one shared artist, mixed artists, an unavailable entry.

### Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

`schema.gql` regenerated, its diff being the two additions and the corrected descriptions.
