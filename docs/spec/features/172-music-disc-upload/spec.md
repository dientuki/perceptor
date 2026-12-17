---
title: Upload files for one disc of a music album
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-17
last_updated: 2026-12-17
status: Approved         # Draft | Approved | Implemented | Superseded
services: [api, web]
---

# SPEC: Upload files for one disc of a music album (`spec.md`)

## Context & Goal

A multi-disc album page lets an owner work on one disc at a time with YouTube only. Under each
`Disco N` heading of the track list (`services/web/src/components/music/TrackList.tsx`,
`DiscYoutubePlaylistInput.tsx`) the owner can paste a playlist (`161` REQ-16 to REQ-18) or a
full-album video (`162`) through `setMusicAlbumDiscYoutubePlaylist`, and that replaces that disc
alone. Files the owner already has can only be given to the whole album (`147`'s import button,
`startMusicAlbumUpload`/`finishMusicAlbumUpload`, which replaces every track of every disc) or to one
track at a time (`170`'s `startMusicTrackUpload`). An owner who has a good rip of disc 2 and is happy
with disc 1 has to either throw disc 1 away or upload disc 2 one track at a time.

This feature adds the missing middle: an upload of several files for one disc. Under each
`Disco N` heading of a multi-disc album, next to the disc playlist input, an owner can open an upload
session for that disc, upload several audio files (and `.cue` sheets), and close it. Closing it
replaces that disc the way `161` REQ-17 replaces a disc and `147` replaces an album: work in flight
for the disc's tracks is unwound, every library file of the disc goes through `146`'s clean
(adopted files included, constitution Article XII exception 5), and the uploaded files are scanned
and matched to the disc's tracks with the same automatic matching a music torrent and a `147` upload
use (`131`/`141`, `music-torrent.service.ts`), restricted to that disc. Matched tracks are converted
and filed by `127`/`128`; what does not match is listed on the source and can be assigned by hand
with `165`. The other discs are not touched and stay free for their own acquisitions.

Pipeline stages touched, none changing status: **Find release** (a new manual entry point scoped to
a disc), **Download** (a new upload target), **Detect completion, enqueue** (the scan of a closed
session) and **Transcode** (reached unchanged, plus `146`'s `music-clean`). The `worker` and `music`
services are not changed: the scan is the existing `music-torrent-scan` job, the clean the existing
`music-clean` job.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Where the button is)**: On the page of an album with two or more discs, every
      `Disco N` heading of the track list must carry an import-files button, beside the disc
      playlist input, with the same icon and tooltip as `147`'s album import button. It is shown only
      to an owner while `music_enabled` is on. An album with one disc shows no disc upload button:
      `147`'s album import covers it.
- [ ] **REQ-2 (Files modal)**: The button must open the same multi-file upload modal as `147` REQ-4
      (several files at once, per-file progress, resumable, one close action once every file
      finished), titled with the disc (`Subir archivos al disco {number}`). It accepts the audio
      extensions and `.cue` that `147` accepts and refuses any other file before uploading it.
- [ ] **REQ-3 (Replacement warning)**: When any track of the disc holds a library file (filed or
      adopted) or has a download, conversion or filing in flight, opening the session must be refused
      with `147`'s `error.music.album_replace_required` until the owner accepts the replacement
      warning (`force`). The warning names the disc, the number of files of that disc that will be
      deleted, says this cannot be undone, that what is in flight on the disc is cancelled, and, when
      other users own the album, that the files are deleted for them too. A disc with no file and
      nothing in flight opens with no warning.
- [ ] **REQ-4 (Nothing happens until close)**: As in `147` REQ-12, accepting the warning and uploading
      change nothing on the album: whatever was in flight on the disc keeps running while the owner
      uploads. The replace of REQ-5 starts only when the owner closes the session with at least one
      uploaded file.
- [ ] **REQ-5 (Close replaces the disc)**: Closing the session must, scoped to the disc's tracks only:
      1. unwind every download, conversion and filing in flight for those tracks (a YouTube row, a
         `161`/`162` disc read's acquisition, a `170` track upload);
      2. clean every library file of those tracks through `146`'s clean, adopted files included;
      3. make the uploaded set the source of every track of the disc, whatever its status was.
         Nothing found in the album's library folder is adopted for those tracks before the scan.
      Tracks of other discs, their sources, files and statuses must be untouched.
- [ ] **REQ-6 (Automatic matching within the disc)**: The uploaded set must be scanned and matched as
      a completed music torrent is (`147` REQ-5): duration plus number or title, a FLAC image cut by
      its `.cue` (`141`), no guess when ambiguous, `not_in_torrent` for a disc track with no file,
      unmatched files listed on the source. The candidates are the disc's tracks only, and a file
      numbered `01`, `02`, … with no disc tag matches the disc's position `1`, `2`, …. A file is never
      matched to a track of another disc.
- [ ] **REQ-7 (Manual assign)**: A disc track left `not_in_torrent` must be assignable by hand from the
      source's unmatched files exactly as `165` allows for a torrent or `147` upload, offering only
      the tracks of that disc.
- [ ] **REQ-8 (Clean before filing)**: As `147` REQ-8, no file of the disc upload may be filed before
      the disc's clean has settled every item. If the clean refuses or fails an item, the new
      acquisition still goes on for the other tracks; that track keeps its old file and stays
      `COMPLETED`, its matched new file is left unassigned on the source, and the album page shows the
      clean's outcome, as `147` REQ-9.
- [ ] **REQ-9 (Other discs stay free)**: An open or processing disc upload must not block anything on
      the other discs: their own disc upload, disc playlist or video, YouTube Descargar, `170` track
      actions and retries are accepted as if it did not exist. An album can therefore hold one disc
      upload per disc at the same time.
- [ ] **REQ-10 (Same disc is busy)**: While a disc upload session of a disc is open (not yet closed),
      or a closed disc upload of that disc still has a track in flight (0.2.0), the following must be
      refused for that disc with the new `error.music.disc_upload_open`: a disc playlist or video
      paste on the same disc (`161`/`162`, also when its read is reported), and a `170` track upload,
      candidate pick or link, or `acquireMusicTrack` (0.2.0), on one of its tracks. The album's
      Descargar (and `155`'s sweep) leaves that disc's tracks out instead of refusing (0.2.0).
      Opening a second session for the same disc returns the open one to any owner, as `147` REQ-13
      does for the album; with only a closed upload in flight, a new session is allowed after the
      replacement warning and its close replaces the earlier upload (0.2.0).
- [ ] **REQ-11 (Album-wide sources win)**: Opening or closing a disc session must be refused with the
      existing `error.music.album_torrent_active` while a torrent source of the album is active, and
      with `170`'s `error.music.album_upload_open` while a `147` album upload session is open. In the
      other direction, an accepted album-wide replace (`147`'s torrent, magnet or upload close, `151`'s
      edition switch) covers every disc: it must count an open disc session as work in flight in its
      warning (REQ-7 of `147`), and on accept delete the open disc session and its uploaded files from
      the downloads root along with the rest of what it unwinds.
- [ ] **REQ-12 (Refusals leave everything as it was)**: Opening and closing must also be refused,
      with nothing cancelled, deleted or added, while `music_enabled` is off, while the album is not
      owned by the caller, for a disc number the album does not have (`161`'s
      `error.music.album_disc_not_found`), while a retag, edition switch or rename of the album is
      queued or running, and while a clean that touches this disc (REQ-16) is queued or running
      (their existing keys). A refused close leaves the session open.
- [ ] **REQ-13 (Abandoned session)**: As `147` REQ-13, a disc session never closed stays `PENDING` on
      `/downloads` until deleted there; deleting it removes its uploaded files from the downloads root
      and leaves the album and the disc exactly as they were. Nothing closes or drops a session on its
      own.
- [ ] **REQ-14 (Visible like any upload)**: Once closed, the disc upload appears on `/downloads` under
      its album, labelled with the disc (`Disco {number}`), with a child per disc track and the same
      controls as a `147` upload (Stop, Play, Delete, per-track Retry and Discard). Deleting it acts on
      that disc's tracks only. Filed tracks show `147`'s `UPLOAD` source icon and carry `136`'s
      provenance with `PERCEPTOR_PROVIDER=upload` and `PERCEPTOR_SOURCE` the file's path inside the
      upload, as `147` 0.2.0 does.
- [ ] **REQ-15 (Errors inline)**: Every refusal must show inside the modal, keeping it open;
      `album_replace_required` opens the replacement warning, whose accept repeats the call with
      `force: true`.
- [ ] **REQ-16 (A clean of another disc does not block)**: A `146` clean touches a disc when at least
      one of its items is a track of that disc. Since 0.2.0 a clean also touches every disc when it
      removes the album afterwards (`removeAfter`), switches its edition (`151`), or was created by a
      replace whose new source covers the whole album (`147`'s torrent, magnet or upload). A `146`
      "Limpiar" with no such follow-up touches only the discs it has items on: it deletes nothing
      elsewhere. An
      operation scoped to one disc must be refused with `error.music.clean_running` only while a
      clean that touches **that** disc is queued or running, never for a clean that touches only
      other discs. The disc-scoped operations are:
      1. opening and closing a disc upload session (REQ-3, REQ-5);
      2. pasting a disc playlist or video, and the re-check `161` REQ-17 runs when its read is
         reported (so a disc 1 read reported while disc 2 is being cleaned writes its videos and
         acquires instead of failing);
      3. `170`'s track actions (upload, candidate pick, link) and `acquireMusicTrack` on one track,
         judged by that track's disc.
      This amends `161` REQ-17's gate ("the existing refusals of an acquisition while a clean … runs")
      for the clean only; a retag, edition switch or rename still refuses every disc, and every
      album-wide operation (`147`'s three buttons, the album's Descargar, `151`) still refuses while
      any clean of the album is open. `146` REQ-7's own refusals of a new clean are unchanged.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (One deleter)**: Every library deletion of this feature goes through `146`'s
      `music-clean` job with its on-disk checks, created with adopted files allowed only by an
      accepted disc replace (REQ-3, `force` or nothing to replace). No folder is removed. Article XII
      exception 5 already covers a replace scoped to a disc (`161` REQ-17); no amendment is needed.
- [ ] **NFR-2 (Upload transport)**: The upload uses the existing tus route and the existing
      `mediaSourceId` metadata key with a session-scoped ticket, like `147`. No REST route, no new
      metadata key.
- [ ] **NFR-3 (No worker change)**: The scan is `131`'s `music-torrent-scan` job with `api` listing
      the files, the conversion and filing are `127`/`128` unchanged. If the plan finds that a disc
      cannot be scanned through the existing payloads, that is a contract change and comes back here.
- [ ] **NFR-4 (Crash safety)**: `146` NFR-2 and `147` NFR-4 apply: a restart between the disc's clean
      and the filing never files a new file beside an old one that should have been deleted.
- [ ] **NFR-5 (Tests where failure is silent)**: Tests must fail if closing a disc session unwinds,
      cleans or reassigns a track of another disc; if a disc upload's file is matched to a track of
      another disc; if a disc upload files before its clean settled; if an open disc session blocks an
      acquisition on another disc; if a refused open or close cancels or deletes anything; or if
      REQ-16 lets a disc-scoped operation through while a clean touching that disc, or a whole-album
      clean, is open (a disc written while its own files are being deleted loses files with no error).

## GraphQL Contract Delta

```graphql
type MusicAlbumUploadSession {
  mediaSourceId: Int!
  albumId: Int!
  """Since 172: the disc a disc session covers; null for 147's album session."""
  discNumber: Int
}

type MusicAlbumDiscCounts {
  discNumber: Int!
  """Tracks of the disc holding a library file, filed or adopted (REQ-3)."""
  libraryFileCount: Int!
  """True while a track of the disc has an acquisition in flight (REQ-3)."""
  acquisitionInFlight: Boolean!
  """The open disc upload session of this disc, if any (REQ-10)."""
  openUploadSessionId: Int
}

type MusicAlbum {
  # every existing field unchanged
  """Since 172: one entry per disc, ascending. Owners only, like libraryFileCount."""
  discCounts: [MusicAlbumDiscCounts!]!
}

type Download {
  # every existing field unchanged
  """Since 172: the disc a disc upload covers; null for any other source."""
  discNumber: Int
}

type Mutation {
  """
  Opens an upload session for one disc (REQ-1 to REQ-4). Returns the open one when the disc already
  has one (REQ-10). Refused without force when the disc holds files or work in flight.
  """
  startMusicDiscUpload(albumId: Int!, discNumber: Int!, force: Boolean = false): MusicAlbumUploadSession!
}
```

Closing reuses `finishMusicAlbumUpload(mediaSourceId)` and the ticket reuses
`createMusicAlbumUploadTicket(mediaSourceId)`: both act on the session the id names, which now may be a
disc session, and their signatures are unchanged. A disc session is closed by the replace of REQ-5
instead of `147`'s whole-album replace; `web` needs no other mutation.

| Condition | HTTP / GraphQL error | Message the user sees | `web` reaction |
| :-- | :-- | :-- | :-- |
| Music disabled | `ForbiddenException`, `error.media.type_disabled` (existing) | existing copy | inline in the modal |
| Album missing or not owned | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` | inline |
| Disc number the album does not have | `BadRequestException`, `error.music.album_disc_not_found` (existing, `161`) | `Este álbum no tiene ese disco.` | inline |
| Disc holds files or work in flight, no `force` | `ConflictException`, `error.music.album_replace_required` `{ files, inFlight }` (existing, `147`) | the disc warning of REQ-3 | opens the warning; accept resends with `force: true` |
| Torrent source of the album active (open and close) | `ConflictException`, `error.music.album_torrent_active` (existing) | existing copy | inline |
| `147` album upload session open (open and close) | `ConflictException`, `error.music.album_upload_open` (existing, `170`) | existing copy | inline |
| Retag / edition switch / rename running (open and close) | their existing keys (`retag_running`, …) | existing copy | inline; a refused close keeps the session open |
| A clean touching this disc, or a whole-album clean, running (open and close; REQ-16) | `ConflictException`, `error.music.clean_running` (existing; since 172 not answered for a clean of other discs only) | `Ya se están borrando archivos de este álbum.` | inline; a refused close keeps the session open |
| Disc paste, track upload, candidate pick or link on a disc with an open disc session (REQ-10) | `ConflictException`, `error.music.disc_upload_open` (**new**) `{ disc }` | `El disco {disc} tiene una subida en curso. Terminala o cancelala antes de cambiarlo.` | inline under the disc input / in the track modal |
| tus: file is not audio or `.cue` | `415`, `error.music.upload_not_audio` (existing) | `Solo se aceptan archivos de audio y .cue.` | inline, nothing uploaded |
| tus: ticket expired / wrong session / session not open | existing `error.upload.*` keys | existing copy | inline |
| Close with no file uploaded | `BadRequestException`, `error.upload.session_empty` (existing) | existing copy | inline, session stays open |
| Disc clean refuses or fails an item | shown through `MusicAlbum.lastClean` (`146`) | existing copy | album page, as `147` REQ-9 |

Strings (`es`): button tooltip as `147`'s import button; modal title `Subir archivos al disco
{number}`; warning title `Reemplazar el disco {number}`, body `Se borran {files} archivos de este
disco que ya están en la biblioteca y se cancela lo que esté en curso en él. No se puede deshacer.`
plus `147`'s other-owners line; `/downloads` label `Disco {number}`.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MediaSource` | `musicDiscNumber Int?`: set on a disc upload session (a `LOCAL_FOLDER` source with `musicAlbumId` set, `musicTrackId` null); null for `147`'s album session and every other source | nullable, no default | No |
| `MusicAlbumClean` (`146`) | none expected: a disc replace's clean is created with the disc's track ids and `replaceSourceId`, as `147`/`161` already do | — | No |

No existing row is a disc upload, so the column needs no backfill.

## Acceptance Criteria

- [ ] **AC-1**: On a 2-disc album an owner sees an import-files button under `Disco 1` and under
      `Disco 2`; on a 1-disc album no disc upload button is shown and `147`'s album button still is.
- [ ] **AC-2**: Given a 2-disc album with disc 1 fully `COMPLETED` and disc 2 `MISSING` (12 tracks),
      uploading 12 FLAC files numbered `01`–`12` under `Disco 2` opens with no warning, and closing it
      matches all 12 to disc 2, converts and files them; disc 1's files, statuses and sources are
      unchanged and `/downloads` shows one row labelled `Disco 2`.
- [ ] **AC-3**: Given disc 2 with 12 tracks `COMPLETED` (10 filed, 2 adopted), opening its upload shows
      the warning with `12` files; cancelling leaves everything as it was; accepting, uploading 12
      files and closing deletes the 12 old files, leaves disc 1's files on disk, and every disc 2 track
      ends `COMPLETED` from the upload (`PERCEPTOR_PROVIDER=upload`).
- [ ] **AC-4**: Uploading a FLAC image and its `.cue` under `Disco 2` files the cut tracks to disc 2.
- [ ] **AC-5**: Given a disc 2 upload with 11 matched files and one file that matches nothing, the
      unmatched file is listed on the source, the unmatched disc 2 track reads `not_in_torrent`, and
      the manual assign offers only disc 2's tracks.
- [ ] **AC-6**: While a disc 2 upload session is open, pressing Descargar on a disc 1 track and pasting
      a playlist under `Disco 1` are both accepted and run.
- [ ] **AC-7 (failure path)**: While a disc 2 upload session is open, pasting a playlist under
      `Disco 2` is refused with `El disco 2 tiene una subida en curso. Terminala o cancelala antes de
      cambiarlo.`, and the disc is unchanged.
- [ ] **AC-8 (failure path)**: Picking a `.jpg` in the disc modal is refused with `Solo se aceptan
      archivos de audio y .cue.` and nothing is uploaded.
- [ ] **AC-9 (failure path)**: With a retag of the album running, closing a disc 2 session with files
      is refused with `Ya se están actualizando las etiquetas de este álbum.`; the session stays open
      and nothing on any disc is cancelled or deleted.
- [ ] **AC-10 (failure path)**: With a torrent source of the album active, opening a disc upload is
      refused with the existing `album_torrent_active` copy and no session is created.
- [ ] **AC-11 (failure path)**: Given a disc 2 track whose library file was replaced by a symbolic link,
      closing a disc 2 upload deletes the other disc 2 files, leaves that one, shows `146`'s refusal on
      the album page, and the new file matched to that track is listed as unassigned on the source.
- [ ] **AC-12 (failure path)**: Deleting an open disc 2 session from `/downloads` removes its uploaded
      files from the downloads root; the album's library files and statuses are unchanged.
- [ ] **AC-13**: Given an open disc 2 session, adding a magnet to the album and accepting `147`'s
      warning removes the disc session and its uploaded files, and the magnet covers every disc.
- [ ] **AC-14**: Opening the disc 2 upload twice (two tabs, or two owners) returns the same
      `mediaSourceId` both times.
- [ ] **AC-15 (REQ-16)**: Given a 2-disc album with files on both discs, paste a playlist under
      `Disco 1`, accept the warning, and while `music` is still reading it close a disc 2 upload
      (accepting its warning). Both go through: disc 1's read is reported with disc 2's clean still
      open and disc 1's tracks take the playlist videos; disc 2 is filed from the upload; no read
      shows `clean_running`.
- [ ] **AC-16 (failure path, REQ-16)**: With disc 2's clean still running, pasting a playlist under
      `Disco 2` is refused with `Ya se están borrando archivos de este álbum.`; with the album's
      "Limpiar" (whole album) running, pasting under `Disco 1` is refused with the same copy.

## Out of Scope

- **A disc upload on a single-disc album.** `147`'s album import already does exactly that; one
  button is enough (user decision, 2026-12-17).
- **Matching by file order.** Files are matched automatically within the disc (duration plus number
  or title), not paired by position like a disc playlist (user decision, 2026-12-17).
- **A disc torrent or magnet.** Only files are added per disc; a torrent or magnet still replaces the
  whole album (`147`), and the artist page's multi-album torrent (`132`) is unchanged.
- **Moving tracks between discs.** A file is never matched to another disc's track, and the album's
  disc and position numbers never change.
- **Checking that the files belong to the disc.** Beyond the automatic matching, no tag, fingerprint
  or album check is made; what does not match stays unassigned.
- **The `worker` and `music` services.** No job, payload or conversion rule changes.

## Amendments

- **0.2.0 (2026-12-17, `/plan-feature`)**: the code showed four things the draft left open.
  1. REQ-16's "whole-album clean" cannot be read back from a stored clean (no track list is kept on
     `MusicAlbumClean`). "Touches" is now derived from existing columns: items on the disc, or
     `removeAfter`, `switchAfter`, or an album-scoped replace source. No migration on
     `MusicAlbumClean`, and an album "Limpiar" stops blocking a disc it deletes nothing from.
  2. REQ-10 covered only an open session. A closed disc upload still converting holds live rows on
     that disc's tracks, and a `170` action or a disc paste would supersede them mid-scan; the same
     refusal now covers it, `acquireMusicTrack` joins the list, and the album's Descargar skips that
     disc rather than refusing the whole album (REQ-9's "other discs stay free").
  3. REQ-6: the matcher's multi-disc mode reads an untagged `01 Title.flac` as "disc unknown". A disc
     upload is scanned as a single disc so such names match by number. No contract change.
  4. Constitution Article XII exception 5's Check enumerates the entry points that create clean
     items; `startMusicDiscUpload` is a new one. A PATCH amendment naming it (and `161`'s and
     `170`'s, which were added without one) is step 0 of `plan.md`. NFR-1's "no amendment is
     needed" holds for the exception itself, not for its Check.
