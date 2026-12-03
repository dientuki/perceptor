---
title: Music torrents from the artist page, shared across albums — Tasks
last_updated: 2026-12-02
status: In Progress
---

# TASKS: Music torrents from the artist page, shared across albums (`tasks.md`)

Derived from `spec.md` (0.1.1, with § Amendments), `plan.md`, `api/plan.md` and `web/plan.md`.
`worker` and `music` have no task: the scan job and its payload are unchanged (`plan.md` § Contract
Freeze).

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

## Tasks

### Group 1 — contract

- [x] **T001** `[docs]` Copy `spec.md` § GraphQL Contract Delta into `docs/spec/graphql-contract.md`:
      - `MusicTorrentFile.albumId`/`albumTitle`;
      - `Download.sharedWithAlbums`;
      - `searchMusicArtistTorrents`, `addTorrentToMusicAlbums`, `addMagnetToMusicAlbums`;
      - the error table, including `albums_required` and `albums_source_busy` with `{albums}`;
      - the new join behaviour of `addTorrentToMusicAlbum`/`addMagnetToMusicAlbum`;
      - the `null` `Download.infoHash` of a retired music torrent.

      *Done when:* `grep -c "searchMusicArtistTorrents\|addTorrentToMusicAlbums\|addMagnetToMusicAlbums\|sharedWithAlbums\|albums_source_busy" docs/spec/graphql-contract.md`
      counts each name at least once, and the section names spec `132`.

### Group 2 — `api`: schema and pure helpers

- [x] **T002** `[api]` Schema and migration `music_torrent_shared` (`api/plan.md` step 1,
      `plan.md` § Migrations items 1–3):
      - the `MusicTorrent` model and `MediaSource.musicTorrentId` (`ON DELETE SET NULL`, indexed);
      - the SQL backfill: one row per `131` music torrent source, lowercased hash, then the
        sources' `infoHash` set to `NULL`;
      - the `musicTorrent` delegate in `music-prisma.fake.ts`;
      - `bin/npm api run prisma:generate`, then restart `api`.

      Leave `media_sources.awaitingFileSelection` in place: T005 drops it in a second migration, so
      `tsc` stays green between the two tasks. Until T005 lands, a live `131` torrent on the dev
      database loses its hash reads; nothing else is affected.

      Before migrating, record in the task report one `131` torrent source (id, album, status,
      progress) and the count of `131` torrent sources: T020 step 1 (AC-12) compares against them.

      *Done when:* `bin/cli api npx prisma migrate status` reports up to date; on the dev database
      the first count query in `plan.md` § Migrations returns 0 and the second equals the number of
      `131` torrent sources noted before migrating; `bin/cli api npx --no -- tsc --noEmit` reports
      0 errors. → T001
- [x] **T003** `[api] [P]` Pure `src/music-acquisition/torrent-assign.ts` (REQ-6, `api/plan.md`
      step 2) with `torrent-assign.spec.ts` holding NFR-6's table: year-prefixed folders,
      `CD1`/`CD2`, a deluxe edition beside the original, a live album containing a studio title, a
      folder naming nothing, a flat torrent, a single album taking every file, and a tie going to
      `null`.

      *Done when:* `bin/npm api test -- torrent-assign` is green, and the spec fails when the
      deepest-folder rule is inverted (checked once by hand, then reverted). → T001
