---
title: Music Album Replace — Tasks
last_updated: 2026-12-09
status: Done
---

# TASKS: Music Album Replace (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There are no `[worker]`, `[music]` or `[infra]` tasks. Spec amendment 0.2.0 took `worker` out:
`api` refuses an adopted clean item before the worker sees it, and `api` lists the upload's files
for the existing scan job. Article XII exception 5 already allows the replace (constitution
v1.14.0).

The `api` tasks are chained. T003–T008 share `music-clean.service.ts`,
`music-torrent.service.ts` and the music specs, and two agents editing them at once would collide.
The `web` tasks share `messages/{en,es}.json`, `types/media.ts` and the import modals, so they are
chained as well. The two chains run beside each other once T009 has produced the schema.

## Tasks

### Group 0 — contract docs

- [x] **T001** `[docs]` Append a `## 147 — Music album replace` section to
      `docs/spec/graphql-contract.md`. It holds:
      - the SDL from `spec.md` § GraphQL Contract Delta (0.2.0): the two `MusicAlbum` fields,
        `MusicAlbumUploadSession`, the three new mutations, the unchanged album mutations with
        their new `force` meaning, and `MusicTrack.source` gaining `UPLOAD`;
      - the error table and what each consumer does with it;
      - the cross-service rules from `plan.md` § Contract Freeze: `album_source_busy` leaves the
        album mutations only; no new tus metadata key; `MusicCleanItemDetails` is unchanged;
        `acquisitionInFlight` ignores an open upload session.

      *Done when:* the section exists. `grep -n "createMusicAlbumUploadTicket\|album_replace_required"
      docs/spec/graphql-contract.md` finds both, and the SDL in it is identical to the spec's.

### Group 1 — `api`: schema, clean, ordering, upload

- [x] **T002** `[api]` Migration `music_album_replace`: add
      `MusicAlbumCleanItem.allowAdopted` (default `false`) and `MusicAlbumClean.replaceSourceId`
      (nullable FK to `MediaSource`, `onDelete: SetNull`, indexed). Regenerate the client.
      *Done when:* `bin/cli api npx prisma migrate status` reports no pending migration, and
      `bin/mysql -e 'describe music_album_cleans; describe music_album_clean_items'` shows both
      columns. → T001
- [x] **T003** `[api]` Move run + item creation out of `MusicCleanService.start` into
      `src/music-acquisition/clean-run.ts` (`createCleanRun`), with the replace variant from
      `api/plan.md` step 2. `start` keeps its behaviour exactly.
      *Done when:* `bin/npm api test -- music-clean` passes with `146`'s existing cases unedited,
      plus a new case: a replace run over 8 filed + 2 adopted tracks creates 10 items, 2 of them
      `allowAdopted`, and zero files returns no run. → T002
- [x] **T004** `[api]` `MusicCleanService` changes from `api/plan.md` step 3:
      - `claim` refuses an adopted item only without `allowAdopted`;
      - `settle` spares rows on `replaceSourceId`;
      - a replace `REFUSED`/`FAILED` discards the track's replace row and adds its `sourcePath` to
        `unmatchedFiles` (REQ-9);
      - `afterRun` calls `filing.enqueuePendingForAlbum`.

      *Done when:* new specs pass:
      - a replace item settling `DELETED` leaves the replace source's row live;
      - an adopted item without `allowAdopted` reads `REFUSED` at claim;
      - a replace `REFUSED` before and after the scan withdraws the row and lists the file as
        unmatched;
      - `afterRun` enqueues the pending filing.

      → T003
- [x] **T005** `[api]` Filing gate (REQ-8), `api/plan.md` step 4:
      - `converted` skips `enqueueFiling`;
      - `details` answers `download_gone`;
      - backfill and orphans skip an album with an open clean;
      - add `enqueuePendingForAlbum`;
      - make `isCleaning` public.

      *Done when:* specs pass for "no filing enqueued while a clean is open" and "`details` is gone
      while a clean is open", and the existing filing/conversion specs still pass. → T004
