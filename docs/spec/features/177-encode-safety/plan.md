---
title: Encode Safety — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-22
status: Approved
---

# PLAN: Encode Safety (`plan.md`)

## Approach

Two independent halves that share one error row.

**The check** lives entirely in `worker`. `runFfmpeg` (`src/ffmpeg/runner.ts`) already writes the final
file as `<final>.part.mkv` and then renames it. It gains one optional `verify` callback, awaited
between those two steps. That is the only point where the file is finished and the library is still
untouched, so REQ-1, REQ-6 and NFR-3 follow from the order. A rejection goes through the runner's
existing `settleReject`, which already removes the working and `.part` files. The checking itself is a
new module, `src/encode/verify-output.ts`.

What the output *should* contain is read from the FFmpeg argument list that was really run (its
`-map` and `language=` arguments), not by running the selection rules again. A second run of the rules
would be a second place for them to differ.

**The mark** needs no worker change. `EncodeJobDetails.compressionEnabled` already sends the worker down
`passthrough.ts` when `false`, and `Download.compressionEnabled` already hides the encode bar in `web`.
`api` folds the title's `skipEncode` into both. The rest copies `092`'s `grainMode` path: a column, an
entity field, and a pair of owner-only mutations. The control reuses `109`'s switch pattern.

Alternatives rejected:

- **Checking in `encode.job.ts` after `encode()` returns.** By then the rename has overwritten the
  library file, which breaks REQ-6.
- **Reusing `verifyEmbed` (`101`).** It compares a remux with its original stream by stream and by
  container duration. An encode changes codecs and drops tracks, and the container duration only
  reflects the longest track.
- **A `skipEncode` field on `EncodeJobDetails`.** Two fields for one decision lets them disagree.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1a | `api` | Owns the migration, the fields and the mutations `web` calls. |
| 1b | `worker` | Reads no new field and reports through the existing `encodeFailed`. Independent of 1a. |
| 2 | `web` | Needs 1a's schema. Its error copy needs only the key frozen in the spec. |
| 3 | `[docs]` | Root `CLAUDE.md` pipeline table, `graphql-contract.md`, the service `CLAUDE.md` files. |
| 4 | `[orch]` | Measurements and the live pass. NFR-2 can still change the tolerance. |

1a and 1b run **in parallel**. `web` may overlap 1b, never 1a.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen. What an implementer will want to change and
must not:

- **`compressionEnabled` keeps its name** on both types although it now also depends on the title.
  Renaming it breaks `worker` and `web` at runtime with no compile error.
- **`Download` gets no `skipEncode`.** `web` needs only the combined answer there.
- **`skipEncode` is on `Movie`/`Show`, not `UserMovie`/`UserShow`.** `allowMissingOriginalAudio` looks
  like the closer precedent, but this decides what happens to a file every owner shares.
- **`output_invalid` carries only `{detail}`,** in English, like `{stderr}` in `ffmpeg_failed`.

## Migrations

1. `encode_safety_skip_encode`: `Movie.skipEncode` and `Show.skipEncode`, `Boolean @default(false)`.
2. Backfill: none. The default covers existing rows (NFR-6).

Reversible by dropping both columns. Marked titles would go back to being encoded.

## Risks

Measured in the dev `worker` container on 2026-12-22 with a synthetic 60 s AV1/Opus file: 12 of 12
sampled reads of the healthy file were clean, and overwriting 60 kB in the middle was detected.

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| `ffprobe` exits 0 on damaged data (measured) | Damaged files pass, with no error anywhere | Judge by stderr and frame counts as well as the exit code; a test pins it |
| A source whose clock does not start at 0 (a `.ts` measured `start_time=601.393`) | Every good encode of it is rejected | Subtract the source's `format.start_time`; a test pins it |
| Image subtitles decoded from a mid-file seek may log errors | Good files with PGS are rejected | Sample video and audio only, with `-select_streams` |
| An audio track that ends or starts away from the others | A silent stretch reads as a missing track | A stretch with no frames is compared with the source before failing |
| The tolerance is wrong for some real source | Good encodes are rejected, or short ones pass | NFR-2's five real cases before `Implemented` |
| `ffprobe` itself crashes (one unexplained segfault seen while probing damaged test files, not reproduced in 12 healthy reads) | A good file may be rejected | Accepted: the source is kept and Play retries |
| A marked replacement keeps another extension (`.mp4` over an older `.mkv`) | Both files stay in the title's folder | Existing `032` behaviour, unchanged; Article XII forbids deleting the old one |
| A marked title filed as `.mp4` | Subtitle embedding needs `.mkv` and refuses it | Existing `032` behaviour; the control's hint says the file stays as downloaded |

## Verification

```bash
bin/cli api npx tsc --noEmit
bin/npm api test
bin/cli worker npx tsc --noEmit
bin/npm worker test
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments
git diff services/api/src/schema.gql
```

The schema diff must show the two fields and two mutations of the spec and nothing else.

**Live pass.** The dev stack shares the production film and series library, so use a title that is not
in it, and never run the replacement case (AC-5) on a real library file.

1. **AC-1, AC-8**: encode a short film, then one that `098` or `099` trims. Read the `[verify]` line.
2. **AC-2, AC-5, AC-6, AC-12**: make the output short on purpose with a temporary, uncommitted edit to
   the worker's argument list. Check the row, both folders and `sha256sum`, revert the edit and press
   Play. `git diff services/worker` must be clean of it afterwards.
3. **AC-3, AC-4**: run the check on files built by hand in a scratch folder: one track removed, and one
   with bytes overwritten in the middle.
4. **AC-7, AC-10**: a season pack, with and without the mark.
5. **AC-9, AC-11, AC-13**: a marked film, `ffprobe` before and after; mark one while it is queued.
6. **AC-14**: call the mutation as a second user.
7. **AC-15**: press Stop when the log shows the check starting. The window is short, so the test with
   an aborted signal carries this one if it cannot be hit by hand.
8. **AC-16**: covered by a test. A short copy cannot be produced live without breaking a disk.
9. **NFR-1, NFR-2**: record the check's time and the measured differences in `docs/spec/history.md`.
