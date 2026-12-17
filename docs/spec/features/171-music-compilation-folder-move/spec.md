---
title: Music compilation switch moves the album folder
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-17
last_updated: 2026-12-17
status: Implemented      # Draft | Approved | Implemented | Superseded
services: [api, worker, web]
---

# SPEC: Music compilation switch moves the album folder (`spec.md`)

## Context & Goal

`154-music-compilations-album-artist` gave every music album a stored `compilation` flag and an
owner switch on the album page (`setMusicAlbumCompilation`). Flipping it already does a lot: it
retags every file Perceptor filed, so `ALBUMARTIST` and `COMPILATION` follow the new value, and it
links the compilation's track artists. What it does not do is move the album. Filing (`128` REQ-4,
`albumFolder()` in `services/api/src/music-acquisition/library-path.ts`) places a compilation under
`<path_music>/<music_compilations_folder>/<Album>` and any other album under
`<path_music>/<Artist>/<Album>`, but the folder is fixed at the first filing, and `154` REQ-8 says in
so many words that changing the flag moves nothing. Today the album page shows that as a note beside
the switch ("La carpeta no se mueve al cambiar esto").

The result is a library that contradicts its own tags. An owner who unmarks a soundtrack that was
filed as *Various Artists* gets files tagged with the real artist sitting in `Recopilaciones/`, and
an owner who marks a mixtape as a compilation gets files tagged `Various Artists` sitting in the
artist's folder. The media server groups by tag, the filesystem by folder, and the user has to
move the folder by hand, outside Perceptor, after which `MusicAlbum.libraryFolder` and every track
`filePath` point at a path that no longer exists.

