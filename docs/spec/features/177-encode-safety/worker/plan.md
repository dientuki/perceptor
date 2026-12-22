---
title: Encode Safety — worker slice
service: worker
last_updated: 2026-12-22
status: Approved
---

# PLAN: Encode Safety — `worker` (`worker/plan.md`)

## Scope

Check every FFmpeg output before it takes its final name (REQ-1 to REQ-10), and check the size of a
cross-filesystem copy (REQ-17). The per-title mark is **not** visible here: `api` folds it into
`compressionEnabled`, which `encode.job.ts` already obeys. Do not add a field to the job query.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/encode/verify-output.ts` + `.spec.ts` | New | expected tracks, comparisons, probes |
| `src/ffmpeg/runner.ts` | Modified | optional `verify` step before the rename |
| `src/encode/encode.ffmpeg.ts` | Modified | builds and passes `verify` |
| `src/encode/stream-end-trim.ts` | Modified | exports the packet read with an explicit start point |
| `src/encode/passthrough.ts` | Modified | size comparison after the copy |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `error.encode.output_invalid` |

## Existing code to reuse

- `runFfmpegCapture` (`src/ffmpeg/capture.ts`) with `binary: 'ffprobe'`: it already handles
  cancellation by raising `EncodeCancelledError`, and caps stdout at 32 MiB.
- `parsePacketEnds` and the `ffprobe` call inside `readTrackEnds` (`stream-end-trim.ts`): extract the
  call so both features share it. `099`'s own behaviour must not change.
- `getMetadata`, `normalizeIso3`, `KeyedError`, `renderMessage`.
- `settleReject` in `runner.ts`: it already removes the scratch files.

## Steps

1. **Error key.** `ERROR_ENCODE_OUTPUT_INVALID`, message
   `The encoded file does not match its source and was discarded: {detail}`. A `KeyedError` is already
   reported by `encode.job.ts` and never retried by the queue (REQ-5).
2. **Runner.** Add an optional `verify?: (partPath: string) => Promise<void>`. In `handleMergeClose`,
   after `mkvmerge` succeeded and **before** anything is removed or renamed, await it. A rejection goes
   to `settleReject` unchanged, so `EncodeCancelledError` stays a cancellation. Re-read `cancelled`
   after it and before the rename (REQ-10).
3. **Expected tracks** (pure). From the FFmpeg arguments: every `-map`, in order, gives the source
   stream; `-metadata:s:a:N` and `-metadata:s:s:N` give the language. Support the spelling the video
   arguments really use. An argument list it cannot understand must throw, never yield an empty
   expectation.
4. **Track comparison** (pure, REQ-2). Same number of video, audio and subtitle streams, and the same
   language at each position, both sides through `normalizeIso3`, with a missing language equal to
   `und`.
5. **Duration comparison** (REQ-3, REQ-9).
   - Source end of a track: its last packet end minus the source's `format.start_time`. Read from the
     last 60 s of the file, a window that counts from `start_time`.
   - Not in the window: use the stream's own declared duration (`duration`, else the `DURATION` tag).
     With neither, skip that track's comparison and log it.
   - Expected end: the smaller of the source end and the cut. The cut is the smaller of `trimAt` and
     `ENCODE_SAMPLE_SECONDS` (NFR-4).
   - Output end: read its packets from 60 s before the smallest expected end. A track with no packet
     there ended early and fails.
   - A difference over `OUTPUT_END_TOLERANCE_SECONDS = 2`, in either direction, fails.
6. **Samples** (REQ-4). Three stretches of 5 s: the start, the middle and the end of the video's
   expected length, clamped for a short file. For each, two reads, `-select_streams v:0` and
   `-select_streams a`, with `-v error -count_frames -read_intervals <from>%<from+5>` (an absolute end: `+5` counts from the
   keyframe before `from` and can stop short of it, measured 2026-12-22) and
   `stream=index,nb_read_frames`. Fail on a non-zero exit **or any stderr**: `ffprobe` exits 0 on
   damaged data. A track with no frames (`N/A` or 0) fails only if the source has packets for it in
   that stretch; read the source only in that case.
7. **Driver.** `encodeFfmpeg` passes `verify`, using the metadata, arguments and cuts it already holds.
   Log one line when the check starts and one with the result, the differences per track and the time
   it took: `[verify] …`.
8. **Copy size** (REQ-17). In `passthrough.ts`'s cross-device branch, compare the size of the copy with
   the input's before renaming it. A mismatch throws, and the existing handlers remove the `.part`,
   keep the input and report `move_failed`. The same-filesystem rename needs nothing.

The `mock` driver does not check.

## Contract obligations

`encodeFailed` with key `error.encode.output_invalid` and params `{ detail }`. The detail is one short
English sentence naming the check and the values, for example
`audio track 2 ends at 3120.4 s, expected 5400.0 s`.

## Tests

Every one of these fails silently in production, by deleting a source or by rejecting good files:

- `src/encode/verify-output.spec.ts`: one test per rule, each failing when its rule is removed.
  A missing track of each type; a wrong language; a short video; a short audio track; a trimmed file
  that passes; a sample encode that passes; a source starting at 601 s that passes; an audio track that
  legitimately ends early; stderr with exit 0; a track with no frames, with and without source data;
  an unmeasurable source track that is skipped and logged; cancellation.
- `src/ffmpeg/runner.spec.ts`: when `verify` rejects, `rename` is never called and both scratch files
  are removed; an abort during `verify` rejects with `EncodeCancelledError`; `verify` runs before the
  rename.
- `src/encode/encode.ffmpeg.spec.ts`: the driver passes a `verify`, with the smaller of the two cuts.
- `src/encode/passthrough.spec.ts`: a copy of a different size keeps the input and leaves nothing at
  the destination.
- `src/encode/stream-end-trim.spec.ts`: must pass unchanged.

## Done when

```bash
bin/cli worker npx tsc --noEmit
bin/npm worker test
bin/comments worker
```