- [x] **T004** `[api] [P]` `music-ranking.ts` accepts `album: null` (artist-only candidate, `pack`
      on the artist alone), and `torrent-files.ts` gains `preselectShared` (Amendment 0.1.1:
      earlier selection plus the audio and `.cue` files of unscanned sharing albums, never
      unassigned files). Covered by `music-ranking.spec.ts` and `torrent-files.spec.ts` (`api/plan.md`
      steps 3 and 7's helper).

      *Done when:* `bin/npm api test -- music-ranking torrent-files` is green, including a
      discography being a candidate, the single-album rule being unchanged, and `preselectShared`
      leaving an unticked album's folder unselected. → T001

### Group 3 — `api`: move `131` onto `MusicTorrent` (NFR-1 gate)

No new operation in this group. At its end, every `131` behaviour holds on the new rows.

- [x] **T005** `[api]` Move the torrent lifecycle onto `MusicTorrent` (`api/plan.md` step 4, first
      half):
      - `attach` creates the torrent row before `qbittorrent.add` and links the source;
      - `tick`, `checkMetadata` and the metadata timeout are per torrent (clock on
        `MusicTorrent.createdAt`);
      - `syncProgress` reads the live torrent once and writes every started source;
      - `completed` becomes `completedTorrent(torrentId)`;
      - `downloads.service.ts`'s `torrentCompleted` looks up `MusicTorrent` by hash first;
      - `awaitingFileSelection` is read from the torrent, and a second migration drops
        `media_sources.awaitingFileSelection`.

      *Done when:* `bin/cli api npx --no -- tsc --noEmit` reports 0 errors, `bin/npm api test` is
      green with only `131` fixtures adapted, `downloads.service.spec.ts` has a case where a music
      hash reaches `completedTorrent` and an unknown hash is still ignored, and
      `bin/cli api npx prisma migrate status` is up to date. → T002
- [x] **T006** `[api]` Move the rest onto `MusicTorrent` (`api/plan.md` step 4, second half):
      Stop/Play/Delete in `music-acquisition.service.ts` (`unwind`, `torrentOf`, `stopTorrent`,
      `startTorrent`), `music-torrent-cleanup.service.ts`, `music-download.projection.ts`
      (`Download.infoHash` from the torrent, `null` once retired), and the edition switch and
      last-owner removal through `unwind`.

      *Done when:* `bin/npm api test` is green with every `131` suite passing, and
      `music-download.projection.spec.ts` has a case where a retired torrent's row reads
      `infoHash: null`. → T005
- [x] **T007** `[api] [P]` `AttachSourceService` refuses a video add (film, episode, season) of a
      hash held by a live `MusicTorrent` with `already_attached` naming the album title, and the
      music mutations refuse a video-held hash (AC-9, the silent collision in `plan.md` § Risks).

      *Done when:* `attach-source.service.spec.ts` has a case where a film add of a music-held hash
      is refused and no `qbittorrent.add` is called, and `bin/npm api test -- attach-source` is
      green. → T002

### Group 4 — `api`: the new surface

- [x] **T008** `[api]` Join and several albums (REQ-2, REQ-3, REQ-4; `api/plan.md` steps 5 and 6):
      - `addToAlbums(albumIds, input, userId)`, with `attach` becoming `addToAlbums([albumId])` and
        the singular mutations keeping their singular busy key;
      - validation (`albums_required` for empty or duplicated ids, `not_available` for an unowned
        one);
      - the busy refusal `albums_source_busy` naming titles in `albumIds` order, and `force`
        unwinding only the busy albums;
      - joining a live torrent with no `add`, retiring a row qBittorrent lost and re-adding;
      - a concurrent create (`P2002`) re-reading and joining;
      - a failed `add` rolling back only an unjoined torrent row;
      - the i18n keys `MUSIC_ALBUMS_REQUIRED`, `MUSIC_ALBUMS_SOURCE_BUSY` in `error-keys.ts` and
        `messages.en.ts`.

      *Done when:* `music-torrent.service.spec.ts` covers each bullet above and
      `bin/npm api test -- music-torrent` is green. → T006, T007
- [x] **T009** `[api]` Shared picker (REQ-5, Amendment 0.1.1; `api/plan.md` step 7):
      - `files(sourceId)` lists the torrent once, assigns every file through `torrent-assign.ts`
        and fills `MusicTorrentFile.albumId`/`albumTitle` (entity field added);
      - `preselect` for one source, `preselectShared` for more;
      - a completed file missing on disk reads `selected: false`, and `setFiles` drops it from the
        wanted set before resuming;
      - `setFiles` validates per unscanned sharing source, moves every `PENDING` source to `QUEUED`
        (or `PAUSED` when held) and clears `awaitingFileSelection`.

      *Done when:* `music-torrent.service.spec.ts` covers the consumed-file deselection and the
      per-source `torrent_no_audio_selected` refusal; `bin/npm api test` is green; `git diff
      services/api/src/schema.gql` shows the two `MusicTorrentFile` fields. → T003, T004, T008
- [x] **T010** `[api]` Per-album scan and second completion (REQ-6, REQ-7, NFR-4; `api/plan.md`
      steps 8 and 9):
      - `scanDetails.files` narrowed to this album's assigned files plus the unassigned ones;
      - `scanned` drops a match on an unassigned file that another sharing album's tracks would
        also match (AC-10);
      - a `SCANNED` source is never re-enqueued;
      - `completedTorrent` readies only unscanned sharing sources;
      - `syncProgress` calls `completedTorrent` when a torrent reads progress 1 while a sharing
        source is still `QUEUED`/`DOWNLOADING`.

      *Done when:* `music-torrent-scan.spec.ts` covers each bullet and `bin/npm api test` is green.
      → T009
- [x] **T011** `[api]` Shared controls and cleanup (REQ-9, REQ-10; `api/plan.md` steps 10 and 11):
      - Stop/Play act on the torrent once and write every sharing source, locking albums in
        ascending id;
      - a non-last Delete keeps the torrent and folder, withdraws only its own scan and
        conversions, and deletes only `.convert.part` scratch;
      - the last Delete removes the torrent with its files, the folder and the `MusicTorrent` row;
      - `finishIfDone` acts only when every sharing source is settled, retires the row and keeps
        the folder while any unmatched or `ERROR` input remains.

      *Done when:* `music-torrent-controls.spec.ts` holds NFR-6's three fault-injection cases (with
      the "other sources remain" check broken, the first Delete is seen to remove the torrent) plus
      Stop/Play reaching both albums, and `bin/npm api test` is green. → T008