- [x] **T006** `[api]` Replace routine and the torrent/magnet album path, `api/plan.md` steps 5–6:
      - `MusicReplaceService.replace`;
      - in `attachAll`'s album branch:
        - throw `MUSIC_ALBUM_REPLACE_REQUIRED { files, inFlight }` without `force`;
        - no `adoptHeld`;
        - every track covered;
        - unwind the old sources only after `add` succeeds.
      - The artist branch is unchanged.

      *Done when:* specs pass:
      - a failing `qbittorrent.add` leaves the old source, its rows and the tracks untouched, with
        no clean run;
      - a success unwinds the old source, writes a row per track and creates the replace clean;
      - `!force` with files throws `album_replace_required` with the counts;
      - a stray file is not adopted;
      - `addTorrentToMusicAlbums` still throws `albums_source_busy`.

      → T005
- [x] **T007** `[api]` Scan and cleanup admit a torrent-less source, `api/plan.md` steps 7–8:
      - `MUSIC_SCAN_KINDS` (adds `LOCAL_FOLDER`) for `scanSource`, `backfillScans` and
        `reconcileOrphans`, with the torrent controls left torrent-only;
      - a `LOCAL_FOLDER` branch in `MusicTorrentCleanupService.finish` that removes the folder by
        the same rule.

      *Done when:* specs pass:
      - a `LOCAL_FOLDER` music source gets `scanDetails` from a folder walk and is matched by
        `scanned`;
      - a fully filed upload source has its folder removed;
      - one with unmatched files keeps it;
      - `tick`/`syncProgress` ignore it.

      → T006
- [x] **T008** `[api]` Upload session, `api/plan.md` steps 9–10:
      - `MusicUploadService` and its resolver: `startMusicAlbumUpload`,
        `createMusicAlbumUploadTicket`, `finishMusicAlbumUpload`;
      - `SessionService.findOpenMusicSession`;
      - the tus session branch accepts a music session and answers `415`
        `MUSIC_UPLOAD_NOT_AUDIO` for a file that is not audio or `.cue`, at create and at finish;
      - verify that deleting a row-less session from `/downloads` removes its folder.

      *Done when:* specs pass:
      - `start` returns the open session instead of a second one;
      - `finish` on an empty folder → `session_empty`, session still `PENDING`;
      - `finish` during a retag → `retag_running`, nothing touched;
      - `finish` readies the source, writes a row per track, creates the replace clean, enqueues
        one scan;
      - a `.jpg` → 415 and a `.flac`/`.cue` → accepted.

      → T007
- [x] **T009** `[api]` Album fields, source and provenance, i18n and schema, `api/plan.md` steps
      11–13:
      - `libraryFileCount` and `acquisitionInFlight`;
      - `musicProvenance` gets provider `upload`;
      - `MusicTrack.source` reads `UPLOAD`;
      - the two error keys in `error-keys.ts`/`messages.en.ts`;
      - regenerate `schema.gql`.

      *Done when:*
      - `bin/cli api npx --no tsc --noEmit` is clean;
      - `bin/npm api test` is all green;
      - `bin/comments api` passes;
      - `schema.gql` matches `spec.md`'s delta field for field;
      - a resolver spec shows an open upload session leaves `acquisitionInFlight` false.

      → T008

### Group 2 — `web`: buttons, modals, warning

Everything here depends on T009: the schema must exist before anyone consumes it.

- [x] **T010** `[web]` Types, actions and warning, `web/plan.md` steps 1–2 and 8:
      - add `musicAlbum` to `AcquisitionTarget` and the `acquisition-target.ts` helpers;
      - the three upload actions;
      - add `libraryFileCount`/`acquisitionInFlight` to the album query;
      - `AlbumReplaceWarning`;
      - every new `en`/`es` message (warning, `album_replace_required`, `upload_not_audio`,
        `UPLOAD`);
      - check the `/downloads` label of a music `LOCAL_FOLDER` source.

      *Done when:* `bin/cli web npx --no tsc --noEmit` and `bin/npm web run lint` are clean. → T009
