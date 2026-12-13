---
title: Music Torrent Manual Match
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-13
last_updated: 2026-12-13
status: Implemented
services: [api, web]
---

# SPEC: Music Torrent Manual Match (`spec.md`)

## Context & Goal

When a music torrent finishes, `api` matches its files to the album's tracks (spec `131` REQ-8,
`services/api/src/music-acquisition/torrent-match.ts`, called from `MusicTorrentService.scanned`).
A track no file matched reads `ERROR` with `error.music.not_in_torrent`, and every file no track
took is listed on the source (`MediaSource.unmatchedFiles`, shown as "Archivos sin tema" in the
download row on `/downloads` and on the album page). The rule is deliberately strict: a wrong match
files a mislabeled song as `COMPLETED` with no error anywhere, so the automatic match guesses
nothing.

The strictness leaves a gap that only a person can close. *Iron Maiden — Somewhere Back In Time*
(Japanese edition, ptor, 2026-12-13) matched 13 of 15 tracks. `13. Iron Maiden - Powerslave.flac`
and `15. Iron Maiden - Iron Maiden (Live).flac` were left with no track, and their tracks `13
Powerslave` and `15 Iron Maiden (Live)` read `not_in_torrent`. Number and title agree, but the files
are 6:49 and 4:21 against 7:12 and 4:46, outside the duration tolerance. The number-and-title fallback added
to `131` REQ-8 on 2026-12-13 (within 10 %) covers this pair. It cannot cover a wider gap, a file named
only by its title, or a file numbered differently. Today the user's only way out is another release
or YouTube, although the right file is already on disk.

Once this ships, the owner of such an album sees each unmatched file beside the tracks that read
`not_in_torrent`. They pick the track a file belongs to and confirm. The track then goes through
`127`'s conversion and `128`'s filing exactly as an automatically matched one does. This touches the
**Detect completion, enqueue** stage (music torrent matching) and the **Browse library** stage (the
download panel). It does not touch any other source kind or any other pipeline stage.

*Best of the Beast* (the same day) is the opposite case: the torrent is another edition, its files
(`Sign Of The Cross`, `Holy Smoke`…) are not on the registered tracklist, and the right answer is
another release. This feature lets the user assign a file to any track that reads `not_in_torrent`,
so it does not stop them assigning the wrong file. It only makes the choice theirs and records that
the choice was made by hand.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Eligible sources)**: Manual matching must be offered only on a music **torrent**
      source (a `MediaSource` of a music album that belongs to a `MusicTorrent`) that finished its
      scan with something left over. That is `SCANNED`, or `ERROR` with
      `error.music.torrent_no_match`, and not retired. It must also have at least one listed
      unmatched file and at least one of its track rows reading `ERROR`
      with `error.music.not_in_torrent`. A YouTube source, an upload (`147`'s `LOCAL_FOLDER`), a
      video source and a source still scanning are never eligible.
- [ ] **REQ-2 (Candidates)**: The files offered are the source's listed unmatched files. A FLAC disc
      image (one file the scan reported with more than one cue track, `141`) must not be offered.
      The tracks offered are that source's track rows, not discarded, reading `ERROR` with
      `error.music.not_in_torrent`. No other track row qualifies, whatever its status.
- [ ] **REQ-3 (What the user sees)**: For each offered file the panel shows its path relative to the
      release folder and its duration. For each offered track it shows the disc and position, the
      title and the track's duration. A source scanned before this feature shipped has no stored
      duration for its unmatched files: the panel shows `—` for those, and they stay assignable.
- [ ] **REQ-4 (Assign)**: Any owner of the album (an owner per `125`/`067`) may assign one or more
      offered files to offered tracks in one request: one file per track and one track per file. The
      request is all or nothing. Either every pair is applied or none is, and nothing is written.
- [ ] **REQ-5 (Effect)**: An assigned track row must end up in the same state an automatic match
      leaves it in (`131` REQ-8). It reads `READY` with the file as its input, its source path
      recorded for `136`'s provenance and its duration the file's. It also records that the match
      was made by hand. Its conversion is enqueued like any matched row. The file leaves the source's
      unmatched list. The album's status is recomputed. A source that read `ERROR` /
      `torrent_no_match` reads `SCANNED` once at least one file is assigned.
- [ ] **REQ-6 (No duration check)**: An assignment must not check the file's duration against the
      track's, nor the file's number or title. The user's confirmation is the evidence.
- [ ] **REQ-7 (Shared torrent)**: On a torrent shared by several albums (`132`), a file already
      consumed by a track row of any album on that torrent cannot be assigned. A file assigned
      through one album leaves the unmatched list of every sharing album's source.
- [ ] **REQ-8 (File on disk)**: The file must still exist as a regular file inside the source's
      download folder when the assignment is made. Otherwise the request fails, nothing is written
      and the file stays listed.
- [ ] **REQ-9 (Busy album)**: An assignment must be refused while the album has a clean (`146`), a
      retag (`144`), a folder rename (`144` 0.2.0) or an edition switch (`151`) in flight. It is
      refused with the key those operations already use to refuse an acquisition
      (`error.music.retag_running`, `error.music.clean_running`).
- [ ] **REQ-10 (Folder lifetime)**: The download folder must not be deleted while an assigned file
      still has to be converted. Once every row of the source has finished and nothing is left
      unmatched, the folder is removed by the existing rule (`131` REQ-8: an unmatched file stays
      on disk until the source no longer needs it; `132` for a shared torrent). Assigning introduces
      no new deletion path.
- [ ] **REQ-11 (Hand-match marker is read-only)**: The hand-match marker must be visible in the track
      row of the download panel as "Asignado a mano". It must not change filing, tagging, layout or
      any later automatic decision.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Durations from now on)**: From this feature on, every music torrent scan must store
      the duration the worker reported for each file it lists as unmatched, and whether that file is
      a disc image. No backfill: sources scanned earlier keep a path-only list (REQ-3).
