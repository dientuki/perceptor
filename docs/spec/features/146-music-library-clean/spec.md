---
title: Music Library Clean
spec_version: 0.1.3
author: Juan "Dientuki" Farias
created_at: 2026-12-08
last_updated: 2026-12-09
status: Implemented
services: [api, worker, web]
---

# SPEC: Music Library Clean (`spec.md`)

> **Constitution.** The deletion in REQ-3 is authorised by Article XII exception 5, adopted in
> `docs/constitution.md` v1.13.0 (2026-12-08) with the wording in § Constitution Amendment below.

## Context & Goal

When a music acquisition goes wrong, Perceptor has no way to undo what it filed. An album filed from
the wrong edition, a track matched to the wrong YouTube video, or a torrent whose files were assigned
to the wrong album all end up as files under `path_music`. Removing the album (`removeMusicAlbum`)
removes rows, queue entries and downloads-side residue, but by Article XII never the library file. On
the next acquisition, `MusicAcquisitionService.adoptHeld` finds those files by folder and track-number
prefix and adopts them as `COMPLETED`, so the bad copy comes back instead of being downloaded again.
The only fix today is to delete the files by hand on the host, then remove and re-add the album.
That is what happened with Avantasia's *Moonglow* on 2026-12-08: ten instrumental disc-2 tracks were
left in `Music/Avantasia/Moonglow/` and would have been adopted by any re-add.

This feature adds a "Limpiar" action. An owner picks an album, or some of its tracks, and Perceptor
deletes the files it filed for them, then returns those tracks to `MISSING` so they can be acquired
again. The deletion is narrow on purpose: only the exact path Perceptor recorded when it filed the
file, never a file it adopted, never a folder, never anything it did not write. It is the music
counterpart of what a user would otherwise do by hand in the library folder.

It touches the "Transcode" stage of the root `CLAUDE.md` pipeline table (the `worker`'s
`music-convert` queue, which already files and retags music) and the "Notify media server" stage (a
clean notifies the album folder once, like a filing or a retag). No stage changes status.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Clean an album)**: An owner of an album must be able to clean it from the album page
      ("Limpiar"), after a confirmation that names the album, says how many files will be deleted
      from the library and says it cannot be undone. Cleaning an album covers every track of it that
      holds a file Perceptor filed.
- [ ] **REQ-2 (Clean tracks)**: An owner must also be able to clean chosen tracks of an album from
      the album's track list, with the same confirmation, naming the tracks.
- [ ] **REQ-3 (What is deleted)**: For each track covered, exactly the file at the track's recorded
      library path (`MusicTrack.filePath`) is deleted, and only when all of these hold: the track was filed by Perceptor (not
      adopted, `fileAdopted: false`); the path resolves inside the destinations root, under the music
      folder (`path_music`), inside the album's own library folder; it is a regular file, not a
      symbolic link or a directory. Nothing else is deleted: no folder (an emptied album folder is left
      in place), no cover or sidecar, no other file in the folder.
- [ ] **REQ-4 (Adopted files)**: A track whose file was adopted is never deleted by this clean, by
      anyone, administrators included (see Amendment 0.1.3 for `147`'s replace). It is never covered by a clean: it is counted as skipped when the run
      is created and never reaches the `worker`, as in `144`. The user removes an adopted file by hand.
- [ ] **REQ-5 (After the delete)**: A cleaned track must read `MISSING`, hold no library path and no
      file facts from its last acquisition (container, codec, bitrate, conversion), and be acquirable again from the album page
      exactly like a track never acquired. Its YouTube candidates and any user correction
      (`setMusicTrackYoutubeVideo`) are kept, so a re-acquire of a track whose match was wrong needs a
      new correction first. The album's status is recomputed.
- [ ] **REQ-6 (A file already gone)**: A track whose recorded file is no longer on disk is still
      cleaned (REQ-5 applies) and counts as cleaned, not as a failure. This holds only while the album's
      library folder exists: when the folder itself is absent the track is refused (amendment 0.1.2).
- [ ] **REQ-7 (Refusals)**: A clean must be refused, with nothing deleted, while the album has an
      acquisition in flight (a YouTube download, a torrent, a conversion or a filing not finished), a
      retag in flight (`144`), or a clean in flight. A clean covering no deletable file (every chosen
      track missing or adopted) is refused too. While a clean is queued or running, every acquisition
      entry point of the album, its edition switch and its retag are refused, as a retag does.
- [ ] **REQ-8 (Shared albums)**: An album is a shared row: cleaning it deletes the file for every
      owner. Any owner may clean it, as with `144`'s retag; no administrator right is needed. When
      other users also own the album, the confirmation says so (it reads the album's existing
      `otherOwners` count).
- [ ] **REQ-9 (Progress and outcome)**: The album page must show a clean in flight and, once it
      finishes, how many files were deleted and which tracks failed with their translated reason. A
      failure on one track does not stop the others.
- [ ] **REQ-10 (Media server)**: Once a clean finishes with at least one file deleted, the configured
      media server is notified once with the album folder, as a filing does (`128`).
- [ ] **REQ-11 (From the Remove dialog)**: The album's Remove dialog must offer "Borrar también los
      archivos de la biblioteca", unchecked by default; checked, the album is cleaned (REQ-1, REQ-3)
      before it is removed. The removal runs only once the clean finishes with every covered track
      deleted or found missing. If any track is refused or fails, the removal is abandoned: the album
      stays, the album page shows the clean's outcome, and the user can clean again or remove it
      without deleting. The removal follows `067`'s rules unchanged (only the caller's ownership when
      others still own the album). Adopted files are left in place, as REQ-4 says, and do not block
      the removal.