`144` v0.2.0 already built the machinery for the narrower case of a title change: one atomic
`rename` of the album directory by the worker's `music-album-rename` job, checked before it runs,
then `libraryFolder` and every `filePath` updated in one transaction, then the retag. Article XII's
seventh exception allows that rename only **inside the same parent**. This feature widens it by
exactly one case: the compilation switch moves the album folder between the compilations folder
and its artist's folder, both direct children of the music folder, still with one directory
`rename`, so the folder follows the flag the way the tags already do. Pipeline stages touched:
"Register title in DB" (the switch) and "Transcode"'s music filing/retag rows (where the folder
lives). It is not a new stage.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (The folder follows the flag)**: When an owner changes an album's `compilation` flag
      (`154` REQ-4) and the album has a library folder (`MusicAlbum.libraryFolder`), the album's
      folder must move to the parent the new flag gives: `music_compilations_folder` when it is now
      a compilation, its artist's folder when it is not. The move is **one `rename` of the album
      directory**: no file is copied, opened, written or deleted, every file keeps its inode, and
      everything inside goes with it (files Perceptor filed, adopted files, `Disc N/` subfolders,
      covers, a media server's sidecars), as `144` REQ-19 already accepts for a title change.
- [ ] **REQ-2 (Only the parent changes)**: The album folder's own name (its last segment) must stay
      exactly as it is on disk, whatever the layout, title or year in force now would compute. Only
      the parent changes. Track file names never change.
- [ ] **REQ-3 (Which artist folder)**: The new parent of a non-compilation is the album artist's
      folder as filing computes it today (`128` REQ-4/REQ-5, the effective artist name of `169`),
      directly under the music folder, reusing an existing folder whose name differs only in case,
      as filing already does. The switch never guesses another artist; an album whose album artist
      is *Various Artists* cannot be unmarked at all (REQ-14), so it never lands in a
      `Various Artists/` folder.
- [ ] **REQ-4 (Missing parent)**: When the new parent does not exist yet, it must be created (one
      directory, directly under the music folder) before the rename. A parent created this way is
      left in place if the rename then fails.
- [ ] **REQ-5 (Emptied parent stays)**: The old parent (the compilations folder or the artist
      folder) is never removed, even when the move leaves it empty (Article XII).
- [ ] **REQ-6 (Occupied target refuses the switch)**: When a directory or file already exists at the
      target path (decided 2026-12-17), the switch must be refused with
      `error.music.rename_target_exists` and nothing written: the flag, the tags, the track artist
      links and the folder stay as they were. The worker checks the target again before renaming;
      if it appeared in between, the move fails with `rename_refused` and the same holds.
- [ ] **REQ-7 (Flag only after the move)**: On an album with a library folder, the new flag must be
      stored only once the move succeeded, in the same transaction that updates `libraryFolder` and
      every track `filePath` under it. A move that fails finishes with nothing changed: no flag, no
      retag item, no track artist link, and the album page shows the reason. Until the move reports,
      the album page shows the flag as it is stored.
- [ ] **REQ-8 (Move, then retag)**: A switch on an album with a library folder is one retag of the
      album (`144` REQ-5..REQ-13, same record, same progress and outcome on the album page) whose
      first step is the move, exactly like a title change (`144` REQ-21): its tag items, which write
      the new `ALBUMARTIST` and `COMPILATION`, are enqueued only after the move succeeded, and
      everything `144` REQ-12 refuses while a retag runs is refused while this one is queued or
      running. An album whose tracks are all adopted still moves, with no tag item. `154` REQ-12's
      track artist linking runs after the move, as it runs after the flag today.
- [ ] **REQ-9 (No library folder, no move)**: An album with no library folder (nothing filed or
      adopted yet) stores the flag at once, as today, and its first filing uses it (`154` REQ-3).
- [ ] **REQ-10 (After a move)**: After a successful move, the media server must be notified once
      with each of the two parent folders (the old one, so it sees the album gone, and the new one),
      and every linked phone whose rules cover the album gets its folder rebuilt (`156`), as `144`
      REQ-22 does for a title change.
- [ ] **REQ-11 (The note goes)**: The album page's note that the folder does not move (`154` REQ-8)
      must be removed. While the switch's move is queued or running, the switch is disabled, as the
      title field is during a title change.
- [ ] **REQ-12 (Albums switched before this spec)**: No pass moves an album whose folder already
      disagrees with its flag (decided 2026-12-17). Its owner fixes it by switching the flag off and
      on again: the switch to the value the folder already matches computes the current folder as
      its target and moves nothing (REQ-13), and the switch back moves it.
- [ ] **REQ-13 (Same folder, no move)**: When the target path equals the current folder (an album
      already sitting where the new flag puts it), nothing is renamed; the switch behaves as a retag
      with an `UNCHANGED` move outcome, as `144` does for a title whose segment does not change.
- [ ] **REQ-14 (A Various Artists album stays a compilation)**: When the album's artist row is the
      catalog's *Various Artists* in any catalog (decided 2026-12-17), the album must not be
      unmarked: `setMusicAlbumCompilation(…, false)` is refused with
      `error.music.compilation_locked` and nothing written, and the album page shows the switch
      checked and disabled with a hint saying why. The artist row counts as *Various Artists* when
      any of these holds, the same identities `154` REQ-2/REQ-9 derive the flag from:
      - its MBID, or one of its MusicBrainz catalog links, is
        `89ad4ac3-39f7-470e-963a-56509c546377`;
      - its catalog name, normalized as the catalog linker normalizes artist names, is
        `Various Artists` (Apple Music, Spotify and any catalog that writes that name);
      - it carries a Discogs catalog link to artist `194`, or its Discogs name is exactly `Various`.

      An artist whose name was given a readable override (`169`) is judged on its catalog name,
      never the override. Marking such an album **is** allowed, so one that was unmarked before this
      spec can be put back (and is moved to the compilations folder by REQ-1). An album with a real
      album artist keeps both directions of the switch, as `154` REQ-4 already allows.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Article XII amendment)**: Before any implementation, the seventh exception of
      `docs/constitution.md` Article XII must gain this second case: an owner's compilation switch
      (`setMusicAlbumCompilation`) may rename a music album's library folder to a different parent,
      only between `music_compilations_folder` and the album artist's folder, both direct children
      of the music folder, keeping the album folder's own name. Still one directory `rename`, never
      replacing an existing path, never across filesystems (`EXDEV` is a failure, never a copy), no
      file inside copied, opened, written or deleted. Its "an album never moves to another parent
      folder" becomes "except this case". The exception may also create the missing parent
      directory (REQ-4), never remove one. Its Check must name `setMusicAlbumCompilation` as the
      second creator of rename work, and the worker's rename job stays the one place that renames a
      library folder. The fourth exception's compilation-switch case gains "after the seventh
      exception's move has succeeded". The changelog entry is a MINOR bump.
