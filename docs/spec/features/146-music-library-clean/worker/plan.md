---
title: Music Library Clean — worker slice
service: worker
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Music Library Clean — `worker` (`worker/plan.md`)

## Scope

The `worker` owns the one deletion this feature makes: removing a single music file Perceptor
filed, under Article XII exception 5 (`docs/constitution.md` v1.13.0). It runs a new `music-clean`
job on the existing `music-convert` queue and worker (concurrency 1). The job asks `api` for the
item, re-checks the path on disk, `unlink`s one file and reports one outcome.

It does **not** decide anything else, all of which belongs to `api`:

- which tracks are covered;
- whether a track is adopted;
- what the track reads afterwards;
- whether the album is removed;
- whether the media server is notified.

It never removes a directory, never touches any other file in the folder, and never deletes on
any doubt about the path.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` | Modified | `MUSIC_CLEAN_JOB = 'music-clean'`, `MusicCleanJob = { cleanItemId: number }` |
| `src/index.ts` | Modified | dispatch `MUSIC_CLEAN_JOB` in the existing `musicConvertWorker`, beside `MUSIC_RETAG_JOB`; widen its generic |
| `src/api/music-clean-reports.ts` | New | `musicCleanItem`, `musicCleanItemStarted`, `musicCleanItemFinished`, retyped by hand |
| `src/music/clean-target.ts` | New | pure-ish path check: real-path containment, regular file, not a link |
| `src/jobs/music-clean.job.ts` | New | the handler; the only `unlink` under the destinations root |
| `src/i18n/error-keys.ts` | Modified | `ERROR_MUSIC_CLEAN_REFUSED`, `ERROR_MUSIC_CLEAN_FAILED` |

## Existing code to reuse

- `src/jobs/music-retag.job.ts`: the job's whole skeleton. Reuse `sendOrStop` (the
  `download_gone` → silent, other `KeyedError` → log and stop posture) by moving it to a shared
  module both jobs import, not by copying it. Reuse the details → started → work → finished order
  and the `ENOENT`/`ENOTDIR` → `MISSING` mapping.
- `src/api/music-retag-reports.ts`: how a service-only query/mutation pair is typed and called
  through `src/api/graphql-client.ts` (`KeyedError` mapping).
- `src/paths/is-inside-root.ts`: the lexical first gate. It is **not** sufficient on its own,
  because it does not follow symbolic links. See step 3.

## Steps

1. Queue type and dispatch. A malformed payload logs and returns, as `handleMusicRetag` does.
2. `src/api/music-clean-reports.ts`: `MusicCleanItemDetails = { id, outputRoot, relativePath,
   albumFolder }`, `MusicCleanOutcome = 'DELETED' | 'MISSING' | 'REFUSED' | 'FAILED'`.
3. `checkCleanTarget(outputRoot, albumFolder, relativePath)` returns `ok` with the absolute path,
   `missing`, or `refused`. Every condition below must hold, else `refused`:
   - `outputRoot` is absolute; `albumFolder` and `relativePath` are non-empty and relative;
   - lexically, `join(outputRoot, albumFolder)` is strictly inside `outputRoot`, and
     `join(outputRoot, relativePath)` is strictly inside the album folder (`isInsideRoot`, and not
     equal to it);
   - `realpath(outputRoot)` = R, and `realpath(albumDir)` = A, which lies strictly inside R;
   - `realpath(dirname(file))` = P, which equals A or lies inside it. This allows `disc_folders`
     sub-folders and rejects a linked parent directory;
   - `lstat(file)` is a regular file. A symbolic link, even to a file inside A, is `refused`, and so
     is a directory.

   `ENOENT`/`ENOTDIR` on the file itself is `missing`. On the album folder or a parent, it is also
   `missing`: nothing is there to delete. Any other error is `refused`.
4. `handleMusicClean(job)`:
   - `musicCleanItem(id)` then `musicCleanItemStarted(id)` through `sendOrStop`;
   - `checkCleanTarget`: `missing` reports `MISSING`; `refused` reports
     `REFUSED`/`clean_refused` and logs the path at error level;
   - `ok`: `unlink(absolutePath)` reports `DELETED`. An `ENOENT` race reports `MISSING`; any other
     error reports `FAILED`/`clean_failed` and logs the path and the error code;
   - a network failure of `musicCleanItemFinished` throws so BullMQ retries (the report is
     idempotent). An `unlink` already done stays done, and a re-run reports `MISSING`.
5. No cancellation subscription. An item already running always finishes.

## Contract obligations

Consumes `musicCleanItem(id)` → `{ id, outputRoot, relativePath, albumFolder }`,
`musicCleanItemStarted(id)`, `musicCleanItemFinished(id, outcome, reasonKey)`, and the job
`{ cleanItemId }` named `music-clean`. Errors it must handle:

- `error.music.download_gone` from any of the three: abandon silently, report nothing. This is
  also how `api` says "already settled, delete nothing" after a changed path, an adopted track or a
  missing `filePath`;
- any other refusal: log `[music-clean] <id>: api refused … with <key>, stopping` and stop;
- never send `clean_interrupted`: that one is `api`'s.

## Tests

Article IX requires all of these. A wrong delete is silent and cannot be undone.

- `src/music/clean-target.spec.ts`, on a real temp directory tree:
  - a filed file → `ok`; a file in a disc sub-folder → `ok`;
  - `relativePath` with `..` reaching a sibling album → `refused`;
  - the file is a symbolic link to a file outside, and to a file inside the album → both
    `refused`, and both the link and its target survive;
  - the album folder's parent is a symbolic link pointing outside `outputRoot` → `refused`;
  - the album folder itself is a symbolic link → `refused`;
  - the target is a directory → `refused`, and the directory survives;
  - missing file and missing album folder → `missing`;
  - `relativePath` equal to `albumFolder` → `refused`.
- `src/jobs/music-clean.job.spec.ts`:
  - `ok` deletes exactly that file, and siblings, the folder and `cover.jpg` survive;
  - `refused` reports `clean_refused` and deletes nothing;
  - `download_gone` from `musicCleanItem` deletes nothing and reports nothing;
  - an `unlink` `EACCES` reports `clean_failed`;
  - a re-run after the file is gone reports `MISSING`.
- `src/jobs/music-retag.job.spec.ts`: unchanged and passing after `sendOrStop` moves.

## Done when

```bash
bin/cli worker npx tsc --noEmit
bin/npm worker run test
bin/comments worker
grep -rn "unlink\|rm(\|rmSync\|rmdir" src/jobs/music-clean.job.ts
```

The last command finds one `unlink` and nothing else.
