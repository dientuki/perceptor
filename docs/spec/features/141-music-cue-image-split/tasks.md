---
title: Split CUE disc images — Tasks
last_updated: 2026-12-07
status: Done
---

# TASKS: Split CUE disc images (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | Which subagent owns the task. |
| `[docs]` | Documentation only, owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks. |
| `→ Tnnn` | Blocked by that task. |

## Tasks

### Group 1 — contract and schema

- [x] **T001** `[api]` Migration `music_cue_segment`, `MusicCueTrackInput` (validated),
      `MusicScannedFileInput.cueTracks`, `MusicSegment`, `MusicConvertDetails.segment`,
      `error.music.cue_invalid`; regenerate `schema.gql`.
      *Done when:* `prisma migrate status` is up to date, `tsc --noEmit` passes and the
      `schema.gql` diff matches the spec's delta.

### Group 2 — api behaviour

- [x] **T002** `[api]` `torrent-match.ts`: classify images (unsupported vs invalid), expand a FLAC
      image into entries that never read the file name's number or title; specs. → T001
      *Done when:* specs cover an image named `01 - Album.flac`, both refusals and two discs.
- [x] **T003** `[api]` `scanned()` and `contestedFiles`: match entries, write the segment columns,
      list a partly used image as unmatched, fail the source with the right key; specs. → T002
      *Done when:* `music-torrent-scan.spec.ts` shows rows with segments, a bonus entry leaving the
      image unmatched, and a shared-torrent contested entry.
- [x] **T004** `[api]` Keep the image alive: `details()` returns `segment`; `converted()` never
      deletes or accepts the image and clears start/end; per-track scratch name in every caller;
      `deleteTrackFiles` and `dropSupersededFiles` never delete a shared image; specs. → T001
      *Done when:* specs show the image on disk after each of `converted`, discard and adoption of a
      pending segment row.
- [x] **T005** `[api]` Provenance suffix ` [track NN]`; spec. → T001
      *Done when:* `provenance.spec.ts` passes with and without a track number.

### Group 3 — consumers

- [x] **T006** `[worker] [P]` `cue-sheet.ts`: tracks, `INDEX 01`, `REM DISCNUMBER`, `.flac` stem
      fallback, sheet choice, every null case; specs. → T001
      *Done when:* `cue-sheet.spec.ts` passes, including `FILE "album.wav"` beside `album.flac`.
- [x] **T007** `[worker]` Scan job and report send `cueTracks`; specs. → T006
      *Done when:* the job spec sees `cueTracks` in the mutation variables.
- [x] **T008** `[worker] [P]` Convert: query `segment`, trim filter, frozen output and scratch
      names, FLAC as `REMUXED`, input never touched; specs and one real-`ffmpeg` md5 check on a
      24-bit image. → T001
      *Done when:* specs pass and the concatenated tracks' `-f md5` equals the image's.
- [x] **T009** `[web] [P]` `es.json`/`en.json`: add `cue_invalid`, reword `cue_image_unsupported`.
      *Done when:* both catalogs hold both keys and `tsc --noEmit` passes.

### Group 4 — verification and docs

- [x] **T010** `[docs]` Run the full suites, typechecks and `bin/comments`. → T003 T004 T005 T007 T008 T009
      *Done when:* each command's real result is recorded in `docs/spec/history.md`.
- [x] **T011** `[docs]` Live pass with synthetic releases, after pointing dev's `path_music` at a
      scratch folder (dev writes to the production library). → T010
      *Done when:* each of AC-1 to AC-9 is observed holding or noted with its blocker.
- [x] **T012** `[docs]` Root `CLAUDE.md` pipeline table, `services/worker/CLAUDE.md` and
      `services/api/CLAUDE.md`, `docs/spec/graphql-contract.md`, and a note on `131` REQ-9. → T010
      *Done when:* no document still says CUE images are never split.
- [x] **T013** `[docs]` Tick the acceptance criteria seen holding, set `status: Implemented`, refresh
      `pending-acs`. → T011 T012
      *Done when:* `bin/pending-acs --check` passes.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
