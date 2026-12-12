---
title: YouTube full-album video split — worker slice
service: worker
last_updated: 2026-12-12
status: Approved
---

# PLAN: YouTube full-album video split — `worker` (`worker/plan.md`)

## Scope

`worker` cuts one track out of a downloaded full-album video in its existing `music-convert` job,
when `MusicConvertDetails.segment` carries a millisecond range (`startMs`/`endMs`). With conversion
on and a target codec different from the source, the cut and the conversion are one encode. With
conversion off, or the source already in a codec `127` keeps, the cut is a stream copy into the
standard container. The input is never modified, and the output is a new file beside it
(`<input>.track-NN.<ext>`, as `141`).

`141`'s frame segment (FLAC image → FLAC/lossy, sample-exact) is unchanged. Filing, tags and
provenance are unchanged: `api` builds the provenance string (REQ-12) and the `music-file` job
writes it.

`worker` does not decide segments, does not delete the video (`api`, REQ-11) and talks to nobody
but `api`.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` / `src/api/music-convert-reports.ts` | Modified | `MusicSegment` widened to the delta's `MusicConvertSegment` (frame range or ms range, `trackNumber`) |
| `src/jobs/music-convert.job.ts` | Modified | `segmentDecision` applies only to a frame segment; a ms segment turns `KEPT` into `REMUXED` and keeps `CONVERTED`/`REMUXED` |
| `src/music/convert-args.ts` | Modified | a ms segment: input-side `-ss`/`-to` (seconds with ms precision) before `-i`; `-c:a copy` with the standard container for `REMUXED`, the target encoder for `CONVERTED`; no `atrim` |
| `src/music/source-facts.ts` / `audio-facts.ts` | Unchanged, reused | the `source*` facts describe the video's stream, and `durationMs` is measured on the cut |

## Existing code to reuse

- `convert-args.ts`:
  - `segmentSuffix`/`convertTempPath` (the `.track-NN` scratch and output names);
  - the encoder arms for `flac`/`opus`/`mp3`;
  - the `-map 0:a:0 -vn -sn -dn -map_metadata -1` preamble, which also drops the video stream, if
    yt-dlp ever served a muxed file.
- `decide-conversion.ts`. The `127` decision is taken on the whole input exactly as today. Only
  the segment rule after it differs.
- `music-convert.job.ts`:
  - the temp-then-rename flow;
  - `reportOrGone`;
  - the cancel channel (`143`'s stop);
  - the `141` check that a segment needs a known sample rate, which applies to the frame segment
    only;
  - the report of `conversion`, `durationMs` and the `source*` facts.

## Steps

1. Widen the segment type in both hand copies, matching `services/api/src/queue/types.ts`.
2. `music-convert.job.ts`: branch on `segment.startMs != null` versus `segment.startFrame != null`.
   A segment with both or neither fails the job as `error.music.convert_failed` (retryable false)
   and is logged.
3. `convert-args.ts`, ms branch:
   - `-ss <start>` and, when `endMs` is set, `-to <end>`, both as **input** options, so the stream
     copy starts on the packet whose timestamp the seek lands on;
   - the end of track N and the start of N+1 are the same instant, so each packet belongs to
     exactly one side;
   - `REMUXED` → `-c:a copy -f <standard container>`;
   - `CONVERTED` → the existing encoder arm.

   Verify the seam behaviour on a real Opus (WebM) and AAC (M4A) file with `ffprobe
   -show_packets` before relying on it. If input-side copy seeking repeats or drops a packet at a
   seam, use output-side `-ss`/`-to` for the copy case instead, and record which in `../spec.md`
   § Amendments.
4. `bin/comments worker`; one paragraph in `services/worker/CLAUDE.md` beside `141`'s cut.

## Contract obligations

Consumes `MusicConvertDetails.segment: MusicConvertSegment` from `../spec.md` (0.2.0). Reports
through the existing `musicTrackConverted`:
- `relativePath`: the cut file, beside the video, never equal to the input;
- `conversion`: `CONVERTED` when encoded, `REMUXED` when stream-copied, never `KEPT` for a segment;
- `durationMs`: the cut's;
- `source*`: the video's.

A failure uses the existing `musicTrackConvertFailed` keys. The delta is read-only; if it is wrong,
stop and report.

## Tests

- `convert-args.spec.ts` (extended):
  - a ms segment produces input-side `-ss`/`-to`, no `atrim`, and `-c:a copy` for `REMUXED`;
  - an open end (`endMs` null) produces no `-to`;
  - a frame segment still produces `141`'s `atrim`.

  A wrong seek option repeats or drops audio at every seam with no error.
- `music-convert.job.spec.ts` (extended):
  - an Opus input with conversion off and a ms segment reports `REMUXED` with an `.opus` file,
    **not** FLAC (today's `segmentDecision` would silently produce FLAC);
  - with target MP3 it reports `CONVERTED`;
  - the input path is never the output path.
- Not owed: `decide-conversion.ts` (unchanged).

## Done when

```bash
bin/cli worker npx tsc --noEmit
bin/npm worker test
bin/comments worker
```

And `docker compose restart worker` boots. A cut from a real WebM/Opus video plays across the seam
with no repeated or missing audio. Check with `ffprobe -show_packets` on two consecutive outputs:
the last packet of track N and the first of N+1 are adjacent in the source.
