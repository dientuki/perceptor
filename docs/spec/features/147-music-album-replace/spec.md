---
title: Music Album Replace
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-09
last_updated: 2026-12-09
status: Implemented
services: [api, web]
---

# SPEC: Music Album Replace (`spec.md`)

> **Constitution.** Deleting adopted files (REQ-6.2) is authorised by Article XII exception 5 as
> amended in v1.14.0.

## Context & Goal

An album page offers one button today, "Buscar torrent" (`131`, `web`'s `SearchMusicTorrentButton`
and `SearchMusicTorrentModal`). The modal searches the indexers and also takes a pasted magnet in the
same dialog. There is no way to hand Perceptor audio files the user already has. What a torrent or
magnet covers is also narrow: `MusicTorrentService` assigns the release only to tracks not already
`COMPLETED`, and before that it adopts whatever it finds in the album's library folder
(`adoptHeld`). So a user who wants to replace a bad copy of an album gets the old files back, or
gets a mix of old and new files.

An episode already has the shape the user wants (`SeasonAccordion`'s row): three buttons, search
torrent, import file, paste magnet, each with its own modal. This feature gives the album page the
same three buttons and the same three modals. Whichever one the user uses, the result is the same:
Perceptor clears the whole album, meaning what is in flight and every file it holds in the library,
and then acquires the whole album from what the user supplied. The library side of the clear is
`146-music-library-clean`'s clean, widened to adopted files (see § Constitution Amendment). The
file import is new for music. Uploaded files go through the same scan and track matching as a
completed music torrent (`131`/`141`).

It touches the "Find release" and "Download" stages of the root `CLAUDE.md` pipeline table: the
album's acquisition entry points, and a new upload target. It also touches the "Detect completion,
enqueue" stage, since an uploaded set is scanned like a completed torrent, and the "Transcode"
stage, through `146`'s `music-clean` job. No stage changes status. The artist page's multi-album
torrent search (`132`) and the YouTube download buttons are unchanged.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Three buttons)**: The album page's "Buscar torrent" button must be replaced by three
      buttons with the same icons, titles and order as an episode's row: search torrent, import
      files, add magnet. They are shown wherever the single button is shown today, to an owner of
      the album while `music_enabled` is on.
- [ ] **REQ-2 (Torrent modal)**: The search button must open a search modal laid out like the
      episode's (`SearchTorrentModal`): a query prefilled with `<Artist> <Album>`, the results table,
      the "best candidates" toggle and the add button. It keeps `131`'s music ranking and its music
      columns (audio format, seeders, `pack`) instead of the video ones. It has no magnet field any
      more; that moves to REQ-3.
- [ ] **REQ-3 (Magnet modal)**: The magnet button must open the same modal an episode uses
      (`ImportMagnetModal`), with the same validation messages (`error.magnet.*`).
- [ ] **REQ-4 (Files modal)**: The import button must open a multi-file upload modal like a
      season's (`ImportSeasonFilesModal`, `068`): several files picked at once, per-file progress,
      resumable upload, and one close action once every file finished. It accepts the audio
      extensions a music torrent accepts and `.cue`, and refuses any other file before uploading it.
- [ ] **REQ-5 (Uploaded files are scanned like a torrent)**: Once the upload is closed, the uploaded
      set must be scanned and matched to the album's tracks exactly as a completed music torrent is:
      the duration plus number or title, a FLAC image cut by its `.cue` (`141`), no guess when the
      match is ambiguous, `not_in_torrent` for a track with no file, unmatched files listed on the
      source. Each matched track is then converted and filed as `127`/`128` already do. The source
      shows on `/downloads` and on the album page like a torrent source, without the torrent
      controls that do not apply (no seeders, no file picker).
- [ ] **REQ-6 (Replace means the whole album)**: Any of the three, when accepted, must clear the
      album before acquiring:
      1. everything in flight for the album is unwound as `067`'s removal would do: an active
         torrent source (a shared `132` torrent is left for its other albums, as Delete does),
         YouTube downloads, conversions and filings not finished;
      2. every library file of every track is cleaned through `146`'s clean. That covers tracks
         Perceptor filed and, unlike a `146` clean asked for on its own, tracks it adopted;
      3. the new release or upload covers every track of the album, whatever its status was.
         Nothing found in the album's library folder is adopted before the download.
- [ ] **REQ-7 (Confirmation)**: When the album holds at least one library file or has an acquisition
      in flight, the modal must show a replacement warning before adding anything, with the same
      look and the same accept step as an episode's (`ReplaceWarning`). It says how many files will
      be deleted from the library, says this cannot be undone, says that what is in flight will be
      cancelled, and, when other users own the album, says the files are deleted for them too
      (`otherOwners`). Nothing is added, deleted or cancelled until the user accepts. An album with
      no file and nothing in flight shows no warning.