- [ ] **REQ-12 (Music gate)**: Cleaning is refused while `music_enabled` is off.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Who deletes)**: Only the `worker` deletes, on its existing `music-convert` queue
      (`api` mounts the destinations root read-only). `api` decides which tracks and paths are
      covered; the `worker` re-checks every condition of REQ-3 on disk immediately before each delete
      and refuses a path that fails any of them. The job is `music-clean`, one per item, on
      `music-convert`, so a clean never runs beside a conversion, filing or retag of the same files.
- [ ] **NFR-2 (Crash safety)**: A worker crash mid-clean must not leave a track reading `COMPLETED`
      with no file, nor `MISSING` with its file still there. A clean interrupted by a worker restart
      is resumed or failed per track, never silently dropped, following `054`'s boot announcement and
      `144`'s item claim: an item interrupted once is run again; a re-run that finds the file already
      gone records it as found missing (REQ-6); an item interrupted twice fails with
      `error.music.clean_interrupted` and leaves the track as it is.
- [ ] **NFR-3 (Constitution check)**: The Article XII check must stay mechanical: the one `worker`
      removal under the destinations root is in the clean job, reachable only through one `api`
      operation that enforces REQ-7/REQ-8, and `grep` can show it.
- [ ] **NFR-4 (Tests)**: Tests must fail if an adopted file is deleted, if a path outside the album
      folder (`..`, a symlink, a sibling album) is deleted, or if a folder is removed.

## Constitution Amendment

Fifth exception to Article XII, adopted in v1.13.0 (the constitution's text is authoritative; this
is the wording proposed here):

> 5. **A music file Perceptor filed may be deleted** (`146-music-library-clean`), only through the
>    clean one of the album's owners asks for, and only the exact path recorded when Perceptor filed
>    it. The worker deletes it after checking that it is a regular file inside that album's library
>    folder. A file Perceptor adopted rather than filed is never deleted, and no folder is ever
>    removed.

## GraphQL Contract Delta

The shape follows `144`'s retag: a run per album, one item per covered track, claimed and reported
by the `worker`.

```graphql
enum MusicAlbumCleanStatus { QUEUED RUNNING COMPLETED }

enum MusicCleanOutcome { DELETED MISSING REFUSED FAILED }

type MusicAlbumCleanFailure {
  trackId: Int!
  discNumber: Int!
  position: Int!
  title: String!
  reasonKey: String!
}

type MusicAlbumClean {
  id: Int!
  status: MusicAlbumCleanStatus!
  total: Int!              # chosen tracks with a file, adopted ones included
  processed: Int!
  deleted: Int!
  skippedAdopted: Int!
  missing: Int!            # REQ-6: already gone, counts as cleaned
  failed: Int!             # REFUSED + FAILED
  failures: [MusicAlbumCleanFailure!]!
  """True when the album is to be removed once the clean succeeds (REQ-11)."""
  removeAfter: Boolean!
  """True once that removal ran. False while pending, or when it was abandoned."""
  removed: Boolean!
  startedAt: DateTime!
  finishedAt: DateTime
}

type MusicAlbum {
  # every existing field unchanged
  """The latest clean of the album, null when it was never cleaned."""
  lastClean: MusicAlbumClean
  """Tracks holding a file Perceptor filed, the ones a whole-album clean would delete."""
  cleanableTrackCount: Int!
}

type MusicTrack {
  # every existing field unchanged
  """True when the track holds a file Perceptor filed (not adopted): a clean would delete it."""
  cleanable: Boolean!
}

"""Worker only (service token). Claims the item, like musicRetagItem."""
type MusicCleanItemDetails {
  id: Int!
  outputRoot: String!
  relativePath: String!    # the track's filePath, relative to outputRoot
  albumFolder: String!     # the album's library folder, relative to outputRoot (REQ-3)
}

type Query {
  musicCleanItem(id: Int!): MusicCleanItemDetails!                 # service only
}

type Mutation {
  """Null trackIds cleans the whole album (REQ-1), else those tracks (REQ-2)."""
  cleanMusicAlbum(albumId: Int!, trackIds: [Int!], removeAfter: Boolean = false): MusicAlbumClean!
  musicCleanItemStarted(id: Int!): Boolean!                        # service only
  musicCleanItemFinished(id: Int!, outcome: MusicCleanOutcome!, reasonKey: String): Boolean!   # service only
}
```

