---
title: Music Phone Sync — worker slice
service: worker
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Phone Sync — `worker` (`worker/plan.md`)

## Scope

The `worker` runs the `music-device-rebuild` job: it makes one device folder hold exactly what
`api` says, using hardlinks into the library, `.m3u8` files and directories, and removes whatever
else is in that folder. This is the only filesystem write of the feature, and Article XII exception
6 (`docs/constitution.md` v1.18.0) covers it. Read that exception before writing code. The `worker`
does not resolve rules, know users, talk to Syncthing or decide what a device holds. `api` does all
of that. It never writes, renames or deletes a library file, never creates a symbolic link and
never copies.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` | Modified | `MUSIC_DEVICE_REBUILD_JOB = 'music-device-rebuild'`, `MusicDeviceRebuildJob = { rebuildId: number }` (hand copy of `api`'s) |
| `src/api/music-device-rebuild-reports.ts` | New | `musicDeviceRebuild`, `musicDeviceRebuildStarted`, `musicDeviceRebuildFinished` over `deliverReport` |
| `src/music/device-folder.ts` | New | the guard: resolve and check the device folder and each library source and target |
| `src/music/device-plan.ts` | New | pure: desired list + current tree listing → `{ link, relink, remove, rmdir, writePlaylists }` |
| `src/jobs/music-device-rebuild.job.ts` | New | claim, start, apply the plan, report |
| `src/index.ts` | Modified | dispatch `MUSIC_DEVICE_REBUILD_JOB` on the `music-convert` worker, beside `MUSIC_CLEAN_JOB` |
| `src/i18n/error-keys.ts`, `messages.en.ts` | Modified | `error.musicSync.link_failed`, `error.musicSync.rebuild_refused` |

## Existing code to reuse

- `src/jobs/music-clean.job.ts`: the job shape (payload validation, `sendOrStop` around claim and
  started, one report at the end). Copy it.
- `src/music/clean-target.ts`: the guard technique (`isAbsolute` checks, `isStrictlyInside`,
  `realpath` of the root and the folder, `realpath` of each target's parent, `lstat` of the final
  component). `device-folder.ts` follows it line for line where the rules match, and differs only
  where the spec does (below).
- `src/paths/is-inside-root.ts`: `isInsideRoot`, never a second implementation.
- `src/jobs/send-or-stop.ts`, `src/api/deliver-report.ts`, `src/api/music-clean-reports.ts`: the
  report wrappers. Copy the shape.
- `src/jobs/music-file.job.ts`: the scratch-then-`rename` pattern for the `.m3u8` (NFR-8).

## Steps

1. **Types and reports.** Retype from `../spec.md` § GraphQL Contract Delta:
   - `MusicDeviceRebuildDetails`: `rebuildId`, `outputRoot`, `deviceFolder`, `files[{
     libraryPath, devicePath }]`, `playlists[{ fileName, entries[] }]`;
   - the two mutations.

   `musicDeviceRebuild` answering `error.musicSync.device_gone` means abandon silently, as
   `download_gone` does for the clean.
2. **Guard** (`device-folder.ts`):
   - **The device folder.** `outputRoot` must be absolute. `deviceFolder` must be relative and
     strictly inside it after `resolve`. Create it with `mkdir -p` if missing. Then `realpath` it,
     and it must be strictly inside `realpath(outputRoot)`. Any component that is a symbolic link
     makes the real path differ, which is a refusal.
   - **Each library source** (`libraryPath`). It must be relative and strictly inside `outputRoot`,
     **not** inside the device folder. Its real parent must be inside the real root, and `lstat`
     must report a regular file, not a link. A source that is gone is skipped (it vanished since
     `api` looked), not a failure.
   - **Each target** (`devicePath` and `fileName`). It must be relative, with no `..` after
     normalization, and strictly inside the device folder. The parent directories are created one by
     one, and each created or existing component is checked with `lstat` to be a real directory
     and not a link.
3. **Listing.** Walk the device folder with `lstat`, never following links. Record files as
   `{ path, dev, ino, isFile, isSymlink }` and directories. Skip the `.stfolder` marker directory and
   Syncthing's own `.stversions`/`.syncthing.*`.
4. **Plan** (`device-plan.ts`, pure):
   - **link**: desired path absent;
   - **relink**: present, but its `dev`+`ino` differ from the source's (the library file was
     replaced);
   - **keep**: same inode;
   - **remove**: a regular file present but not desired, except `.m3u8` files that are desired;
   - **refuse**: a symbolic link anywhere in the folder, or a non-regular, non-directory entry.
     Never removed and never followed. It fails the rebuild with `rebuild_refused` after the rest
     is applied (AC-13);
   - **rmdir**: directories left empty after removals, deepest first, never the device folder
     itself or `.stfolder`.
5. **Apply.**
   - **link**: `fs.link(source, target)`.
   - **relink**: link to `<target>.perceptor-link`, then `rename` over the target, so the phone
     never sees the file missing.
   - **remove**: `fs.unlink` on the device path only.
   - **rmdir**: `fs.rmdir` (non-recursive, so a directory that is not empty fails harmlessly).
   - **playlists**: write `<fileName>.perceptor-part` (UTF-8, `#EXTM3U` then one relative path per
     line, `\n`), then `rename`. Remove a `.m3u8` not in the list.
   - **marker**: create the `.stfolder` directory if missing.

   An `EXDEV`/`EPERM`/`EACCES` on a link stops further links, applies the removals that are safe,
   and reports `link_failed`. It never falls back to `copyFile` (NFR-3).
