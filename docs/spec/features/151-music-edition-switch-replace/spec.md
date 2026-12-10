---
title: Music Edition Switch Replaces the Album
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-09
last_updated: 2026-12-10
status: Implemented
services: [api, web]
---

# SPEC: Music Edition Switch Replaces the Album (`spec.md`)

> **Constitution.** Deleting library files on an edition switch (REQ-3) needs Article XII exception 5
> widened to name the edition switch beside `147`'s replace. See § Constitution Amendment.

## Context & Goal

An album keeps one edition, and any owner can switch it (`125` REQ-8, `126` REQ-9, and for Apple and
Spotify albums `148`). The switch, `MusicLibraryService.switchEdition`
(`services/api/src/music/music-library.service.ts`), unwinds what is in flight. It then deletes every
track row of the album and writes the new edition's tracklist. Per Article XII it never touches the
library. So a track that was already filed loses its row, but its file stays in the album folder with
nothing pointing at it. On the next acquisition, `MusicAcquisitionService.adoptHeld` finds those
files by track-number prefix and adopts them (`fileAdopted = true`). The result has three problems:

- the new edition's rows point at the old edition's files, so the album is a mix of both;
- Perceptor's own files now count as adopted, so `146`'s "Limpiar" skips them forever;
- the only way out is `147`'s replace by torrent, magnet or upload.

This is what happened on `ptor` on 2026-12-09 with *Tribalistas* (album 1712). The album came from a
Spotify link, three tracks were filed, and then the owner switched to a MusicBrainz edition. The next
download adopted the three Spotify remaster files under the MusicBrainz rows. Removing the album ran
a clean that skipped all three (`skippedAdopted = 3`), and the album stayed registered because its
artist is followed. When the files later disappeared from disk, the rows still read `COMPLETED`, and
no download or clean would touch them. The rows had to be reset by hand in the database.

The owner's rule is simple: switching the edition is choosing a different release, so whatever is in
the library for that album goes, whoever put it there. That is exactly `147`'s replace, which
already deletes filed and adopted files after a warning. This feature makes the edition switch a
replace too. It touches the "Register title in DB" stage (the edition switch) and, through `146`'s
`music-clean` job, the "Transcode" stage. No stage changes status.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (A switch is a replace)**: Switching an album to a different edition, by any of the
      three paths (`setMusicAlbumEdition` by MusicBrainz release, by Apple edition, back to the
      Spotify edition), must clear the album before replacing its tracklist:
      1. everything in flight is unwound, as the switch already does today (`126` REQ-9);
      2. every library file of every track is cleaned through `146`'s clean: tracks Perceptor filed
         **and** tracks it adopted, as `147` REQ-6.2 does;
      3. only once that clean has settled is the tracklist replaced by the new edition's.
      Choosing the current edition still changes nothing and deletes nothing (`126` REQ-9, `148`
      REQ-5).
- [ ] **REQ-2 (Confirmation)**: When the album holds at least one library file or has an acquisition
      in flight, the edition dialog must show the same replacement warning `147` REQ-7 shows before
      switching. It says how many files will be deleted, that this cannot be undone, that what is in
      flight will be cancelled, and, when other users own the album, that the files are deleted for
      them too. Nothing is cancelled, deleted or switched until the user accepts. An album with no
      file and nothing in flight switches with no warning, as today.
- [ ] **REQ-3 (Switch only after a clean clean)**: The tracklist must be replaced only if every item
      of the switch's clean ended deleted or missing (the file was already gone). If any item was
      `REFUSED` or `FAILED`, the album keeps its current edition and tracklist. The tracks whose
      files were deleted read `MISSING`, the album page shows the clean's outcome with the failure as
      `146` REQ-9 does, and no switch happens later on its own. This is the same rule as `146`'s
      "clean, then remove" (`removeAfter`).
- [ ] **REQ-4 (Target read before anything is deleted)**: The new edition's tracklist must be read
      from its catalog (MusicBrainz, Apple or Spotify) and validated before anything is cancelled or
      deleted. A catalog failure or an edition not in the album refuses the switch with the album
      exactly as it was, with the errors the switch answers today. A clean that settles successfully
      always switches to the tracklist read when the user accepted, with no second catalog call.
- [ ] **REQ-5 (No inheritance)**: After a switch, no track of the new edition may point at a file
      filed or adopted for a track of the old one. The next acquisition finds no file of the old
      edition in the album folder to adopt, because REQ-1.2 deleted every one a track recorded.
