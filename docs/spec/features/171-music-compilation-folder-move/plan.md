---
title: Music compilation switch moves the album folder — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-17
status: Implemented            # Draft | Approved | Implemented
---

# PLAN: Music compilation switch moves the album folder (`plan.md`)

## Approach

This feature is `144` v0.2.0's title rename pointed at a different target. Nothing new is invented
for the move itself: the compilation switch creates the same `MusicAlbumRetag` row with the
`rename*` columns that a title change creates (`MusicRetagService.startRename`), the worker's one
directory renamer (`services/worker/src/jobs/music-album-rename.job.ts`) performs it, and
`MusicRetagService.renamed` rewrites `libraryFolder` and every `filePath` through the existing
`moveStoredPaths`, then creates the tag items through `createItems`. What changes is:

- **The target.** `MusicLibraryPathsService.renamedFolder` recomputes the last segment and keeps the
  parent. A new sibling method computes the opposite: keep the last segment (REQ-2), swap the
  parent for the compilations folder or the artist folder, reusing an existing folder that differs
  only in case through the existing private `reuseExisting` (REQ-3). Both use `albumFolder()`'s
  first segment rule, so filing and moving can never disagree about where an artist lives.
- **What is stored on success.** A title rename writes `titleOverride`; a compilation move writes
  `compilation`. A new `renameKind` column on the retag row says which, so `renamed` branches on it
  instead of guessing from which columns are set.
- **The worker check.** `services/worker/src/music/rename-target.ts` keeps its same-parent rule for a
  title rename and gains a `moveParent` mode: both parents are direct children of the music folder
  `api` names, the last segment is unchanged, and a missing target parent is created with one
  `mkdir`.
- **The Various Artists lock (REQ-14).** `services/api/src/music/various-artists-artist.ts`'s
  `isVariousArtistsArtist` is already the one place that answers "is this artist row *Various
  Artists*". It gains the Discogs identity (artist `194`, or a Discogs row named `Various`) and is
  reused for `compilationLocked` and for the refusal, rather than a second predicate.

The alternative was a dedicated `music-album-move` job and its own record. It was rejected: it
would duplicate the claim/report/orphan/progress machinery `144` already proves, and a second
directory renamer would break Article XII's "one place that renames a library folder" check.

### Decisions the spec did not cover

1. **Which music folder.** The target parent is a sibling of the current parent, inside the folder
   that holds it (the grandparent of `libraryFolder`), not inside the current `path_music`. An album
   filed before an administrator changed `path_music` therefore moves inside its own music folder
   instead of crossing to the new one, which could be another filesystem. `api` sends that folder to
   the worker as `musicRelative`.
2. **No-op before lock.** Asking for the value the album already has returns the album unchanged,
   even for a locked album asked `false`; the lock refuses only a real change from `true` to `false`.
3. **The Discogs identity widens the shared predicate.** `isVariousArtistsArtist` is also used by
   `140`'s catalog linker and `168`'s merge; both now also skip a Discogs *Various* row, which is
   what they were meant to do. The linker never linking a Various Artists row stays true for every
   catalog.
4. **Stored titles of a move.** A `COMPILATION` row stores the album's current effective title as
   `renameFromTitle` and its current `titleOverride` as `renameToTitle`, so the existing resolver's
   `renameToTitle ?? catalog title` already returns the effective title the contract promises, and
   `renamed` never writes `titleOverride` for that kind.
5. **Track artist links.** `TrackArtistLinksService.link` runs after `renamed` stores
   `compilation: true`, outside the transaction, as `MusicCompilationService.set` does today. Since
   `MusicModule` already imports `MusicAcquisitionModule`, the retag service cannot inject it; it
   exposes a listener that `MusicCompilationService` registers at module init.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | Article XII amendment (NFR-1, v1.22.0) and `docs/spec/graphql-contract.md`. No code that moves a folder to another parent is written before the constitution allows it. |
| 1 | `api` | Owns the migration, the new enum and fields, the move target and the lock. The worker and `web` read what it exposes. |
| 2a | `worker` | Consumes `musicRelative`/`moveParent`. Runs in parallel with 2b once step 1's schema is generated. |
| 2b | `web` | Consumes `compilationLocked`, `rename.kind`/`toCompilation` and the new error key. Parallel with 2a. |
| 3 | `[verify]` | The manual pass needs all three. |

2a and 2b touch disjoint files and share only the frozen contract, so they run in parallel. The
worker may be written before `api` lands, but cannot be exercised until it does: an old `api`
answers the new query fields with a validation error.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`setMusicAlbumCompilation` returns the old flag on a move.** From inside `web` it looks like the
  mutation "didn't work". It is right: the flag is stored only once the move succeeds (REQ-7), and
  the page follows `lastRetag`. `web` must not optimistically show the new value.
