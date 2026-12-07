---
title: Split CUE disc images — worker slice
service: worker
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Split CUE disc images — `worker`

## Scope

Report a FLAC image's cue tracks from the scan, and cut one range when the conversion asks. Matching
and every deletion of the image are `api`'s. Read `../plan.md`'s frozen names first.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music/cue-sheet.ts` | Modified | parse tracks (number, title, `INDEX 01`), `REM DISCNUMBER`, stem fallback, sheet choice |
| `src/jobs/music-torrent-scan.job.ts` | Modified | attach `cueTracks` |
| `src/api/music-torrent-scan-reports.ts` | Modified | type and mapping |
| `src/api/music-convert-reports.ts` | Modified | query and type `segment` |
| `src/music/convert-args.ts` | Modified | trim filter, temp name |
| `src/jobs/music-convert.job.ts` | Modified | segment decision and output name |

## Existing code to reuse

- `decodeCueBytes`, `cueTrackCounts`, `resolveInside` (a `FILE` outside the folder is ignored).
- `decideConversion`, `buildMusicConvertArgs`, `runFfmpegCapture`, the cancellation and cleanup
  already in `handleMusicConvert`.

## Steps

1. `cue-sheet.ts`: resolve each `FILE` to a path (exact name ignoring case, else `.flac` with the
   same stem; REQ-2 picks between sheets). `cueTrackCount` uses the same resolution.
2. For a `.flac` image, build the tracks: end = next `INDEX 01`, last end null, `durationMs` from
   the probed file duration. Return null for the whole image when a track lacks `INDEX 01`, starts
   do not increase, a start is at or past the end, or the duration is unknown. `INDEX 00` ignored.
3. Send `cueTracks`.
4. Args: with a segment, `-af atrim=start_sample=…[:end_sample=…],asetpts=PTS-STARTPTS`, samples =
   round(frame × sampleRate / 75). Temp name per `../plan.md`. No `-c:a copy` with a segment.
5. Job: with a segment, a `KEPT`/`REMUXED` decision becomes a FLAC encode reported as `REMUXED`,
   keeping sample rate and bit depth; `CONVERTED` is as usual. Output name per `../plan.md`; never
   remove or overwrite `inputPath`. Unknown sample rate → `error.music.convert_unreadable`.

## Contract obligations

Consume `musicConvertDetails.segment` (`startFrame`, `endFrame` nullable, `trackNumber`); send
`MusicScannedFileInput.cueTracks`. No new error key leaves the worker: failures stay
`convert_failed`/`convert_unreadable`/`scan_failed`.

## Tests

- `cue-sheet.spec.ts` — index parsing, `.wav` stem fallback, every null case, multi-`FILE`.
- `convert-args.spec.ts` — sample numbers at 44.1/48/96 kHz, temp name, no stream copy.
- `music-convert.job.spec.ts` — output never equals input, input untouched on failure/cancel, the
  query asks for `segment`.
- `music-torrent-scan.job.spec.ts` — `cueTracks` reach the mutation variables.

## Done when

```bash
bin/npm worker run test
bin/cli worker npx --no tsc --noEmit
bin/comments worker
```

Plus one real-`ffmpeg` check in the container: tracks cut from a generated 24-bit image concatenate
to the same `-f md5` as the image.