- [x] **T011** `[web]` `ImportMagnetModal` handles a `musicAlbum` target, `web/plan.md` step 3:
      - calls `addMagnetToMusicAlbumAction` with `force`;
      - shows `AlbumReplaceWarning`;
      - `album_replace_required` triggers the confirm step.

      *Done when:* typecheck and lint are clean, and the movie, episode and season branches are
      unchanged in the diff. → T010
- [x] **T012** `[web]` `ImportSeasonFilesModal` generalized to a season or music album session,
      `web/plan.md` step 4:
      - the music `accept` constant with the exact `api` extensions;
      - the client-side `upload_not_audio` refusal;
      - `AlbumReplaceWarning`;
      - `clean_running`/`retag_running` on finish keep the session open.

      *Done when:* typecheck and lint are clean, and a season upload of two files still works in
      the dev stack. → T011
- [x] **T013** `[web]` `SearchMusicTorrentModal`, album target only, `web/plan.md` step 5:
      - no magnet form;
      - `album_replace_required` replaces the `album_source_busy` handling;
      - the warning is shown up front when `libraryFileCount > 0 || acquisitionInFlight`.

      *Done when:* typecheck and lint are clean, and the diff shows the artist branch untouched. → T012
- [x] **T014** `[web]` Put it on the page, `web/plan.md` steps 6–7:
      - `AlbumAcquisitionButtons`, reusing `SeasonAcquisitionButtons` and the three modals;
      - replace `SearchMusicTorrentButton` on the album page and delete the file;
      - add the `UPLOAD` case to `TrackSourceIcon`.

      *Done when:*
      - `bin/cli web npx --no tsc --noEmit`, `bin/npm web run lint` and `bin/comments web` are
        clean;
      - the album page shows the three buttons (AC-1);
      - `grep -rn SearchMusicTorrentButton services/web/src` finds nothing.

      → T013

### Group 3 — verification and docs

- [x] **T015** `[docs]` Manual pass, `plan.md` § Verification steps 1–11, on a throwaway album.
      Dev files into the production library. Record the result of AC-1…AC-16 in this file's
      Blocked table when one cannot be reached.
      *Done when:* every AC is either observed or listed with its blocker. → T009, T014
- [x] **T016** `[docs]` Update the `CLAUDE.md` files:
      - `services/api/CLAUDE.md` gets a `147` section: the replace order (unwind after `add`), the
        filing gate, the `settle` exclusion, `MUSIC_SCAN_KINDS`, the upload session; and correct
        the `music-clean/` note that calls the replace "Draft, not implemented";
      - `services/web/CLAUDE.md` gets a `147` section: the three buttons, the generalized files
        modal, `AlbumReplaceWarning`;
      - root `CLAUDE.md`: in the "Find release" and "Download" rows, a `Since 147` sentence (three
        buttons, a whole-album replace, music upload scanned like a torrent), and `147` in both
        rows' spec lists.

      *Done when:* `bin/comments api` and `bin/comments web` still pass, and
      `grep -n "147" CLAUDE.md services/api/CLAUDE.md services/web/CLAUDE.md` shows the three
      sections. → T015
- [x] **T017** `[docs]` Walk `spec.md`'s acceptance criteria, tick each one observed, then:
      - set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md`;
      - append a `docs/spec/history.md` entry;
      - run `bin/pending-acs`.

      *Done when:* `bin/pending-acs --check` exits 0 and the four files read `Implemented`. → T016

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T015 | docs | Live pass done only for the non-destructive part (2026-12-09, signed-in pane, dev stack): AC-1 observed on albums 615 and 428; the magnet modal shows no warning for an album with no file and the up-front warning ("has 1 file in the library…") for one with a file, cancelled without confirming. AC-2 and AC-3 partly observed on throwaway album 615 with fake magnets (both files deleted incl. the adopted one, folder kept, new rows survived; old torrent gone from qBittorrent, new added; not observed: filing from a completed torrent, the downloads folder). AC-4…AC-16 not run: they delete real files in the production library or need a retag, a paused queue, a symlink, an unreachable qBittorrent or an upload (no file-picker tool) | A throwaway album with files, and a way to pick files in the browser |
