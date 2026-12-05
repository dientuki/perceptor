---
title: Music Cover Size and Genre Count Settings — worker slice
service: worker
last_updated: 2026-12-05
status: Implemented
---

# PLAN: Music Cover Size and Genre Count Settings — `worker` (`worker/plan.md`)

## Scope

The worker reads `MusicFileDetails.coverSize` and turns the staged cover into a square JPEG whose
side is `min(coverSize, shorter side of the source)`, centre-cropped, never enlarged. It does
**not** choose which Cover Art Archive image is staged (`api` does), does not cut the genre list
(`api` sends it already cut) and does not change the tag writer: `python/music_tag.py` already
writes one `TCON` for MP3 and the whole list for FLAC/Ogg/MP4, which is exactly spec REQ-9.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/worker/src/api/music-file-reports.ts` | Modified | `coverSize` added to the `MusicFileDetails` interface and to the query's selection |
| `services/worker/src/music/cover.ts` | Modified | `MAX_SIDE` constant replaced by a side argument; square check in `usableAsIs`; crop-then-scale filter in `coverResizeArgs`; a `musicCoverSize(raw)` resolver with the default-and-log posture |
| `services/worker/src/jobs/music-file.job.ts` | Modified | Passes the resolved size to `prepareMusicCover` |
| `services/worker/src/music/cover.spec.ts` | New | Args, as-is acceptance and size resolution |

## Existing code to reuse

- `prepareMusicCover` / `releaseMusicCover` in `src/music/cover.ts` — keep the shape (probe, use as
  is or resize to a temp file, warn and file without a cover on any failure, rethrow only
  `EncodeCancelledError`). Only the size and the filter change.
- `src/encode/content-kind.ts` and `src/encode/compression-resolution.ts` — the pattern for a value
  the worker does not trust: a small pure resolver that returns the default and logs
  `console.warn` with the raw value. `musicCoverSize` follows it: an integer in 100–3000 is used, any
  other value (missing, non-integer, out of range) becomes 500 with a warning.
- `runFfmpegCapture` and `getMetadata` — unchanged.

## Steps

1. Add `coverSize: number` to `MusicFileDetails` in `src/api/music-file-reports.ts` and `coverSize`
   to the GraphQL selection.
2. In `cover.ts`:
   - `musicCoverSize(raw: unknown): number` as above;
   - `usableAsIs(streams, side)`: one MJPEG video stream, positive width and height,
     **width === height**, and width ≤ `side`;
   - `coverResizeArgs(coverPath, outputPath, side)`: the filter is a centre crop to a square of
     `min(iw,ih)`, then a scale to `min(side, that square)` on both axes with lanczos. ffmpeg's
     `crop` centres when `x`/`y` are omitted. No `force_original_aspect_ratio`, no `pad`;
   - `prepareMusicCover(id, coverPath, side, signal)`.
3. In `music-file.job.ts`, resolve `musicCoverSize(details.coverSize)` and pass it.

## Contract obligations

Consumes from `../spec.md` § GraphQL Contract Delta:

- `MusicFileDetails.coverSize: Int!` — treated as untrusted per spec NFR-3: missing, non-integer or
  outside 100–3000 → 500 and a log line; never a failure.
- `MusicFileTags.genres` — written as received, never re-cut.
- `musicFileDetails`' existing error handling (`GoneError`, `KeyedError`) is unchanged; this feature
  adds no error condition the worker sees.

The delta is read-only. If it is wrong, stop and report.

## Tests

- `src/music/cover.spec.ts` (new, Article IX header) — defends against a cover that is embedded
  non-square, off-centre, enlarged or larger than N, none of which produces an error anywhere.
  Cases:
  - `coverResizeArgs` with side 500 contains a crop to `min(iw,ih)` square **before** a scale using
    `min(500,…)` on both axes, and contains no `force_original_aspect_ratio` and no `pad`;
  - `usableAsIs`: 500×500 MJPEG with side 500 → true; 400×400 with side 500 → true; 400×300 with
    side 500 → false; 600×600 with side 500 → false; a PNG 300×300 → false;
  - `musicCoverSize`: 1000 → 1000; 100 and 3000 → themselves; 99, 3001, `'1000'`, `null`,
    `undefined`, 1.5 → 500.
- One live check per spec AC-2/AC-3/AC-4 in the manual pass covers the ffmpeg behaviour the argument
  test cannot (that the filter really centres and really caps).
- `write-tags.ts` and `music_tag.py` are untouched, so no new tag test is owed; the existing
  `write-tags.spec.ts` stays green.

## Done when

```bash
bin/cli worker npx tsc --noEmit
bin/npm worker test -- cover
bin/npm worker test
bin/comments worker
```