- [ ] **REQ-8 (Clean before filing)**: No file of the new acquisition may be filed in the album's
      library folder before the clean has settled every one of its items. A download or upload may
      run while the clean runs.
- [ ] **REQ-9 (A failed delete does not stop the acquisition)**: When the clean cannot delete a
      track's file (`146`'s `REFUSED` or `FAILED`), the new acquisition still goes on. That track
      keeps its old file and stays `COMPLETED`, the new file matched to it is left unassigned on the
      source, and the album page shows the clean's outcome with the failure, as `146` REQ-9 does.
- [ ] **REQ-10 (Refusals)**: A replace must be refused, with nothing cancelled, deleted or added,
      while a retag (`144`) or a clean (`146`, or a previous replace's) of the album is queued or
      running, and while `music_enabled` is off. The existing refusals of each entry point (invalid
      magnet, hash held by a video title, torrent client unreachable or unauthorized) are unchanged.
      Any refusal leaves the album exactly as it was.
- [ ] **REQ-11 (Add failure after accept)**: If the torrent client rejects the release once the user
      accepted the warning, the album must be left as it was: nothing cancelled, nothing deleted.
      The unwind and the clean of REQ-6 start only once the new source is accepted.
- [ ] **REQ-12 (When an upload replaces)**: For the files import, the warning (REQ-7) is shown and
      accepted when the upload session opens, but nothing is unwound or cleaned then. While the user
      uploads, the album stays as it was and whatever was in flight keeps running. The replace of
      REQ-6 starts only when the user closes the session with at least one uploaded file, and the
      scan of REQ-5 follows it. Closing is refused, with the session left open and nothing touched,
      under the same conditions as REQ-10 (a retag or clean queued or running, music disabled).
- [ ] **REQ-13 (Abandoned upload)**: An upload session the user never closes stays `PENDING` on
      `/downloads` until the user deletes it there, as a season upload session does today (`068`).
      Deleting it removes its uploaded files from the downloads root and leaves the album exactly
      as it was. Nothing closes or drops a session on its own. An album has at most one open upload
      session; opening one while another is open returns the open one to any of its owners.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (One deleter)**: Every library deletion of this feature goes through `146`'s
      `music-clean` job in the `worker`, with the same on-disk checks: the exact recorded path, a
      regular file, inside the album's library folder. An adopted file is deleted only when its clean
      item was created by a replace (REQ-6); `api` refuses to hand any other adopted item to the
      `worker`. No folder is removed.
- [ ] **NFR-2 (Constitution check)**: Article XII's Check must stay mechanical. The one removal stays
      in the clean job, and an adopted file is reachable only through the replace's entry points,
      each of which requires the accepted warning (`force`).
- [ ] **NFR-3 (Upload transport)**: The file import uses the existing tus route
      (`POST/PATCH/HEAD /uploads`) and its ticket, with the album upload session as a new target. It
      adds no REST route.
- [ ] **NFR-4 (Crash safety)**: `146` NFR-2's crash rules apply unchanged to the replace's clean. A
      worker restart between the clean and the filing never files a new file beside an old one that
      should have been deleted.
- [ ] **NFR-5 (Tests)**: Tests must fail if a replace files a new file before its clean settled, if
      an adopted file is deleted by a `146` clean not created by a replace, if a refused replace
      cancels or deletes anything, or if a non-audio, non-`.cue` upload reaches the scan.

## Constitution Amendment

Ratified as Article XII exception 5 in `docs/constitution.md` v1.14.0 (2026-12-09); the
constitution's text is authoritative. `146`'s own clean still never deletes an adopted file; only a
replace accepted with `force: true` creates a clean item for one, marked `allowAdopted`.

## GraphQL Contract Delta

```graphql
type MusicAlbum {
  # every existing field unchanged
  """Tracks holding a library file, filed or adopted: what a replace would delete (REQ-7)."""
  libraryFileCount: Int!
  """True while the album has an acquisition in flight that a replace would cancel (REQ-7)."""
  acquisitionInFlight: Boolean!
}

type MusicAlbumUploadSession {
  mediaSourceId: Int!
  albumId: Int!
}

type Mutation {
  """
  Unchanged signatures. Since 147, an accepted call (force: true, or nothing to replace) replaces the
  whole album (REQ-6). Without force on an album with files or work in flight it is refused with
  error.music.album_replace_required.
  """
  addTorrentToMusicAlbum(albumId: Int!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean = false): Download!
  addMagnetToMusicAlbum(albumId: Int!, magnet: String!, force: Boolean = false): Download!

  """Opens an upload session for the album (REQ-4). Same force rule as above."""
  startMusicAlbumUpload(albumId: Int!, force: Boolean = false): MusicAlbumUploadSession!
  """
  Closes it, replaces the album (REQ-6, REQ-12) and starts the scan (REQ-5). Refused when no file
  was uploaded, and under REQ-10's conditions, with the session left open.
  """
  finishMusicAlbumUpload(mediaSourceId: Int!): MusicAlbum!
}
```

```graphql
type Mutation {
  """Mints a tus ticket for an open album upload session the caller owns (REQ-4)."""
  createMusicAlbumUploadTicket(mediaSourceId: Int!): UploadTicket!
}

type MusicTrack {
  # every existing field unchanged
  """Where the file came from: YOUTUBE, TORRENT or, since 147, UPLOAD. Null as before."""
  source: String
}
```

The tus upload uses the existing session metadata key, `mediaSourceId`, exactly as a season upload
session does (`068`); no new metadata key. `createUploadTicket` and `createSeasonUploadTicket` are
unchanged.

`MusicAlbum.lastClean` (`146`) is how the album page shows the replace's clean (REQ-9): a
replace creates an ordinary `MusicAlbumClean` with `removeAfter: false`. `146`'s
`MusicCleanItemDetails` is unchanged: `api` decides whether an adopted file may be deleted before it
answers the `worker`, so the `worker` needs no new field.

`addTorrentToMusicAlbums`/`addMagnetToMusicAlbums` (`132`, artist page) are unchanged and do not
replace.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Album not owned by the caller, or missing | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| Album holds files or work in flight and `force` is not set | `ConflictException`, new `error.music.album_replace_required` `{ files, inFlight }` | `Este álbum ya tiene {files} archivos en la biblioteca. Si seguís, se borran y se cancela lo que esté en curso.` |
| A clean of the album is queued or running (also on `finishMusicAlbumUpload`) | `ConflictException`, `error.music.clean_running` (existing, `146`) | `Ya se están borrando archivos de este álbum.` |
| A retag of the album is queued or running (also on `finishMusicAlbumUpload`) | `ConflictException`, `error.music.retag_running` (existing, `144`) | `Ya se están actualizando las etiquetas de este álbum.` |
| Upload: a file whose extension is not audio or `.cue` | tus `415` before the upload starts, new `error.music.upload_not_audio` | `Solo se aceptan archivos de audio y .cue.` |
| Upload: the session is missing or not the caller's | `error.upload.session_not_found` (existing, `068`) | as today |
| Upload: the ticket was minted for another session | tus `403`, `error.upload.ticket_wrong_source` (existing, `068`) | as today |
| Upload: the session is already closed | `error.upload.session_closed` / `session_not_open` (existing, `068`) | as today |
| Upload: more than one target key in the metadata | `error.upload.target_ambiguous` (existing) | as today |
| `finishMusicAlbumUpload` with no file uploaded | `BadRequestException`, `error.upload.session_empty` (existing, `068`) | as today |
| Torrent/magnet: every existing refusal of `131`/`132` | unchanged (`error.magnet.*`, `torrent_client_unauthorized`, `torrent_client_rejected`, hash held by a video title) | as today |

`error.music.album_source_busy` is no longer answered by `addTorrentToMusicAlbum`/
`addMagnetToMusicAlbum`. `album_replace_required` takes its place there, and the artist-page
mutations keep `albums_source_busy`.

What each consumer does with them:

- `web`: `album_replace_required` shows the replacement warning (REQ-7) in the open modal, and
  accepting it repeats the call with `force: true`. The two counts come from `libraryFileCount` and
  `acquisitionInFlight` so the warning can be shown before the first call. Every other key is shown
  inline in the modal, which stays open. The files modal refuses a wrong extension before calling
  tus and shows the same message.
- `worker`: nothing changes. A clean item reaches it only when `api` allowed it, and an uploaded set
  reaches it as an ordinary `music-torrent-scan` job (`api` lists the files).

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbumCleanItem` (`146`) | new `allowAdopted` flag | default `false` | No |
| `MusicAlbumClean` (`146`) | new `replaceSourceId`, the source a replace's clean was created for | nullable, `SetNull` on source delete | No |
| `MediaSource` | a music upload session is a `LOCAL_FOLDER` source of the album with no `MusicTorrent`; no new column expected | — | No |

## Acceptance Criteria

- [x] **AC-1**: An album page shows three buttons, search torrent, import files and add magnet, with
      the same icons and tooltips as an episode row, and no "Buscar torrent" button.
- [ ] **AC-2**: Given an album with 10 tracks `COMPLETED` (8 filed, 2 adopted), adding a magnet shows
      the warning "10 archivos"; accepting it deletes all 10 files, leaves the album folder, and once
      the torrent completes every track is filed from the new release and reads `COMPLETED`.
- [ ] **AC-3**: Given an album with a torrent downloading, adding another release from the search
      modal and accepting the warning removes the first torrent from qBittorrent and its folder from
      the downloads root, and the new one starts.
- [ ] **AC-4**: Uploading 12 FLAC files of an album with 12 tracks through the files modal and
      closing it scans them, matches all 12, converts and files them; `/downloads` shows one row for
      the upload.
- [x] **AC-5**: Uploading a FLAC image with its `.cue` files 12 cut tracks, as a torrent would.
- [ ] **AC-6 (failure path)**: Picking a `.jpg` in the files modal is refused with `Solo se aceptan
      archivos de audio y .cue.` and nothing is uploaded.
- [ ] **AC-7 (failure path)**: With a retag running, adding a magnet is refused with `Ya se están
      actualizando las etiquetas de este álbum.`; no torrent is added and no file is deleted.
- [ ] **AC-8 (failure path)**: With qBittorrent unreachable, accepting the warning for a magnet shows
      the client error; the album's files are still on disk and its previous source still runs.
- [ ] **AC-9 (failure path)**: Given a track whose library file was replaced by a symbolic link, a
      replace deletes the other files, leaves that one, shows `El archivo no está donde Perceptor lo
      dejó; no se borró.` on the album page, and the new file for that track is listed as unassigned
      on the source.
- [ ] **AC-10**: An album with no file and nothing in flight adds a magnet without any warning.
- [ ] **AC-11**: With the worker's `music-convert` queue paused, a replace whose new torrent
      completes before the clean runs files nothing until the clean has settled (`api` log order:
      every clean item finished before the first `musicTrackFiled`).
- [ ] **AC-12**: A `146` "Limpiar" on an album with adopted tracks still leaves the adopted files on
      disk.
- [ ] **AC-13**: The artist page's torrent search still adds a release to the ticked albums without
      a replacement warning and without deleting library files.
- [ ] **AC-14**: Given an album with a torrent downloading, opening the files import and accepting
      the warning leaves that torrent running in qBittorrent while files upload; closing the upload
      removes it, cleans the album and scans the uploaded files.
- [ ] **AC-15 (failure path)**: Given an open album upload session with two files uploaded, deleting
      it from `/downloads` removes those two files from the downloads root, and the album's library
      files and status are unchanged.
- [ ] **AC-16 (failure path)**: With a retag running, closing an album upload session is refused
      with `Ya se están actualizando las etiquetas de este álbum.`; the session stays open and
      nothing is cancelled or deleted.

## Out of Scope

- **The artist page's multi-album torrent search (`132`).** It keeps its checklist, its
  `albums_source_busy` rule and adds nothing to the library side. Replacing several albums at once
  is a separate decision.
- **The YouTube download buttons (`126`).** "Descargar" on an album or track still covers only the
  tracks not `COMPLETED` and never deletes a library file.
- **A per-track replace.** The three buttons always replace the whole album; a single track is
  replaced by cleaning it (`146` REQ-2) and acquiring it again.
- **Assigning uploaded files to tracks by hand.** Uploads use the torrent's automatic matching;
  what it cannot match is left unassigned on the source.
- **Stray files Perceptor never recorded.** A file in the album folder that no track points at is
  not deleted. If it has the same track-number prefix as a new file, `128`'s filing-time adoption
  still applies to it, unchanged.
- **Films and series.** Their acquisition buttons are unchanged.

## Amendments

- **0.2.0 (2026-12-09, at planning)**: the code showed four things the draft got wrong.
  1. The `worker` cannot tell an adopted file from a filed one, and `146`'s `api` already refuses an
     adopted item in `musicCleanItem` before the `worker` sees it. `allowAdopted` is enforced there
     and stays out of `MusicCleanItemDetails`. With the upload scan also listed by `api`, the
     `worker` has no work: `services` is `[api, web]`.
  2. Upload sessions are reached through the existing `mediaSourceId` metadata key and a
     session-scoped ticket, not `createUploadTicket`. The new ticket mutation is
     `createMusicAlbumUploadTicket`, and the draft's `musicUploadSessionId` key is dropped.
  3. `MusicTrack.source` reads `UPLOAD` for a file from an upload, which would otherwise read
     `TORRENT`. Its provenance tag (`136`) gets `PROVIDER=upload` and `SOURCE` set to the file's path
     inside the upload.
  4. REQ-13 said a second session is returned "as `068` does"; `068` opens a new one every time.
     The rule is kept as one open session per album, and the comparison is gone.