- [x] **T012** `[api]` Projection (REQ-8; `api/plan.md` step 12): `Download.sharedWithAlbums`
      ordered by title, the unmatched-file union, and progress and speed from the torrent's one
      live reading on every sharing row.

      *Done when:* `music-download.projection.spec.ts` covers `sharedWithAlbums` and the union,
      `bin/npm api test` is green, and `git diff services/api/src/schema.gql` shows
      `Download.sharedWithAlbums`. → T010, T011
- [x] **T013** `[api]` Artist search and the plural mutations (REQ-1, REQ-2, REQ-12; `api/plan.md`
      step 13): `searchMusicArtistTorrents` (follows check, query defaulting to the artist's name,
      `rankMusicResults` with `album: null`), `addTorrentToMusicAlbums` and `addMagnetToMusicAlbums`
      returning `Download`s in `albumIds` order, all three refused while `music_enabled` is off.

      *Done when:* `bin/cli api npx --no -- tsc --noEmit` reports 0 errors, `bin/npm api test` is
      green, and `git diff services/api/src/schema.gql` shows exactly the spec's delta and nothing
      else. → T004, T008, T009, T012
- [x] **T014** `[api]` Fallback and docs (REQ-11; `api/plan.md` steps 14 and 15): a fallback pick
      whose hash backs a live `MusicTorrent` goes to YouTube with a log line; on a shared torrent's
      metadata, only the auto-added sources are unwound and fall back. Update the
      `music-acquisition/` torrent bullet in `services/api/CLAUDE.md`.

      *Done when:* `music-fallback.service.spec.ts` covers both cases, and the full `api/plan.md`
      § Done when block passes (`tsc`, `test`, `lint`, `comments`, `migrate status`, schema
      diff). → T011, T013

### Group 5 — `web`

Everything here consumes the contract `api` produces in Group 4.

- [x] **T015** `[web]` Types, actions and messages (`web/plan.md` steps 1 and 7):
      - `Download.sharedWithAlbums`, `MusicTorrentFile.albumId`/`albumTitle`;
      - `searchMusicArtistTorrentsAction`, `addTorrentToMusicAlbumsAction`,
        `addMagnetToMusicAlbumsAction`, `getArtistAlbumChecklistAction` (owned, not `COMPLETED`,
        track count from `tracks`, the busy hint);
      - every new key in `messages/en.json` and `messages/es.json`, the two error keys with the
        spec's Spanish copy verbatim.

      *Done when:* `bin/cli web npx --no -- tsc --noEmit` reports 0 errors and both message
      catalogs hold the same new keys. → T013
- [x] **T016** `[web] [P]` Artist page button, the modal's artist mode and `MusicAlbumChecklist`
      (`web/plan.md` steps 2–4), with `albums_source_busy` going through `ReplaceMusicSourceModal`
      and every other error inline as `web/plan.md`'s table says.

      *Done when:* on a followed artist's page in the built-in browser, "Buscar torrent" opens the
      modal prefilled with the artist's name; picking a result shows the checklist sorted by year
      with "N temas" and the busy chip, Add disabled until one album is ticked; on an unfollowed
      artist the button is absent. → T015

      *Observed 2026-12-03 (built-in browser, Daft Punk / LukHash):* the modal opens prefilled
      "Daft Punk"; the magnet path opens the checklist sorted by year with "N tracks", the
      `COMPLETED` album absent, Add disabled with none ticked and enabled with one; the button is
      absent on the unfollowed artist. The busy chip was not seen (no album was busy) and the
      indexer returned no row (no music indexer): both move to T020 step 2.