- **No `UNCHANGED` from the worker.** `api` settles REQ-13 itself; the worker's
  `MusicAlbumRenameOutcome` stays `'RENAMED' | 'FAILED'`.
- **Reused error keys.** `rename_refused`/`rename_failed` are not split into move-specific keys; the
  wording differs only in `web`, by `rename.kind`. A new `error.music.move_*` key would need every
  consumer re-briefed.
- **`compilationLocked` is not `compilation`.** A locked album may read `compilation: false` (an
  album unmarked before this spec, AC-14). `web` disables the switch only when both are true.
- **`moveParent: false` must keep `144`'s exact check.** The worker must not loosen the same-parent
  rule for a title rename while adding the move mode.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`worker` and `web` (Article VIII).

## Migrations

1. `<timestamp>_171_music_compilation_folder_move` — adds enum `MusicAlbumRenameKind`
   (`TITLE`, `COMPILATION`), `MusicAlbumRetag.renameKind MusicAlbumRenameKind NOT NULL DEFAULT
   'TITLE'` and `MusicAlbumRetag.renameToCompilation BOOLEAN NULL`.
2. Backfill: none. Every existing row is a title rename or no rename at all, which the default
   states; `rename` is still null in GraphQL for a row with no `renameFromTitle`.

Reversibility: dropping the two columns and the enum is safe while no `COMPILATION` row exists. Once
one does, a rollback would read it as a title rename and write its `renameToTitle` back as the hand
title on a replay. Roll back only with no `QUEUED`/`RUNNING` retag.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| `renamed` keeps writing `titleOverride` for a move | Silent: the album's hand title is replaced by whatever `renameToTitle` held; nothing errors | Decision 4 makes the value harmless, and the `api` slice owes a test that a `COMPILATION` `renamed` leaves `titleOverride` and writes `compilation` |
| The flag is stored before the move | Silent: tags and DB say "compilation", files sit in the artist folder, which is today's bug | REQ-7 test: `set` on a filed album leaves `compilation` unchanged until `renamed(RENAMED)` |
| Target computed differently from filing | Silent: a later track of the album is filed into a second folder spelled differently | Both go through `albumFolder()`'s first segment and `reuseExisting`; test the case-insensitive reuse (AC-3) |
| Worker loosens the title-rename check | Silent: a title rename could move an album to another parent with no Article XII basis | `moveParent: false` tests in `rename-target.spec.ts` stay unchanged and must still pass |
| A parent created by `mkdir` follows a symbolic link | A library write lands outside the music folder, no error | Worker checks the parent with `lstat` and `realpath` after `mkdir`, test with a planted link (NFR-5) |
| Media server sees the album gone but not where it went | Silent: Jellyfin/Plex drop the album until a full scan | `afterRun` notifies both parents for `COMPILATION` (REQ-10); verified in AC-9 |
| `compilationLocked` resolver costs a query per album in lists | Slow pages, no error | `web` asks for it on the album page query only; the resolver is a `@ResolveField` loaded on demand |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api run test -- music-compilation music-retag music-library-paths various-artists
bin/cli worker npx --no -- tsc --noEmit
bin/npm worker run test -- rename-target music-album-rename
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments
bin/cli api npx prisma migrate status
```

Manual pass on the dev stack (music lands in `Music-dev`):

1. Register a soundtrack credited to one artist (album 4479-like), acquire it, mark it as a
   compilation: the retag shows the move, `ls Music-dev/Recopilaciones/` holds it, `stat` shows the
   same inodes, `Music-dev/<Artist>/` still exists (AC-2, AC-13).
2. Unmark it: it returns to the artist folder; with the artist folder renamed to lower case by hand
   beforehand, it returns to that folder (AC-1, AC-3).
3. Create the target folder by hand and switch: inline `rename_target_exists`, then
   `bin/mysql -e 'select compilation, libraryFolder from music_albums where id=…'` unchanged (AC-4).
4. Switch, and create the target before the worker runs (stop `worker` with
   `docker compose stop worker`, switch, `mkdir`, start it): the retag reads the *mover* failure
   (AC-5).
5. Register a MusicBrainz *Various Artists* compilation: the switch is checked and disabled; send
   `setMusicAlbumCompilation(…, false)` from the GraphQL playground: `compilation_locked` (AC-12).
6. An album with all tracks adopted, and one with nothing filed (AC-6, AC-7); the off/on fix of an
   album switched earlier (AC-8, AC-14).
7. With Jellyfin configured, watch `bin/cli api` logs for two folder notifications (AC-9); kill the
   worker after the rename (`docker compose kill worker` while a large album moves) and restart
   (AC-10).