`removeMusicAlbum` is unchanged. The Remove dialog's checkbox (REQ-11) calls
`cleanMusicAlbum(albumId, null, removeAfter: true)` instead; `api` runs `removeMusicAlbum`'s logic
for the requesting user when the clean completes with `failed: 0`.

Cross-service rules not in the SDL:

- `cleanMusicAlbum` is user principal only, calls `assertMusicEnabled` and checks that the caller
  owns the album.
- It creates one item per chosen track that is filed and not adopted, and enqueues one
  `music-clean` job per item, `{ cleanItemId }`, on `music-convert`. Adopted tracks are counted into
  `skippedAdopted` at creation and never reach the `worker`.
- `musicCleanItem` answers `error.music.download_gone` for an item whose album was removed; the
  `worker` abandons it silently (`126`'s posture).
- The `worker` checks REQ-3 against `outputRoot`/`albumFolder`/`relativePath` before deleting and
  reports `REFUSED` with `error.music.clean_refused` on any mismatch. A file already absent is
  reported `MISSING`.
- `musicCleanItemFinished` is idempotent, as in `144`. On `DELETED` or `MISSING`, `api` clears the
  track (REQ-5) and recomputes its status in the same call. `reasonKey` is required for `REFUSED`
  and `FAILED` and ignored otherwise.
- After the last item, `api` notifies the media server once when `deleted > 0` (REQ-10), then runs
  the removal when `removeAfter` and `failed: 0` (REQ-11).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Album not owned by the caller, or missing | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| A track id is not of this album | `BadRequestException`, new `error.music.clean_track_invalid` | `Uno de los temas no pertenece a este álbum.` |
| Nothing deletable among the chosen tracks | `BadRequestException`, new `error.music.clean_nothing` | `No hay archivos de Perceptor para borrar en esta selección.` |
| A clean of the album is queued or running | `ConflictException`, new `error.music.clean_running` | `Ya se están borrando archivos de este álbum.` |
| A track of the album is downloading, converting or being filed | `ConflictException`, new `error.music.clean_busy` | `Hay pistas de este álbum en proceso. Esperá a que terminen para borrar archivos.` |
| A retag of the album is queued or running | `ConflictException`, `error.music.retag_running` (existing) | `Ya se están actualizando las etiquetas de este álbum.` |
| An acquisition entry point, edition switch or retag of an album with a clean queued or running | `ConflictException`, `error.music.clean_running` | `Ya se están borrando archivos de este álbum.` |
| Item outcome: path outside the album folder, not a regular file, a symbolic link | `reasonKey` `error.music.clean_refused` | `El archivo no está donde Perceptor lo dejó; no se borró.` |
| Item outcome: the delete itself failed (permissions, I/O) | `reasonKey` `error.music.clean_failed` | `No se pudo borrar el archivo.` |
| Item outcome: `worker` crashed twice on the item | `reasonKey` `error.music.clean_interrupted` | `El borrado se interrumpió.` |

What each consumer does with them:

- `web`: thrown keys are shown inline in the confirmation, which stays open; the "Limpiar" button
  stays disabled while `lastClean.status` is `QUEUED`/`RUNNING`; failure `reasonKey`s are translated
  in the outcome list; a `removeAfter` clean whose removal was abandoned says so beside the outcome.
- `worker`: `download_gone` abandons the item and reports nothing; any other refusal of a report is
  logged and the item stops, as in `144`.

## Data Model Changes

Mirroring `144`'s `MusicAlbumRetag`/`MusicAlbumRetagItem`.

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbumClean` | new: album, requesting user, status, the counts above, `removeAfter`, `removed`, started/finished | counts default 0, `removeAfter`/`removed` default `false`, `finishedAt` nullable | No |
| `MusicAlbumCleanItem` | new: clean, track, recorded path snapshot, outcome, reason key, started, interrupt count | outcome/reason/started nullable until settled | No |

## Acceptance Criteria

- [ ] **AC-1**: Given an owned album with 10 tracks filed by Perceptor, pressing "Limpiar" and
      confirming deletes those 10 files, leaves the album folder in place, shows "10 archivos
      borrados", and every track reads `MISSING` with an acquire button.
- [ ] **AC-2**: After AC-1, acquiring the album downloads every track again instead of adopting
      anything (the `api` log shows no "adopted" line for the album).
- [ ] **AC-3**: Cleaning 2 chosen tracks of an album deletes exactly those 2 files; the other tracks
      keep their files and their `COMPLETED` status.
- [ ] **AC-4 (failure path)**: Given a track whose file was adopted, a clean of the album leaves that
      file on disk and the track `COMPLETED` (the outcome counts it as skipped); a clean of only that
      track is refused with `No hay archivos de Perceptor para borrar en esta selección.`
- [ ] **AC-5 (failure path)**: Given a track whose recorded path was replaced on disk by a symbolic
      link to a file outside the album folder, the clean deletes neither the link nor its target and
      reports that track with `El archivo no está donde Perceptor lo dejó; no se borró.`
- [ ] **AC-6 (failure path)**: While the album has a YouTube download in flight, "Limpiar" is refused
      with the busy message and no file is deleted.
- [x] **AC-7**: A track whose file was already deleted by hand is cleaned without error and reads
      `MISSING`.
- [x] **AC-8**: After a clean that deleted at least one file, the media server log shows one
      notification for the album folder.
- [ ] **AC-9**: Removing an album with "Borrar también los archivos de la biblioteca" checked deletes
      its filed files and then removes the album; unchecked, the files stay, as today.
- [ ] **AC-11 (failure path)**: Removing an album with the checkbox checked, where one track's file
      was replaced by a symbolic link, deletes the other files, refuses that one, and leaves the album
      in the library with the outcome saying the removal was not done.
- [ ] **AC-12**: With a clean queued or running, adding a torrent to the album or pressing
      "Actualizar etiquetas" is refused with `Ya se están borrando archivos de este álbum.`
- [ ] **AC-13**: A user who shares the album with another user sees in the confirmation that other
      users also own it; confirming deletes the files, and the other user's album page shows the
      tracks `MISSING`.
- [ ] **AC-10**: Killing the `worker` mid-clean and restarting it leaves no track reading `COMPLETED`
      without a file and no track reading `MISSING` with its file on disk.

## Out of Scope

- **Films and series.** A film or episode file is a single transcoded output with its own
  replacement path (`087` `force`); cleaning video files is a separate decision and a separate
  amendment.
- **Deleting adopted files or arbitrary files in the folder** (strays, covers, `.part` leftovers
  from another tool), for any user including an administrator. The user removes those by hand.
- **Removing empty folders.** Article XII's "no folder is ever removed" holds; an emptied album folder
  stays and the media server shows it empty.
- **Undo.** There is no trash; the confirmation is the only safeguard.
- **Cleaning a whole artist in one action.** Album by album only.

## Amendments

- **0.1.1 (2026-12-08, at planning)**: `MusicTrack.cleanable` added to the contract delta. Without
  it `web` cannot tell a filed track from an adopted one (both read `COMPLETED`), so REQ-2's
  selection and the confirmation's file count could not be built. The constitution blocker is
  resolved (v1.13.0).
- **0.1.2 (2026-12-09, after implementation)**: an absent album library folder is `REFUSED`
  (`error.music.clean_refused`), not `MISSING`. A library mount that drops and leaves an empty mount
  point would otherwise return every track to `MISSING` with its file still on the unmounted disk.
  The cost: a folder deleted by hand cannot be cleaned, and a `removeAfter` clean of it does not
  remove the album; the user removes the album without the checkbox. No SDL change.
- **0.1.3 (2026-12-09)**: constitution v1.14.0 widened Article XII exception 5 for
  `147-music-album-replace`. An owner who replaces the album's acquisition, and accepts the warning,
  has the album cleaned with adopted files included, through this spec's `music-clean` job and its
  checks. This spec's own clean (`cleanMusicAlbum`, "Limpiar", the Remove dialog's checkbox) is
  unchanged: it still never covers an adopted track. No SDL change here; `147` adds the
  `allowAdopted` flag.
