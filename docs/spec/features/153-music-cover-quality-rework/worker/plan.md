---
title: Music Cover Quality and Library Cover Rework — worker slice
service: worker
last_updated: 2026-12-31
status: Implemented              # Draft | Approved | Implemented
---

# PLAN: Music Cover Quality and Library Cover Rework — `worker` (`worker/plan.md`)

## Scope

The worker:

- writes every embedded music cover as a JPEG at `coverQuality` (filing and retag), with no
  pass-through;
- runs the cover-only mode of the `music-retag` job: it picks the picture in REQ-7's order, asks
  `api` for a staged cover only when the embedded one is missing or too small, and rewrites only
  the front cover, keeping every other tag;
- reports `NO_COVER` when no source exists.

It does **not** decide which albums are reworked, count anything, or notify the media server
(`api` does all three). The worker image change (`py3-pillow` in `services/worker/Dockerfile`) is
an `[infra]` task, not this slice. Build the image (`bin/build dev worker`) before running these
tests.

Writes are confined to `services/worker/` and this directory, except `Dockerfile` (see above).

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/worker/python/music_cover.py` | New | Pillow and mutagen helper, JSON on stdin. Op `prepare` (src, out, side, quality: centre crop, Lanczos down, never enlarge, JPEG at `quality`). Op `extract` (audio path, out: writes the front-cover picture, answers width/height or "none") |
| `services/worker/python/music_tag.py` | Modified | New `coverOnly` request flag: replace only the front-cover picture(s), keep every other frame, comment or atom as read |
| `services/worker/src/music/cover.ts` | Modified | `prepareMusicCover` takes a quality and always re-encodes through `music_cover.py`. `usableAsIs` and `coverResizeArgs` go. New `musicCoverQuality()` (default 75, logs) and `extractEmbeddedCover()` |
| `services/worker/src/music/write-tags.ts` | Modified | `WriteMusicTagsInput.coverOnly`, passed through to the script |
| `services/worker/src/api/music-file-reports.ts` | Modified | `coverQuality` in the details type and query |
| `services/worker/src/api/music-retag-reports.ts` | Modified | `coverQuality`, `coverOnly`; `NO_COVER` in `MusicRetagOutcome`; new `stageMusicRetagCover(id)` |
| `services/worker/src/jobs/music-file.job.ts` | Modified | Passes `musicCoverQuality(coverQuality)` |
| `services/worker/src/jobs/music-retag.job.ts` | Modified | Cover-only branch (Steps 5–6) |

## Existing code to reuse

- `music-retag.job.ts`'s `retag()`, unchanged for the cover-only branch:
  - the root confinement;
  - `lstat`/`access`/`musicTagContainer` before the write;
  - `audioPacketMd5` before and after;
  - the `MISSING`/`FAILED` keys;
  - `sendOrStop`.

  The cover-only branch differs only in how the picture is chosen and in `coverOnly: true` on the
  write.
- `writeMusicTags()` (`src/music/write-tags.ts`), with its spawn, timeout, kill grace and
  cancellation. `music_cover.py` is spawned the same way. Factor the spawn into one shared helper
  rather than copy it.
- `resolveMusicTagScript()`'s checkout-or-image path rule, applied to `music_cover.py`. The image
  already copies the whole `python/` directory to `/opt/perceptor/python/`
  (`Dockerfile`: `COPY python/ /opt/perceptor/python/`), so the new script needs no image change
  beyond Pillow.
- `musicCoverSize()`, the pattern for `musicCoverQuality()` (NFR-6).
- `getMetadata()` is no longer needed for covers: `music_cover.py` reports dimensions itself.
- `releaseMusicCover()`, for every temporary picture: the extracted one and the prepared one.
- `src/api/` report helpers: `stageMusicRetagCover` uses the same GraphQL client and the same
  `download_gone` handling as `musicRetagItemStarted`.

## Steps

1. **`music_cover.py`**.
   - `prepare`: open with Pillow, `ImageOps.exif_transpose`, convert to RGB, centre crop to
     `min(w, h)`, resize with `LANCZOS` to `min(side, min(w, h))`, then
     `save(out, "JPEG", quality=q, optimize=True)`.
   - `extract`: read the file with mutagen and take the front cover only:

     | Container | Front cover |
     | :-- | :-- |
     | MP3 | APIC type 3 |
     | FLAC | picture type 3 |
     | Ogg | `METADATA_BLOCK_PICTURE` type 3 |
     | MP4 | first `covr` |

     Write its bytes to `out`, open it with Pillow for the size, and answer
     `{"found": true, "width", "height"}` or `{"found": false}`. A picture Pillow cannot open
     counts as not found.
2. **`cover.ts`**. `prepareMusicCover(id, coverPath, side, quality, signal)` always runs `prepare`
   into a temp file and returns it as `temporary: true`. Remove `usableAsIs` and `coverResizeArgs`
   and their tests (REQ-3). Add `musicCoverQuality(raw)` (an integer 1–100, else 75 with a log
   line) and `extractEmbeddedCover(id, path, signal)`, which returns `{ path, width, height } |
   null`.
3. **Filing.** `music-file.job.ts` passes the quality. There is no other change.
4. **`music_tag.py` `coverOnly`**. With the flag set, load the file and remove only the front
   cover(s) of step 1's definition:
   - MP3: APIC type 3 frames;
   - FLAC: `clear_pictures` limited to type 3, keeping other types;
   - Ogg: `METADATA_BLOCK_PICTURE` entries of type 3;
   - MP4: `covr`.

   Then add the new one and `save()`. Never call the code paths that rebuild text tags. `tags` in
   the request is ignored.
5. **Retag cover-only branch.** When `details.coverOnly`:
   - (a) `extractEmbeddedCover`;
   - (b) when it was found and `min(w, h) >= coverSize`, the source is the extracted picture;
   - (c) otherwise call `stageMusicRetagCover(id)` inside `sendOrStop`. `download_gone` abandons
     the item, as for the other reports. A returned path is the source;
   - (d) otherwise, when (a) found any picture, use it;
   - (e) otherwise report `NO_COVER` with no `reasonKey`. Write nothing and do not even compute
     the post-hash.

   Run the pre-checks first, as today: `MISSING` and `FAILED` still win over `NO_COVER`. Prepare
   the chosen source with `prepareMusicCover(…, coverQuality)` and write with `coverOnly: true`.
   A failed `prepare` on a found source falls through to the next source.
6. **Full retag.** It passes `coverQuality` to `prepareMusicCover` and is otherwise unchanged.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta:

- `MusicFileDetails.coverQuality: Int!`;
- `MusicRetagItemDetails.coverQuality: Int!` and `coverOnly: Boolean!`;
- `stageMusicRetagCover(id: Int!): String`, called with the service token;
- `musicRetagItemFinished(id, outcome: NO_COVER, reasonKey: null)`.

Every error condition:

- `stageMusicRetagCover` returns `null`: not an error, go to REQ-7's next source.
- `stageMusicRetagCover` answers `error.music.download_gone`: abandon silently, as
  `music-retag.job.ts` already does for the other reports.
- Any other transport failure on `stageMusicRetagCover`: `sendOrStop`'s existing retry and stop
  behaviour.
- `coverQuality` missing, not an integer or outside 1–100: 75 and a log line (NFR-6), never a
  failure.
- `coverOnly` missing: treat as `false` and log.

The delta is read-only. If it is wrong, stop and report.

## Tests

Owed under Article IX (every one of these fails silently):

- `src/music/cover.spec.ts` (rewrite the `138` cases):
  - a square 400 px quality-95 JPEG with side 500 comes out re-encoded (REQ-3);
  - the written file's quantization tables, read back through Pillow, equal those of
    `quality=N` at 50, 75 and 95 (REQ-4; this stands in for `identify %Q`, which the image
    lacks);
  - a 1200×800 source with side 500 gives 500×500;
  - a 300 px source with side 500 stays 300 px (never enlarged);
  - `musicCoverQuality` gives 75 for 0, 101, `"75"` and `null`.
- `src/music/write-tags.spec.ts` (extend, real mutagen over the four real containers): after a
  `coverOnly` write, every tag, frame, comment or atom except the front cover is equal to before,
  `PERCEPTOR_*` included. A second, non-front picture (a back cover) survives. The picture is the
  new one (REQ-6, NFR-7).
- `src/music/cover.spec.ts` or a new `extract` spec: the front cover is extracted from each
  container; a back-cover-only file answers not found.
- `src/jobs/music-retag.job.spec.ts` (extend), REQ-7's order:
  - a large embedded picture never calls `stageMusicRetagCover` (AC-4);
  - a small one calls it and uses the returned path;
  - `null` from it falls back to the small embedded picture;
  - nothing anywhere reports `NO_COVER` and leaves the file's sha256 unchanged (AC-6);
  - `download_gone` from it reports nothing;
  - a missing file still reports `MISSING` before any extraction.

Not owed: `music-file.job.ts`'s one-argument change (covered by the typecheck and `cover.spec.ts`).

## Done when

```bash
bin/build dev worker
bin/cli worker npx tsc --noEmit
bin/npm worker run test
bin/comments worker
```

All green inside the rebuilt image (`python3 -c "import PIL"` succeeds in the container).

## Amendments 0.2.0

### Scope

This slice makes a cover-only item copy, byte for byte, the picture of the file `api` names in `coverCopyFrom` (spec § Amendments 0.2.0,
REQ-14), and, when there is none to copy, take the largest picture among `coverCandidates`. `api` decides which files those are. The full retag, the filing, the Python scripts and the image are unchanged. Writes are confined
to `services/worker/` and this directory.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/api/music-retag-reports.ts` | Modified | `coverCopyFrom?: string \| null` and `coverCandidates?: string[]` on `MusicRetagItemDetails`, and in the query |
| `src/jobs/music-retag.job.ts` | Modified | `chooseCover()` tries the copy first, then the largest candidate |
| `src/jobs/music-retag.job.spec.ts` | Modified | Cases below, and the header comment |
| `src/music/cover.spec.ts` | Modified | Byte-equality case with the real scripts |