- [ ] **NFR-2 (Concurrency)**: Two assignments to the same source must not hand one file to two
      tracks or two files to one track. They run under the album lock the scan already takes, and
      the second sees the first's result.
- [ ] **NFR-3 (Library)**: Nothing in the library is written, moved or deleted by an assignment.
      Filing happens later through `128` (constitution Article XII).
- [ ] **NFR-4 (Tests)**: The validation (eligibility, candidates, one-to-one, shared torrent, busy
      album, missing file) and the state an assignment leaves behind must be covered by `api` tests
      (Article IX). A wrong acceptance here files the wrong song with no error.

## GraphQL Contract Delta

```graphql
input MusicTorrentFileAssignmentInput {
  """A path from the source's unmatched files, relative to the release folder."""
  path: String!
  """A MusicTrack id whose row on this source reads not_in_torrent."""
  trackId: Int!
}

type MusicUnmatchedFile {
  """Relative to the source's folder, as in Download.unmatchedFiles."""
  path: String!
  """Null for a source scanned before 165."""
  durationMs: Int
}

type Download {
  """
  The unmatched files a manual match may offer (165 REQ-2): music torrent sources only, disc images
  left out, in the order of unmatchedFiles. Empty otherwise.
  """
  assignableFiles: [MusicUnmatchedFile!]!
}

type MusicTrackDownload {
  """The track's own catalog duration, for the manual match (165 REQ-3)."""
  trackDurationMs: Int
  """True when an owner assigned this row's file by hand (165 REQ-5)."""
  matchedByHand: Boolean!
}

type Mutation {
  """
  Owner only. Assigns unmatched files of a music torrent source to its not_in_torrent tracks, all or
  nothing (165).
  """
  assignMusicTorrentFiles(
    mediaSourceId: Int!
    assignments: [MusicTorrentFileAssignmentInput!]!
  ): Download!
}
```

`Download.unmatchedFiles` keeps its type and meaning. `assignableFiles` is added beside it rather
than changing it, because `web`'s existing list reads it.

| Condition | Error | i18n key | Message the user sees (`es`) |
| :-- | :-- | :-- | :-- |
| Source not found, not a music source, or the caller owns none of its album | `NotFoundException` | `error.music.not_available` (existing) | `Recurso no disponible para este usuario` (existing) |
| Source is not a music torrent, still scanning, retired, or not in `SCANNED` / `ERROR`+`torrent_no_match` | `ConflictException` | `error.music.manual_match_unavailable` | `Esta descarga no admite asignar archivos a mano.` |
| `assignments` empty, a path repeated, or a track repeated | `BadRequestException` | `error.music.manual_match_invalid` | `Cada archivo y cada tema se pueden elegir una sola vez.` |
| A path not among the source's assignable files (unknown, already assigned, a disc image, or consumed by a sharing album) | `ConflictException` | `error.music.manual_match_file_unavailable` | `Ese archivo ya no está disponible para asignar.` |
| A track whose row on this source is not `not_in_torrent` (or has no row) | `ConflictException` | `error.music.manual_match_track_unavailable` | `Ese tema ya no espera un archivo.` |
| The file is no longer on disk in the download folder | `ConflictException` | `error.music.torrent_file_gone` | `El archivo ya no está en la carpeta de descarga.` |
| A retag or folder rename of the album is in flight (a rename runs as a retag, `144` 0.2.0) | `ConflictException` | `error.music.retag_running` (existing) | the existing message |
| A clean of the album is in flight, including the one an edition switch runs (`146`, `151`) | `ConflictException` | `error.music.clean_running` (existing) | the existing message |