- [ ] **NFR-2 (Move checks)**: Before renaming, the worker must check that the source is a
      directory, not a symbolic link, at the recorded `libraryFolder`; that the source's parent and
      the target's parent each resolve, after real paths, to a direct child of the music folder
      under the library root; that the target's last segment equals the source's; that the target
      does not exist; and that the parent it creates (REQ-4) is created with no symbolic link
      followed. Any failed check renames nothing. A title change (`144`) keeps its own stricter
      check, same parent, unchanged.
- [ ] **NFR-3 (One queue)**: The move runs on the `music-convert` queue (concurrency 1), like
      `144`'s rename, so no filing, conversion, retag or clean of Perceptor's runs beside it.
- [ ] **NFR-4 (Crash recovery)**: A move left running by a worker crash follows `144`'s rename
      recovery: the worker's check treats "source gone and target present as a directory" as
      already moved, so a replay after the `rename` and before the report converges instead of
      failing.
- [ ] **NFR-5 (Tests where failure is silent)**: Unit tests must cover the target path in both
      directions (case-insensitive reuse of an artist folder, a missing artist folder, the last
      segment kept under every layout), that the flag is not stored when the move fails, and the
      worker's refusal of an existing target, a symbolic link source or parent, a parent outside the
      music folder or nested deeper than one level, and a changed last segment, against a real
      `mkdtemp` tree (Article IX). They must also cover REQ-14's predicate for each catalog
      identity, a real artist with a readable override, and a real artist whose name merely
      contains "Various".

## GraphQL Contract Delta

```graphql
enum MusicAlbumRenameKind { TITLE COMPILATION }

type MusicAlbumRename {
  # every 144 v0.2.0 field unchanged; for a COMPILATION move fromTitle and toTitle both hold the
  # album's current effective title
  """TITLE for a title change (144), COMPILATION for a compilation switch (REQ-1)."""
  kind: MusicAlbumRenameKind!
  """The flag the switch asked for; null for a TITLE rename."""
  toCompilation: Boolean
}

"""Worker only (service token)."""
type MusicAlbumRenameDetails {
  # retagId, outputRoot, fromRelative, toRelative unchanged
  """The music folder, relative to outputRoot (path_music)."""
  musicRelative: String!
  """True when the parent may change (a COMPILATION move, NFR-2); false keeps 144's same-parent check."""
  moveParent: Boolean!
}

type MusicAlbum {
  # every existing field unchanged
  """True when the album artist is the catalog's Various Artists (REQ-14): the album cannot be
  unmarked as a compilation."""
  compilationLocked: Boolean!
}

type Mutation {
  """Unchanged signature. On an album with a library folder the flag changes only once the move
  succeeds (REQ-7), so read `lastRetag`."""
  setMusicAlbumCompilation(albumId: ID!, compilation: Boolean!): MusicAlbum!
}
```

- `setMusicAlbumCompilation` keeps `154`'s ownership, `assertMusicEnabled` and busy checks. With no
  library folder it stores the flag at once (REQ-9). With one, it computes the target (REQ-2,
  REQ-3), checks it does not exist (`api` mounts the library read-only, a `stat` is enough), creates
  a retag with `rename` set (`kind: COMPILATION`), enqueues one `music-album-rename` job and returns
  the album with its stored, still unchanged flag. A target equal to the current folder creates the
  retag with the move outcome already `UNCHANGED` and stores the flag in the same transaction
  (REQ-13).
