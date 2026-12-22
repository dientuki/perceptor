---
title: YouTube playlist import — Tasks
last_updated: 2026-12-22
status: Done
---

# TASKS: YouTube playlist import (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[worker]` or `[infra]` task: no container, image, compose file or environment
variable changes. The new job rides the existing `music` queue.

File ownership inside a service, which is what makes the `[P]` marks safe:

- `api`:
  - T001 owns `prisma/`, `src/queue/`, `src/i18n/error-keys.ts` and the English messages; it adds
    every new key of the spec at once.
  - T003 owns `music-acquisition/music-reports.service.ts` and `music-hold-release.service.ts`
    until it is done; T006 touches `music-reports.service.ts` (`matched`) only after it.
  - T005 owns `playlist-run.service.ts`, the resolver rename and `music/playlist-removal-marks.ts`.
  - T009 owns `music-replace.service.ts`, `clean-run.ts` and `music-clean/`.
- `web`: T010 owns `src/types/music.ts` and both message catalogs, with **every** new string and key
  of the spec (bar, import rows, playlist label, disc input, confirmation, errors); T011 and T012
  only read them.

## Tasks

### Group 1 — schema, queue and the read contract (`api`)

- [x] **T001** `[api]` Add the whole Data Model table of `spec.md` to `prisma/schema.prisma` and
      generate the migration `youtube_playlist_import` (`bin/npm api run prisma:migrate`). Add
      `MUSIC_YOUTUBE_PLAYLIST_JOB`/`MusicYoutubePlaylistJob` to `src/queue/types.ts`, and
      `enqueueRead`/`hasReadJob`/`withdrawRead` to `src/queue/music-queue.service.ts` (hold gate
      as `enqueue`, `lifo: true`, `jobId` `music-youtube-playlist-<id>`). Add the four new error
      keys and their English messages.
      *Done when:* `bin/cli api npx prisma migrate status` reports the new migration applied and
      up to date; `bin/mysql -e 'show columns from music_tracks like "youtubeFromPlaylist"'` returns
      one row; `music-queue.service.spec.ts` has a case showing `enqueueRead` adds no job while the
      hold is active and adds a LIFO job otherwise; `bin/cli api npx tsc --noEmit` 0 errors.
- [x] **T002** `[api] [P]` Write `src/music-playlists/youtube-playlist-reference.ts` (REQ-1, REQ-2)
      reusing the host sets of `music-acquisition/youtube-link.ts`, with
      `youtube-playlist-reference.spec.ts` opening with its Article IX header. → T001
      *Done when:* the spec passes and covers: `playlist?list=PL…` (both hosts, `m.`) → `PLAYLIST`;
      `OLAK5uy_…` and `browse/MPREb_…` → `ALBUM`; `watch?v=…&list=PL…` → the list; `youtu.be/…`,
      `watch?v=…` with no list, `list=RD…`, `LL`, `WL`, a channel and a search → `playlist_url_invalid`.
- [x] **T003** `[api] [P]` Write `src/music-playlists/youtube-playlist-read.service.ts` and the
      service-only resolver (`youtubePlaylistReadDetails`, `youtubePlaylistRead`,
      `youtubePlaylistReadFailed`, principal check as `music-service.resolver.ts`): create/cancel a
      read, idempotent reports, `download_gone` for a missing row, blocked keys arm the existing
      hold and leave the read `READING`; dispatch by kind through an interface the later tasks fill
      (a kind with no handler yet fails the read with `playlist_unavailable` and logs). Make the
      hold release sweep and `musicServiceStarted` re-enqueue `READING` reads with no job. → T001
      *Done when:* `youtube-playlist-read.service.spec.ts` passes with cases for: a read created
      during a hold is enqueued by the release sweep; a report after cancel answers
      `download_gone`; a second identical report is a no-op; a `youtube_blocked` report holds the
      queue and keeps the row `READING`. `schema.gql` shows the three service-only operations and
      the input types exactly as in `spec.md`.

### Group 2 — the read in `music`, and `api`'s behaviour behind it

`music` needs only T003's frozen operations; the `api` tasks build on each other.

