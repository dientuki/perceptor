---
title: Music compilation switch moves the album folder — api slice
service: api
last_updated: 2026-12-17
status: Implemented            # Draft | Approved | Implemented
---

# PLAN: Music compilation switch moves the album folder — `api` (`api/plan.md`)

## Scope

`api` decides everything about the move: whether the switch is allowed (REQ-14's lock), where the
album goes (REQ-2, REQ-3), whether the target is free (REQ-6), when the flag is stored (REQ-7), and
what happens after (retag items, track artist links, media server and device notifications). It
owns the migration and every new GraphQL field. It does **not** touch the disk: the library root is
mounted read-only here, the worker creates the parent and renames. Nothing in this slice writes
under the destinations root (Article XII Check).

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | enum `MusicAlbumRenameKind`; `MusicAlbumRetag.renameKind` (default `TITLE`), `renameToCompilation Boolean?` |
| `prisma/migrations/<ts>_171_music_compilation_folder_move/` | New | the migration above |
| `src/music/various-artists-artist.ts` | Modified | Discogs identity added; artist input gains `source`/`sourceId` |
| `src/music/various-artists-artist.spec.ts` | New (or Modified if present) | predicate tests |
| `src/music/music-compilation.service.ts` | Modified | lock, unfiled path, move path, same-folder path |
| `src/music/music-compilation.service.spec.ts` | Modified | REQ-6/7/9/13/14 cases |
| `src/music/music-album.resolver.ts` | Modified | `compilationLocked` `@ResolveField` |
| `src/music/entities/music-album.entity.ts` | Modified | `compilationLocked: Boolean!` field declaration |
| `src/music-acquisition/music-library-paths.service.ts` | Modified | `movedFolder(albumId, compilation)` |
| `src/music-acquisition/music-library-paths.service.spec.ts` | Modified | target tests |
| `src/music-acquisition/music-retag.service.ts` | Modified | `RenameFacts` gains `kind`/`toCompilation`; `claimRename`, `renamed`, `afterRun`, the `rename` view branch on kind |
| `src/music-acquisition/music-retag.service.spec.ts` | Modified | `renamed` for `COMPILATION` |
| `src/music-acquisition/entities/music-album-retag.entity.ts` | Modified | `MusicAlbumRenameKind` enum, `MusicAlbumRename.kind`/`toCompilation`, `MusicAlbumRenameDetails.musicRelative`/`moveParent` |
| `src/music-acquisition/testing/music-prisma.fake.ts` | Modified | the two new columns in the row factory |
| `src/i18n/error-keys.ts` | Modified | `MUSIC_COMPILATION_LOCKED: 'error.music.compilation_locked'` |
| `src/music-acquisition/music-album-title.service.ts` | Modified | passes `kind: 'TITLE'` to `startRename`/`createRetag` (no behaviour change) |

## Existing code to reuse

- `MusicRetagService.startRename` / `createRetag({ rename: … outcome: 'UNCHANGED' })` — the move is a
  retag with `rename*` columns, exactly as a title change; `busyReason` and `lockAlbum` already run
  inside them.
- `MusicRetagService.moveStoredPaths` — rewrites `libraryFolder` and every `filePath` prefix in the
  transaction; it is already parent-agnostic (exact `"<from>/"` prefix).
- `MusicRetagService.createItems` / `enqueue` / `afterRun` — tag items after the move, the
  `UNCHANGED`-with-no-item completion, `oweDeviceRebuilds` (REQ-10's phone half).
- `MusicFilingService.notifyFolder` — called once per parent for a `COMPILATION` move.
- `MusicLibraryPathsService.targetTaken` — the `api`-side `stat` of REQ-6, unchanged.
- `MusicLibraryPathsService.reuseExisting` (private) — the case-insensitive folder reuse filing
  uses; `movedFolder` calls it for the one parent segment.
- `albumFolder()` / `safeSegment()` in `library-path.ts` — the first segment of `albumFolder()` is
  the parent rule; do not re-derive it. Extracting the first-segment expression into an exported
  `albumParentSegment(input)` used by both is fine.
- `effectiveArtistName` (`169`) — the artist folder name, as in `folderFor`.
- `MusicConvertQueueService.enqueueAlbumRename` — the one producer of the worker job.
- `TrackArtistLinksService.link` — called after a successful move to `true`, as today.
- `isVariousArtistsArtist` — the one Various Artists predicate (REQ-14); extend, don't duplicate.

## Steps

1. **Migration.** Add the enum and two columns; run `bin/cli api npx prisma migrate dev --name
   171_music_compilation_folder_move`; add the columns to `music-prisma.fake.ts`.
2. **Entities and keys.** `MusicAlbumRenameKind` (registered as `MusicAlbumRenameKind`),
   `MusicAlbumRename.kind`/`toCompilation`, `MusicAlbumRenameDetails.musicRelative`/`moveParent`,
   `MusicAlbum.compilationLocked`, `ERROR_KEYS.MUSIC_COMPILATION_LOCKED`. Descriptions as in the
   spec's SDL.
3. **Predicate.** `isVariousArtistsArtist` takes `source` and `sourceId` too and also returns true
   for `source === DISCOGS && (sourceId === '194' || name === 'Various')` and for a `DISCOGS`
   catalog link with `sourceId === '194'`. Judge `name`, never `nameOverride`. Update the two
   existing callers' selects (`music-catalog-link.service.ts`, `music-artist-merge.service.ts`).
4. **`compilationLocked` resolver.** In `music-album.resolver.ts`, load the album's artist with
   `mbid`, `name`, `source`, `sourceId`, `catalogLinks { source, sourceId }` and return the
   predicate. Only when requested.
5. **Target.** `MusicLibraryPathsService.movedFolder(albumId, compilation)` returns
   `{ from, to, musicRelative } | null` (null when no `libraryFolder`). `from` is the normalized
   `libraryFolder`; `musicRelative` is `dirname(dirname(from))` (plan.md decision 1); the parent
   segment is the compilations folder (`music_compilations_folder` or default) or the effective
   artist name, through `safeSegment` and `reuseExisting(musicRelative, [segment])`; `to` is
   `musicRelative/parent/basename(from)`. Filing always writes `<music>/<parent>/<album>`; a
   `libraryFolder` with fewer than three segments cannot come from it, so `movedFolder` returns
   `to === from` for one (no move, the flag is stored as REQ-13) and logs a warning.
6. **`renamed` by kind.** `RENAME_COLUMNS` writes `renameKind` and `renameToCompilation`. In
   `renamed`, for `RENAMED`/`UNCHANGED` of kind `COMPILATION`, write
   `compilation: run.renameToCompilation` instead of `titleOverride` in the same transaction.
   `FAILED` is unchanged: nothing written. After the transaction, when the album is now a
   compilation, call the track artist linking. `TrackArtistLinksService` lives in `MusicModule`,
   which already imports `MusicAcquisitionModule` (`MusicCompilationService` injects
   `MusicRetagService`), so `MusicRetagService` cannot inject it. Instead `MusicRetagService` gets
   `onCompilationMoved(listener: (albumId: number) => Promise<void>)`, and
   `MusicCompilationService.onModuleInit` registers `trackArtists.link`. A listener that throws is
   logged and never fails the report.
7. **`claimRename`.** Also returns `moveParent: run.renameKind === 'COMPILATION'` and
   `musicRelative: dirname(dirname(renameFromFolder))` for every kind (the worker ignores it when
   `moveParent` is false). Nothing new is stored for it.
8. **`afterRun`.** For `RENAMED` of kind `COMPILATION`, `notifyFolder(dirname(from))` and
   `notifyFolder(dirname(to))`; title renames unchanged.
9. **The `rename` view.** Return `kind` and `toCompilation`; the title fields keep today's
   expression (plan.md decision 4 makes it right for a move).
10. **`MusicCompilationService.set`.** Order inside the transaction under `lockAlbum`:
    owned → equal (return unchanged) → locked and `compilation === false` → `MUSIC_COMPILATION_LOCKED`
    conflict → `busyReason` → no `libraryFolder`: store the flag and link artists as today, no retag
    (adoption also fixes `libraryFolder`, so an album holding only adopted files takes the move path
    and moves with no tag item, AC-6) → `movedFolder`: `to === from` → `createRetag` with `rename { kind: COMPILATION, outcome:
    UNCHANGED }` and store the flag in the same transaction (REQ-13); else `targetTaken` →
    `MUSIC_RENAME_TARGET_EXISTS`; else `startRename` with `kind: COMPILATION`, `toCompilation`,
    then `enqueueAlbumRename` after commit. Return the album as stored. `targetTaken` is a disk read:
    do it before opening the transaction, then re-run `busyReason` inside.
11. **Title service.** Pass `kind: 'TITLE'` everywhere it builds `RenameFacts`.

## Contract obligations

Exposes exactly the spec's SDL: `MusicAlbumRenameKind`, `MusicAlbumRename.kind!`/`toCompilation`,
`MusicAlbumRenameDetails.musicRelative!`/`moveParent!`, `MusicAlbum.compilationLocked!`, and
`setMusicAlbumCompilation` unchanged in signature. Errors: `error.music.compilation_locked`
(`ConflictException`), `error.music.rename_target_exists` (`ConflictException`, existing),
`retag_running`/`retag_busy`/`clean_running` as today; outcome `reasonKey`s
`rename_refused`/`rename_failed` come from the worker. `setMusicAlbumCompilation` returns the stored
flag, never the requested one, while a move is pending.

## Tests

- `src/music/various-artists-artist.spec.ts` — MusicBrainz MBID, MusicBrainz link, the name in any
  catalog, Discogs `194` own and linked, Discogs `Various`, a real artist with a readable override,
  a real artist named `Various Something`, a non-Discogs artist named `Various` (false). A wrong
  predicate either locks a real artist's album or lets a Various Artists album land in a
  `Various Artists/` folder, silently.
- `src/music-acquisition/music-library-paths.service.spec.ts` — `movedFolder` both directions; last
  segment kept under `perceptor`, `album_year` and `disc_folders`; case-insensitive reuse of an
  artist folder; missing artist folder; `musicRelative` is the grandparent even when `path_music`
  changed; no `libraryFolder` → null.
- `src/music/music-compilation.service.spec.ts` — locked refusal writes nothing; equal is a no-op
  even when locked; occupied target refuses and writes nothing; a filed album keeps its flag until
  `renamed`; unfiled stores at once; same folder settles `UNCHANGED` and stores the flag.
- `src/music-acquisition/music-retag.service.spec.ts` — `renamed(RENAMED)` for `COMPILATION` writes
  `compilation`, moves paths, leaves `titleOverride`; `FAILED` writes nothing; `afterRun` notifies
  both parents; a `TITLE` rename is unchanged.

No test owed for the entity field declarations or the error key constant: a mistake there fails
typecheck or the GraphQL schema build loudly.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api run test
bin/cli api npx prisma migrate status
bin/comments api
```

All green, the migration applied, and `services/api/src/schema.gql` shows the spec's SDL.
