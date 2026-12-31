---
title: One cover picture for every track of an album — worker slice
service: worker
last_updated: 2026-12-31
status: Implemented            # Draft | Approved | Implemented
---

# PLAN: One cover picture for every track of an album — `worker` (`worker/plan.md`)

## Scope

The worker reads the fingerprint of a library music file's front cover: after filing it, adopting it or retagging it, and for each item of
the library check. It only reports. `api` compares fingerprints, decides a retag and tracks the check.

This slice adds no write to the library.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/worker/python/music_cover.py` | Modified | Operation `fingerprint` |
| `services/worker/src/music/cover.ts` | Modified | `readCoverFingerprint(path, signal)` |
| `services/worker/src/music/cover.spec.ts` | Modified | Tests over the four containers |
| `services/worker/src/api/music-file-reports.ts` | Modified | `MusicFileCover`; `musicTrackFiled` sends `cover` |
| `services/worker/src/api/music-retag-reports.ts` | Modified | `musicRetagItemFinished` sends `cover` |
| `services/worker/src/api/music-cover-check-reports.ts` | New | `musicCoverCheckItem`, `musicCoverCheckItemFinished` |
| `services/worker/src/jobs/music-file.job.ts` | Modified | Reads the fingerprint before `reportFiled` |
| `services/worker/src/jobs/music-retag.job.ts` | Modified | Reads it once the file was written |
| `services/worker/src/jobs/music-cover-check.job.ts` | New | The check's job |
| `services/worker/src/jobs/music-cover-check.job.spec.ts` | New | Tests |
| `services/worker/src/queue/types.ts`, `src/index.ts` | Modified | `MUSIC_COVER_CHECK_JOB = 'music-cover-check'`, `{ checkItemId: number }`, and its dispatch |

## Existing code to reuse

- `front_cover(path, container)` in `music_cover.py` picks the front cover in every container. Do not write a second reader.
- `runCoverScript` and `musicTagContainer`, as `extractEmbeddedCover` uses them.
- `sendOrStop` (`src/jobs/send-or-stop.ts`) and `deliverReport`, for a claim or report that is refused or lost.
- `isInsideRoot` and the `lstat(…).isFile()` guard of `extractFromLibrary` in `music-retag.job.ts`.

## Steps

1. **Python.** `fingerprint` answers `{ "sha256": <hex> }` of `front_cover()`'s bytes, or `{ "sha256": null }` when there are none. It does
   not decode the picture and writes no file. An unreadable file raises, as today.
2. **`readCoverFingerprint(path, signal)`** answers `{ sha256: string | null }` and throws when the file cannot be read or its extension has
   no known container. Check the answer: null or 64 lower-case hex characters, otherwise throw.
3. **Filing.** A helper in `music-file.job.ts` calls it and turns any error into `null`, logged. Use it for all three `reportFiled` calls:
   the filed file, the held file and the one that appeared before placement. The path is the file in the library, `join(outputRoot, …)`,
   read after placement, so a failed read can no longer fail the filing. Pass a signal that is never aborted: the file is already placed.
   Update the log line that says a held file is adopted "without opening it". It is now read, still never written.
4. **Retag.** In `retag()`, read it for `RETAGGED`, from the path the file holds after a rename, and for `ERROR_MUSIC_RETAG_AUDIO_CHANGED`
   and a failed tag write, where the file may have changed. Leave it null for `MISSING`, `NO_COVER` and `ERROR_MUSIC_RETAG_UNWRITABLE`:
   nothing was written. `RetagResult` carries it. An error reads as null and never changes the outcome.
5. **Check job.** Validate the payload. Claim with `sendOrStop`. Then:
   - a path outside `outputRoot`, or not a regular file: `FAILED`;
   - `ENOENT` or `ENOTDIR`: `MISSING`;
   - any other error: `FAILED`, logged with the path;
   - else `READ` with the cover.

   Nothing between the claim and the report may throw: a job that dies leaves the check `RUNNING` until the next boot.
6. **Dispatch** in `index.ts`, on the existing `music-convert` worker. `api` sets the priority. The worker does nothing about it.

## Contract obligations

Retype by hand from `../spec.md` § GraphQL Contract Delta:

- `musicTrackFiled(…, cover: MusicFileCoverInput)` and `musicRetagItemFinished(…, cover: MusicFileCoverInput)`. `cover: null` means "not
  read" and `{ sha256: null }` means "no picture". Never send one for the other.
- `musicCoverCheckItem(id)` claims the item: there is no started mutation. `error.music.download_gone` ends the job silently.
- `musicCoverCheckItemFinished(id, outcome, cover)`, with `cover` only for `READ`.

The delta is read-only. If it is wrong, stop and report.

## Tests

Owed under Article IX:

- `cover.spec.ts`, with real files: one picture embedded in MP3, Opus, FLAC and M4A gives one hash, equal to the SHA-256 of the picture's
  bytes; no picture gives null; a back cover alone gives null (not M4A, which has no picture types); a corrupt file throws; a picture
  Pillow cannot decode still has a hash.
- `music-cover-check.job.spec.ts`: every outcome above; the file's bytes and modification time are unchanged; a refused claim reports
  nothing; an unexpected error reports `FAILED`.
- `music-file.job.spec.ts` and `music-retag.job.spec.ts`: a failed read still reports `filed` or `RETAGGED`, with `cover: null`; an adopted
  file reports its fingerprint; `UNWRITABLE` and `NO_COVER` send null.

Not owed: the dispatch line and the GraphQL strings, covered by the live check.

## Done when

```bash
bin/cli worker npx --no -- tsc --noEmit
bin/npm worker test
bin/comments worker
```

`tsc` has 0 errors and every test passes. Run the tests in the worker container: elsewhere the cover tests skip themselves.
