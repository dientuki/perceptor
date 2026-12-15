---
title: One acquisition modal per music track, with a file upload
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-15
last_updated: 2026-12-15
status: Approved         # Draft | Approved | Implemented | Superseded
services: [api, web]
---

# SPEC: One acquisition modal per music track, with a file upload (`spec.md`)

## Context & Goal

An album page's track list (`services/web/src/components/music/TrackList.tsx`) gives an owner two
separate controls per track today. `AcquireTrackButton` ("Descargar tema"), shown only on a
`MISSING` or `ERROR` track, calls `acquireMusicTrack` directly: after the one-time YouTube terms
notice it runs `126`'s automatic YouTube Music match and download for that track, with no dialog.
`TrackCorrectionButton` ("No es este"), shown on an `ERROR` track and on a `DOWNLOADING`/`DOWNLOADED`
track that has a YouTube video, opens `TrackCorrectionModal`: the stored candidates (pick one) and a
field for a pasted YouTube link, both through `setMusicTrackYoutube`. An `ERROR` track therefore
shows two buttons that do overlapping things, a `MISSING` track can only be retried blindly, and a
`COMPLETED` track offers nothing at all. There is also no way to give one track a file the owner
already has: `147`'s upload replaces the whole album, and `165`'s manual match only assigns files
that arrived in a torrent.