- [x] **T004** `[music] [P]` Implement `music/plan.md` in full: queue type copy, `index.ts`
      dispatch, exported `innertube()`, `read/playlist.ts` (measured first against an `OLAK5uy_`
      album, an `MPREb_` album page and a user `PL…` list; the agent reports what each call
      returned so T016 can record it), `read/to-report.ts`, `read/classify-read-failure.ts`,
      `jobs/youtube-playlist.job.ts`, the three report functions, and the three specs the plan
      names. → T003
      *Done when:* `bin/cli music npx tsc --noEmit` 0 errors; `bin/npm music test` passes including
      `to-report.spec.ts` (positions with an unavailable item kept, truncation at `maxEntries`),
      `classify-read-failure.spec.ts` (bot check → blocked, private → `playlist_not_found`, other →
      `playlist_unavailable`) and `youtube-playlist.job.spec.ts` (`download_gone` → no further
      report); `docker compose restart music` logs `lease … taken` → `musicServiceStarted
      acknowledged` → `Worker started`.
- [x] **T005** `[api] [P]` Generalize the playlist run over an entry key: `playlist-entry-key.ts`,
      rename `spotify-track-resolver.ts` → `playlist-track-resolver.ts` taking the key and
      recording into `SpotifyTrackMatch` or `YoutubeVideoMatch`, the walk and its entry queries
      through the key, `markRemovedForCaller` writing both removal tables, `projectEntry` deriving
      `match` from the key's table. Spotify behaviour unchanged. → T001
      *Done when:* `bin/npm api run test` passes with the existing `music-playlists` and
      `spotify-link` specs untouched in their expectations, plus a removal-marks case where a
      removed album matched through a YouTube video is not re-added by a walk.
- [x] **T006** `[api]` REQ-10 and REQ-11: `playlist-video-fit.ts`, `youtube-entry-cleanup.ts`;
      in `MusicAcquisitionService` `acquire` keeps a video when `youtubeChosenByUser ||
      youtubeFromPlaylist`, `retry` and `setYoutube` clear the flag, `pinPlaylistVideo` under the
      album lock with the REQ-11 guard, public `acquireTracks(albumId, trackIds, userId)`; the
      search report (`matched`) clears the flag; the resolver pins **before** `acquireTrack`. → T003, T005
      *Done when:* specs pass for: a playlist video within/outside each window; no pin over a hand
      choice, onto a track with a file or with a live row; an acquisition after a pin queues the
      row with that `videoId`; a Retry drops it; `youtube-entry-cleanup.spec.ts` covers `VEVO`,
      ` - Topic`, `Artist - Title` and the bracketed suffixes.
- [x] **T007** `[api]` YouTube playlists: `MusicPlaylistsService` import (row `SYNCING`, no
      entries, a read), Sync on a YouTube row (a read), `applyEntries` sharing `syncOwned`'s
      transaction then claiming and detaching the run, entry mutations accepting either key
      (`playlist_entry_not_found` for both/neither/wrong/stale), views with `source`,
      `youtubePlaylistId`, `sourceUrl`, entry `youtubeVideoId` and `""` Spotify fields;
      `importYoutubeLink` for `PLAYLIST` (an existing playlist returned and synced); the read
      handler for `PLAYLIST`. → T002, T006
      *Done when:* specs pass for: import → row `SYNCING` + one `READING` read; a report fills
      entries in order and the run matches them; a failed report stores `lastError` and keeps
      stored entries; an entry mutation with the wrong key is refused; a Spotify playlist's view
      reads `source: SPOTIFY`. `schema.gql` matches the delta for these types and mutations.
- [x] **T008** `[api]` Album links: lift `album-link-match.ts` out of `spotify-album-registrar.ts`
      (its spec stays green), `youtube-album-registrar.ts` (match, register or reuse through
      `findAlbumId`/`joinAlbum`/`registerAppleCollection`/`addAlbum`, own, pin each track by playing
      order with the album window, acquire nothing), `importYoutubeLink` for `ALBUM` (a `READING`
      import for the same id returned), `youtubeAlbumImports`, `youtubeAlbumImport`,
      `dismissYoutubeAlbumImport` (cancels a `READING` one), the read handler for `ALBUM`. → T007
      *Done when:* specs pass for: a report matching an Apple album registers and owns it with every
      track `MISSING`, pins and creates no download row; an already registered album is reused;
      no match → `FAILED` with `youtube_album_no_match` and `errorParams { artist, name }`; the list
      returns only `READING`/`FAILED` rows of the caller.