6. **Job.** `handleMusicDeviceRebuild`: validate the payload, claim and start through `sendOrStop`,
   apply, then report `musicDeviceRebuildFinished(id, linked, removed, errorKey)`. `linked` counts
   link + relink, and `removed` counts files only. Log one line with the counts.
7. **Dispatch** in `index.ts` on the `music-convert` worker (concurrency stays 1).

## Decisions taken during implementation

- `deleteFolder: true` (spec 0.2.0): after the removals, `rmdir` `.stfolder` and then the device
  folder, never recursively. If anything was refused, the folder stays and the key is
  `rebuild_refused`.
- A device folder that already exists, is not empty and has no `.stfolder` is refused whole, and
  nothing in it is touched. The `worker` cannot see `path_devices`, so this is what stops a wrong
  `deviceFolder` from emptying a library folder. `.stfolder` is therefore created before the first
  link.
- Scratch names must be short and fixed, not `<target>` plus a suffix: a library file name can be
  near 255 bytes.

## Contract obligations

Consumes `musicDeviceRebuild(rebuildId)`, `musicDeviceRebuildStarted(rebuildId)` and
`musicDeviceRebuildFinished(rebuildId, linked, removed, errorKey)` exactly as in `../spec.md`, and
the job `{ rebuildId }` named `music-device-rebuild`. Error handling:

- `device_gone` on claim → abandon and report nothing;
- any other refusal of a report → log and stop, as in `146`;
- the `worker` sends only `link_failed` or `rebuild_refused` as `errorKey`, or `null`. It never
  sends `rebuild_interrupted`, which is `api`'s.

## Tests

Owed under Article IX. Every one runs against a real `mkdtemp` tree with real hardlinks and real
symbolic links, as `media-roots.service.spec.ts` and `clean-target.spec.ts` do, not mocks:

- `src/music/device-folder.spec.ts`:
  - refuses `..`, an absolute path, a device folder that is a symbolic link, a parent directory
    that is a link, a device folder outside `outputRoot`, and a library source inside the device
    folder;
  - a missing source is skipped.
- `src/music/device-plan.spec.ts`: link, keep (same inode), relink (the library file replaced under
  the same path, new inode), remove, playlist kept, symbolic link refused and never removed,
  `rmdir` order deepest first and never the root or `.stfolder`.
- `src/jobs/music-device-rebuild.job.spec.ts`:
  - after a full rebuild, every device file's inode equals its library file's;
  - an empty desired list removes every link and directory, and **every library file still exists
    with its content**;
  - a planted symbolic link to a library file leaves both the link and the file, and reports
    `rebuild_refused`;
  - a link failure (simulate `EXDEV` through an injected `link`) reports `link_failed`, and no file
    is ever copied;
  - the `.m3u8` holds the entries in order, and no `.perceptor-part` is left behind.

These are also the tests the constitution's sixth-exception check names. They must fail if the
guard is removed or the inode comparison is skipped (AC-16).

## Done when

```bash
bin/cli worker npx tsc --noEmit
bin/npm worker run test
bin/comments worker
grep -rn "symlink\|copyFile\|cp(" services/worker/src/jobs/music-device-rebuild.job.ts services/worker/src/music/device-*.ts
```

The checks pass, and the last `grep` prints nothing.
