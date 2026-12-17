---
title: Upload files for one disc of a music album — Tasks
last_updated: 2026-12-17
status: In Progress      # Draft | In Progress | Done
---

# TASKS: Upload files for one disc of a music album (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, the constitution amendment, the manual pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`worker` and `music` are not touched (spec NFR-3, `plan.md` § Approach); a task that finds it needs
either stops and reports. Outside the dev stack, `api`'s typecheck and tests run from a throwaway
`node:24-alpine` container as uid 1000 with `services/api` bind-mounted. Every new or extended test
is fault-injected: the report names the rule removed and the case that then failed.

## Tasks

### Group 0 — constitution

- [x] **T001** `[docs]` Through `/constitution`, PATCH-amend Article XII exception 5's **Check** so
      its list of entry points that create clean items names `startMusicDiscUpload` (closed by
      `finishMusicAlbumUpload`), `161`'s `setMusicAlbumDiscYoutubePlaylist` and `170`'s
      `startMusicTrackUpload`/`setMusicTrackYoutube` (spec Amendment 0.2.0 item 4).
      *Done when:* `docs/constitution.md` carries the new PATCH version and the Check names all four
      entry points; the exception's text is otherwise unchanged.

### Group 1 — `api`: schema, gates, session, replace, scan

- [x] **T002** `[api]` Add the migration `<ts>_media_source_music_disc_number`
      (`MediaSource.musicDiscNumber Int?`), the error key `MUSIC_DISC_UPLOAD_OPEN` =
      `error.music.disc_upload_open` with its `{disc}` English message, and the GraphQL types:
      `MusicAlbumUploadSession.discNumber`, `MusicAlbumDiscCounts`, `Download.discNumber`
      (`api/plan.md` steps 1–2).
      *Done when:* `bin/cli api npx prisma migrate status` reports nothing pending and
      `tsc --noEmit` passes.
- [x] **T003** `[api] [P]` Make the clean gate disc-aware: `hasOpenClean(client, albumId,
      discNumber?)` in `clean-run.ts` with spec REQ-16's derived "touches" rule (item on the disc,
      `removeAfter`, `switchAfter`, album-scoped `replaceSource`), threaded through
      `isCleaning`/`assertNotCleaning` as an optional argument (`api/plan.md` step 3) → T002.
      *Done when:* new `clean-run.spec.ts` cases pass (other-disc item → false; this-disc item,
      `removeAfter`, `switchAfter`, album-scoped replace → true; no disc → unchanged) and each fails
      when its arm of the rule is removed.
- [x] **T004** `[api] [P]` Make the source gates disc-aware in `music-acquisition.service.ts`:
      `activeSource` ignores disc sources, `assertNoOpenAlbumUpload` ignores open disc sessions, new
      `assertDiscFree(client, albumId, discNumber)` refuses `disc_upload_open {disc}` on an open disc
      session or a disc source with an active row (`api/plan.md` step 4) → T002.
      *Done when:* `music-acquisition.service.spec.ts` cases pass: a disc 2 source active leaves
      `assertNoActiveTorrent` quiet and `assertDiscFree(…, 2)` refusing, `assertDiscFree(…, 1)`
      quiet; each fails with its filter removed.
- [x] **T005** `[api] [P]` In `MusicTorrentService.scanned`, pass `discCount: 1` for a source with
      `musicDiscNumber` set (`api/plan.md` step 8) → T002.
      *Done when:* a `music-upload-scan.spec.ts` case with untagged `01..12` files on a disc 2 upload
      of a two-disc album matches all 12 disc 2 tracks and none of disc 1, and fails with the album's
      disc count passed instead.
- [x] **T006** `[api]` Narrow `MusicReplaceService` to a disc: `ReplaceInput.trackIds?`; with it,
      `discardLiveRows` + `stopSuperseded` instead of `unwind(others)`, rows and `createCleanRun` for
      those tracks only; without it, `counts` reports an open disc session as in flight and the
      album-wide unwind removes an open disc session and its folder (`api/plan.md` step 7)
      → T003, T004.
      *Done when:* `music-disc-upload.service.spec.ts` (new, with its Article IX header) shows a
      disc 2 replace leaving disc 1's rows, files, statuses and clean items untouched, and an album
      replace over an open disc session counting and removing it; each case fails with its rule
      removed.
- [x] **T007** `[api]` Add the disc session: `MusicUploadService.start(albumId, discNumber | null,
      force, userId)` with REQ-3/REQ-11/REQ-12's gates, the open-session lookup filtered by
      `musicDiscNumber`, `album_disc_not_found`; `finish` branching on the session's disc and calling
      `replace` with the disc's track ids; resolver `startMusicDiscUpload` (`api/plan.md` steps 5–6)
      → T006.
      *Done when:* `music-disc-upload.service.spec.ts` cases pass: opening twice returns one id; a
      disc session and the album session never return each other; a refused open or close (retag,
      clean touching the disc, torrent active, album session open) cancels and deletes nothing and
      leaves a closed session `PENDING`; `finishMusicAlbumUpload` on a disc session replaces only
      that disc.