### Existing code to reuse

- `extractEmbeddedCover()` (`src/music/cover.ts`) writes the embedded picture's bytes to a temporary file unchanged. Its result is a
  `PreparedCover`, so it can be returned as the chosen cover as it is. It also returns `width` and `height`, which is all the measuring needs.
- `retag()`'s `finally` already releases the chosen cover. `chooseCover()`'s own `finally` releases only the file's own embedded picture:
  the copy must not go through it.
- `isInsideRoot()` and the `lstat` regular-file check, as `retag()` does for the target path.

### Steps

1. Add both fields to the interface and to the GraphQL query.
2. In `retag()`, for a cover-only item, read `details.coverCopyFrom`. A non-empty string is used. Null or absent means none, silently. Any
   other value is logged and ignored, as `renameTo` is.
3. In `chooseCover()`, before reading the file's own picture: when there is a copy path, check that it resolves inside `outputRoot` and is
   a regular file and not a link, call `extractEmbeddedCover()` on it, and return that picture **without** `prepareMusicCover()`. No call to
   `stageMusicRetagCover()`.
4. When any of that fails, throws or finds no picture, log a warning naming the path and go on with step 5. It never fails the item.
5. Replace "the file's own picture" by the album's largest: extract each candidate in order, with step 3's path checks, and keep only the
   one with the longest shorter side, a tie keeping the earlier one. Release every other temporary picture as soon as it loses. A candidate
   that is missing, refused or unreadable is logged and skipped. The item's own file is the exception: when reading its picture throws, the
   item fails with `error.music.retag_failed`, as today.