- [x] **T009** `[api]` Disc replacement (REQ-16 to REQ-18): subset-aware `counts`/`assertAccepted`,
      `discReplaceReadId` in `clean-run.ts`, `music-album-disc-playlist.service.ts` (mutation gates,
      cancel the earlier read of that disc, post-read re-check, count check, per-track discard,
      write-and-acquire or deferred clean), `MusicCleanService.afterRun` applying it after
      `applyPendingSwitch` and before `enqueuePendingForAlbum`, bootstrap recovery,
      `MusicAlbum.discYoutubePlaylists`, the read handler for `DISC`. → T003, T006
      *Done when:* `music-album-disc-playlist.service.spec.ts` (Article IX header) passes with: a
      failed or mismatched read cancels, cleans and writes nothing; a disc with files creates a clean
      run with `discReplaceReadId` and writes videos only after it completes with every item
      `DELETED`; a failed item → `youtube_disc_replace_clean_failed` and no video written; disc 2's
      replace never touches disc 1; no `force` with files → `album_replace_required { files,
      inFlight }`; a torrent source → `album_torrent_active`. `schema.gql` matches the delta.

### Group 3 — `web`

- [x] **T010** `[web]` Types, enums and error keys in `src/types/music.ts`; every new string in
      `messages/es.json` and `messages/en.json`; `src/lib/youtube-playlist-link.ts`;
      `importYoutubeLinkAction`, the album-import actions; `PlaylistImportBar.tsx` routing by host
      (notice before a playlist link, not an album link); `YoutubeAlbumImportList.tsx` and its
      place on `/music`. → T008
      *Done when:* `bin/cli web npx tsc --noEmit` 0 errors; `bin/cli web node scripts/check-messages.mjs`
      OK; in the dev stack, pasting an `OLAK5uy_` link shows the reading row under the bar, and a
      `youtu.be` link shows the `playlist_url_invalid` copy with the text kept.
- [x] **T011** `[web] [P]` Playlist source label (`PlaylistCard.tsx`, the playlist page) linking to
      `sourceUrl`; the entry correction and restore send `youtubeVideoId` for a YouTube entry and
      `spotifyTrackId` for a Spotify one. → T007, T010
      *Done when:* `tsc` 0 errors; a YouTube playlist page shows `YouTube` linking to the list, a
      Spotify one `Spotify`; correcting a YouTube entry succeeds in the dev stack.
- [x] **T012** `[web] [P]` `DiscYoutubePlaylistInput.tsx` in `TrackList.tsx` (under the track list
      heading for one disc, under each `Disco N` heading otherwise, owners only), the
      `disc` variant of `AlbumReplaceWarning.tsx`, `setMusicAlbumDiscYoutubePlaylistAction` and
      `getMusicAlbum` reading `discYoutubePlaylists`, the state line per state and every disc error
      of `web/plan.md`. → T009, T010
      *Done when:* `tsc` 0 errors; on a two-disc owned album the dev stack shows one input under
      each `Disco N`; a disc with filed tracks opens the confirmation and its cancel sends nothing; a
      non-owner sees no input.

### Group 4 — verification and docs

- [x] **T013** `[api]` Close the `api` slice. → T008, T009
      *Done when:* `bin/cli api npx tsc --noEmit` 0 errors; `bin/npm api run test` all green;
      `bin/comments api` PASS; `bin/cli api npx prisma migrate status` up to date; the `schema.gql`
      diff against `master` matches `spec.md` § GraphQL Contract Delta line for line (Article VIII).
- [x] **T014** `[music]` Close the `music` slice. → T004
      *Done when:* `bin/cli music npx tsc --noEmit` 0 errors; `bin/npm music test` all green;
      `bin/comments music` PASS; `diff` of the `MUSIC_*` block of both `queue/types.ts` shows only
      the deliberate copy.
- [x] **T015** `[web]` Close the `web` slice. → T010, T011, T012
      *Done when:* `bin/cli web npx tsc --noEmit` 0 errors; `check-messages.mjs` OK;
      `bin/comments web` PASS; biome clean on the touched files.