- [x] **T008** `[api]` Apply the disc gates at every disc-scoped caller: `MusicAlbumDiscPlaylistService.set`
      and `assertGates`, `MusicTrackUploadService.start`/`close`, `MusicAcquisitionService.setYoutube`
      and `acquireTrack` (by the track's disc), and `acquire` with `trackIds === null` skipping tracks
      of a busy disc (`api/plan.md` step 9) → T003, T004.
      *Done when:* tests pass for: a disc 1 read reported while disc 2's replace clean is `RUNNING`
      is applied (AC-15); with a whole-album clean open it fails `clean_running`; with a disc 2 source
      active, disc 1's `acquireTrack` succeeds, disc 2's answers `disc_upload_open`, and album
      Descargar skips disc 2. Each fails with its gate reverted to the album-wide one.
- [x] **T009** `[api]` Expose `Download.discNumber` in `music-download.projection.ts` and the
      `MusicAlbum.discCounts` field resolver (owners only, `[]` otherwise; per disc ascending:
      `counts(albumId, discTrackIds)` plus the open disc session id) (`api/plan.md` step 10) → T007.
      *Done when:* a projection spec case reads `discNumber: 2` for a disc source and `null` for any
      other, and booting `api` in dev regenerates `src/schema.gql` matching the spec's SDL.
- [x] **T010** `[api]` Full slice check → T005, T008, T009.
      *Done when:* `bin/cli api npx --no -- tsc --noEmit`, `bin/npm api test`,
      `bin/npm api run lint` and `bin/comments api` are green and `src/schema.gql`'s diff contains
      only the spec's additions.

### Group 2 — `web`: consumers

Everything here consumes the contract produced by T009.

- [x] **T011** `[web]` Types, queries, actions and strings: `MusicAlbumDiscCounts` and
      `MusicAlbum.discCounts` in the album query, `Download.discNumber` in `download-fields.ts`,
      `startMusicDiscUploadAction(albumId, discNumber, force)`, the `musicAlbum` target's optional
      `discNumber` and its label, and every `es`/`en` string of the spec including
      `error.music.disc_upload_open` (`web/plan.md` steps 1–2, 7) → T009.
      *Done when:* `tsc --noEmit` passes and `messages/es.json` holds the spec's copy verbatim.
- [ ] **T012** `[web]` Scope `ImportSeasonFilesModal` to a disc: a `musicAlbum` target with
      `discNumber` starts through `startMusicDiscUploadAction`, titles itself
      `Subir archivos al disco {number}` and warns through `AlbumReplaceWarning`'s new `discUpload`
      variant; every refusal inline with the modal open (`web/plan.md` step 3) → T011.
      *Done when:* `tsc --noEmit` passes and, against the dev stack, opening the modal for a disc
      with files shows the disc warning, and accepting it opens a session (`/downloads` lists it
      `PENDING`).
- [ ] **T013** `[web]` Add `DiscUploadButton` and render it in `TrackList` beside
      `DiscYoutubePlaylistInput` for owners of a multi-disc album only; pass `discCounts` and
      `otherOwners` from the album page (`web/plan.md` steps 4–5) → T012.
      *Done when:* a two-disc album shows the button under each `Disco N` and a one-disc album shows
      none (AC-1).
- [ ] **T014** `[web] [P]` Show the disc on `/downloads`: `DownloadRow`'s music label appends
      `Disco {number}` when `discNumber` is set (`web/plan.md` step 6) → T011.
      *Done when:* a disc upload row reads `{artist} — {album} · Disco 2`, any other music row is
      unchanged.
- [x] **T015** `[web]` Full slice check → T013, T014.
      *Done when:* `bin/cli web npx --no -- tsc --noEmit`, `bin/npm web run lint` and
      `bin/comments web` are green.

### Group 3 — verification and docs

- [ ] **T016** `[docs]` Manual pass of `plan.md` § Verification on a two-disc album in the dev
      library (`Music-dev`), recording per AC what was seen: AC-1 to AC-16 → T010, T015.
      *Done when:* every AC has an observed result or a named blocker in the report.
- [x] **T017** `[docs]` Update `CLAUDE.md`s: the root pipeline table's Find release, Download and
      Detect completion rows ("Since `172`, …" plus `172` in their spec lists), and
      `services/api/CLAUDE.md`'s `music-acquisition/` entry (`musicDiscNumber` as the disc-session
      discriminator beside `musicTrackId`, every album-session reader filtering it, the disc-scoped
      `hasOpenClean`/`assertDiscFree` gates); `services/web/CLAUDE.md` only if a convention changed
      → T016.
      *Done when:* each file names `172` where its behaviour changed and no sentence there
      contradicts the spec.
- [ ] **T018** `[docs]` Walk the acceptance criteria in `spec.md`, tick each verified box, append a
      `docs/spec/history.md` entry (typecheck/test counts, the migration, the contract diff), set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md`, `web/plan.md` and `status: Done`
      here → T001, T016, T017.
      *Done when:* those statuses read as stated and every unticked AC names its blocker for
      `/pending-acs`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T012–T014 (UI part of *Done when*) | web | Code written, `tsc` and `bin/comments web` green; the modal, the per-disc button and the `/downloads` label were not seen in the running UI (the dev stack needs a login). | The user (or a logged-in browser session) to open a two-disc album in `Music-dev`. |
| T016 | docs | The manual pass of AC-1 to AC-16 needs a signed-in session on a two-disc album; none was available to the orchestrator. | A manual pass by the user, then T018. |
| T018 | docs | Depends on T016; spec/plan/tasks statuses stay `Approved`/`In Progress` until the AC walk. | T016. |