`web` handles each one in the same place. The panel shows the message inline above the confirm
button and refreshes the row with `router.refresh()`, since every error except `invalid` means the
data on screen is stale. Nothing is retried automatically.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MediaSource` | `unmatchedFileFacts Json?` — per listed unmatched file of a music torrent scan: path, duration in ms, disc-image flag (NFR-1) | nullable, null | No: null reads as "no duration, not known to be an image" (REQ-3) |
| `MusicTrackDownload` | `matchedByHand Boolean` (REQ-5, REQ-11) | non-null, default `false` | No: the default is correct for every existing row |

## Acceptance Criteria

- [ ] **AC-1**: Given *Somewhere Back In Time* on ptor (13 tracks `READY`, tracks 13 and 15
      `not_in_torrent`, two unmatched files), when its owner opens the album page, then the download
      panel lists `13. Iron Maiden - Powerslave.flac` and `15. Iron Maiden - Iron Maiden (Live).flac`
      with duration `—` and a selector offering exactly `1-13 Powerslave 7:12` and `1-15 Iron Maiden
      (Live) 4:46`.
- [x] **AC-2**: When the owner assigns both files to those tracks and confirms, then both rows leave
      `ERROR`, read `ENCODING` and then `COMPLETED`, the panel shows "Asignado a mano" on both, the
      unmatched list is empty, and the filed tracks carry `PERCEPTOR_SOURCE` pointing at those
      two files.
      *Seen 2026-12-13 on the dev stack with a synthetic fixture (album 990059, two FLAC tones, source 171): both rows `READY` with `matchedByHand`, converted and filed under `Music-dev`, tracks `COMPLETED`, "Assigned by hand" shown, unmatched list empty, `PERCEPTOR_SOURCE` = `Test 165 fixture/01 First Take.flac`.*
- [ ] **AC-3**: Given a new music torrent scanned after this feature with an unmatched file, the
      panel shows that file's real duration (`m:ss`), not `—`.
- [ ] **AC-4 (failure)**: Calling `assignMusicTorrentFiles` with the same `path` for two tracks
      returns `error.music.manual_match_invalid`. Both rows still read `not_in_torrent` and the file
      is still listed.
- [ ] **AC-5 (failure)**: After the file is deleted from the download folder by hand, assigning it
      returns `error.music.torrent_file_gone` and writes nothing.
- [ ] **AC-6 (failure)**: Assigning a file to a track that reads `READY` or `COMPLETED` returns
      `error.music.manual_match_track_unavailable`. On a YouTube source or an upload the panel shows
      no selector, and the mutation returns `error.music.manual_match_unavailable`.
- [ ] **AC-7 (failure)**: A user who does not own the album gets `Recurso no disponible para este
      usuario`. On `/downloads` the read-only row of an album they do not hold shows no selector.
- [ ] **AC-8 (failure)**: While a clean (`146`) of the album runs, an assignment returns
      `error.music.clean_running` and writes nothing.
- [ ] **AC-9**: A source that read `ERROR` / `error.music.torrent_no_match` reads `SCANNED` after one
      file is assigned, and its folder is not deleted before that file's conversion finishes.
- [x] **AC-10**: `bin/npm api run test` passes, with `api` tests covering REQ-2, REQ-4, REQ-7, REQ-8
      and REQ-9, each with at least one refusal case (NFR-4).
      *Seen 2026-12-13 via `bin/npm api run test`: 234 suites, 4257 tests, all passing.*

## Out of Scope

- **Disc images.** A FLAC + `.cue` image that matched nothing is rare, and a cut of it cannot be told
  apart from another without listening. It is not offered (REQ-2). A pre-165 source has no stored
  image flag, so an image in one of them may be offered; that is accepted as rare.
- **Measuring old sources again.** Sources scanned before this feature show `—` for duration (REQ-3).
  A read-only worker job to probe them was considered and rejected: it would add a service and a
  queue for a handful of sources whose file names already say enough.
- **Uploads, YouTube and video sources.** Only music torrents leave `not_in_torrent` tracks with
  files the user can point at (REQ-1).
- **Undoing an assignment.** A wrong file is fixed the way any filed track is: `146`'s Limpiar,
  then acquiring the track again. There is no "unassign".
- **Assigning to a track that is not `not_in_torrent`.** Replacing a matched or completed track's file
  is `147`'s album replacement, not this feature.
- **Changing the automatic match.** `131` REQ-8 and its 10 % amendment are unchanged. A hand
  assignment never feeds back into the automatic rules.
