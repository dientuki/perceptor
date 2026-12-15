---
title: One acquisition modal per music track, with a file upload — Tasks
last_updated: 2026-12-15
status: In Progress            # Draft | In Progress | Done
---

# TASKS: One acquisition modal per music track, with a file upload (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, the manual pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`music` and `worker` are not touched (`plan.md` § Approach, spec NFR-3). A task that finds it needs
either stops and reports. Outside the dev stack, `api`'s typecheck and tests run from a throwaway
`node:24-alpine` container as uid 1000, with `services/api` bind-mounted.

## Tasks

### Group 1 — `api`: schema, keys and the album-session guard

- [x] **T001** `[api]` Add the migration `<ts>_media_source_music_track`
      (`MediaSource.musicTrackId Int?`, relation to `MusicTrack` with `onDelete: Cascade`, index)
      and the two error keys `error.music.track_replace_required` and
      `error.music.album_upload_open` with their English messages (`api/plan.md` steps 1–2).
      *Done when:* `bin/cli api npx prisma migrate status` reports nothing pending and
      `tsc --noEmit` passes.
- [x] **T002** `[api]` Narrow every album-session reader to `musicTrackId: null`
      (`openMusicSessionWhere`, `MusicUploadService.start`'s open lookup,
      `SessionService.findOpenMusicSession`, the `backfillScans` query) and add
      `openMusicTrackSessionWhere`/`findOpenMusicTrackSession` (`api/plan.md` step 3) → T001.
      *Done when:* new cases in `music-upload.service.spec.ts` and `music-torrent-scan.spec.ts`
      pass with a track session present, and each fails when its filter is removed (fault
      injection, noted in the report).
- [x] **T003** `[api]` Lift `readyRowData` into `src/music-acquisition/ready-row.ts` and add
      `assertNoOpenAlbumUpload` and the private `supersedeTrackRows` (extracted from `setYoutube`)
      to `music-acquisition.service.ts` (`api/plan.md` steps 4–6, first half) → T002.
      *Done when:* `bin/npm api test` is green with no test changed beyond imports.

### Group 2 — `api`: replacement and upload

- [x] **T004** `[api]` Write `src/music-acquisition/music-track-replace.ts` (row and one-track
      clean run in one transaction, items enqueued after commit) and give `setYoutube` its
      `force` argument; the resolver's `setMusicTrackYoutube` takes `force: Boolean = false`
      (`api/plan.md` steps 6–7; spec REQ-9) → T003.
      *Done when:* `music-track-replace.spec.ts` passes (fails when `trackIds: null`) and
      `music-acquisition.service.spec.ts` covers: a filed track without `force` →
      `track_replace_required` with nothing written; with `force` → row plus a one-track clean;
      an unfiled track → unchanged by `force`.
- [x] **T005** `[api]` Write `MusicTrackUploadService.start`, `music-track-upload.resolver.ts`
      and the `MusicTrackUploadSession` entity (`api/plan.md` steps 8–9; spec REQ-5, REQ-10,
      REQ-11, REQ-12) → T004.
      *Done when:* `music-track-upload.service.spec.ts` pins the refusal order (torrent, retag,
      clean, album session, filed track without `force`) and that a second `start` deletes the
      first `PENDING` session; `schema.gql` shows the new type and mutation.
- [x] **T006** `[api]` Close the session from tus: `uploads.service.ts` routes a track session to
      `MusicTrackUploadService.close` after refusing non-audio and `.cue`; `close` flips
      `PENDING → READY`, supersedes the track's rows, writes one `READY` row and either enqueues
      the conversion or, with the replace marker, runs `music-track-replace` (`api/plan.md`
      step 10; spec REQ-6, REQ-8, REQ-9) → T005.
      *Done when:* the spec covers: one row with the uploaded path and one conversion enqueued; a
      second file answers 409 `upload.session_not_open`; a filed track with the marker opens a
      one-track clean and enqueues no conversion; without the marker, 409
      `track_replace_required` and the source back to `PENDING`.
- [x] **T007** `[api]` Route `retry` for a row of a track-upload source to
      `retryFiling`/`retryConversion` only, never the YouTube branch, and pin provenance for a
      track upload (`api/plan.md` step 11; spec REQ-7, REQ-13) → T006.
      *Done when:* a `retry` case proves no YouTube download is enqueued for such a row, and
      `provenance.spec.ts` asserts `PROVIDER=upload` with `SOURCE` the bare file name.