6. A missing or malformed `coverCandidates`, or one with no usable path, is logged and means the item's own file alone.
7. The rest of the order is today's, on that picture: large enough, else `stageMusicRetagCover()`, else that picture at any size, else
   `NO_COVER`. The existing `finally` releases it.
8. Everything after the choice stays: `writeMusicTags` with `coverOnly: true` and the audio check before and after.

### Contract obligations

- Consumes `MusicRetagItemDetails.coverCopyFrom: String`, relative to `outputRoot`, null for the first file and for a full retag.
- Consumes `MusicRetagItemDetails.coverCandidates: [String!]!`, relative to `outputRoot`, by disc and position, empty for a full retag.
- No new error to handle. `error.music.download_gone` still means abandon.
- The query fails against an `api` without the fields, so this slice is not run against an older `api`.

### Tests

`src/jobs/music-retag.job.spec.ts`, in `describe('handleMusicRetag, cover only')`. Owed: every failure here leaves a mixed album that reads
`RETAGGED`.

- With `coverCopyFrom`, the extraction reads that file, `writeMusicTags` gets the extracted picture's path, and neither `prepareMusicCover`
  nor `stageMusicRetagCover` is called, even when the file's own picture is large enough. The temporary picture is removed afterwards.
- A copy with no picture, one whose extraction throws, a missing file, a link and a path outside the library each log and go on
  with the candidates.
- With nothing to copy: a 300 px picture in the item's own file loses to a 1000 px one in a later candidate; the shorter side decides, not
  the longer one; a tie keeps the first; `stageMusicRetagCover` is not called when the largest is big enough.
- With every candidate too small, the staged cover is used; with none staged, the largest candidate is.
- A missing or unreadable candidate is skipped; a missing `coverCandidates` uses the item's own file, so the existing cases keep passing.
- No temporary picture is left behind in any of these cases.
- An item that is not cover-only ignores both fields.

`src/music/cover.spec.ts`, with the real Pillow and mutagen: for each of the four containers, a picture extracted from one file, written
with `coverOnly` into another that held a different one, and extracted again has the same bytes.

Fault injection: passing the copy through `prepareMusicCover()`, or keeping the first candidate instead of the largest, must fail a case.

### Done when

```bash
bin/cli worker npx --no -- tsc --noEmit
bin/npm worker run test
bin/comments worker
```

All pass inside the worker image, with `cover.spec.ts` not skipped.