- [ ] **REQ-6 (Refusals)**: A switch must be refused, with nothing cancelled, deleted or switched,
      while a retag (`144`) or a clean (`146`, `147` or a previous switch's) of the album is queued
      or running, while `148`'s enrichment of the album runs, and while `music_enabled` is off.
      These refusals exist today. A switch whose clean is still running counts as a clean running
      for every other entry point (acquisitions, retag, another switch), as `146` already makes it.
- [ ] **REQ-7 (Pending switch is visible)**: While the switch's clean runs, the album page must show
      the clean's progress (`MusicAlbum.lastClean`) and say that the edition will change when it
      finishes. Once it finishes, the page shows the new edition, or, under REQ-3, the clean's
      failure and the edition it kept.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (One deleter)**: Every deletion goes through `146`'s `music-clean` job with its
      existing on-disk checks: the exact recorded path, a regular file, not a link, inside the album's
      library folder. An adopted file reaches the `worker` only for a clean created by a `147`
      replace or by an accepted switch of this feature. No folder is removed, and no file a track does
      not record is touched.
- [ ] **NFR-2 (Crash safety)**: `146` NFR-2's crash rules apply to the switch's clean. An `api` or
      `worker` restart while it runs never replaces the tracklist before every item settled, never
      replaces it twice, and never loses the accepted target edition.
- [ ] **NFR-3 (Concurrency)**: `126` REQ-9's `error.music.edition_locked` still guards the tracklist
      write. If a download starts between the clean finishing and the write, the switch is abandoned
      with the album on its current edition and the outcome shown on the album page.
- [ ] **NFR-4 (Tests)**: Tests must fail if a switch replaces the tracklist before its clean settled,
      if it replaces it after a `REFUSED`/`FAILED` item, if a switch without `force` on an album with
      files deletes or cancels anything, if a catalog failure deletes anything, or if a `146` clean
      created by neither a replace nor a switch deletes an adopted file.

## Constitution Amendment

Proposed wording for Article XII exception 5, the sentence that names when an adopted file may be
deleted. The change is in bold:

> The one case that may delete an adopted file is an owner replacing the album's acquisition
> (`147-music-album-replace`) by a torrent, a magnet or an upload, **or switching the album to a
> different edition (`151-music-edition-switch-replace`),** after accepting the warning that names
> how many files will be deleted.

And to the rationale paragraph, after "a release they chose": **"An edition switch is the same
choice: the files belong to the edition being left, and a file left behind would be adopted by a
track of the new one."**

The fifth exception's Check also changes, in its first two bullets, which today name only
`cleanMusicAlbum` and `147`'s replace path as creators of clean items:

- clean items are also created by **an accepted `setMusicAlbumEdition`**, which refuses a caller who
  does not own the album;
- an item for an adopted track (`fileAdopted: true`) is created only by the replace path **or by an
  edition switch**, only with `force: true`, and is marked `allowAdopted`.

The other two bullets are unchanged: the one removal stays in `music-clean.job.ts`.

## GraphQL Contract Delta

```graphql
type Mutation {
  """
  Since 151, switching to a different edition replaces the album (REQ-1). With files or work in
  flight and force not set it is refused with error.music.album_replace_required. With force, it
  returns the album still on its current edition while the clean runs; lastClean.switchAfter is true.
  """
  setMusicAlbumEdition(albumId: Int!, editionMbid: String, editionSourceId: String, force: Boolean = false): MusicAlbum!
}

type MusicAlbumClean {
  # every existing field unchanged
  """True when the album switches edition once the clean succeeds (151 REQ-3)."""
  switchAfter: Boolean!
  """True once that switch ran. False while pending, or when it was abandoned (REQ-3, NFR-3)."""
  switched: Boolean!
}
```

`MusicAlbum.libraryFileCount` and `MusicAlbum.acquisitionInFlight` (`147`) give the edition dialog the
counts for its warning before the first call. No new field is needed for them.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Album holds files or work in flight and `force` is not set | `ConflictException`, `error.music.album_replace_required` `{ files, inFlight }` (existing, `147`) | `Este álbum ya tiene {files} archivos en la biblioteca. Si seguís, se borran y se cancela lo que esté en curso.` |
| A clean of the album is queued or running, a previous switch's included | `ConflictException`, `error.music.clean_running` (existing, `146`) | `Ya se están borrando archivos de este álbum.` |
| A retag of the album is queued or running | `ConflictException`, `error.music.retag_running` (existing, `144`) | `Ya se están actualizando las etiquetas de este álbum.` |
| Enrichment of the album is running | `ConflictException`, `error.music.enrichment_in_progress` (existing, `148`) | as today |
| Target edition not in the album, or the album has no release group | `BadRequestException`, `error.music.edition_not_in_album` / `edition_unsupported` / `invalid_catalog_reference` (existing) | as today |
| Catalog unreachable while reading the target edition | existing catalog errors of `setMusicAlbumEdition` | as today |
| Album not owned by the caller, or missing | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| Music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |

A pending switch that ends without switching is not a GraphQL error; it is an outcome on
`lastClean`, where `switchAfter` is true, `switched` is false and `failures` names what was not
deleted. When the cause is NFR-3's concurrent download, `failures` is empty and `web` shows
`error.music.edition_locked`'s message: `El álbum empezó a descargarse mientras cambiabas la edición.
Probá de nuevo.`

What each consumer does with them:

- `web`: `EditionModal` shows `147`'s replacement warning when `libraryFileCount > 0` or
  `acquisitionInFlight`, or when the call answers `album_replace_required`, and accepting it repeats
  the call with `force: true`. Every other key is shown inline in the modal, which stays open. After
  an accepted call the album page shows `lastClean`'s progress with "La edición cambia cuando termine
  la limpieza", and on finish either the new edition or the failure and the kept edition.
- `worker`: nothing changes. A switch's clean items reach it as ordinary `music-clean` items, and
  `api` decides whether an adopted one may be deleted.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbumClean` (`146`) | new `switchAfter` and `switched` flags | default `false` | No |
| `MusicAlbumClean` (`146`) | the accepted target edition and its tracklist, as read under REQ-4, kept until the switch runs or is abandoned; the plan decides the shape | nullable | No |

## Acceptance Criteria

- [x] **AC-1**: Given an album registered from a Spotify link with 3 tracks filed, switching to a
      MusicBrainz edition shows the warning "3 archivos". Accepting it deletes the 3 files, leaves the
      album folder, then shows the new edition's tracklist with every track `MISSING`. A download
      afterwards fetches every track and adopts nothing (`fileAdopted` is false on every row).
- [x] **AC-2**: Given an album with 10 tracks `COMPLETED` (8 filed, 2 adopted), switching edition and
      accepting deletes all 10 files.
- [x] **AC-3**: Given an album with a YouTube download running and no file, switching edition shows
      the warning with 0 files and the in-flight notice; accepting cancels the download and switches.
- [x] **AC-4**: Given an album with no file and nothing in flight, switching edition happens with no
      warning, as today.
- [x] **AC-5 (failure path)**: Given a track whose library file was replaced by a symbolic link,
      an accepted switch deletes the other files, leaves that one, and the album keeps its old
      edition. The page shows `El archivo no está donde Perceptor lo dejó; no se borró.` and
      `lastClean.switched` is false.
- [x] **AC-6 (failure path)**: With the catalog unreachable (MusicBrainz 503 on the target release),
      an accepted switch is refused with the existing catalog error, and every file is still on disk
      with every track's status unchanged.
- [x] **AC-7 (failure path)**: With a retag running, a switch is refused with `Ya se están
      actualizando las etiquetas de este álbum.`; nothing is cancelled or deleted.
- [x] **AC-8**: With the worker's `music-convert` queue paused after accepting a switch, the album
      page shows the pending switch and the old edition. Resuming the queue lets the clean finish, and
      only then does the tracklist change.
- [x] **AC-9**: Restarting `api` while a switch's clean runs leaves the switch pending. Once the clean
      finishes, the tracklist is replaced exactly once with the edition accepted before the restart.
- [x] **AC-10**: Choosing the album's current edition shows no warning and deletes nothing.

**Verification status** (2026-12-10, dev stack, filing under `Music-dev`):

- AC-2 was seen with one filed and one adopted file, not 8 and 2.
- AC-3's warning was seen before its copy was corrected; the corrected 0-file sentence was not seen
  on screen.
- AC-5 was read in the English UI.
- AC-6 was forced by cutting `api`'s route to MusicBrainz (connection refused rather than a 503).
- AC-1 was seen on a Spotify album: 3 files deleted, folder kept, 19 tracks `MISSING`, then all 19
  downloaded with `fileAdopted` false. 15 of them needed a second press: the first download hit a
  network outage and one disk I/O error.

## Out of Scope

- **Albums already left mixed by earlier switches.** Files a switch orphaned before this feature,
  and adopted since, stay adopted. `147`'s replace (torrent, magnet or upload) deletes them, and so
  does a switch under this feature, since it cleans adopted files too. No repair pass runs on its own.
- **Stray files no track records.** A file in the album folder that no row points at is not deleted,
  as in `146` and `147`. `128`'s adoption by track-number prefix is unchanged for them.
- **A track row that reads `COMPLETED` after its file vanished from disk.** That is what left
  *Tribalistas* stuck after this bug. Detecting a missing file is a separate concern, and a clean
  already counts such a track as `missing` and returns it to `MISSING`.
- **Starting the acquisition after the switch.** The switch leaves every track `MISSING`. Whether a
  Spotify link should acquire at all before the user can choose an edition is
  `152-spotify-album-link-register-only`'s question, not this one's.
- **Moving or renaming files on a switch.** Article XII still forbids it: a switch deletes the old
  files and the new edition is acquired again.