- `musicAlbumRenamed` (unchanged signature) with `RENAMED` for a `COMPILATION` move updates
  `libraryFolder`, every track `filePath` under it and `compilation` in one transaction, then
  creates the tag items and links the track artists; with `FAILED` it finishes the retag with no
  item and changes nothing.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `setMusicAlbumCompilation(…, false)` on an album whose artist is *Various Artists* (REQ-14) | `ConflictException`, new `error.music.compilation_locked` | `Este álbum es de Varios artistas en el catálogo: no se puede desmarcar como recopilación.` |
| `setMusicAlbumCompilation` whose target folder already exists | `ConflictException`, `error.music.rename_target_exists` (existing) | `Ya existe una carpeta con ese nombre en la biblioteca.` |
| `setMusicAlbumCompilation` while a retag is queued or running, or a track is in flight | `retag_running` / `retag_busy` (existing, `154` REQ-7) | as today |
| Move outcome: target appeared, source missing or a symbolic link, a parent outside the music folder or a symbolic link, last segment changed | `reasonKey` `error.music.rename_refused` (existing) | `No se pudo mover la carpeta del álbum; no se cambió nada.` (new wording, see below) |
| Move outcome: the `rename` or the parent creation failed (`EXDEV`, `EACCES`, …) | `reasonKey` `error.music.rename_failed` (existing) | `No se pudo mover la carpeta del álbum.` (new wording, see below) |

The two outcome keys are shared with `144`'s title rename, whose copy says *renombrar*. `web`
translates them by `kind`: `TITLE` keeps today's strings, `COMPILATION` shows the *mover* wording
above, through two new catalog entries (`music.retag.moveRefused`, `music.retag.moveFailed`)
rather than new error keys.

- `web`: while `compilationLocked`, the switch is checked and disabled when `compilation` is true,
  with the hint `Es de Varios artistas en el catálogo, así que siempre es una recopilación.`; when
  `compilation` is false it stays enabled so it can be marked. `compilation_locked` (a stale page)
  is shown inline and the checkbox returns to the stored value.
- `web`: `rename_target_exists` from the switch is shown inline beside it and the checkbox returns
  to the stored value; `retag_running`/`retag_busy` as today. The switch is disabled while
  `lastRetag.status` is `QUEUED`/`RUNNING`. The outcome of a `COMPILATION` move is shown with the
  retag's, worded as a move ("Carpeta movida a …"). The `folderNote` string is removed.