This feature puts every way of acquiring one track behind one button and one modal. The modal shows,
in this order and only where they apply: the stored candidates and the YouTube link field (today's
correction), a file upload for that one track, and the automatic search (today's "Descargar"). It
covers `MISSING`, `ERROR`, `DOWNLOADED` and `COMPLETED` tracks. On a track that already holds a
library file, every action in the modal replaces that file: the owner first accepts a replacement
warning, and the old file goes through `146`'s clean before the new one is filed, because `128`'s
filing never overwrites a file and would otherwise adopt the old one.

An uploaded file is taken as the right recording for the track, with no duration or tag check. From
there it follows the same path as a YouTube download: `127`'s conversion (downward-only, so with
target Opus an MP3 upload stays MP3, a FLAC upload becomes Opus), then `128`'s filing with `136`'s
provenance (`PROVIDER=upload`). Pipeline stages touched: **Find release** (a new manual entry point
for one track), **Download** (an upload source for one track) and **Transcode**, which is reached
unchanged. The `worker` and `music` services are not changed.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (One button)**: Must replace the track row's "Descargar tema" and "No es este" buttons
      with a single button that opens one modal. Owners only, as today. The button shows on a track
      whose status is `MISSING`, `ERROR`, `DOWNLOADED` or `COMPLETED`, and on a `DOWNLOADING` track
      that has a YouTube video (today's correction case). It reads "Descargar tema" on `MISSING` and
      `ERROR` and "No es este" on the other states.
- [ ] **REQ-2 (Sections by state)**: The modal must show:
      - **Candidates and link** (today's correction): on `ERROR`, `DOWNLOADING`, `DOWNLOADED` and
        `COMPLETED`, and on `MISSING` only when the track has stored candidates. With no candidates,
        the table's empty state shows and the link field stays.
      - **Upload a file**: on `MISSING`, `ERROR`, `DOWNLOADED` and `COMPLETED`, never on
        `DOWNLOADING`.
      - **Search automatically** (today's "Descargar"): on `MISSING` and `ERROR` only.
- [ ] **REQ-2a (Modal heading)**: The modal's title must name the track and its catalog duration
      (`MusicTrack.durationMs`, formatted like the track list), e.g. `Descargar "Scene One:
      Regression" (2:06)`, so every candidate's duration can be compared against it. A track with no
      catalog duration shows the title alone.
- [ ] **REQ-2b (Candidate table unchanged)**: The candidates section must show exactly what
      `TrackCorrectionModal` shows today, per candidate: thumbnail, title with the "selected" mark
      and the watch link, channel, duration, kind, score with passed/not passed, and the pick action.
      This feature adds no column and removes none.
- [ ] **REQ-3 (One modal in the code)**: There must be exactly one modal component for acquiring a
      track. `TrackCorrectionModal` and the direct-acquire behaviour of `AcquireTrackButton` must not
      survive as separate paths.
- [ ] **REQ-4 (YouTube notice)**: The search and any candidate or link choice must still show `126`'s
      terms notice first unless it was already accepted in that browser. An upload must not show it,
      since nothing is fetched from YouTube.
- [ ] **REQ-5 (Upload one file)**: An owner must be able to upload exactly one audio file for one
      track. Accepted files are the audio extensions `147` accepts; a `.cue` and any other extension
      must be refused before any byte is stored. The upload is resumable like `147`'s.
- [ ] **REQ-6 (Upload taken as valid)**: An uploaded file must be assigned to its track with no
      duration, tag, title or number check. Once the upload finishes it must go through `127`'s
      conversion with the installation's current `music_format` and `music_conversion_enabled`,
      downward-only: a lower-ranked source is never converted upward (an MP3 with target Opus stays
      MP3), then through `128`'s filing. A file the conversion cannot read must end the track in
      `ERROR` with `127`'s `error.music.convert_unreadable`.
- [ ] **REQ-7 (Upload provenance)**: A filed upload must carry `136`'s provenance with
      `PERCEPTOR_PROVIDER=upload` and `PERCEPTOR_SOURCE` the uploaded file's name, never a path
      outside the upload.
- [ ] **REQ-8 (Supersedes work in flight on the track)**: An upload, a candidate choice or a link
      must supersede whatever is in flight for that track alone (a YouTube row, a conversion or a
      filing), as `setMusicTrackYoutube` does today. Other tracks of the album must not be touched.
- [ ] **REQ-9 (Replacing a library file)**: When the track holds a library file (filed or adopted),
      the upload, a candidate choice and a link must be refused with
      `error.music.track_replace_required` unless sent with `force: true`. `web` sends `force` only
      after the owner accepted a replacement warning naming the track. With `force`, the old file must
      be deleted through `146`'s clean, adopted files included (constitution Article XII,
      exception 5), and the new file is filed only after that clean succeeded. If the clean refuses
      or fails, the track keeps its old file, the new acquisition does not proceed, and the outcome is
      visible on the album page like any other clean.
- [ ] **REQ-10 (Same refusals as a YouTube trigger)**: The upload must be refused, with the same keys
      as `acquireMusicTrack`, when music is disabled, the caller does not own the album, a torrent
      source of the album is active (`album_torrent_active`), a retag runs (`retag_running`) or a clean
      runs (`clean_running`).
- [ ] **REQ-11 (Album upload open)**: The upload must also be refused with
      `error.music.album_upload_open` while a `147` album upload session of that album is open, since
      closing that session replaces every track.
- [ ] **REQ-12 (Abandoned upload)**: An upload started and never finished must not leave the track
      or the album blocked: starting a new upload for the same track supersedes the unfinished one,
      and a session with no finished file must not count as work in flight for any refusal.
- [ ] **REQ-13 (Visible like any download)**: While an uploaded track is converted and filed, it must
      read the same statuses a YouTube track reads (`ENCODING`, `DOWNLOADED`, `COMPLETED`, `ERROR`),
      appear in `/downloads` under its album with the track as a child, and show the `UPLOAD` source
      icon (`147`'s `TrackSourceIcon` case) in the track list. Retry on an `ERROR` uploaded track
      converts the stored upload again, never downloads anything.
- [ ] **REQ-14 (Errors inline)**: Every refusal must show inside the modal, keeping the modal open
      and what the owner selected; `track_replace_required` opens the replacement warning instead.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Downloads root only)**: An uploaded file must be stored under the downloads root and
      handled by the existing music cleanup rules. Nothing in this feature writes to the library
      except `128`'s filing and `146`'s clean (constitution Article XII).
- [ ] **NFR-2 (Upload auth)**: The upload must be authorised by a one-time ticket bound to the
      track's upload session, like `068`/`147`. A ticket for one track must not be usable for another
      track or session.
- [ ] **NFR-3 (No new conversion rule)**: The `worker`'s conversion and filing must not change. If
      the plan finds the uploaded file cannot reach them through the existing job payloads, that is a
      contract change and must come back to this spec first.
- [ ] **NFR-4 (Contract consumers)**: `web` retypes every new field and error key by hand (Article
      VIII); each error in the table below has a defined `web` reaction.

## GraphQL Contract Delta

```graphql
type MusicTrackUploadSession {
  mediaSourceId: Int!
  trackId: Int!
  """One-time tus ticket for this session, as `UploadTicket.token`."""
  token: String!
  expiresAt: DateTime!
}

type Mutation {
  """
  Opens a one-file upload session for one track and mints its tus ticket (REQ-5).
  Supersedes an unfinished session of the same track (REQ-12).
  Refused without force when the track holds a library file (REQ-9).
  """
  startMusicTrackUpload(trackId: Int!, force: Boolean = false): MusicTrackUploadSession!

  """Gains `force` (REQ-9). Unchanged otherwise."""
  setMusicTrackYoutube(trackId: Int!, youtube: String!, force: Boolean = false): MusicTrack!
}
```

The tus upload sends `mediaSourceId` and `filename` as metadata, like `147`; it carries no
`movieId`/`episodeId`/`trackId`. The session closes by itself when its one file finishes; there is
no `finish` mutation.

| Condition | HTTP / GraphQL error | Message the user sees | `web` reaction |
| :-- | :-- | :-- | :-- |
| Music disabled | `error.media.type_disabled` | existing copy | inline in the modal |
| Track missing or album not owned | `error.music.not_available` | existing copy | inline |
| Torrent source of the album active | `error.music.album_torrent_active` | existing copy | inline |
| Retag running | `error.music.retag_running` | existing copy | inline |
| Clean running | `error.music.clean_running` | existing copy | inline |
| `147` album upload session open (REQ-11) | `error.music.album_upload_open` (new, `ConflictException`) | `El álbum tiene una subida en curso. Terminala o cancelala antes de cambiar un tema.` | inline |
| Track holds a library file, no `force` (REQ-9) | `error.music.track_replace_required` (new, `ConflictException`) | `El tema ya tiene un archivo en la biblioteca. Se va a borrar para poner el nuevo.` | opens the replacement warning; its confirm resends with `force: true` |
| Bad YouTube link | `error.music.invalid_youtube_link` | existing copy | inline |
| tus: file is not audio | `415`, `error.music.upload_not_audio` | existing copy | inline, nothing uploaded |
| tus: ticket expired / wrong session | `401` `error.upload.ticket_expired` / `403` `error.upload.ticket_wrong_source` | existing copy | inline, the owner starts again |
| tus: session no longer open (superseded or closed) | `409`, `error.upload.session_not_open` | existing copy | inline, page refreshed |
| Uploaded file unreadable | stored on the track: `error.music.convert_unreadable` | existing copy | `DownloadErrorLine` under the track, as today |

`acquireMusicTrack` is unchanged: it is offered only on `MISSING`/`ERROR`, which never hold a library
file.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MediaSource` | `musicTrackId Int?` (relation to `MusicTrack`, cascade). A one-track upload session is a `LOCAL_FOLDER` source with `musicAlbumId` and `musicTrackId` set; `147`'s album session keeps `musicTrackId` null. | nullable, no default | No |
| `MusicTrackDownload` | One row per uploaded track, as for any other source; no new column required by this spec. | — | No |

The column is nullable with no backfill: no existing row is an upload of one track. `LOCAL_FOLDER`
rather than `LOCAL_FILE` because provenance, the `UPLOAD` icon and the folder cleanup already key on
it (see `plan.md`).

## Acceptance Criteria

- [ ] **AC-1**: Given an owned album with a `MISSING` track and no stored candidates, when the owner
      opens the track's button, then the modal shows the upload and the search sections, plus the link
      field with an empty candidate table; no second button sits on the row.
- [ ] **AC-2**: Given an `ERROR` track with stored candidates, when the owner opens the modal, then
      it shows the candidates, the link field, the upload and the search, in that order; the title
      reads the track's name and its catalog duration, and the candidate table shows the same columns
      as today's correction modal.
- [ ] **AC-3**: Given `music_format` Opus with conversion on, when the owner uploads an MP3 for a
      `MISSING` track, then the track reaches `COMPLETED`, the library file is `.mp3`, `ffprobe` shows
      the same codec and bitrate as the upload, and its tags include `PERCEPTOR_PROVIDER=upload` and
      `PERCEPTOR_SOURCE=<uploaded file name>`.
- [ ] **AC-4**: Given the same settings, when the owner uploads a FLAC, then the filed track is Opus.
- [ ] **AC-5**: Given an upload whose duration is far from the track's, when it finishes, then it is
      filed anyway (no duration refusal).
- [ ] **AC-6**: Given a `COMPLETED` track, when the owner uploads a file, then the replacement
      warning appears first; cancelling it leaves the library file untouched and nothing uploaded; on
      confirm, the old file is deleted, the new one is filed in the same album folder, and the album
      page shows the clean like any other.
- [ ] **AC-7**: Given a `COMPLETED` track, when the owner picks a candidate and accepts the warning,
      then the old file is deleted before the new download is filed, and the track ends `COMPLETED`
      with the new video's provenance (not adopted from the old file).
- [ ] **AC-8 (failure)**: Given the owner selects a `.txt` or `.cue` for a track, when they upload
      it, then the modal shows `error.music.upload_not_audio`, nothing is stored and the track's
      status is unchanged.
- [ ] **AC-9 (failure)**: Given an album with an active torrent source, when the owner starts an
      upload for one of its tracks, then the modal shows `error.music.album_torrent_active` and no
      session is created.
- [ ] **AC-10 (failure)**: Given an album with an open `147` upload session, when the owner starts a
      track upload, then the modal shows `error.music.album_upload_open`.
- [ ] **AC-11 (failure)**: Given an uploaded file with no audio stream but an audio extension, when
      its conversion runs, then the track reads `ERROR` with `error.music.convert_unreadable` and the
      modal can be opened again on it.
- [ ] **AC-12 (failure)**: Given a `COMPLETED` track whose replacement clean fails (file made
      read-only on the host), when the owner confirms an upload, then the track keeps its old file,
      the new file is not filed, and the clean's failure shows on the album page.
- [ ] **AC-13**: Given an upload started and abandoned (browser closed mid-upload), when the owner
      opens the modal again and uploads another file, then the new upload succeeds and the album
      accepts other acquisitions meanwhile.
- [ ] **AC-14**: Given an uploaded track while it converts, then `/downloads` lists it under its
      album, and the track list shows the upload source icon.
- [ ] **AC-15**: Given a `MISSING` track, when the owner uses the search section without having
      accepted the YouTube notice in that browser, then the notice shows first; the upload section
      never shows it.
- [ ] **AC-16**: `grep -rn "TrackCorrectionModal\|AcquireTrackButton" services/web/src` finds no
      component still opening its own acquire or correction flow beside the new modal.

## Out of Scope

- **Uploading for several tracks at once.** `147`'s album upload already covers a whole album; this
  is one file for one track.
- **Checking that the upload is the right recording.** Taken as valid by requirement; no duration
  window, no fingerprint, no tag read.
- **Converting upward.** `127`'s rule stays: an MP3 never becomes Opus or FLAC.
- **The playlist pages and the artist page.** Their per-entry correction (`129`) and acquisitions are
  untouched; only the album page's track list changes.
- **`DOWNLOADING`, `QUEUED`, `ENCODING` and `PAUSED` tracks.** No upload or search while something
  is in flight for the track; `DOWNLOADING` keeps today's correction only.
- **The automatic search on a track that holds a file.** Re-running the match on a `COMPLETED` track
  would usually find the same video; the owner picks a candidate or pastes a link instead.

## Amendments

- **0.2.0 (2026-12-15, `/plan-feature`)**: the data model names the column (`MediaSource.musicTrackId`)
  and the kind (`LOCAL_FOLDER`, not `LOCAL_FILE`). No change to the GraphQL contract.
- **0.3.0 (2026-12-15, user decision)**: a link on a track nothing has matched yet is accepted
  (`126` 0.1.4 removed `error.music.not_matched_yet`). A playlist pasted on a disc is paired to the
  tracks by title when every track matches one entry unambiguously, and by position otherwise.