- [x] **T017** `[web] [P]` Picker grouped by album (`web/plan.md` step 5): `buildMusicTorrentTree`
      top level by `albumId`, ordered by title with "Sin asignar" last, no header with one group.

      *Done when:* `bin/cli web npx --no -- tsc --noEmit` reports 0 errors, and a shared torrent's
      picker in the browser shows one group per album plus "Sin asignar" (or, with no shared
      torrent yet, a single-album picker shows no group header). → T015

      *Observed:* `tsc` 0 errors, `bin/comments web` PASS. The dev database holds no music torrent,
      so no picker could be opened: the visual check moves to T020 step 2 (AC-3).
- [x] **T018** `[web] [P]` `DownloadRow` (`web/plan.md` step 6): music torrent detected by `kind`,
      "Compartido con: …" under the release title, and a confirmation on Stop/Play of a shared row.
      Update `services/web/CLAUDE.md`'s music torrent bullet (`web/plan.md` step 8).

      *Done when:* `bin/cli web npx --no -- tsc --noEmit` reports 0 errors, `bin/npm web run lint`
      has no new finding and `bin/comments web` passes; in `/downloads`, a `131` torrent row whose
      torrent is retired still shows its unmatched files. → T015

      *Observed:* `tsc` 0 errors; lint 133 errors / 71 warnings, the pre-existing count, none in a
      touched file; `bin/comments web` PASS. No music torrent on the dev database, so the
      `/downloads` row moves to T020 steps 1 and 5 (AC-7, AC-12).

### Group 6 — verification and docs

- [x] **T019** `[docs]` Update the root `CLAUDE.md` pipeline table: the "Find release" row (artist
      search, discographies as candidates), the "Download" row (one torrent shared across albums,
      join, shared controls) and the "Detect completion, enqueue" row (per-album scan, second
      completion). Append a `132` entry to `docs/spec/history.md` with the re-measured counts.

      *Done when:* each of the three rows names `132`, and `docs/spec/history.md`'s newest entry is
      `132`. → T014, T016, T017, T018
- [ ] **T020** `[docs]` Live pass: walk `plan.md` § Verification on the dev stack, steps 1–8, with a
      public music tracker in Prowlarr (the same blocker as `131` T018). Record each AC's
      observation, and record any spec deviation as an Amendment.

      *Done when:* every AC from AC-1 to AC-13 has an observed outcome written down (pass, fail or
      blocked with the reason). → T019
- [ ] **T021** `[docs]` Close the feature:
      - tick the ACs T020 observed passing;
      - set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md`, and
        `status: Done` here;
      - run `/pending-acs` so `docs/spec/pending-acs.md` carries `132`'s unticked criteria with
        their blockers.

      *Done when:* `bin/pending-acs --check` exits 0. → T020

## Acceptance criteria coverage

| AC | Built by | Observed in |
| :-- | :-- | :-- |
| AC-1 | T004, T013, T016 | T020 step 2 |
| AC-2 | T008, T012, T013, T016, T018 | T020 step 2 |
| AC-3 | T003, T009, T017 | T020 step 2 |
| AC-4 | T003, T010 | T020 step 3 |
| AC-5 | T008, T009 | T020 step 4 |
| AC-6 | T011 | T020 step 5 |
| AC-7 | T011, T018 | T020 step 5 |
| AC-8 | T008, T013, T016 | T020 step 6 |
| AC-9 | T007 | T020 step 6 |
| AC-10 | T010, T012 | T020 step 6 |
| AC-11 | T008, T011 | T020 step 7 |
| AC-12 | T002, T005, T006 | T020 step 1 |
| AC-13 | T014 | T020 step 8 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T020 | docs | Prowlarr has no music indexer, so no music search returns rows and no music torrent can be added; the dev database also holds no `131` torrent to compare against for AC-12 | An admin adds a public music tracker in Prowlarr (same blocker as `131` T018); for AC-12, a `131` torrent created on a pre-`132` database |
| T021 | docs | Depends on T020: no AC can be ticked before it is observed | T020 |