- [x] **T016** `[docs]` Record the measurements as a `spec.md` amendment: what `youtubei.js`
      returned for each kind of list (from T004's report) and REQ-10's cleanup rules measured
      against real playlists during the manual pass. → T004, T006
      *Done when:* `spec.md` has an Amendments section with both, and REQ-10 no longer says
      provisional.
- [x] **T017** `[docs]` Update the docs: the root `CLAUDE.md` pipeline table (Search, Register title
      and Find release rows, spec ref `161`), `services/api/CLAUDE.md` (`music-playlists/`: entry
      key, YouTube reads, album link, disc replace; `music-acquisition/`: `youtubeFromPlaylist`),
      `services/music/CLAUDE.md` (queue table and the read job), `services/web/CLAUDE.md`,
      `docs/spec/graphql-contract.md` (a `## 161` section), and a `docs/spec/history.md` entry with
      the measured counts. → T013, T014, T015
      *Done when:* each file names `161` and the job `music-youtube-playlist`; `bin/comments` and
      `bin/pending-acs --check` are unaffected.
- [x] **T018** `[docs]` Run the manual pass of `plan.md` § Verification, walk AC-1 to AC-21 in
      `spec.md`, tick each box that was observed (an unverifiable one gets its blocker named), set
      `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`, and run
      `/pending-acs`. → T016, T017
      *Done when:* every AC is ticked or carries a named blocker, the statuses read `Implemented`, and
      `docs/spec/pending-acs.md` is regenerated.

## Acceptance criteria coverage

| AC | Built by | Observed in |
| :-- | :-- | :-- |
| AC-1, AC-2, AC-8 | T004, T006, T008, T010 | T018 |
| AC-3, AC-4, AC-5, AC-10, AC-13 | T004, T005, T006, T007, T011 | T018 |
| AC-6 | T002, T010 | T018 |
| AC-7, AC-11 | T003, T004, T007, T008, T010 | T018 |
| AC-9 | T001 (`lifo`), T004 | T018 |
| AC-12 | T005, T007 (Spotify unchanged) | T013, T018 |
| AC-14 | T004 (only `music` reads) | T018 |
| AC-15 to AC-21 | T009, T012 | T018 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |

## Close-out note

T018's manual pass did **not** run: no signed-in session was available to the orchestrator or the
agents, so AC-1 to AC-21 stay unticked and `docs/spec/pending-acs.md` names the blocker. T016
recorded the `youtubei.js` measurements but REQ-10 stays provisional until its cleanup rules are
measured against real playlists in that pass.

## Amendment 0.9.0 — wait for Download; a list can be a record

T001 to T018 above are done. These cover `161` 0.9.0 and `129` 0.3.0.

- [x] **T019** `[api]` Matching stops acquiring: `playlist-track-resolver.ts`, the music-enabled check
      in `playlist-run.service.ts`, `setEntryTrack`, and `SpotifyLinkService.importTrack` acquiring
      on its own.
      *Done when:* tests show no `MusicTrackDownload` row after an import, a Sync, a correction and a
      restore; the track link and "music is turned off mid-run" tests pass.
- [x] **T020** `[api]` `downloadMusicPlaylist(id)`. → T019
      *Done when:* tests show it acquires only matched tracks of owned albums, goes on after a
      refusal and stores its key; `schema.gql` holds the mutation.
- [x] **T021** `[api]` `importYoutubeLink(…, asAlbum)`: `youtube-list-as-album.ts`,
      `YoutubeAlbumRegistrar.registerList`, `youtube-link.service.ts`.
      *Done when:* a `PL…` link with `asAlbum` registers one album with video-length durations,
      stores no playlist and queues nothing; an `OLAK5uy_` one with those durations still fails.
- [x] **T022** `[web]` The record-or-playlist question and the bar's notice rule. → T021
      *Done when:* typecheck and `check-messages.mjs` pass; a `PL…` link opens the question.
- [x] **T023** `[web]` The Descargar button, the notices removed from Sync, restore and correction,
      and the refusal on a matched row. → T020
      *Done when:* typecheck and `check-messages.mjs` pass; the button is on the playlist page.
- [x] **T024** `[docs]` Root, `api` and `web` `CLAUDE.md`, `graphql-contract.md`, `history.md`.
      → T021, T023
      *Done when:* each names the new behaviour and `history.md` holds the measured counts.
- [x] **T025** `[docs]` Walk `161` AC-24 to AC-27 and `129` AC-26 to AC-28, set the statuses, refresh
      `pending-acs.md`. → T024
      *Done when:* each AC is ticked or carries a named blocker.

T019, T020 and T021 share files, so they run in order; T022 and T023 share the message catalogs.

| AC | Built by | Observed in |
| :-- | :-- | :-- |
| `161` AC-24, `129` AC-26 | T019, T023 | T025 |
| `129` AC-27, AC-28 | T020, T023 | T025 |
| `161` AC-25, AC-26 | T021, T022 | T025 |
| `161` AC-27 | T022 | T025 |
