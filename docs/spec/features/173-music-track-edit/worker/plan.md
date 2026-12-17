---
title: Edit a music track's title and artists by hand — worker slice
service: worker
last_updated: 2026-12-17
status: Implemented
---

# PLAN: Edit a music track's title and artists by hand — `worker` (`worker/plan.md`)

Read `../spec.md` (REQ-11, NFR-2b, § Amendment 0.2.0 delta, AC-13, AC-14), `../plan.md` and
`services/worker/CLAUDE.md` first.

## Scope

After the `music-retag` job has written the tags and verified the audio is unchanged, it renames the
file when the item carries `renameTo`, and reports the path it ended with. The `worker` never decides
a name: `api` computes `renameTo`. Writes stay inside `services/worker/`.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/api/music-retag-reports.ts` | Modified | `renameTo` in the item query and type; `renamedTo` argument of `musicRetagItemFinished` |
| `src/music/track-rename.ts` (+ `.spec.ts`) | New | the checked single-file rename |
| `src/jobs/music-retag.job.ts` (+ spec) | Modified | call it after the audio hash check; pass `renamedTo` to the finish report |

## Existing code to reuse

- `src/music/rename-target.ts` and `jobs/music-album-rename.job.ts`: the same shape of check, then one
  `rename`, with the `done` case for a rename that already happened.
- `src/paths/is-inside-root.ts`, and `music-retag.job.ts`'s own `lstat` regular-file check.
- `sendOrStop` for every report to `api`.

## Steps

1. Extend the GraphQL document and types in `music-retag-reports.ts` (a missing `renameTo` reads as
   null; log and treat an unrecognised value as null).
2. Write `track-rename.ts`: `renameTrackFile(outputRoot, relativePath, renameTo)` returns the path the
   file holds after (`renameTo` or the old one). It refuses (returns the old path, logs) unless the
   source is a regular file and not a link, both resolve inside `outputRoot`, both share one folder and
   one extension, and the target does not exist (`lstat` ENOENT). It uses one `rename`, never copies;
   an `EXDEV` or any other error keeps the old name. When the source is missing and the target exists
   as a regular file, it returns the target (a rename done before a crash).
3. In `music-retag.job.ts`, after a `RETAGGED` result and only when `coverOnly` is not true, call it
   and send the returned path as `renamedTo` only when it differs from `relativePath`. A refusal is
   not a failure.
4. When the source file is `MISSING` but `renameTo` exists, run the retag against the target and report
   `renamedTo` (the crash-recovery case in `../plan.md`).

## Contract obligations

Consumes `MusicRetagItemDetails.renameTo: String` (nullable) and sends
`musicRetagItemFinished(id, outcome, reasonKey, renamedTo)`. No new error key: a refused rename is a
success.

## Tests

`track-rename.spec.ts`: renames inside the folder; refuses a link, a different folder, a different
extension, an existing target, a path outside the root; returns the target when the source is gone and
the target exists. `music-retag.job.spec.ts`: renames only after the hash check passes; no rename for
`coverOnly`; the report carries `renamedTo`; a refused rename still reports `RETAGGED`.

## Done when

```bash
bin/cli worker npx --no -- tsc --noEmit
bin/npm worker run test
bin/comments worker
```

All green.