- [x] **T008** `[api]` Gate the slice (`api/plan.md` § Done when) → T007.
      *Done when:* `tsc --noEmit` reports 0 errors, `bin/npm api test` is green, `bin/comments api`
      is clean, and `git diff services/api/src/schema.gql` equals `spec.md`'s delta exactly
      (`MusicTrackUploadSession`, `startMusicTrackUpload`, `setMusicTrackYoutube(force)`).

### Group 3 — `web`

Every task here consumes the contract produced by Group 2.

- [x] **T009** `[web]` Add `startMusicTrackUploadAction(trackId, force)` to `actions/uploads.ts`,
      `force` to `setMusicTrackYoutubeAction`, and `lib/music-upload.ts` (the audio extensions,
      imported by `ImportSeasonFilesModal.tsx`) (`web/plan.md` steps 1–2) → T008.
      *Done when:* `tsc --noEmit` passes and the album upload modal accepts the same extensions as
      before.
- [x] **T010** `[web]` Write `TrackUploadSection`, `TrackAcquireModal` (heading with the catalog
      duration, sections by status, the candidate table moved unchanged from
      `TrackCorrectionModal`, YouTube notice on search, pick and link) and the one-track
      replacement warning through `ReplaceMusicSourceModal` (`web/plan.md` steps 3–5; spec
      REQ-2, REQ-2a, REQ-2b, REQ-4, REQ-14) → T009.
      *Done when:* `tsc --noEmit` passes and `force: true` appears in exactly one handler, the
      warning's confirm (`grep -n "force: true"` in the new files).
- [x] **T011** `[web]` Write `TrackAcquireButton`, render it from `TrackList.tsx` for the statuses
      of REQ-1, delete `TrackCorrectionModal.tsx`, `TrackCorrectionButton.tsx` and
      `AcquireTrackButton.tsx`, and add the catalog keys in `en`/`es` (`web/plan.md` steps 6–7;
      spec REQ-1, REQ-3) → T010.
      *Done when:* `tsc --noEmit`, `bin/npm web run lint` and `bin/comments web` are clean and
      `grep -rn "TrackCorrectionModal\|AcquireTrackButton\|TrackCorrectionButton" services/web/src`
      finds nothing (AC-16).

### Group 4 — verification and docs

- [ ] **T012** `[docs]` Manual pass on the dev stack (`music_enabled` on, `music_format` Opus,
      conversion on), following `plan.md` § Verification items 1–5 → T011.
      *Done when:* each of AC-1 to AC-15 has an observed result written into the report (library
      file probed with `ffprobe` for AC-3, AC-4, AC-7; album folder permissions restored after
      AC-12).
- [x] **T013** `[docs]` Update `docs/spec/graphql-contract.md` (the `170` section: new type,
      mutation, `force`, error table) → T008.
      *Done when:* the section matches `spec.md`'s delta and error table.
- [x] **T014** `[docs]` Update the root `CLAUDE.md` (Find release and Download rows: `170`'s
      one-track modal and upload) and `services/api/CLAUDE.md` (`music-acquisition/`:
      `MusicTrackUploadService`, `musicTrackId` as the album-session discriminator,
      `music-track-replace.ts`) → T011.
      *Done when:* both name `170` and the album-session rule (`musicTrackId: null`).
- [ ] **T015** `[docs]` Walk the acceptance criteria in `spec.md`, tick each box observed in T012
      (AC-16 from T011), append a `docs/spec/history.md` entry, run `bin/pending-acs`, and set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md` →
      T012, T013, T014.
      *Done when:* `bin/pending-acs --check` exits 0 and every file reads `Implemented`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T012 | docs | Manual pass partly done on the dev stack: AC-1 and AC-8 (client-side refusal) seen. The Browser pane blocks the tus request to `api.perceptor.local` (`ERR_BLOCKED_BY_CLIENT`), so no upload finished; AC-2 to AC-7 and AC-9 to AC-15 not observed. Dev media source 175 (track 990021) was left `PENDING`. | A browser that can reach the upload host |
| T015 | docs | Needs T012; `history.md` and `bin/pending-acs` not written. | T012 |
