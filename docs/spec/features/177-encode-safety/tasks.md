---
title: Encode Safety — Tasks
last_updated: 2026-12-22
status: In Progress      # Draft | In Progress | Done
---

# TASKS: Encode Safety (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | The subagent that owns the task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

## Tasks

### Group 1 — the mark in `api`, the check's parts in `worker`

T001 and T004 are parallel across services. Tasks of one service run in order.

- [x] **T001** `[api] [P]` Add `skipEncode` to `Movie` and `Show` in `schema.prisma` with its migration,
      and the field on both entities. `api/plan.md` steps 1 and 2.
      *Done when:* `bin/cli api npx prisma migrate status` reports the database up to date, both columns
      read `0` on existing rows, and `schema.gql` shows the two non-null fields.
- [x] **T002** `[api]` Add `setMovieSkipEncode` and `setShowSkipEncode`, services and resolvers, with
      their specs. Step 3. → T001
      *Done when:* the specs show an owner's change saved, a non-owner refused with nothing written, and
      a disabled media type refused; the `schema.gql` diff is exactly the spec's delta.
- [x] **T003** `[api]` Fold the mark into `EncodeJobDetails.compressionEnabled` and
      `Download.compressionEnabled`, with their specs. Steps 4 and 5. → T001
      *Done when:* the specs cover the four setting/mark combinations for a film and for an episode,
      and film, episode and season sources in one download list; typecheck, `bin/npm api test` and
      `bin/comments api` pass.
- [x] **T004** `[worker] [P]` Add `error.encode.output_invalid`, and write the pure half of
      `src/encode/verify-output.ts` with its spec: expected tracks read from the FFmpeg arguments, the
      track comparison and the duration comparison. `worker/plan.md` steps 1, 3, 4 and the rules of 5.
      *Done when:* the spec has one case per rule and each fails when its rule is removed, including a
      source that starts at 601 s and an argument list that cannot be understood.

### Group 2 — the check, wired

- [x] **T005** `[worker]` Add the probing half: packet ends of source and output (sharing the read in
      `stream-end-trim.ts`) and the three decoded samples. Steps 5 and 6. → T004
      *Done when:* the spec shows failure on stderr with exit 0, a track with no frames failing only
      when the source has data there, an unmeasurable source track skipped and logged, and
      cancellation; `stream-end-trim.spec.ts` passes unchanged.
- [x] **T006** `[worker]` Add the `verify` step to `runner.ts` and pass it from `encode.ffmpeg.ts`.
      Steps 2 and 7. → T005
      *Done when:* the specs show `verify` running before the rename, a rejection that never renames and
      removes both scratch files, an abort during it ending as a cancellation, and the smaller of the
      two cuts being used.
- [x] **T007** `[worker]` Compare sizes after a cross-filesystem copy in `passthrough.ts`. Step 8. → T006
      *Done when:* the spec shows a different size keeping the input, leaving nothing at the destination
      and raising `move_failed`; typecheck, `bin/npm worker test` and `bin/comments worker` pass.

### Group 3 — the control in `web`

- [ ] **T008** `[web]` Add `skipEncode` to both detail queries and types, the two actions and
      `SkipEncodeSwitch` on both pages, with its copy in both catalogs. `web/plan.md` steps 1 to 3
      and 5. → T002
      *Done when:* on a film and on a series the switch keeps its value after a reload, and a refused
      change shows its error and goes back.
- [x] **T009** `[web]` Add the `output_invalid` message and its hint in `DownloadErrorLine`, in both
      catalogs. Steps 4 and 5. → T008
      *Done when:* typecheck, `check-messages.mjs` and `bin/comments web` pass, and the new key renders
      its translated message and the hint.

### Group 4 — verification and docs

- [ ] **T010** `[docs]` Measure on real files: NFR-1's time on one film and one episode, and NFR-2's five
      cases. → T006
      *Done when:* `history.md` holds the times and the largest difference per case, and the tolerance
      is confirmed. If a good file is rejected, stop: the number is amended in `spec.md` first.
- [x] **T011** `[docs]` Update the root `CLAUDE.md` (Transcode, Register title, Browse library),
      `docs/spec/graphql-contract.md`, the `api`, `web` and `worker` `CLAUDE.md` files and the README.
      → T003, T007, T009
      *Done when:* each names the check or the mark, and the contract says `compressionEnabled` now also
      depends on the title.
- [ ] **T012** `[docs]` Do the live pass of `plan.md` § Verification, walk AC-1 to AC-16, set
      `status: Implemented` on `spec.md` and the four plans, `Done` here, and refresh `pending-acs.md`.
      → T010, T011
      *Done when:* each criterion is ticked with what was observed or carries a named blocker, and
      `git diff services/worker` holds no temporary edit. Downloads and encodes only with the owner's
      go-ahead, on titles that are not in the real library.

| AC | Built by | Observed in |
| :-- | :-- | :-- |
| AC-1, AC-8 | T005, T006 | T010, T012 |
| AC-2, AC-3, AC-4 | T004, T005, T006 | T012 |
| AC-5 | T006 | T012 |
| AC-6, AC-7 | T006 (existing retry and cleanup) | T012 |
| AC-9, AC-10, AC-11 | T003 | T012 |
| AC-12 | T003, T008, T009 | T012 |
| AC-13 | T003 | T012 |
| AC-14 | T002 | T002's spec, T012 |
| AC-15 | T005, T006 | T006's spec, T012 |
| AC-16 | T007 | T007's spec |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T008 | `web` | The switch keeps its value after a reload on a film and a series; a refused change was not seen | A refusal to provoke (a disabled media type) |
| T010 | orchestrator | Only the film half of NFR-1 and one of NFR-2's five cases measured | An episode, a trimmed file, a DVD source and tracks that end apart |
| T012 | orchestrator | 10 of 16 criteria seen; AC-7, 8, 10, 11, 14 and 15 open | A season pack, a second user, a trim setting and a busy worker |
