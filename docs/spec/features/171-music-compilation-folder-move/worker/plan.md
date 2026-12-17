---
title: Music compilation switch moves the album folder — worker slice
service: worker
last_updated: 2026-12-17
status: Implemented            # Draft | Approved | Implemented
---

# PLAN: Music compilation switch moves the album folder — `worker` (`worker/plan.md`)

## Scope

The worker performs the move `api` decided: it checks the paths, creates the missing target parent
and does one `rename` of the album directory. It decides nothing about where the album goes and
never touches the database. It reuses `144`'s `music-album-rename` job; there is no new job, queue
or report. A title rename (`moveParent: false`) must behave exactly as today.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/api/music-album-rename-reports.ts` | Modified | `MusicAlbumRenameDetails` gains `musicRelative: string`, `moveParent: boolean`; the query selects them |
| `src/music/rename-target.ts` | Modified | `checkRenameTarget` gains the move mode |
| `src/music/rename-target.spec.ts` | Modified | move-mode tests on a real `mkdtemp` tree |
| `src/jobs/music-album-rename.job.ts` | Modified | passes the two new fields; creates the target parent before the `rename` |
| `src/jobs/music-album-rename.job.spec.ts` | Modified | parent creation and failure reporting |

## Existing code to reuse

- `src/music/rename-target.ts` — the real-path, symbolic-link and "already done" logic; the move
  mode is a second branch of the same function, not a second file.
- `src/paths/is-inside-root.ts` — the containment check.
- `src/jobs/send-or-stop.ts` and `deliverReport` — claim and report, unchanged.
- `ERROR_MUSIC_RENAME_REFUSED` / `ERROR_MUSIC_RENAME_FAILED` — the same two outcome keys; no new key.

## Steps

1. **Details type.** Add `musicRelative` and `moveParent` to `MusicAlbumRenameDetails` and to the
   `musicAlbumRename` selection. `MusicAlbumRenameOutcome` stays `'RENAMED' | 'FAILED'`.
2. **Check, move mode.** `checkRenameTarget(outputRoot, fromRelative, toRelative, move?)` where
   `move = { musicRelative }` when `moveParent` is true. With it:
   - `musicRelative` is relative, resolves strictly inside `outputRoot`, and its real path is a
     directory, not a symbolic link, inside the real `outputRoot`;
   - `dirname(from)` and `dirname(to)` each have the music folder as their direct parent (one
     segment below it, never deeper, never the music folder itself);
   - `basename(from) === basename(to)` and `dirname(from) !== dirname(to)`;
   - the source parent's real path is inside the real music folder; the source is a directory, not
     a link; the target does not exist;
   - the target parent either does not exist (`status: 'ok'` with `createParent: true`) or is a
     real directory, not a link, whose real path is `join(realMusic, segment)`.
   The "source gone and target present as a directory" case is `done`, as today (NFR-4). Without
   `move`, the function is unchanged, including the same-parent refusal.
3. **Job.** For `createParent`, `mkdir(join(realMusic, segment))` with no `recursive`; an `EEXIST`
   re-runs the check once (another filing may have made it), anything else is `FAILED` with
   `rename_failed`. Then `lstat` + `realpath` the parent again and refuse if it is a link or
   resolves elsewhere. Then the one `rename`. An `EXDEV` is `FAILED`, never a copy. Nothing is ever
   removed: a parent created before a failed rename stays (REQ-4), and the emptied source parent
   stays (REQ-5).
4. **Log line.** Keep the `${LOG} ${id}: RENAMED from -> to` line; add the kind of check
   (`move`/`rename`) so a support read of the logs can tell them apart.

## Contract obligations

Consumes `musicAlbumRename(retagId)` with `retagId`, `outputRoot`, `fromRelative`, `toRelative`,
`musicRelative`, `moveParent`; reports `musicAlbumRenamed(retagId, outcome, reasonKey)` with
`RENAMED`, or `FAILED` plus `error.music.rename_refused` (any failed check) or
`error.music.rename_failed` (the `mkdir` or the `rename` itself failed). `error.music.download_gone`
on either call abandons silently, as today. The worker never sends `UNCHANGED`.

## Tests

All in `src/music/rename-target.spec.ts` and `src/jobs/music-album-rename.job.spec.ts`, against a real
`mkdtemp` tree (Article IX, NFR-5). A weak check here writes outside the music folder with no error
anywhere.

- move from `Music/Recopilaciones/X` to `Music/Artist/X` with `Artist` missing: parent created,
  directory renamed, inode kept, `Recopilaciones` still present;
- move into an existing parent;
- refused: target exists; source is a symbolic link; target parent is a symbolic link (planted, to
  a folder outside the music folder); a parent nested two levels down; a changed last segment;
  `musicRelative` outside `outputRoot`; `musicRelative` a symbolic link;
- `done`: source gone, target directory present;
- a failed `rename` after creating the parent leaves the parent and reports `rename_failed`;
- every existing `moveParent: false` test passes unchanged, plus one asserting a parent change is
  still refused without `move`.

## Done when

```bash
bin/cli worker npx --no -- tsc --noEmit
bin/npm worker run test
bin/comments worker
```