- `worker`: reads `musicRelative` and `moveParent`; with `moveParent: false` it runs `144`'s check
  unchanged. `download_gone` abandons silently, as today.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbumRetag` | new `renameKind` enum column (`TITLE`/`COMPILATION`) | non-null, default `TITLE` | No: every existing row is a title rename or no rename, and the default says so |
| `MusicAlbumRetag` | new `renameToCompilation` boolean | nullable, null for `TITLE` | No |

## Acceptance Criteria

- [ ] **AC-1**: Given a compilation filed at `Music/Recopilaciones/50 First Dates/` whose album
      artist is a real artist `X` with no folder yet, when an owner unchecks "Recopilación", then
      `Music/X/` is created, the album folder is at `Music/X/50 First Dates/` with every file's inode
      unchanged, `Music/Recopilaciones/` still exists, the album page shows the move and the retag,
      and the files read `ALBUMARTIST=X` and no `COMPILATION` tag.
- [ ] **AC-2**: Given a non-compilation filed at `Music/Artist/Mixtape/` and an existing
      `Music/Recopilaciones/`, when an owner checks "Recopilación", then the folder is at
      `Music/Recopilaciones/Mixtape/`, `Music/Artist/` remains (even if empty), and the files read
      `COMPILATION=1` and the `music_compilations_album_artist` value as album artist.
- [ ] **AC-3**: Given an album filed under `Music/the beatles/` (lower case) whose artist row reads
      *The Beatles*, when it is marked and then unmarked, then it returns to `Music/the beatles/`,
      not to a new `Music/The Beatles/`.
- [x] **AC-4 (failure)**: Given `Music/X/50 First Dates/` already exists, when an owner unchecks
      "Recopilación" on the album at `Music/Recopilaciones/50 First Dates/`, then the page shows
      "Ya existe una carpeta con ese nombre en la biblioteca.", the checkbox stays checked, no retag
      is created, and `bin/mysql -e 'select compilation, libraryFolder from music_albums where id=…'`
      shows both unchanged.
- [x] **AC-5 (failure)**: Given the move is queued, when the target is created by hand before the
      worker runs, then the retag ends with "No se pudo mover la carpeta del álbum; no se cambió
      nada.", no tag item ran, and the flag and `libraryFolder` are unchanged.
- [ ] **AC-6**: Given an album whose tracks are all adopted, when its flag is switched, then the
      folder moves, no file is retagged, and the flag is stored.
- [ ] **AC-7**: Given an album with nothing filed, when its flag is switched, then the flag changes at
      once, no retag is created, and its first filing lands under the new parent.
- [ ] **AC-8**: Given an album switched before this spec, sitting in `Recopilaciones/` with the flag
      off, when its owner checks the switch, then nothing moves (`UNCHANGED`) and the tags read as a
      compilation; when the owner unchecks it again, then the folder moves to the artist's.
- [ ] **AC-9**: Given Jellyfin or Plex is configured, when a move succeeds, then the media server
      receives one notification for each of the two parent folders, and a phone whose rules cover
      the album shows its tracks again after the next sync.
- [ ] **AC-10**: Given a worker killed after the `rename` and before its report, when the worker
      boots, then the move reports `RENAMED` and the album page reads the new folder, with no second
      rename attempted.
- [ ] **AC-12 (failure)**: Given a compilation whose MusicBrainz release group is credited to
      *Various Artists* (`89ad4ac3-…`), when its album page opens, then the switch is checked and
      disabled with the hint; a `setMusicAlbumCompilation(albumId, false)` sent by hand answers
      `error.music.compilation_locked`, and the flag, tags and folder are unchanged. The same holds
      for an Apple or Spotify album whose artist row is named `Various Artists` and a Discogs album
      credited to artist `194`.
- [ ] **AC-13**: Given album 4479, *NOIR blanc dans*, whose MusicBrainz release group
      (`63ab1dc4-8703-397b-a53a-f1b67fb7a420`) is credited to 梶浦由記 (Yuki Kajiura) alone, not
      *Various Artists* (measured 2026-12-17), when its page opens, then the switch is enabled in
      both directions; when it is filed under `Recopilaciones/` and unmarked, then it moves to the
      Yuki Kajiura folder and its files read `ALBUMARTIST` Yuki Kajiura.
- [ ] **AC-14**: Given a *Various Artists* album that was unmarked before this spec and filed in a
      `Various Artists/` folder, when its owner marks it, then it is accepted and the folder moves
      to `Recopilaciones/`; the switch is then locked.
- [x] **AC-11**: `bin/npm worker run test` includes the move-check tests of NFR-5 against a real
      `mkdtemp` tree, and they fail when the check is weakened to allow a nested parent or a
      changed last segment.

## Out of Scope

- **Moving albums switched before this spec automatically.** No boot pass and no bulk action
  (decided 2026-12-17): switching off and on again fixes one album (REQ-12), and nothing in the
  library is written without an owner asking for it.
- **Changing the `music_compilations_folder` Setting moves nothing** (decided 2026-12-17). Renaming
  the compilations folder itself, or moving every compilation to a new one, is a separate decision
  that needs its own case in Article XII.
- **An artist rename or merge moving folders.** `168`'s merge and `169`'s readable artist name
  still move no folder; only the compilation switch moves one here.
- **A title change and a move at once.** Each is its own retag; one queued or running refuses the
  other (`144` REQ-12).
- **Merging into an existing target folder.** An occupied target refuses the switch (REQ-6); no
  file is ever moved one by one into an existing album folder.
- **Films and series.** Only music albums have a compilation flag.
